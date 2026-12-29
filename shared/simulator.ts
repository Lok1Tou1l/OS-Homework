import {
  ExecutionIR,
  IRInstruction,
  InvariantViolation,
  ProcessRuntimeState,
  SchedulerMode,
  SemaphoreRuntimeState,
  SimulationEvent,
  SimulationEventType,
  SimulationResult,
  SimulationSnapshot,
} from './ir.ts';

/** Seeded deterministic PRNG (Mulberry32) */
function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function safeEvalArithmetic(
  expr: string | number | null | undefined,
  vars: Record<string, number>
): number {
  if (typeof expr === 'number' && Number.isFinite(expr)) return Math.trunc(expr);
  if (typeof expr !== 'string') return 0;
  const trimmed = expr.trim();

  // Direct integer
  if (/^-?\d+$/.test(trimmed)) return parseInt(trimmed, 10);

  // Direct var
  if (Object.prototype.hasOwnProperty.call(vars, trimmed)) return vars[trimmed];

  // Safe binary expr: "var + 1", "var - 1", "a + b", "a - b"
  const m = trimmed.match(/^([a-zA-Z_]\w*|-?\d+)\s*([+\-*])\s*([a-zA-Z_]\w*|-?\d+)$/);
  if (m) {
    const left = /^-?\d+$/.test(m[1]) ? parseInt(m[1], 10) : (vars[m[1]] ?? 0);
    const right = /^-?\d+$/.test(m[3]) ? parseInt(m[3], 10) : (vars[m[3]] ?? 0);
    if (m[2] === '+') return left + right;
    if (m[2] === '-') return left - right;
    if (m[2] === '*') return left * right;
  }
  return 0;
}

function safeEvalCondition(
  expr: string | number | null | undefined,
  vars: Record<string, number>,
  proc: ProcessRuntimeState,
  maxIterations: number
): boolean {
  if (typeof expr === 'number') return expr !== 0;
  if (typeof expr !== 'string') return false;
  const trimmed = expr.trim();

  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'iter_lt_max') return proc.iterations_done < maxIterations;

  const m = trimmed.match(/^([a-zA-Z_]\w*|-?\d+)\s*(==|!=|<=|>=|<|>)\s*([a-zA-Z_]\w*|-?\d+)$/);
  if (!m) return false;

  const resolve = (tok: string): number => {
    if (/^-?\d+$/.test(tok)) return parseInt(tok, 10);
    if (tok === 'iter' || tok === 'iterations') return proc.iterations_done;
    if (tok === 'max_iter' || tok === 'max_iterations') return maxIterations;
    return vars[tok] ?? 0;
  };

  const l = resolve(m[1]);
  const r = resolve(m[3]);
  switch (m[2]) {
    case '==':
      return l === r;
    case '!=':
      return l !== r;
    case '<':
      return l < r;
    case '<=':
      return l <= r;
    case '>':
      return l > r;
    case '>=':
      return l >= r;
    default:
      return false;
  }
}

function cloneSnapshot(
  step: number,
  processes: ProcessRuntimeState[],
  semaphores: SemaphoreRuntimeState[],
  sharedVars: Record<string, number>,
  waitingRoomQueue: string[],
  barberChairOccupant: string | null,
  activeReaders: string[],
  activeWriter: string | null,
  forkOwners: Record<string, string | null>,
  violations: InvariantViolation[],
  deadlocked: boolean,
  completed: boolean
): SimulationSnapshot {
  return {
    step,
    processes: processes.map((p) => ({
      ...p,
      held_resources: [...p.held_resources],
    })),
    semaphores: semaphores.map((s) => ({
      ...s,
      wait_queue: [...s.wait_queue],
    })),
    shared_vars: { ...sharedVars },
    waiting_room_queue: [...waitingRoomQueue],
    barber_chair_occupant: barberChairOccupant,
    active_readers: [...activeReaders],
    active_writer: activeWriter,
    fork_owners: { ...forkOwners },
    violations: violations.map((v) => ({
      ...v,
      involved_processes: [...v.involved_processes],
    })),
    deadlocked,
    completed,
  };
}

export interface SimulateOptions {
  seed?: number;
  schedulerMode?: SchedulerMode;
  maxSteps?: number;
  maxEvents?: number;
}

const DEFAULT_MAX_STEPS = 160;
const DEFAULT_MAX_EVENTS = 220;

/**
 * Pure deterministic simulation engine.
 * Same Execution IR + same seed + same schedulerMode always produces the exact same event stream.
 */
export function simulateIR(
  ir: ExecutionIR,
  options: SimulateOptions = {}
): SimulationResult {
  const seed = options.seed ?? 42;
  const schedulerMode: SchedulerMode = options.schedulerMode ?? 'round_robin';
  const maxSteps = Math.min(Math.max(options.maxSteps ?? DEFAULT_MAX_STEPS, 20), 400);
  const maxEvents = Math.min(Math.max(options.maxEvents ?? DEFAULT_MAX_EVENTS, 40), 500);
  const rng = createSeededRng(seed);
  const maxIterations = ir.config.max_iterations ?? 2;

  // Build instruction lookup maps per process
  const instrIndexMaps = new Map<string, Map<string, number>>();
  const procDefMap = new Map<string, (typeof ir.processes)[number]>();
  for (const pd of ir.processes) {
    procDefMap.set(pd.id, pd);
    const map = new Map<string, number>();
    pd.instructions.forEach((ins, idx) => map.set(ins.id, idx));
    instrIndexMaps.set(pd.id, map);
  }

  // Initialize semaphores
  const semaphores: SemaphoreRuntimeState[] = ir.semaphores.map((s) => ({
    id: s.id,
    value: s.initial_value,
    initial_value: s.initial_value,
    kind: s.kind,
    wait_queue: [],
    holder: null,
  }));
  const semMap = new Map<string, SemaphoreRuntimeState>();
  semaphores.forEach((s) => semMap.set(s.id, s));

  const maxSemValues = new Map<string, number | null>();
  ir.semaphores.forEach((s) => maxSemValues.set(s.id, s.max_value ?? null));

  // Initialize shared variables
  const sharedVars: Record<string, number> = {};
  for (const sv of ir.shared_vars || []) {
    sharedVars[sv.id] = sv.initial_value;
  }

  // Initialize processes
  const processes: ProcessRuntimeState[] = ir.processes.map((pd) => {
    const entryIdx = instrIndexMaps.get(pd.id)?.get(pd.entry_point) ?? 0;
    const entryInstr = pd.instructions[entryIdx];
    const initialActivity: ProcessRuntimeState['activity'] =
      pd.role === 'barber'
        ? 'SLEEPING'
        : pd.role === 'philosopher'
          ? 'THINKING'
          : 'IDLE';
    return {
      id: pd.id,
      role: pd.role,
      display_name: pd.display_name,
      state: 'READY',
      pc: entryIdx,
      current_instruction_id: entryInstr?.id ?? null,
      current_op: entryInstr?.op ?? null,
      current_line: entryInstr?.line ?? null,
      blocked_on: null,
      held_resources: [],
      activity: initialActivity,
      meals_or_ops: 0,
      iterations_done: 0,
      wait_streak: 0,
      max_wait_streak: 0,
    };
  });
  const procMap = new Map<string, ProcessRuntimeState>();
  processes.forEach((p) => procMap.set(p.id, p));

  // Problem-specific visual/invariant state
  const forkOwners: Record<string, string | null> = {};
  if (ir.problem === 'dining_philosophers') {
    for (const s of ir.semaphores) {
      if (/fork/i.test(s.id)) {
        forkOwners[s.id] = null;
      }
    }
  }
  const waitingRoomQueue: string[] = [];
  let barberChairOccupant: string | null = null;
  const activeReaders = new Set<string>();
  let activeWriter: string | null = null;

  const violations: InvariantViolation[] = [];
  const events: SimulationEvent[] = [];
  let truncatedEvents = false;
  let rrCursor = 0;
  let deadlocked = false;
  let completedNormally = false;

  const pushEvent = (
    step: number,
    processId: string | null,
    eventType: SimulationEventType,
    targetResource: string | null,
    resultingState: ProcessRuntimeState['state'] | null,
    instr: IRInstruction | null,
    summary: string
  ) => {
    if (events.length >= maxEvents) {
      truncatedEvents = true;
      return;
    }
    events.push({
      step,
      process_id: processId,
      event_type: eventType,
      target_resource: targetResource,
      resulting_state: resultingState,
      instruction_id: instr?.id ?? null,
      opcode: instr?.op ?? null,
      source_line: instr?.line ?? null,
      summary,
      snapshot: cloneSnapshot(
        step,
        processes,
        semaphores,
        sharedVars,
        waitingRoomQueue,
        barberChairOccupant,
        Array.from(activeReaders),
        activeWriter,
        forkOwners,
        violations,
        deadlocked,
        completedNormally
      ),
    });
  };

  // Emit initial frame (step 0)
  pushEvent(
    0,
    null,
    'STEP_START',
    null,
    null,
    null,
    `Initialized ${processes.length} processes and ${semaphores.length} semaphores (seed ${seed}, ${schedulerMode.replace('_', ' ')}).`
  );

  // Check problem-specific invariants after each step
  const checkInvariants = (step: number) => {
    // 1. Dining Philosophers: no two adjacent philosophers eating at the same time
    if (ir.problem === 'dining_philosophers') {
      const phils = processes.filter((p) => p.role === 'philosopher');
      const eating = phils.filter((p) => p.activity === 'EATING');
      for (let i = 0; i < eating.length; i++) {
        for (let j = i + 1; j < eating.length; j++) {
          const pA = eating[i];
          const pB = eating[j];
          const defA = procDefMap.get(pA.id);
          const defB = procDefMap.get(pB.id);
          const seatA = defA?.metadata?.seat_index;
          const seatB = defB?.metadata?.seat_index;
          if (seatA !== undefined && seatB !== undefined) {
            const n = phils.length;
            const adjacent =
              (seatA + 1) % n === seatB || (seatB + 1) % n === seatA;
            if (adjacent) {
              const dup = violations.some(
                (v) =>
                  v.code === 'MUTUAL_EXCLUSION' &&
                  v.step === step &&
                  v.involved_processes.includes(pA.id) &&
                  v.involved_processes.includes(pB.id)
              );
              if (!dup) {
                const v: InvariantViolation = {
                  step,
                  code: 'MUTUAL_EXCLUSION',
                  severity: 'critical',
                  message: `Adjacent philosophers ${pA.display_name} and ${pB.display_name} are eating concurrently.`,
                  involved_processes: [pA.id, pB.id],
                };
                violations.push(v);
                pushEvent(step, pA.id, 'VIOLATION', null, pA.state, null, v.message);
              }
            }
          }
        }
      }
      // Also check direct fork double-hold
      for (const sem of semaphores) {
        if (/fork/i.test(sem.id)) {
          const holders = processes.filter((p) => p.held_resources.includes(sem.id));
          if (holders.length > 1) {
            const v: InvariantViolation = {
              step,
              code: 'MUTUAL_EXCLUSION',
              severity: 'critical',
              message: `Fork "${sem.id}" is held simultaneously by ${holders.map((h) => h.display_name).join(' and ')}.`,
              involved_processes: holders.map((h) => h.id),
              resource_id: sem.id,
            };
            violations.push(v);
            pushEvent(step, holders[0].id, 'VIOLATION', sem.id, holders[0].state, null, v.message);
          }
        }
      }
    }

    // 2. Sleeping Barber: waiting room capacity overflow
    if (ir.problem === 'sleeping_barber') {
      const chairCap = ir.config.chair_count ?? 3;
      const waitingCountVar = sharedVars['waiting'];
      if (
        (typeof waitingCountVar === 'number' && waitingCountVar > chairCap) ||
        waitingRoomQueue.length > chairCap
      ) {
        const already = violations.some((v) => v.code === 'CAPACITY_OVERFLOW' && v.step === step);
        if (!already) {
          const v: InvariantViolation = {
            step,
            code: 'CAPACITY_OVERFLOW',
            severity: 'critical',
            message: `Waiting room overflowed capacity (${Math.max(waitingCountVar ?? 0, waitingRoomQueue.length)}/${chairCap} chairs).`,
            involved_processes: [...waitingRoomQueue],
          };
          violations.push(v);
          pushEvent(step, null, 'VIOLATION', 'waiting_room', null, null, v.message);
        }
      }
    }

    // 3. Readers-Writers: writer exclusion
    if (ir.problem === 'readers_writers') {
      const writers = processes.filter((p) => p.role === 'writer' && p.activity === 'WRITING');
      const readers = processes.filter((p) => p.role === 'reader' && p.activity === 'READING');

      if (writers.length > 1) {
        const v: InvariantViolation = {
          step,
          code: 'MUTUAL_EXCLUSION',
          severity: 'critical',
          message: `Multiple writers (${writers.map((w) => w.display_name).join(', ')}) are writing simultaneously.`,
          involved_processes: writers.map((w) => w.id),
        };
        violations.push(v);
        pushEvent(step, writers[0].id, 'VIOLATION', 'archive', writers[0].state, null, v.message);
      }
      if (writers.length > 0 && readers.length > 0) {
        const v: InvariantViolation = {
          step,
          code: 'MUTUAL_EXCLUSION',
          severity: 'critical',
          message: `Mutual exclusion violated: ${writers[0].display_name} is writing while ${readers.map((r) => r.display_name).join(', ')} read.`,
          involved_processes: [writers[0].id, ...readers.map((r) => r.id)],
        };
        violations.push(v);
        pushEvent(step, writers[0].id, 'VIOLATION', 'archive', writers[0].state, null, v.message);
      }
    }
  };

  // Pick next runnable process deterministically
  const selectNextProcess = (step: number): ProcessRuntimeState | null => {
    const ready = processes.filter((p) => p.state === 'READY');
    if (ready.length === 0) return null;

    if (schedulerMode === 'stress_deadlock') {
      // Interleave aggressively: prefer processes that hold fewer resources or haven't blocked yet,
      // and for Dining Philosophers, ensure every philosopher takes their first fork before anyone takes the second!
      if (ir.problem === 'dining_philosophers') {
        const zeroHeld = ready.filter((p) => p.held_resources.length === 0 && p.current_op === 'WAIT');
        if (zeroHeld.length > 0) return zeroHeld[0];
        const thinkReady = ready.filter((p) => p.current_op === 'THINK');
        if (thinkReady.length > 0) return thinkReady[0];
      }
      // For Sleeping Barber / Readers-Writers, prefer customers/writers/readers interleaving
      const idx = step % ready.length;
      return ready[idx];
    }

    if (schedulerMode === 'seeded_random') {
      return ready[Math.floor(rng() * ready.length)];
    }

    // Round-robin
    for (let offset = 0; offset < processes.length; offset++) {
      const idx = (rrCursor + offset) % processes.length;
      if (processes[idx].state === 'READY') {
        rrCursor = (idx + 1) % processes.length;
        return processes[idx];
      }
    }
    return ready[0];
  };

  let finalStep = 0;

  for (let step = 1; step <= maxSteps; step++) {
    finalStep = step;

    // Respect optional arrival_step for customers in Sleeping Barber
    const activeNonExited = processes.filter((p) => p.state !== 'EXITED');
    if (activeNonExited.length === 0) {
      completedNormally = true;
      pushEvent(step, null, 'COMPLETE', null, null, null, 'All processes completed cleanly.');
      break;
    }

    const ready = processes.filter((p) => p.state === 'READY');
    if (ready.length === 0) {
      // Everyone active is BLOCKED -> DEADLOCK!
      // Special note: in Sleeping Barber, if the ONLY remaining non-exited process is the barber
      // sleeping on customers semaphore and ALL customers have EXITED, the simulation actually finished!
      const onlySleepingBarber =
        ir.problem === 'sleeping_barber' &&
        activeNonExited.length === 1 &&
        activeNonExited[0].role === 'barber' &&
        activeNonExited[0].state === 'BLOCKED';

      if (onlySleepingBarber) {
        activeNonExited[0].activity = 'SLEEPING';
        completedNormally = true;
        pushEvent(
          step,
          activeNonExited[0].id,
          'COMPLETE',
          null,
          'BLOCKED',
          null,
          'All customers processed; barber returned to sleep cleanly.'
        );
        break;
      }

      deadlocked = true;
      for (const p of activeNonExited) {
        p.activity = 'DEADLOCKED';
      }
      const blockedDesc = activeNonExited
        .map((p) => `${p.display_name}→${p.blocked_on ?? '?'}`)
        .join(', ');
      const v: InvariantViolation = {
        step,
        code: 'DEADLOCK',
        severity: 'critical',
        message: `Deadlock detected: all ${activeNonExited.length} active processes are blocked (${blockedDesc}).`,
        involved_processes: activeNonExited.map((p) => p.id),
      };
      violations.push(v);
      pushEvent(step, null, 'DEADLOCK', null, 'BLOCKED', null, v.message);
      break;
    }

    const proc = selectNextProcess(step);
    if (!proc) break;

    const procDef = procDefMap.get(proc.id)!;
    const indexMap = instrIndexMaps.get(proc.id)!;
    const instr = procDef.instructions[proc.pc];

    if (!instr) {
      proc.state = 'EXITED';
      proc.activity = proc.role === 'customer' ? 'SERVED' : 'IDLE';
      pushEvent(step, proc.id, 'PROCESS_EXITED', null, 'EXITED', null, `${proc.display_name} exited.`);
      continue;
    }

    // Track wait streak across other processes
    for (const other of processes) {
      if (other.id === proc.id) {
        if (instr.op !== 'WAIT' && instr.op !== 'LOCK') {
          other.wait_streak = 0;
        }
      } else if (other.state === 'READY' || other.state === 'BLOCKED') {
        other.wait_streak += 1;
        if (other.wait_streak > other.max_wait_streak) {
          other.max_wait_streak = other.wait_streak;
        }
      }
    }

    proc.state = 'RUNNING';
    proc.current_instruction_id = instr.id;
    proc.current_op = instr.op;
    proc.current_line = instr.line ?? null;

    let advancePc = true;

    switch (instr.op) {
      case 'THINK': {
        proc.activity = 'THINKING';
        proc.state = 'READY';
        pushEvent(
          step,
          proc.id,
          'THINK',
          null,
          'READY',
          instr,
          instr.label || `${proc.display_name} is thinking.`
        );
        break;
      }

      case 'WAIT': {
        const sem = semMap.get(instr.target || '');
        if (!sem) {
          proc.state = 'EXITED';
          break;
        }
        if (sem.value > 0) {
          sem.value -= 1;
          proc.held_resources.push(sem.id);
          proc.blocked_on = null;
          proc.state = 'READY';

          if (Object.prototype.hasOwnProperty.call(forkOwners, sem.id)) {
            forkOwners[sem.id] = proc.id;
          }
          if (proc.role === 'philosopher') {
            proc.activity = 'HUNGRY';
          }
          if (ir.problem === 'sleeping_barber' && proc.role === 'customer' && /barber/i.test(sem.id)) {
            barberChairOccupant = proc.id;
            const qIdx = waitingRoomQueue.indexOf(proc.id);
            if (qIdx >= 0) waitingRoomQueue.splice(qIdx, 1);
            proc.activity = 'CUTTING';
          }
          if (ir.problem === 'sleeping_barber' && proc.role === 'barber' && /customer/i.test(sem.id)) {
            proc.activity = 'CUTTING';
          }
          pushEvent(
            step,
            proc.id,
            'WAIT_ACQUIRED',
            sem.id,
            'READY',
            instr,
            `${proc.display_name} acquired ${sem.id} (value → ${sem.value}).`
          );
        } else {
          // Block on semaphore FIFO wait queue
          sem.wait_queue.push(proc.id);
          proc.state = 'BLOCKED';
          proc.blocked_on = sem.id;
          advancePc = false; // Will retry/resume after wake-up (actually wake-up advances pc since resource is transferred)

          if (proc.role === 'philosopher') proc.activity = 'HUNGRY';
          if (ir.problem === 'sleeping_barber' && proc.role === 'barber' && /customer/i.test(sem.id)) {
            proc.activity = 'SLEEPING';
          }
          if (ir.problem === 'sleeping_barber' && proc.role === 'customer' && /barber/i.test(sem.id)) {
            if (!waitingRoomQueue.includes(proc.id)) waitingRoomQueue.push(proc.id);
            proc.activity = 'WAITING_CHAIR';
          }

          pushEvent(
            step,
            proc.id,
            'WAIT_BLOCKED',
            sem.id,
            'BLOCKED',
            instr,
            `${proc.display_name} blocked on ${sem.id} (queue length ${sem.wait_queue.length}).`
          );
        }
        break;
      }

      case 'SIGNAL': {
        const sem = semMap.get(instr.target || '');
        if (!sem) {
          proc.state = 'READY';
          break;
        }
        // Release resource ownership record if held
        const heldIdx = proc.held_resources.indexOf(sem.id);
        if (heldIdx >= 0) proc.held_resources.splice(heldIdx, 1);
        if (forkOwners[sem.id] === proc.id) forkOwners[sem.id] = null;

        if (ir.problem === 'dining_philosophers' && proc.role === 'philosopher' && proc.activity === 'EATING') {
          proc.activity = proc.held_resources.some((r) => /fork/i.test(r)) ? 'HUNGRY' : 'THINKING';
        }

        if (ir.problem === 'sleeping_barber' && proc.role === 'barber' && /barber/i.test(sem.id)) {
          proc.activity = 'CUTTING';
        }
        if (ir.problem === 'sleeping_barber' && proc.role === 'customer' && /customer/i.test(sem.id)) {
          if (!waitingRoomQueue.includes(proc.id) && barberChairOccupant !== proc.id) {
            waitingRoomQueue.push(proc.id);
          }
          proc.activity = 'WAITING_CHAIR';
        }
        if (ir.problem === 'readers_writers' && activeReaders.has(proc.id) && /wrt|rw|write/i.test(sem.id)) {
          activeReaders.delete(proc.id);
          proc.activity = 'IDLE';
        }
        if (ir.problem === 'readers_writers' && activeWriter === proc.id && /wrt|rw|write/i.test(sem.id)) {
          activeWriter = null;
          proc.activity = 'IDLE';
        }

        if (sem.wait_queue.length > 0) {
          const wokenId = sem.wait_queue.shift()!;
          const woken = procMap.get(wokenId);
          if (woken) {
            woken.state = 'READY';
            woken.blocked_on = null;
            woken.held_resources.push(sem.id);
            woken.pc += 1; // Transfer ownership and advance past blocking WAIT
            const nextIns = procDefMap.get(woken.id)?.instructions[woken.pc];
            woken.current_instruction_id = nextIns?.id ?? null;
            woken.current_op = nextIns?.op ?? null;
            woken.current_line = nextIns?.line ?? null;

            if (Object.prototype.hasOwnProperty.call(forkOwners, sem.id)) {
              forkOwners[sem.id] = woken.id;
            }
            if (ir.problem === 'sleeping_barber' && woken.role === 'customer' && /barber/i.test(sem.id)) {
              barberChairOccupant = woken.id;
              const qIdx = waitingRoomQueue.indexOf(woken.id);
              if (qIdx >= 0) waitingRoomQueue.splice(qIdx, 1);
              woken.activity = 'CUTTING';
            }
            if (ir.problem === 'sleeping_barber' && woken.role === 'barber' && /customer/i.test(sem.id)) {
              woken.activity = 'CUTTING';
            }

            proc.state = 'READY';
            pushEvent(
              step,
              proc.id,
              'SIGNAL_WOKE',
              sem.id,
              'READY',
              instr,
              `${proc.display_name} signaled ${sem.id} and woke ${woken.display_name}.`
            );
          }
        } else {
          const maxVal = maxSemValues.get(sem.id);
          if (sem.kind === 'bounded_semaphore' && maxVal !== null && maxVal !== undefined && sem.value >= maxVal) {
            const v: InvariantViolation = {
              step,
              code: 'BOUNDED_OVERFLOW',
              severity: 'critical',
              message: `Bounded semaphore "${sem.id}" released beyond max value (${maxVal}).`,
              involved_processes: [proc.id],
              resource_id: sem.id,
            };
            violations.push(v);
            pushEvent(step, proc.id, 'VIOLATION', sem.id, 'READY', instr, v.message);
          } else {
            sem.value += 1;
          }
          proc.state = 'READY';
          pushEvent(
            step,
            proc.id,
            'SIGNAL_INCREMENT',
            sem.id,
            'READY',
            instr,
            `${proc.display_name} signaled ${sem.id} (value → ${sem.value}).`
          );
        }
        break;
      }

      case 'LOCK': {
        const mutex = semMap.get(instr.target || '');
        if (!mutex) {
          proc.state = 'READY';
          break;
        }
        if (mutex.value > 0) {
          mutex.value = 0;
          mutex.holder = proc.id;
          proc.held_resources.push(mutex.id);
          proc.state = 'READY';
          pushEvent(
            step,
            proc.id,
            'LOCK_ACQUIRED',
            mutex.id,
            'READY',
            instr,
            `${proc.display_name} locked ${mutex.id}.`
          );
        } else {
          mutex.wait_queue.push(proc.id);
          proc.state = 'BLOCKED';
          proc.blocked_on = mutex.id;
          advancePc = false;
          pushEvent(
            step,
            proc.id,
            'LOCK_BLOCKED',
            mutex.id,
            'BLOCKED',
            instr,
            `${proc.display_name} blocked on mutex ${mutex.id}.`
          );
        }
        break;
      }

      case 'UNLOCK': {
        const mutex = semMap.get(instr.target || '');
        if (!mutex) {
          proc.state = 'READY';
          break;
        }
        if (mutex.holder && mutex.holder !== proc.id) {
          const v: InvariantViolation = {
            step,
            code: 'INVALID_UNLOCK',
            severity: 'critical',
            message: `${proc.display_name} attempted to unlock mutex "${mutex.id}" owned by ${mutex.holder}.`,
            involved_processes: [proc.id, mutex.holder],
            resource_id: mutex.id,
          };
          violations.push(v);
          pushEvent(step, proc.id, 'VIOLATION', mutex.id, 'READY', instr, v.message);
        }
        const heldIdx = proc.held_resources.indexOf(mutex.id);
        if (heldIdx >= 0) proc.held_resources.splice(heldIdx, 1);

        if (mutex.wait_queue.length > 0) {
          const wokenId = mutex.wait_queue.shift()!;
          const woken = procMap.get(wokenId);
          if (woken) {
            woken.state = 'READY';
            woken.blocked_on = null;
            woken.held_resources.push(mutex.id);
            mutex.holder = woken.id;
            woken.pc += 1;
            const nextIns = procDefMap.get(woken.id)?.instructions[woken.pc];
            woken.current_instruction_id = nextIns?.id ?? null;
            woken.current_op = nextIns?.op ?? null;
            woken.current_line = nextIns?.line ?? null;
            pushEvent(
              step,
              proc.id,
              'UNLOCK_RELEASED',
              mutex.id,
              'READY',
              instr,
              `${proc.display_name} unlocked ${mutex.id} → woke ${woken.display_name}.`
            );
          }
        } else {
          mutex.value = 1;
          mutex.holder = null;
          pushEvent(
            step,
            proc.id,
            'UNLOCK_RELEASED',
            mutex.id,
            'READY',
            instr,
            `${proc.display_name} unlocked ${mutex.id}.`
          );
        }
        proc.state = 'READY';
        break;
      }

      case 'EAT': {
        proc.activity = 'EATING';
        proc.meals_or_ops += 1;
        proc.iterations_done += 1;
        proc.state = 'READY';
        if (ir.problem === 'sleeping_barber' && proc.role === 'barber') {
          proc.activity = 'CUTTING';
          if (barberChairOccupant) {
            const cust = procMap.get(barberChairOccupant);
            if (cust) {
              cust.activity = 'SERVED';
              cust.meals_or_ops += 1;
            }
          }
        }
        pushEvent(
          step,
          proc.id,
          'EAT_START',
          instr.target ?? null,
          'READY',
          instr,
          instr.label || `${proc.display_name} is eating (meal #${proc.meals_or_ops}).`
        );
        break;
      }

      case 'READ': {
        proc.activity = 'READING';
        activeReaders.add(proc.id);
        proc.meals_or_ops += 1;
        proc.iterations_done += 1;
        proc.state = 'READY';
        pushEvent(
          step,
          proc.id,
          'READ_START',
          instr.target ?? 'archive',
          'READY',
          instr,
          instr.label || `${proc.display_name} reads the archive (count: ${activeReaders.size}).`
        );
        break;
      }

      case 'WRITE': {
        proc.activity = 'WRITING';
        activeWriter = proc.id;
        proc.meals_or_ops += 1;
        proc.iterations_done += 1;
        proc.state = 'READY';
        pushEvent(
          step,
          proc.id,
          'WRITE_START',
          instr.target ?? 'archive',
          'READY',
          instr,
          instr.label || `${proc.display_name} writes exclusively to the archive.`
        );
        break;
      }

      case 'ASSIGN': {
        const varId = instr.target || '';
        const newVal = safeEvalArithmetic(instr.value, sharedVars);
        sharedVars[varId] = newVal;
        proc.state = 'READY';
        pushEvent(
          step,
          proc.id,
          'ASSIGN',
          varId,
          'READY',
          instr,
          `${proc.display_name} set ${varId} = ${newVal}.`
        );
        break;
      }

      case 'BRANCH': {
        const cond = safeEvalCondition(instr.value, sharedVars, proc, maxIterations);
        const dest = cond ? instr.jump_target : instr.else_target;
        const nextIdx = dest ? indexMap.get(dest) : undefined;
        proc.pc = nextIdx !== undefined ? nextIdx : proc.pc + 1;
        advancePc = false;
        proc.state = 'READY';
        pushEvent(
          step,
          proc.id,
          'BRANCH_TAKEN',
          null,
          'READY',
          instr,
          `${proc.display_name} checked (${String(instr.value)}) → ${cond ? 'true' : 'false'}.`
        );
        break;
      }

      case 'JUMP': {
        const nextIdx = instr.jump_target ? indexMap.get(instr.jump_target) : undefined;
        proc.pc = nextIdx !== undefined ? nextIdx : proc.pc + 1;
        advancePc = false;
        proc.state = 'READY';
        pushEvent(
          step,
          proc.id,
          'JUMP',
          null,
          'READY',
          instr,
          `${proc.display_name} jumped to ${instr.jump_target}.`
        );
        break;
      }

      case 'SPAWN': {
        proc.state = 'READY';
        pushEvent(
          step,
          proc.id,
          'STEP_START',
          instr.target ?? null,
          'READY',
          instr,
          `${proc.display_name} spawned ${instr.target ?? 'worker'}.`
        );
        break;
      }

      case 'EXIT': {
        proc.state = 'EXITED';
        advancePc = false;
        if (ir.problem === 'sleeping_barber' && proc.role === 'customer') {
          if (barberChairOccupant === proc.id) barberChairOccupant = null;
          const qIdx = waitingRoomQueue.indexOf(proc.id);
          if (qIdx >= 0) waitingRoomQueue.splice(qIdx, 1);
          proc.activity = instr.label?.toLowerCase().includes('full')
            ? 'LEFT_FULL'
            : proc.meals_or_ops > 0
              ? 'SERVED'
              : 'LEFT_FULL';
        } else if (ir.problem === 'readers_writers') {
          activeReaders.delete(proc.id);
          if (activeWriter === proc.id) activeWriter = null;
          proc.activity = 'IDLE';
        } else {
          proc.activity = 'IDLE';
        }
        pushEvent(
          step,
          proc.id,
          'PROCESS_EXITED',
          null,
          'EXITED',
          instr,
          instr.label || `${proc.display_name} exited.`
        );
        break;
      }
    }

    if (advancePc) {
      proc.pc += 1;
      const nextInstr = procDef.instructions[proc.pc];
      proc.current_instruction_id = nextInstr?.id ?? null;
      proc.current_op = nextInstr?.op ?? null;
      proc.current_line = nextInstr?.line ?? null;
      if (proc.role === 'philosopher' && instr.op === 'EAT') {
        // Stay visually eating until releasing forks or next think
      } else if (ir.problem === 'readers_writers' && proc.role === 'reader' && instr.op === 'READ') {
        // Release reading visual status when leaving CS on next step
      } else if (ir.problem === 'readers_writers' && proc.role === 'writer' && instr.op === 'WRITE') {
        // Release writing visual status when unlocking
      }
    }

    // Clear reader/writer active state once they move past READ/WRITE critical section to release
    if (
      ir.problem === 'readers_writers' &&
      proc.role === 'reader' &&
      activeReaders.has(proc.id) &&
      (instr.op === 'LOCK' || instr.op === 'ASSIGN')
    ) {
      activeReaders.delete(proc.id);
      proc.activity = 'IDLE';
    }

    // Check invariants after each instruction step
    checkInvariants(step);
  }

  const totalOps = processes.reduce((acc, p) => acc + p.meals_or_ops, 0);
  const workerOps = processes
    .filter((p) => p.role !== 'barber')
    .map((p) => p.meals_or_ops);
  const maxOps = workerOps.length ? Math.max(...workerOps) : 0;
  const minOps = workerOps.length ? Math.min(...workerOps) : 0;
  const maxWaitStreak = Math.max(0, ...processes.map((p) => p.max_wait_streak));

  const finalSnapshot = cloneSnapshot(
    finalStep,
    processes,
    semaphores,
    sharedVars,
    waitingRoomQueue,
    barberChairOccupant,
    Array.from(activeReaders),
    activeWriter,
    forkOwners,
    violations,
    deadlocked,
    completedNormally
  );

  return {
    problem: ir.problem,
    seed,
    scheduler_mode: schedulerMode,
    total_steps: finalStep,
    events,
    final_snapshot: finalSnapshot,
    deadlocked,
    completed_normally: completedNormally,
    hit_step_limit: !deadlocked && !completedNormally && finalStep >= maxSteps,
    violations,
    total_meals_or_ops: totalOps,
    fairness_spread: maxOps - minOps,
    max_wait_streak: maxWaitStreak,
    truncated_events: truncatedEvents,
  };
}
