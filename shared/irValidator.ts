import {
  ExecutionIR,
  IRDiagnostic,
  ProblemId,
  SUPPORTED_OPCODES,
} from './ir.ts';

export interface IRValidationResult {
  valid: boolean;
  status: 'IR_VALID' | 'IR_SCHEMA_INVALID' | 'IR_SEMANTIC_INVALID';
  diagnostics: IRDiagnostic[];
}

const VALID_PROBLEMS = new Set<ProblemId>([
  'dining_philosophers',
  'sleeping_barber',
  'readers_writers',
]);

const VALID_LANGUAGES = new Set(['python', 'c', 'ir']);
const VALID_SEM_KINDS = new Set(['semaphore', 'bounded_semaphore', 'mutex']);
const VALID_ROLES = new Set(['philosopher', 'barber', 'customer', 'reader', 'writer', 'worker']);

/**
 * Validates both schema shape and semantic consistency of any Execution IR object.
 * Neither preset IR nor Gemini-generated IR may bypass this gate.
 */
export function validateIR(candidate: unknown): IRValidationResult {
  const diagnostics: IRDiagnostic[] = [];

  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return {
      valid: false,
      status: 'IR_SCHEMA_INVALID',
      diagnostics: [
        {
          code: 'IR_NOT_OBJECT',
          message: 'Execution IR must be a JSON object.',
          line: null,
          blocking: true,
        },
      ],
    };
  }

  const ir = candidate as Record<string, unknown>;

  // Required top-level schema fields
  if (typeof ir.ir_version !== 'string' || ir.ir_version.trim() === '') {
    diagnostics.push({
      code: 'IR_MISSING_VERSION',
      message: 'Missing or invalid ir_version string.',
      line: null,
      blocking: true,
    });
  }
  if (typeof ir.problem !== 'string' || !VALID_PROBLEMS.has(ir.problem as ProblemId)) {
    diagnostics.push({
      code: 'IR_INVALID_PROBLEM',
      message: `Invalid problem identifier: ${String(ir.problem)}.`,
      line: null,
      blocking: true,
    });
  }
  if (typeof ir.source_language !== 'string' || !VALID_LANGUAGES.has(ir.source_language)) {
    diagnostics.push({
      code: 'IR_INVALID_LANGUAGE',
      message: `Unsupported source_language: ${String(ir.source_language)}.`,
      line: null,
      blocking: true,
    });
  }
  if (!Array.isArray(ir.semaphores)) {
    diagnostics.push({
      code: 'IR_MISSING_SEMAPHORES',
      message: 'semaphores must be an array.',
      line: null,
      blocking: true,
    });
  }
  if (!Array.isArray(ir.processes) || ir.processes.length === 0) {
    diagnostics.push({
      code: 'IR_MISSING_PROCESSES',
      message: 'processes must be a non-empty array.',
      line: null,
      blocking: true,
    });
  }

  if (diagnostics.length > 0) {
    return { valid: false, status: 'IR_SCHEMA_INVALID', diagnostics };
  }

  const typed = ir as unknown as ExecutionIR;
  const semanticDiagnostics: IRDiagnostic[] = [];

  // Validate semaphores
  const semaphoreIds = new Set<string>();
  const semaphoreKinds = new Map<string, string>();
  for (const sem of typed.semaphores) {
    if (!sem || typeof sem.id !== 'string' || sem.id.trim() === '') {
      semanticDiagnostics.push({
        code: 'SEM_INVALID_ID',
        message: 'Semaphore declaration is missing a valid id.',
        line: sem?.line ?? null,
        blocking: true,
      });
      continue;
    }
    if (semaphoreIds.has(sem.id)) {
      semanticDiagnostics.push({
        code: 'SEM_DUPLICATE_ID',
        message: `Duplicate semaphore declaration "${sem.id}".`,
        line: sem.line ?? null,
        blocking: true,
      });
    }
    if (typeof sem.initial_value !== 'number' || !Number.isInteger(sem.initial_value) || sem.initial_value < 0) {
      semanticDiagnostics.push({
        code: 'SEM_INVALID_INIT',
        message: `Semaphore "${sem.id}" has invalid initial value ${String(sem.initial_value)}. Must be a non-negative integer.`,
        line: sem.line ?? null,
        blocking: true,
      });
    }
    if (!VALID_SEM_KINDS.has(sem.kind)) {
      semanticDiagnostics.push({
        code: 'SEM_INVALID_KIND',
        message: `Semaphore "${sem.id}" has unsupported kind "${String(sem.kind)}".`,
        line: sem.line ?? null,
        blocking: true,
      });
    }
    if (sem.kind === 'mutex' && sem.initial_value > 1) {
      semanticDiagnostics.push({
        code: 'MUTEX_INVALID_INIT',
        message: `Mutex "${sem.id}" initial value cannot exceed 1.`,
        line: sem.line ?? null,
        blocking: true,
      });
    }
    semaphoreIds.add(sem.id);
    semaphoreKinds.set(sem.id, sem.kind);
  }

  // Validate shared variables
  const sharedVarIds = new Set<string>();
  const sharedVars = Array.isArray(typed.shared_vars) ? typed.shared_vars : [];
  for (const sv of sharedVars) {
    if (!sv || typeof sv.id !== 'string' || sv.id.trim() === '') {
      semanticDiagnostics.push({
        code: 'VAR_INVALID_ID',
        message: 'Shared variable declaration is missing a valid id.',
        line: null,
        blocking: true,
      });
      continue;
    }
    if (typeof sv.initial_value !== 'number' || !Number.isFinite(sv.initial_value)) {
      semanticDiagnostics.push({
        code: 'VAR_INVALID_INIT',
        message: `Shared variable "${sv.id}" has invalid initial value.`,
        line: null,
        blocking: true,
      });
    }
    sharedVarIds.add(sv.id);
  }

  // Validate processes and instructions
  const processIds = new Set<string>();
  if (typed.processes.length > 24) {
    semanticDiagnostics.push({
      code: 'TOO_MANY_PROCESSES',
      message: `Process count (${typed.processes.length}) exceeds the simulator safety limit of 24.`,
      line: null,
      blocking: true,
    });
  }

  for (const proc of typed.processes) {
    if (!proc || typeof proc.id !== 'string' || proc.id.trim() === '') {
      semanticDiagnostics.push({
        code: 'PROC_INVALID_ID',
        message: 'Process definition is missing a valid id.',
        line: null,
        blocking: true,
      });
      continue;
    }
    if (processIds.has(proc.id)) {
      semanticDiagnostics.push({
        code: 'PROC_DUPLICATE_ID',
        message: `Duplicate process id "${proc.id}".`,
        line: null,
        blocking: true,
      });
    }
    processIds.add(proc.id);

    if (!VALID_ROLES.has(proc.role)) {
      semanticDiagnostics.push({
        code: 'PROC_INVALID_ROLE',
        message: `Process "${proc.id}" has unsupported role "${String(proc.role)}".`,
        line: null,
        blocking: true,
      });
    }

    if (!Array.isArray(proc.instructions) || proc.instructions.length === 0) {
      semanticDiagnostics.push({
        code: 'PROC_EMPTY_INSTRUCTIONS',
        message: `Process "${proc.id}" has no instructions.`,
        line: null,
        blocking: true,
      });
      continue;
    }

    if (proc.instructions.length > 80) {
      semanticDiagnostics.push({
        code: 'PROC_TOO_MANY_INSTRUCTIONS',
        message: `Process "${proc.id}" exceeds maximum 80 instructions.`,
        line: null,
        blocking: true,
      });
    }

    const instrIds = new Set<string>();
    for (const instr of proc.instructions) {
      if (!instr || typeof instr.id !== 'string' || instr.id.trim() === '') {
        semanticDiagnostics.push({
          code: 'INSTR_MISSING_ID',
          message: `Instruction in "${proc.id}" is missing an id.`,
          line: instr?.line ?? null,
          blocking: true,
        });
        continue;
      }
      if (instrIds.has(instr.id)) {
        semanticDiagnostics.push({
          code: 'INSTR_DUPLICATE_ID',
          message: `Duplicate instruction id "${instr.id}" in "${proc.id}".`,
          line: instr.line ?? null,
          blocking: true,
        });
      }
      instrIds.add(instr.id);

      if (!SUPPORTED_OPCODES.has(instr.op)) {
        semanticDiagnostics.push({
          code: 'INSTR_UNSUPPORTED_OP',
          message: `Unsupported opcode "${String(instr.op)}" in process "${proc.id}".`,
          line: instr.line ?? null,
          blocking: true,
          suggestion: `Allowed opcodes: ${Array.from(SUPPORTED_OPCODES).join(', ')}.`,
        });
      }
    }

    // Entry point check
    if (!instrIds.has(proc.entry_point)) {
      semanticDiagnostics.push({
        code: 'PROC_INVALID_ENTRY_POINT',
        message: `Process "${proc.id}" entry_point "${proc.entry_point}" does not exist in its instruction list.`,
        line: null,
        blocking: true,
      });
    }

    // Reference checks for each instruction
    for (const instr of proc.instructions) {
      if (
        instr.op === 'WAIT' ||
        instr.op === 'SIGNAL' ||
        instr.op === 'LOCK' ||
        instr.op === 'UNLOCK'
      ) {
        if (!instr.target || !semaphoreIds.has(instr.target)) {
          semanticDiagnostics.push({
            code: 'UNKNOWN_SEMAPHORE_REF',
            message: `Process "${proc.id}" instruction "${instr.id}" (${instr.op}) references unknown semaphore "${String(instr.target)}".`,
            line: instr.line ?? null,
            blocking: true,
            suggestion: `Declared semaphores: ${Array.from(semaphoreIds).join(', ') || 'none'}.`,
          });
        }
      }

      if (instr.op === 'JUMP') {
        if (!instr.jump_target || !instrIds.has(instr.jump_target)) {
          semanticDiagnostics.push({
            code: 'INVALID_JUMP_TARGET',
            message: `Process "${proc.id}" instruction "${instr.id}" jumps to unknown label "${String(instr.jump_target)}".`,
            line: instr.line ?? null,
            blocking: true,
          });
        }
      }

      if (instr.op === 'BRANCH') {
        if (!instr.jump_target || !instrIds.has(instr.jump_target)) {
          semanticDiagnostics.push({
            code: 'INVALID_BRANCH_TARGET',
            message: `Process "${proc.id}" BRANCH "${instr.id}" true target "${String(instr.jump_target)}" does not exist.`,
            line: instr.line ?? null,
            blocking: true,
          });
        }
        if (!instr.else_target || !instrIds.has(instr.else_target)) {
          semanticDiagnostics.push({
            code: 'INVALID_BRANCH_ELSE_TARGET',
            message: `Process "${proc.id}" BRANCH "${instr.id}" false target "${String(instr.else_target)}" does not exist.`,
            line: instr.line ?? null,
            blocking: true,
          });
        }
      }

      if (instr.op === 'ASSIGN') {
        if (!instr.target || !sharedVarIds.has(instr.target)) {
          semanticDiagnostics.push({
            code: 'UNKNOWN_SHARED_VAR',
            message: `Process "${proc.id}" ASSIGN "${instr.id}" references undeclared variable "${String(instr.target)}".`,
            line: instr.line ?? null,
            blocking: true,
          });
        }
      }
    }
  }

  // Forward any blocking diagnostics embedded by Gemini analysis
  if (Array.isArray(typed.diagnostics)) {
    for (const d of typed.diagnostics) {
      if (d && typeof d.message === 'string' && d.blocking) {
        semanticDiagnostics.push({
          code: d.code || 'ANALYSIS_BLOCKING_DIAGNOSTIC',
          message: d.message,
          line: d.line ?? null,
          blocking: true,
          suggestion: d.suggestion,
        });
      }
    }
  }

  const hasBlocking = semanticDiagnostics.some((d) => d.blocking);
  return {
    valid: !hasBlocking,
    status: hasBlocking ? 'IR_SEMANTIC_INVALID' : 'IR_VALID',
    diagnostics: semanticDiagnostics,
  };
}
