/**
 * Canonical Execution IR & Simulation Event contracts for Semaphore Quest.
 * Mirrors the language-independent schema specified in the implementation plan.
 */

export const IR_VERSION = '1.0.0';
export const SCHEMA_VERSION = '1.0.0';
export const PROMPT_VERSION = 'sq-gemini-ir-v1';

export type ProblemId = 'dining_philosophers' | 'sleeping_barber' | 'readers_writers';

export type SourceLanguage = 'python' | 'c' | 'ir';

export type AnalysisStatus =
  | 'ANALYSIS_COMPLETED'
  | 'UNSUPPORTED_CODE'
  | 'AMBIGUOUS_CONTROL_FLOW'
  | 'MISSING_SYNCHRONIZATION_DETAILS'
  | 'IR_SCHEMA_INVALID'
  | 'IR_SEMANTIC_INVALID'
  | 'AI_PROVIDER_ERROR';

export type IROpcode =
  | 'WAIT'
  | 'SIGNAL'
  | 'LOCK'
  | 'UNLOCK'
  | 'THINK'
  | 'EAT'
  | 'READ'
  | 'WRITE'
  | 'ASSIGN'
  | 'BRANCH'
  | 'JUMP'
  | 'SPAWN'
  | 'EXIT';

export const SUPPORTED_OPCODES: ReadonlySet<string> = new Set<IROpcode>([
  'WAIT',
  'SIGNAL',
  'LOCK',
  'UNLOCK',
  'THINK',
  'EAT',
  'READ',
  'WRITE',
  'ASSIGN',
  'BRANCH',
  'JUMP',
  'SPAWN',
  'EXIT',
]);

export interface IRDiagnostic {
  code: string;
  message: string;
  line: number | null;
  blocking: boolean;
  suggestion?: string;
}

export interface SemaphoreDeclaration {
  id: string;
  initial_value: number;
  kind: 'semaphore' | 'bounded_semaphore' | 'mutex';
  max_value?: number | null;
  description?: string;
  line?: number | null;
}

export interface SharedVarDeclaration {
  id: string;
  initial_value: number;
  description?: string;
}

export interface IRInstruction {
  id: string;
  op: IROpcode;
  /** Target semaphore/mutex/resource id or variable name */
  target?: string;
  /** Numeric literal, variable expression (e.g., "read_count + 1"), or branch condition (e.g., "waiting < 3") */
  value?: string | number | null;
  /** Target instruction id for JUMP, or true-branch target for BRANCH */
  jump_target?: string | null;
  /** False-branch target for BRANCH */
  else_target?: string | null;
  /** Source line number for editor highlighting */
  line?: number | null;
  /** Short human-readable label */
  label?: string;
}

export interface ProcessDefinition {
  id: string;
  role: 'philosopher' | 'barber' | 'customer' | 'reader' | 'writer' | 'worker';
  display_name: string;
  entry_point: string;
  instructions: IRInstruction[];
  metadata?: {
    seat_index?: number;
    left_fork?: string;
    right_fork?: string;
    arrival_step?: number;
  };
}

export interface ProblemConfig {
  philosopher_count?: number;
  chair_count?: number;
  customer_count?: number;
  reader_count?: number;
  writer_count?: number;
  max_iterations?: number;
  strategy_note?: string;
}

export interface ExecutionIR {
  ir_version: string;
  problem: ProblemId;
  source_language: SourceLanguage;
  config: ProblemConfig;
  semaphores: SemaphoreDeclaration[];
  shared_vars: SharedVarDeclaration[];
  processes: ProcessDefinition[];
  diagnostics: IRDiagnostic[];
}

export type ProcessState = 'NEW' | 'READY' | 'RUNNING' | 'BLOCKED' | 'EXITED';

export interface SemaphoreRuntimeState {
  id: string;
  value: number;
  initial_value: number;
  kind: 'semaphore' | 'bounded_semaphore' | 'mutex';
  wait_queue: string[];
  holder?: string | null;
}

export interface ProcessRuntimeState {
  id: string;
  role: ProcessDefinition['role'];
  display_name: string;
  state: ProcessState;
  pc: number;
  current_instruction_id: string | null;
  current_op: IROpcode | null;
  current_line: number | null;
  blocked_on: string | null;
  held_resources: string[];
  /** High-level activity for pixel-art animation */
  activity:
    | 'IDLE'
    | 'THINKING'
    | 'HUNGRY'
    | 'EATING'
    | 'SLEEPING'
    | 'CUTTING'
    | 'WAITING_CHAIR'
    | 'SERVED'
    | 'LEFT_FULL'
    | 'READING'
    | 'WRITING'
    | 'DEADLOCKED';
  meals_or_ops: number;
  iterations_done: number;
  wait_streak: number;
  max_wait_streak: number;
}

export interface InvariantViolation {
  step: number;
  code: 'MUTUAL_EXCLUSION' | 'CAPACITY_OVERFLOW' | 'DEADLOCK' | 'INVALID_UNLOCK' | 'BOUNDED_OVERFLOW' | 'STARVATION_RISK';
  severity: 'critical' | 'warning';
  message: string;
  involved_processes: string[];
  resource_id?: string;
}

export type SimulationEventType =
  | 'STEP_START'
  | 'WAIT_ACQUIRED'
  | 'WAIT_BLOCKED'
  | 'SIGNAL_INCREMENT'
  | 'SIGNAL_WOKE'
  | 'LOCK_ACQUIRED'
  | 'LOCK_BLOCKED'
  | 'UNLOCK_RELEASED'
  | 'THINK'
  | 'EAT_START'
  | 'READ_START'
  | 'WRITE_START'
  | 'ASSIGN'
  | 'BRANCH_TAKEN'
  | 'JUMP'
  | 'PROCESS_EXITED'
  | 'VIOLATION'
  | 'DEADLOCK'
  | 'COMPLETE';

export interface SimulationSnapshot {
  step: number;
  processes: ProcessRuntimeState[];
  semaphores: SemaphoreRuntimeState[];
  shared_vars: Record<string, number>;
  waiting_room_queue: string[];
  barber_chair_occupant: string | null;
  active_readers: string[];
  active_writer: string | null;
  fork_owners: Record<string, string | null>;
  violations: InvariantViolation[];
  deadlocked: boolean;
  completed: boolean;
}

export interface SimulationEvent {
  step: number;
  process_id: string | null;
  event_type: SimulationEventType;
  target_resource: string | null;
  resulting_state: ProcessState | null;
  instruction_id: string | null;
  opcode: IROpcode | null;
  source_line: number | null;
  summary: string;
  snapshot: SimulationSnapshot;
}

export type SchedulerMode = 'round_robin' | 'stress_deadlock' | 'seeded_random';

export interface SimulationResult {
  problem: ProblemId;
  seed: number;
  scheduler_mode: SchedulerMode;
  total_steps: number;
  events: SimulationEvent[];
  final_snapshot: SimulationSnapshot;
  deadlocked: boolean;
  completed_normally: boolean;
  hit_step_limit: boolean;
  violations: InvariantViolation[];
  total_meals_or_ops: number;
  fairness_spread: number;
  max_wait_streak: number;
  truncated_events: boolean;
}

export interface RubricCriterion {
  id:
    | 'sync_correctness'
    | 'resource_safety'
    | 'deadlock_prevention'
    | 'progress_fairness'
    | 'semaphore_usage'
    | 'code_structure';
  label: string;
  weight: number;
  score: number;
  max_score: number;
  evidence: string;
}

export type LetterGrade = 'A+' | 'A' | 'A-' | 'B+' | 'B' | 'B-' | 'C+' | 'C' | 'C-' | 'D' | 'F' | '—';

export interface TestCaseOutcome {
  name: string;
  scheduler_mode: SchedulerMode;
  seed: number;
  passed: boolean;
  deadlocked: boolean;
  violation_count: number;
  total_steps: number;
  total_ops: number;
  note: string;
}

export interface GradeReport {
  status: 'GRADED' | 'UNGRADED';
  problem: ProblemId;
  numeric_score: number | null;
  raw_weighted_score: number | null;
  letter_grade: LetterGrade;
  caps_applied: string[];
  criteria: RubricCriterion[];
  test_outcomes: TestCaseOutcome[];
  caveat: string;
  summary: string;
}

export interface AnalysisResponse {
  analysis_status: AnalysisStatus;
  detected_language?: 'python' | 'c';
  model: string;
  prompt_version: string;
  schema_version: string;
  ir: ExecutionIR | null;
  diagnostics: IRDiagnostic[];
  strategy_summary: string;
  static_notes: string[];
}

export interface SubmissionRecord {
  id: string;
  timestamp: string;
  problem: ProblemId;
  language: SourceLanguage;
  preset_label: string;
  letter_grade: LetterGrade;
  numeric_score: number | null;
  deadlocked: boolean;
  source_code: string;
  analysis_status: AnalysisStatus | 'PRESET_IR';
}

export interface ProblemMeta {
  id: ProblemId;
  title: string;
  shortTitle: string;
  tagline: string;
  goal: string;
  invariants: string[];
}

export const PROBLEMS: ProblemMeta[] = [
  {
    id: 'dining_philosophers',
    title: 'Dining Philosophers',
    shortTitle: 'Philosophers',
    tagline: '5 philosophers · 5 binary fork semaphores',
    goal: 'Coordinate five philosophers around a table so every philosopher eats without grabbing a shared fork concurrently or causing circular deadlock.',
    invariants: [
      'No two adjacent philosophers hold the same fork or eat simultaneously.',
      'Acquiring all left forks before right forks exposes circular-wait deadlock.',
      'Asymmetric ordering or a room limit semaphore breaks the deadlock cycle.',
    ],
  },
  {
    id: 'sleeping_barber',
    title: 'Sleeping Barber',
    shortTitle: 'Barber',
    tagline: '1 barber · N waiting chairs · arriving customers',
    goal: 'Wake the sleeping barber when a customer arrives, seat waiting customers up to chair capacity, and send overflow customers away cleanly.',
    invariants: [
      'Waiting queue never exceeds configured chair capacity.',
      'Shared waiting counter is protected by mutual exclusion.',
      'Barber sleeps when no customers wait and cuts one customer at a time.',
    ],
  },
  {
    id: 'readers_writers',
    title: 'Readers-Writers',
    shortTitle: 'Readers-Writers',
    tagline: 'Concurrent readers · exclusive writers',
    goal: 'Allow multiple reader threads to inspect the archive ledger concurrently while ensuring writers hold strictly exclusive access.',
    invariants: [
      'No writer executes while any reader or another writer is inside the archive.',
      'Reader count updates are protected by a mutex semaphore.',
      'Multiple readers may read simultaneously when no writer holds the resource.',
    ],
  },
];
