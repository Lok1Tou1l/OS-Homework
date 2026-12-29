import {
  ExecutionIR,
  GradeReport,
  LetterGrade,
  ProblemId,
  RubricCriterion,
  SchedulerMode,
  TestCaseOutcome,
} from './ir.ts';
import { simulateIR } from './simulator.ts';

function scoreToLetter(score: number): LetterGrade {
  if (score >= 97) return 'A+';
  if (score >= 93) return 'A';
  if (score >= 90) return 'A-';
  if (score >= 87) return 'B+';
  if (score >= 83) return 'B';
  if (score >= 80) return 'B-';
  if (score >= 77) return 'C+';
  if (score >= 73) return 'C';
  if (score >= 70) return 'C-';
  if (score >= 60) return 'D';
  return 'F';
}

const TEST_SUITE: Array<{ name: string; scheduler_mode: SchedulerMode; seed: number }> = [
  { name: 'Round-robin baseline', scheduler_mode: 'round_robin', seed: 42 },
  { name: 'Deadlock stress interleaving', scheduler_mode: 'stress_deadlock', seed: 101 },
  { name: 'Seeded random schedule #1', scheduler_mode: 'seeded_random', seed: 777 },
  { name: 'Seeded random schedule #2', scheduler_mode: 'seeded_random', seed: 2026 },
];

export function createUngradedReport(problem: ProblemId, reason: string): GradeReport {
  return {
    status: 'UNGRADED',
    problem,
    numeric_score: null,
    raw_weighted_score: null,
    letter_grade: '—',
    caps_applied: [],
    criteria: [],
    test_outcomes: [],
    caveat: 'Analysis failure is never graded as F. Resolve the reported diagnostics and re-analyze.',
    summary: reason,
  };
}

/**
 * Deterministic rubric grader implementing the exact weights and bands from the implementation plan:
 * - Synchronization correctness: 30%
 * - Resource safety / mutual exclusion: 20%
 * - Deadlock prevention: 20%
 * - Progress and fairness: 15%
 * - Semaphore usage: 10%
 * - Code structure: 5%
 */
export function gradeIR(ir: ExecutionIR, sourceCode?: string): GradeReport {
  const results = TEST_SUITE.map((tc) => {
    const sim = simulateIR(ir, {
      seed: tc.seed,
      schedulerMode: tc.scheduler_mode,
      maxSteps: 160,
      maxEvents: 120,
    });
    const criticalSafetyViolations = sim.violations.filter(
      (v) => v.code !== 'DEADLOCK' && v.severity === 'critical'
    );
    const passed =
      !sim.deadlocked &&
      criticalSafetyViolations.length === 0 &&
      (sim.completed_normally || sim.total_meals_or_ops >= 2);
    const note = sim.deadlocked
      ? `Deadlock at step ${sim.total_steps}`
      : criticalSafetyViolations.length > 0
        ? criticalSafetyViolations[0].message
        : sim.completed_normally
          ? `Completed cleanly in ${sim.total_steps} steps (${sim.total_meals_or_ops} ops)`
          : `Reached step limit (${sim.total_meals_or_ops} ops)`;
    return {
      tc,
      sim,
      criticalSafetyViolations,
      outcome: {
        name: tc.name,
        scheduler_mode: tc.scheduler_mode,
        seed: tc.seed,
        passed,
        deadlocked: sim.deadlocked,
        violation_count: sim.violations.length,
        total_steps: sim.total_steps,
        total_ops: sim.total_meals_or_ops,
        note: note.replace('undefined', '0'),
      } as TestCaseOutcome,
    };
  });

  const anyDeadlock = results.some((r) => r.sim.deadlocked);
  const deadlockCount = results.filter((r) => r.sim.deadlocked).length;
  const anySafetyViolation = results.some((r) => r.criticalSafetyViolations.length > 0);
  const totalSafetyViolations = results.reduce((sum, r) => sum + r.criticalSafetyViolations.length, 0);
  const passedCount = results.filter((r) => r.outcome.passed).length;

  // 1. Synchronization correctness (30%)
  const syncRatio = passedCount / TEST_SUITE.length;
  const syncScore = Math.round(
    anySafetyViolation ? Math.min(30 * syncRatio, 12) : 30 * syncRatio
  );

  // 2. Resource safety / mutual exclusion (20%)
  const safetyScore = anySafetyViolation
    ? Math.max(0, 20 - Math.min(20, totalSafetyViolations * 10))
    : 20;

  // 3. Deadlock prevention (20%)
  const deadlockScore = anyDeadlock
    ? Math.max(0, Math.round(20 * (1 - deadlockCount / TEST_SUITE.length) * 0.4))
    : 20;

  // 4. Progress and fairness (15%)
  const avgOps = results.reduce((s, r) => s + r.sim.total_meals_or_ops, 0) / results.length;
  const avgSpread = results.reduce((s, r) => s + r.sim.fairness_spread, 0) / results.length;
  let fairnessScore = 15;
  if (avgOps < 1) {
    fairnessScore = 0;
  } else {
    if (anyDeadlock) fairnessScore -= 8;
    if (avgSpread > 2) fairnessScore -= 4;
    else if (avgSpread > 1) fairnessScore -= 2;
    if (results.some((r) => r.sim.hit_step_limit)) fairnessScore -= 3;
    fairnessScore = Math.max(0, fairnessScore);
  }

  // 5. Semaphore usage (10%)
  const totalWait = ir.processes.reduce(
    (s, p) => s + p.instructions.filter((i) => i.op === 'WAIT' || i.op === 'LOCK').length,
    0
  );
  const totalSignal = ir.processes.reduce(
    (s, p) => s + p.instructions.filter((i) => i.op === 'SIGNAL' || i.op === 'UNLOCK').length,
    0
  );
  let semUsageScore = 10;
  if (ir.semaphores.length === 0) semUsageScore = 0;
  else if (totalWait === 0 || totalSignal === 0) semUsageScore = 3;
  else if (Math.abs(totalWait - totalSignal) > Math.max(2, ir.processes.length)) semUsageScore -= 3;

  // 6. Code structure (5%)
  let structureScore = 5;
  const hasLineRefs = ir.processes.some((p) => p.instructions.some((i) => typeof i.line === 'number'));
  if (!hasLineRefs) structureScore -= 1;
  if (sourceCode && sourceCode.trim().split(/\r?\n/).length < 6) structureScore -= 1;
  if (ir.diagnostics.some((d) => !d.blocking)) structureScore -= 1;
  structureScore = Math.max(1, structureScore);

  const criteria: RubricCriterion[] = [
    {
      id: 'sync_correctness',
      label: 'Synchronization correctness',
      weight: 30,
      score: syncScore,
      max_score: 30,
      evidence: `${passedCount} of ${TEST_SUITE.length} deterministic test schedules passed.`,
    },
    {
      id: 'resource_safety',
      label: 'Resource safety / mutual exclusion',
      weight: 20,
      score: safetyScore,
      max_score: 20,
      evidence: anySafetyViolation
        ? `${totalSafetyViolations} safety or mutual-exclusion violation(s) observed.`
        : 'Zero mutual-exclusion, ownership, or capacity violations observed.',
    },
    {
      id: 'deadlock_prevention',
      label: 'Deadlock prevention',
      weight: 20,
      score: deadlockScore,
      max_score: 20,
      evidence: anyDeadlock
        ? `Deadlock observed in ${deadlockCount} of ${TEST_SUITE.length} schedule(s).`
        : 'No deadlocks observed across the 4 finite test schedules.',
    },
    {
      id: 'progress_fairness',
      label: 'Progress and fairness',
      weight: 15,
      score: fairnessScore,
      max_score: 15,
      evidence: `Average completed operations: ${avgOps.toFixed(1)}, fairness spread: ${avgSpread.toFixed(1)}.`,
    },
    {
      id: 'semaphore_usage',
      label: 'Semaphore usage',
      weight: 10,
      score: semUsageScore,
      max_score: 10,
      evidence: `${ir.semaphores.length} declared primitive(s), ${totalWait} wait/lock and ${totalSignal} signal/unlock instruction(s).`,
    },
    {
      id: 'code_structure',
      label: 'Code structure',
      weight: 5,
      score: structureScore,
      max_score: 5,
      evidence: hasLineRefs
        ? 'Clear process entry points and source-line references preserved.'
        : 'Valid IR structure without complete source-line mappings.',
    },
  ];

  const rawScore = criteria.reduce((sum, c) => sum + c.score, 0);
  let finalScore = rawScore;
  const capsApplied: string[] = [];

  if (anyDeadlock && finalScore > 58) {
    finalScore = 58;
    capsApplied.push('Critical-failure cap applied (≤ 58 / F): deadlock observed in stress or baseline schedule.');
  }
  if (anySafetyViolation && finalScore > 55) {
    finalScore = 55;
    capsApplied.push('Critical-failure cap applied (≤ 55 / F): mutual-exclusion or capacity violation observed.');
  }

  const letter = scoreToLetter(finalScore);
  const summary =
    capsApplied.length > 0
      ? `Observed critical synchronization failure. ${capsApplied[0]}`
      : `Passed ${passedCount}/${TEST_SUITE.length} deterministic schedules with zero observed deadlocks or safety violations.`;

  return {
    status: 'GRADED',
    problem: ir.problem,
    numeric_score: finalScore,
    raw_weighted_score: rawScore,
    letter_grade: letter,
    caps_applied: capsApplied,
    criteria,
    test_outcomes: results.map((r) => r.outcome),
    caveat:
      'Finite simulations demonstrate observed failures across tested seeds and interleavings. Passing tests do not constitute a formal proof that deadlock or starvation is impossible under all schedules.',
    summary,
  };
}
