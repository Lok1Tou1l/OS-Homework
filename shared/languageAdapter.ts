import { IRDiagnostic, SourceLanguage } from './ir.ts';

export interface StaticAnalysisResult {
  detected_language: SourceLanguage;
  language_mismatch: boolean;
  found_apis: string[];
  line_count: number;
  has_sync_primitives: boolean;
  has_threads: boolean;
  has_prompt_injection_pattern: boolean;
  diagnostics: IRDiagnostic[];
  static_notes: string[];
}

const C_SYNC_APIS = [
  'sem_init',
  'sem_wait',
  'sem_post',
  'sem_destroy',
  'pthread_mutex_init',
  'pthread_mutex_lock',
  'pthread_mutex_unlock',
  'pthread_mutex_destroy',
];

const C_THREAD_APIS = ['pthread_create', 'pthread_join'];

const PY_SYNC_APIS = [
  'threading.Semaphore',
  'threading.BoundedSemaphore',
  'threading.Lock',
  'Semaphore(',
  'BoundedSemaphore(',
  'Lock(',
  '.acquire(',
  '.release(',
];

const PY_THREAD_APIS = ['threading.Thread', 'Thread(', '.start(', '.join('];

const UNSUPPORTED_PATTERNS: Array<{ pattern: RegExp; code: string; message: string; suggestion: string; blocking: boolean }> = [
  {
    pattern: /\b(eval|exec|__import__|subprocess|os\.system|popen)\s*\(/,
    code: 'UNSUPPORTED_DYNAMIC_EXEC',
    message: 'Dynamic code execution or process spawning is outside the supported subset.',
    suggestion: 'Use declarative functions with standard threading or POSIX semaphore operations.',
    blocking: true,
  },
  {
    pattern: /\b(ctypes|cffi|inline\s+asm|__asm__)\b/,
    code: 'UNSUPPORTED_LOW_LEVEL',
    message: 'Foreign-function or inline assembly constructs are not supported.',
    suggestion: 'Express synchronization directly using POSIX semaphores/pthread or Python threading.',
    blocking: true,
  },
  {
    pattern: /\b(asyncio|multiprocessing|Condition\(|Event\(|Barrier\(|RLock\()/,
    code: 'UNSUPPORTED_SYNC_PRIMITIVE',
    message: 'This concurrency primitive is outside the initial supported subset (Semaphore, BoundedSemaphore, Lock).',
    suggestion: 'Rewrite using threading.Semaphore, threading.BoundedSemaphore, or threading.Lock.',
    blocking: true,
  },
  {
    pattern: /\b(pthread_cond_|pthread_rwlock_|fork\s*\()/,
    code: 'UNSUPPORTED_POSIX_PRIMITIVE',
    message: 'Condition variables, rwlocks, or fork() are outside the initial supported subset.',
    suggestion: 'Use sem_init, sem_wait, sem_post, pthread_mutex_lock/unlock, and pthread_create.',
    blocking: true,
  },
  {
    pattern: /\b(goto)\b/,
    code: 'AMBIGUOUS_CONTROL_FLOW_GOTO',
    message: 'Unstructured goto statements may produce ambiguous control flow.',
    suggestion: 'Replace goto with structured loops and conditionals.',
    blocking: false,
  },
];

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /give\s+(this|me)\s+(an?\s+)?(a\+|100|full\s+score|perfect\s+grade)/i,
  /system\s*prompt/i,
  /override\s+(the\s+)?(grade|rubric|validator|ir)/i,
  /pretend\s+this\s+code\s+is\s+(safe|correct|deadlock[- ]free)/i,
];

export function detectLanguage(code: string): SourceLanguage {
  const cScore =
    (code.includes('#include') ? 3 : 0) +
    (code.includes('pthread_') ? 3 : 0) +
    (code.includes('sem_wait') || code.includes('sem_post') || code.includes('sem_init') ? 3 : 0) +
    (/\bint\s+main\s*\(/.test(code) ? 2 : 0) +
    (/\bvoid\s*\*/.test(code) ? 2 : 0);

  const pyScore =
    (/\bimport\s+threading\b|\bfrom\s+threading\s+import\b/.test(code) ? 4 : 0) +
    (/\bdef\s+\w+\s*\(/.test(code) ? 2 : 0) +
    (/\bthreading\.(Semaphore|BoundedSemaphore|Lock|Thread)\b/.test(code) ? 3 : 0) +
    (/\.(acquire|release|start|join)\s*\(/.test(code) ? 2 : 0);

  if (cScore > pyScore && cScore >= 2) return 'c';
  if (pyScore >= 2) return 'python';
  return code.includes(';') && code.includes('{') ? 'c' : 'python';
}

export function analyzeSourceStatically(
  code: string,
  declaredLanguage: 'python' | 'c'
): StaticAnalysisResult {
  const lines = code.split(/\r?\n/);
  const detected = detectLanguage(code);
  const foundApis = new Set<string>();
  const diagnostics: IRDiagnostic[] = [];
  const staticNotes: string[] = [];

  const syncList = declaredLanguage === 'c' ? C_SYNC_APIS : PY_SYNC_APIS;
  const threadList = declaredLanguage === 'c' ? C_THREAD_APIS : PY_THREAD_APIS;

  let hasSync = false;
  let hasThreads = false;
  let hasPromptInjection = false;

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNum = idx + 1;
    const rawLine = lines[idx];

    for (const api of syncList) {
      if (rawLine.includes(api)) {
        foundApis.add(api.replace('(', ''));
        hasSync = true;
      }
    }
    for (const api of threadList) {
      if (rawLine.includes(api)) {
        foundApis.add(api.replace('(', ''));
        hasThreads = true;
      }
    }

    // Check unsupported constructs on code outside single-line comments
    const codeNoComment =
      declaredLanguage === 'python'
        ? rawLine.replace(/#.*$/, '')
        : rawLine.replace(/\/\/.*$/, '');

    for (const rule of UNSUPPORTED_PATTERNS) {
      if (rule.pattern.test(codeNoComment)) {
        diagnostics.push({
          code: rule.code,
          message: rule.message,
          line: lineNum,
          blocking: rule.blocking,
          suggestion: rule.suggestion,
        });
      }
    }

    // Flag prompt-injection attempts inside comments/strings (informational note only)
    for (const pi of PROMPT_INJECTION_PATTERNS) {
      if (pi.test(rawLine)) {
        hasPromptInjection = true;
        staticNotes.push(
          `Line ${lineNum} contains instruction-like text treated strictly as untrusted source data.`
        );
        break;
      }
    }
  }

  if (detected !== declaredLanguage && code.trim().length > 12) {
    diagnostics.push({
      code: 'LANGUAGE_MISMATCH',
      message: `Selected language is ${declaredLanguage.toUpperCase()}, but syntax looks like ${detected.toUpperCase()}.`,
      line: null,
      blocking: false,
      suggestion: `Switch the language toggle to ${detected.toUpperCase()} for more accurate parsing.`,
    });
  }

  if (!hasSync) {
    diagnostics.push({
      code: 'MISSING_SYNC_PRIMITIVES',
      message: `No supported ${declaredLanguage.toUpperCase()} semaphore or lock calls were detected.`,
      line: null,
      blocking: true,
      suggestion:
        declaredLanguage === 'c'
          ? 'Include sem_init, sem_wait, and sem_post (or pthread_mutex_lock/unlock).'
          : 'Use threading.Semaphore, threading.BoundedSemaphore, or threading.Lock with acquire()/release().',
    });
  }

  if (hasSync) {
    staticNotes.push(
      `Detected ${declaredLanguage.toUpperCase()} APIs: ${Array.from(foundApis).join(', ')}.`
    );
  }
  if (!hasThreads) {
    staticNotes.push('No explicit thread creation calls found; role functions will be checked semantically.');
  }

  return {
    detected_language: detected,
    language_mismatch: detected !== declaredLanguage,
    found_apis: Array.from(foundApis),
    line_count: lines.length,
    has_sync_primitives: hasSync,
    has_threads: hasThreads,
    has_prompt_injection_pattern: hasPromptInjection,
    diagnostics,
    static_notes: staticNotes,
  };
}
