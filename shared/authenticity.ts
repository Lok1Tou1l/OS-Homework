import { ProblemId } from './ir.ts';

export const DETECTOR_VERSION = '0.1.0';

export type AuthenticitySignalCategory =
  | 'structural_artifact'
  | 'documentation_mismatch'
  | 'api_artifact'
  | 'similarity_match'
  | 'style_consistency';

export type SignalSeverity = 'informational' | 'low' | 'medium' | 'high';

export type ReviewStatus =
  | 'pending'
  | 'under_review'
  | 'needs_student_explanation'
  | 'dismissed'
  | 'resolved';

export type SignalReviewDecision = 'unreviewed' | 'relevant' | 'dismissed' | 'inconclusive';

export interface SourceRange {
  start_line: number;
  end_line: number;
}

export interface AuthenticitySignal {
  id: string;
  category: AuthenticitySignalCategory;
  severity: SignalSeverity;
  description: string;
  source_ranges: SourceRange[];
  evidence: string;
  detector_id: string;
  decision?: SignalReviewDecision;
}

export interface SimilarityMatch {
  matched_submission_id: string;
  similarity_kind: 'normalized_tokens' | 'structural_ngram';
  score: number; // 0..1 Jaccard overlap on non-boilerplate k-grams (NOT an AI probability!)
  matched_ngrams: number;
  boilerplate_excluded: boolean;
  source_ranges: SourceRange[];
  note: string;
}

export interface AuditTrailEntry {
  at: string;
  actor: string;
  action: string;
  detail: string;
}

export interface AuthenticityReportData {
  submissionId: string;
  ownerId: string;
  problem: ProblemId;
  language: 'python' | 'c';
  detectorVersion: string;
  reviewStatus: ReviewStatus;
  signals: AuthenticitySignal[];
  similarityMatches: SimilarityMatch[];
  instructorNotes: string;
  studentResponse: string;
  auditTrail: AuditTrailEntry[];
  aiExplanation?: string;
  aiQuestions?: string[];
  aiUncertainty?: string;
  createdAt: Date | null;
  updatedAt: Date | null;
}

export interface PeerSubmissionRef {
  id: string;
  ownerId: string;
  problem: ProblemId;
  language: 'python' | 'c';
  code: string;
  createdAtMs?: number;
}

const MAX_SIGNALS = 30;
const MAX_RANGES_PER_SIGNAL = 5;

const GENERIC_COMMENT_PATTERNS = [
  /^(initialize|declare|define|create|set|update|increment|decrement)\s+(the\s+)?(variable|counter|mutex|semaphore|thread|loop|array|list)s?\.?$/i,
  /^(main|helper|entry)\s+(function|loop|logic|block)\.?$/i,
  /^(start|begin|end)\s+(of\s+)?(the\s+)?(loop|function|program|critical\s+section|code)\.?$/i,
  /^(acquire|release|lock|unlock)\s+(the\s+)?(lock|mutex|semaphore)\.?$/i,
  /^todo:?\s*$/i,
];

const BOILERPLATE_TOKENS = new Set([
  'import', 'threading', 'include', 'stdio', 'stdlib', 'pthread', 'semaphore',
  'unistd', 'time', 'int', 'void', 'char', 'return', 'NULL', 'None', 'True',
  'False', 'def', 'main', 'for', 'in', 'range', 'while', 'if', 'else', 'elif',
  'sem_t', 'pthread_t', 'pthread_mutex_t', 'args', 'target', 'global', 'pass',
]);

const KNOWN_C_SYNC_APIS = new Set([
  'sem_init', 'sem_wait', 'sem_trywait', 'sem_timedwait', 'sem_post', 'sem_getvalue', 'sem_destroy',
  'pthread_create', 'pthread_join', 'pthread_detach', 'pthread_exit',
  'pthread_mutex_init', 'pthread_mutex_lock', 'pthread_mutex_trylock', 'pthread_mutex_unlock', 'pthread_mutex_destroy',
]);

const KNOWN_PY_THREADING_ATTRS = new Set([
  'Semaphore', 'BoundedSemaphore', 'Lock', 'RLock', 'Condition', 'Event', 'Barrier', 'Thread',
  'current_thread', 'active_count', 'local', 'Timer',
]);

const INVALID_SYNC_PATTERNS: Array<{ re: RegExp; msg: string; suggestion: string }> = [
  { re: /\bsem_acquire\s*\(/, msg: 'sem_acquire() is not a standard POSIX semaphore function.', suggestion: 'Use sem_wait(&sem).' },
  { re: /\bsem_release\s*\(/, msg: 'sem_release() is not a standard POSIX semaphore function.', suggestion: 'Use sem_post(&sem).' },
  { re: /\bpthread_sem_wait\s*\(/, msg: 'pthread_sem_wait() does not exist in POSIX threads.', suggestion: 'Use sem_wait(&sem).' },
  { re: /\bthreading\.Mutex\b/, msg: 'threading.Mutex does not exist in the Python standard library.', suggestion: 'Use threading.Lock().' },
  { re: /\b\.lock\s*\(\s*\)/, msg: 'Python threading locks and semaphores use .acquire(), not .lock().', suggestion: 'Replace .lock() with .acquire().' },
  { re: /\b\.unlock\s*\(\s*\)/, msg: 'Python threading locks and semaphores use .release(), not .unlock().', suggestion: 'Replace .unlock() with .release().' },
  { re: /\b\.wait\s*\(\s*\)/, msg: 'Semaphore/Lock objects do not implement .wait() in Python.', suggestion: 'Use .acquire() on Semaphore or Lock.' },
];

const RESERVED_KEYWORDS = new Set([
  'if', 'else', 'elif', 'for', 'while', 'return', 'break', 'continue', 'def', 'class', 'import', 'from', 'as',
  'pass', 'global', 'nonlocal', 'with', 'try', 'except', 'finally', 'and', 'or', 'not', 'in', 'is', 'None',
  'True', 'False', 'lambda', 'int', 'void', 'char', 'float', 'double', 'long', 'short', 'const', 'static',
  'struct', 'typedef', 'sizeof', 'unsigned', 'signed', 'switch', 'case', 'default', 'do', 'NULL', 'sem_t',
  'pthread_t', 'pthread_mutex_t', 'include', 'define', 'main', 'printf', 'sleep', 'usleep', 'print',
  'range', 'len', 'list', 'dict', 'set', 'str', 'bool', 'self', 'arg', 'args', 'target', 'start', 'join',
  'acquire', 'release', 'threading', 'Semaphore', 'BoundedSemaphore', 'Lock', 'Thread', 'think', 'eat',
  'read_archive', 'write_archive', 'cut_hair', 'get_haircut', 'leave_shop',
]);

function clampSignalText(text: string, maxLen = 300): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function makeRange(start: number, end = start): SourceRange {
  return { start_line: Math.max(1, start), end_line: Math.max(start, end) };
}

function stripCommentsFromLine(line: string, lang: 'python' | 'c'): { code: string; comment: string | null } {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const prev = i > 0 ? line[i - 1] : '';
    if (ch === "'" && !inDouble && prev !== '\\') inSingle = !inSingle;
    else if (ch === '"' && !inSingle && prev !== '\\') inDouble = !inDouble;
    else if (!inSingle && !inDouble) {
      if (lang === 'python' && ch === '#') {
        return { code: line.slice(0, i), comment: line.slice(i + 1).trim() };
      }
      if (lang === 'c' && ch === '/' && line[i + 1] === '/') {
        return { code: line.slice(0, i), comment: line.slice(i + 2).trim() };
      }
    }
  }
  return { code: line, comment: null };
}

interface ParsedLine {
  lineNo: number;
  raw: string;
  code: string;
  comment: string | null;
  indent: number;
}

function parseLines(source: string, lang: 'python' | 'c'): ParsedLine[] {
  const rawLines = source.split(/\r?\n/);
  let inBlockComment = false;
  return rawLines.map((raw, idx) => {
    const lineNo = idx + 1;
    const indent = raw.match(/^\s*/)?.[0].length ?? 0;

    if (lang === 'c') {
      let working = raw;
      let extractedComment: string | null = null;
      if (inBlockComment) {
        const endIdx = working.indexOf('*/');
        if (endIdx >= 0) {
          extractedComment = working.slice(0, endIdx).trim();
          working = working.slice(endIdx + 2);
          inBlockComment = false;
        } else {
          return { lineNo, raw, code: '', comment: working.trim(), indent };
        }
      }
      const startBlock = working.indexOf('/*');
      if (startBlock >= 0) {
        const endBlock = working.indexOf('*/', startBlock + 2);
        if (endBlock >= 0) {
          extractedComment = working.slice(startBlock + 2, endBlock).trim();
          working = working.slice(0, startBlock) + ' ' + working.slice(endBlock + 2);
        } else {
          extractedComment = working.slice(startBlock + 2).trim();
          working = working.slice(0, startBlock);
          inBlockComment = true;
        }
      }
      const { code, comment } = stripCommentsFromLine(working, 'c');
      return { lineNo, raw, code, comment: comment || extractedComment, indent };
    }

    const { code, comment } = stripCommentsFromLine(raw, 'python');
    return { lineNo, raw, code, comment, indent };
  });
}

function countIdentifierOccurrences(lines: ParsedLine[], ident: string): number {
  const re = new RegExp(`\\b${ident.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g');
  let count = 0;
  for (const l of lines) {
    const matches = l.code.match(re);
    if (matches) count += matches.length;
  }
  return count;
}

function checkStructuralArtifacts(lines: ParsedLine[], lang: 'python' | 'c'): AuthenticitySignal[] {
  const signals: AuthenticitySignal[] = [];
  let seq = 1;

  // 1. Unused imports / headers
  if (lang === 'python') {
    for (const l of lines) {
      const m1 = l.code.match(/^\s*import\s+([a-zA-Z_]\w*)(?:\s+as\s+([a-zA-Z_]\w*))?/);
      if (m1) {
        const name = m1[2] || m1[1];
        if (countIdentifierOccurrences(lines, name) <= 1) {
          signals.push({
            id: `sig_struct_${seq++}`,
            category: 'structural_artifact',
            severity: 'low',
            description: `Imported module "${name}" appears unused in the submission.`,
            source_ranges: [makeRange(l.lineNo)],
            evidence: clampSignalText(`Line ${l.lineNo}: "${l.raw.trim()}" has no references outside its import statement.`),
            detector_id: 'unused-import',
          });
        }
      }
      const m2 = l.code.match(/^\s*from\s+[a-zA-Z_][\w.]*\s+import\s+([a-zA-Z_]\w*)(?:\s+as\s+([a-zA-Z_]\w*))?/);
      if (m2) {
        const name = m2[2] || m2[1];
        if (countIdentifierOccurrences(lines, name) <= 1) {
          signals.push({
            id: `sig_struct_${seq++}`,
            category: 'structural_artifact',
            severity: 'low',
            description: `Imported symbol "${name}" appears unused.`,
            source_ranges: [makeRange(l.lineNo)],
            evidence: clampSignalText(`Line ${l.lineNo}: "${name}" is imported but never referenced.`),
            detector_id: 'unused-import',
          });
        }
      }
    }
  } else {
    const headerHints: Record<string, RegExp> = {
      'string.h': /\b(strlen|strcmp|strcpy|memset|memcpy|strncpy)\b/,
      'math.h': /\b(sqrt|pow|fabs|ceil|floor|sin|cos)\b/,
      'stdbool.h': /\b(bool|true|false)\b/,
      'limits.h': /\b(INT_MAX|INT_MIN|LONG_MAX)\b/,
    };
    const fullCode = lines.map((l) => l.code).join('\n');
    for (const l of lines) {
      const hm = l.code.match(/^\s*#include\s*<([^>]+)>/);
      if (hm && headerHints[hm[1]] && !headerHints[hm[1]].test(fullCode)) {
        signals.push({
          id: `sig_struct_${seq++}`,
          category: 'structural_artifact',
          severity: 'informational',
          description: `Header <${hm[1]}> is included without matching standard symbol calls.`,
          source_ranges: [makeRange(l.lineNo)],
          evidence: clampSignalText(`Line ${l.lineNo}: "#include <${hm[1]}>" has no detected calls to its common functions.`),
          detector_id: 'unused-include',
        });
      }
    }
  }

  // 2. Unused functions
  for (const l of lines) {
    const fnMatch =
      lang === 'python'
        ? l.code.match(/^\s*def\s+([a-zA-Z_]\w*)\s*\(/)
        : l.code.match(/^\s*(?:static\s+)?(?:void|int|char|double|float|long)\s*\*?\s+([a-zA-Z_]\w*)\s*\([^;]*\)\s*\{?/);
    if (!fnMatch) continue;
    const fnName = fnMatch[1];
    if (fnName === 'main' || fnName.startsWith('__')) continue;
    if (countIdentifierOccurrences(lines, fnName) <= 1) {
      signals.push({
        id: `sig_struct_${seq++}`,
        category: 'structural_artifact',
        severity: 'low',
        description: `Function "${fnName}" is defined but never called or spawned.`,
        source_ranges: [makeRange(l.lineNo)],
        evidence: clampSignalText(`"${fnName}" appears only at its definition on line ${l.lineNo}.`),
        detector_id: 'unused-function',
      });
    }
  }

  // 3. Unused local variables (simple declarations/assignments)
  const seenVars = new Set<string>();
  for (const l of lines) {
    let varName: string | null = null;
    if (lang === 'python') {
      const m = l.code.match(/^\s*([a-zA-Z_]\w*)\s*=\s*(?!=)/);
      if (m) varName = m[1];
    } else {
      const m = l.code.match(/^\s*(?:const\s+)?(?:int|long|double|float|char|sem_t|pthread_mutex_t)\s+([a-zA-Z_]\w*)\s*(?:=|;)/);
      if (m) varName = m[1];
    }
    if (!varName || seenVars.has(varName) || RESERVED_KEYWORDS.has(varName) || varName.startsWith('_')) continue;
    seenVars.add(varName);
    if (countIdentifierOccurrences(lines, varName) === 1) {
      signals.push({
        id: `sig_struct_${seq++}`,
        category: 'structural_artifact',
        severity: 'low',
        description: `Variable "${varName}" is declared or assigned but never read.`,
        source_ranges: [makeRange(l.lineNo)],
        evidence: clampSignalText(`Line ${l.lineNo}: "${varName}" appears only once in active code.`),
        detector_id: 'unused-variable',
      });
    }
  }

  // 4. Unreachable code after return/break/continue
  for (let i = 0; i < lines.length - 1; i++) {
    const cur = lines[i];
    const trimmed = cur.code.trim();
    const isTerminal =
      lang === 'python'
        ? /^(return(\s|$)|break$|continue$)/.test(trimmed)
        : /^(return(\s|;|$)|break;|continue;)/.test(trimmed);
    if (!isTerminal) continue;

    // Look ahead to next non-empty code line
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j];
      const nextTrim = next.code.trim();
      if (!nextTrim) continue;
      const sameBlock =
        lang === 'python'
          ? next.indent === cur.indent && !/^(elif|else|except|finally)\b/.test(nextTrim)
          : !nextTrim.startsWith('}') && !/^(case|default)\b/.test(nextTrim) && next.indent >= cur.indent;
      if (sameBlock) {
        signals.push({
          id: `sig_struct_${seq++}`,
          category: 'structural_artifact',
          severity: 'medium',
          description: 'Unreachable statement appears immediately after a return, break, or continue.',
          source_ranges: [makeRange(cur.lineNo, next.lineNo)],
          evidence: clampSignalText(`Line ${cur.lineNo} terminates flow ("${trimmed}"), before line ${next.lineNo} ("${nextTrim}").`),
          detector_id: 'unreachable-code',
        });
      }
      break;
    }
  }

  // 5. Constant / redundant conditional branches
  for (const l of lines) {
    if (
      (lang === 'python' && /^\s*(if|elif)\s+(True|False)\s*:/.test(l.code)) ||
      (lang === 'c' && /^\s*if\s*\(\s*(0|1)\s*\)/.test(l.code))
    ) {
      signals.push({
        id: `sig_struct_${seq++}`,
        category: 'structural_artifact',
        severity: 'low',
        description: 'Conditional branch uses a constant literal condition.',
        source_ranges: [makeRange(l.lineNo)],
        evidence: clampSignalText(`Line ${l.lineNo}: "${l.code.trim()}" always evaluates to the same branch.`),
        detector_id: 'redundant-branch',
      });
    }
  }

  return signals;
}

function checkDocumentationConsistency(lines: ParsedLine[], lang: 'python' | 'c'): AuthenticitySignal[] {
  const signals: AuthenticitySignal[] = [];
  let seq = 1;
  let genericCount = 0;
  const genericLines: number[] = [];

  const allCodeIdents = new Set<string>();
  for (const l of lines) {
    const idents = l.code.match(/\b[a-zA-Z_][a-zA-Z0-9_]*\b/g) || [];
    for (const id of idents) allCodeIdents.add(id);
  }

  const acquireCallRe = lang === 'c' ? /\b(sem_wait|sem_trywait|pthread_mutex_lock)\b/ : /\.(acquire)\s*\(/;
  const releaseCallRe = lang === 'c' ? /\b(sem_post|pthread_mutex_unlock)\b/ : /\.(release)\s*\(/;

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!l.comment) continue;
    const commentLower = l.comment.toLowerCase();

    // Window of surrounding code lines (same line + next 4 lines)
    const windowLines = lines.slice(i, Math.min(lines.length, i + 5));
    const windowCode = windowLines.map((wl) => wl.code).join('\n');
    const windowEnd = windowLines[windowLines.length - 1]?.lineNo ?? l.lineNo;

    // 1. Comment claims release/unlock/post but no release call appears nearby
    if (
      /\b(release|releases|releasing|unlock|unlocks|unlocking|signal|post|put\s+down)\b/.test(commentLower) &&
      /\b(fork|semaphore|sem|mutex|lock|room|barber|customer|wrt)\b/.test(commentLower) &&
      !releaseCallRe.test(windowCode) &&
      acquireCallRe.test(windowCode)
    ) {
      signals.push({
        id: `sig_doc_${seq++}`,
        category: 'documentation_mismatch',
        severity: 'medium',
        description: 'Comment describes releasing a semaphore or lock, while nearby code acquires one instead.',
        source_ranges: [makeRange(l.lineNo, windowEnd)],
        evidence: clampSignalText(`Comment on line ${l.lineNo} ("${l.comment}") contradicts nearby acquire/wait call.`),
        detector_id: 'comment-code-consistency',
      });
    } else if (
      /\b(release|releases|unlock|unlocks|put\s+down)\b/.test(commentLower) &&
      /\b(fork|semaphore|mutex|lock|wrt)\b/.test(commentLower) &&
      !releaseCallRe.test(windowCode)
    ) {
      signals.push({
        id: `sig_doc_${seq++}`,
        category: 'documentation_mismatch',
        severity: 'medium',
        description: 'Comment describes releasing a synchronization primitive, but no release call appears in the associated lines.',
        source_ranges: [makeRange(l.lineNo, windowEnd)],
        evidence: clampSignalText(`Comment "${l.comment}" on line ${l.lineNo} has no matching release/post/unlock within lines ${l.lineNo}–${windowEnd}.`),
        detector_id: 'comment-code-consistency',
      });
    }

    // 2. Comment claims acquire/lock/wait while nearby code releases instead
    if (
      /\b(acquire|acquires|acquiring|lock|locks|wait\s+on|pick\s+up)\b/.test(commentLower) &&
      /\b(fork|semaphore|sem|mutex|lock|wrt)\b/.test(commentLower) &&
      !acquireCallRe.test(windowCode) &&
      releaseCallRe.test(windowCode)
    ) {
      signals.push({
        id: `sig_doc_${seq++}`,
        category: 'documentation_mismatch',
        severity: 'medium',
        description: 'Comment describes acquiring a semaphore or lock, while nearby code releases one instead.',
        source_ranges: [makeRange(l.lineNo, windowEnd)],
        evidence: clampSignalText(`Comment on line ${l.lineNo} ("${l.comment}") contradicts nearby release/post call.`),
        detector_id: 'comment-code-consistency',
      });
    }

    // 3. Comment mentions backticked or snake_case identifier that does not exist in code
    const backtickRefs = l.comment.match(/`([a-zA-Z_][a-zA-Z0-9_]*)`/g) || [];
    for (const ref of backtickRefs) {
      const sym = ref.replace(/`/g, '');
      if (sym.length >= 3 && !allCodeIdents.has(sym) && !RESERVED_KEYWORDS.has(sym)) {
        signals.push({
          id: `sig_doc_${seq++}`,
          category: 'documentation_mismatch',
          severity: 'low',
          description: `Comment references identifier "${sym}" which does not appear in the submitted code.`,
          source_ranges: [makeRange(l.lineNo)],
          evidence: clampSignalText(`Line ${l.lineNo}: "${l.comment}" mentions \`${sym}\`, missing from active code.`),
          detector_id: 'comment-missing-symbol',
        });
      }
    }

    // 4. Generic filler comments (informational only; explicitly NOT evidence of misconduct)
    if (GENERIC_COMMENT_PATTERNS.some((p) => p.test(l.comment!))) {
      genericCount += 1;
      if (genericLines.length < 4) genericLines.push(l.lineNo);
    }
  }

  if (genericCount >= 3) {
    signals.push({
      id: `sig_doc_${seq++}`,
      category: 'documentation_mismatch',
      severity: 'informational',
      description: 'Multiple generic boilerplate comments were observed (code-quality observation only, not authorship evidence).',
      source_ranges: genericLines.map((ln) => makeRange(ln)),
      evidence: clampSignalText(`${genericCount} brief restatement comments found (starting around line ${genericLines[0]}).`),
      detector_id: 'comment-generic-filler',
    });
  }

  return signals;
}

function checkApiArtifacts(lines: ParsedLine[], lang: 'python' | 'c'): AuthenticitySignal[] {
  const signals: AuthenticitySignal[] = [];
  let seq = 1;
  const fullCode = lines.map((l) => l.code).join('\n');

  // 1. Hallucinated / invalid sync calls
  for (const l of lines) {
    for (const rule of INVALID_SYNC_PATTERNS) {
      if (rule.re.test(l.code)) {
        signals.push({
          id: `sig_api_${seq++}`,
          category: 'api_artifact',
          severity: 'medium',
          description: `${rule.msg} (Correctness issue, not proof of AI use.)`,
          source_ranges: [makeRange(l.lineNo)],
          evidence: clampSignalText(`Line ${l.lineNo}: "${l.code.trim()}" — ${rule.suggestion}`),
          detector_id: 'api-invalid-sync-call',
        });
      }
    }
  }

  // 2. Missing imports / headers
  if (lang === 'python') {
    const usesThreadingPrefix = /\bthreading\.\w+/.test(fullCode);
    const importsThreading = /\bimport\s+threading\b|\bfrom\s+threading\s+import\b/.test(fullCode);
    if (usesThreadingPrefix && !importsThreading) {
      const hit = lines.find((l) => /\bthreading\.\w+/.test(l.code));
      signals.push({
        id: `sig_api_${seq++}`,
        category: 'api_artifact',
        severity: 'medium',
        description: 'Uses threading module attributes without importing threading.',
        source_ranges: [makeRange(hit?.lineNo ?? 1)],
        evidence: 'Missing "import threading" statement.',
        detector_id: 'api-missing-import',
      });
    }
    const attrMatches = fullCode.matchAll(/\bthreading\.([a-zA-Z_]\w*)/g);
    for (const m of attrMatches) {
      if (!KNOWN_PY_THREADING_ATTRS.has(m[1])) {
        const hit = lines.find((l) => l.code.includes(`threading.${m[1]}`));
        signals.push({
          id: `sig_api_${seq++}`,
          category: 'api_artifact',
          severity: 'medium',
          description: `threading.${m[1]} is not a recognized Python threading primitive.`,
          source_ranges: [makeRange(hit?.lineNo ?? 1)],
          evidence: clampSignalText(`Unrecognized symbol threading.${m[1]}.`),
          detector_id: 'api-unknown-symbol',
        });
      }
    }
  } else {
    if (/\bsem_(init|wait|post|destroy)\b/.test(fullCode) && !/#include\s*<semaphore\.h>/.test(fullCode)) {
      const hit = lines.find((l) => /\bsem_(init|wait|post|destroy)\b/.test(l.code));
      signals.push({
        id: `sig_api_${seq++}`,
        category: 'api_artifact',
        severity: 'low',
        description: 'POSIX semaphore calls appear without #include <semaphore.h>.',
        source_ranges: [makeRange(hit?.lineNo ?? 1)],
        evidence: 'Missing #include <semaphore.h> header.',
        detector_id: 'api-missing-header',
      });
    }
    if (/\bpthread_(create|join|mutex_lock|mutex_unlock|mutex_init)\b/.test(fullCode) && !/#include\s*<pthread\.h>/.test(fullCode)) {
      const hit = lines.find((l) => /\bpthread_/.test(l.code));
      signals.push({
        id: `sig_api_${seq++}`,
        category: 'api_artifact',
        severity: 'low',
        description: 'POSIX thread or mutex calls appear without #include <pthread.h>.',
        source_ranges: [makeRange(hit?.lineNo ?? 1)],
        evidence: 'Missing #include <pthread.h> header.',
        detector_id: 'api-missing-header',
      });
    }

    // Check unknown sem_* / pthread_* calls
    for (const l of lines) {
      const calls = l.code.matchAll(/\b((?:sem|pthread)_[a-zA-Z0-9_]+)\s*\(/g);
      for (const cm of calls) {
        if (!KNOWN_C_SYNC_APIS.has(cm[1])) {
          signals.push({
            id: `sig_api_${seq++}`,
            category: 'api_artifact',
            severity: 'low',
            description: `Unrecognized POSIX synchronization call "${cm[1]}()".`,
            source_ranges: [makeRange(l.lineNo)],
            evidence: clampSignalText(`Line ${l.lineNo}: "${cm[1]}" is outside standard semaphore/pthread APIs.`),
            detector_id: 'api-unknown-symbol',
          });
        }
      }
      // Simple argument count checks for sem_init / sem_wait / sem_post
      const initMatch = l.code.match(/\bsem_init\s*\(([^)]*)\)/);
      if (initMatch) {
        const argc = initMatch[1].trim() ? initMatch[1].split(',').length : 0;
        if (argc !== 3) {
          signals.push({
            id: `sig_api_${seq++}`,
            category: 'api_artifact',
            severity: 'medium',
            description: `sem_init() expects 3 arguments, found ${argc}.`,
            source_ranges: [makeRange(l.lineNo)],
            evidence: clampSignalText(`Line ${l.lineNo}: "${l.code.trim()}"`),
            detector_id: 'api-signature-mismatch',
          });
        }
      }
    }

    // Lifecycle check: sem_init without sem_destroy
    if (/\bsem_init\b/.test(fullCode) && !/\bsem_destroy\b/.test(fullCode)) {
      const hit = lines.find((l) => /\bsem_init\b/.test(l.code));
      signals.push({
        id: `sig_api_${seq++}`,
        category: 'api_artifact',
        severity: 'informational',
        description: 'sem_init() is called without a corresponding sem_destroy() cleanup.',
        source_ranges: [makeRange(hit?.lineNo ?? 1)],
        evidence: 'Common in short OS lab exercises; noted as resource cleanup observation.',
        detector_id: 'api-cleanup-missing',
      });
    }
  }

  // 3. Acquire / release balance check
  const acquireCount = (
    fullCode.match(lang === 'c' ? /\b(sem_wait|pthread_mutex_lock)\s*\(/g : /\.acquire\s*\(/g) || []
  ).length;
  const releaseCount = (
    fullCode.match(lang === 'c' ? /\b(sem_post|pthread_mutex_unlock)\s*\(/g : /\.release\s*\(/g) || []
  ).length;
  if (acquireCount > 0 && releaseCount > 0 && Math.abs(acquireCount - releaseCount) >= 2) {
    signals.push({
      id: `sig_api_${seq++}`,
      category: 'api_artifact',
      severity: 'low',
      description: `Unbalanced wait/acquire (${acquireCount}) vs signal/release (${releaseCount}) call sites.`,
      source_ranges: [makeRange(1)],
      evidence: `Found ${acquireCount} acquire/wait call(s) and ${releaseCount} release/post call(s) in source text.`,
      detector_id: 'api-sync-balance',
    });
  }

  return signals;
}

interface NormalizedToken {
  tok: string;
  line: number;
}

function tokenizeNormalized(source: string, lang: 'python' | 'c'): NormalizedToken[] {
  const lines = parseLines(source, lang);
  const tokens: NormalizedToken[] = [];
  const tokenRe = /"[^"]*"|'[^']*'|\b\d+\b|\b[a-zA-Z_]\w*\b|[+\-*/%=<>!&|(){}\[\];:,]/g;

  for (const l of lines) {
    const trimmed = l.code.trim();
    // Skip pure import / include boilerplate lines
    if (
      (lang === 'python' && /^(import |from )/.test(trimmed)) ||
      (lang === 'c' && /^#include\b/.test(trimmed))
    ) {
      continue;
    }
    const matches = l.code.match(tokenRe);
    if (!matches) continue;
    for (const raw of matches) {
      if (/^["']/.test(raw)) {
        tokens.push({ tok: '$STR', line: l.lineNo });
      } else if (/^\d+$/.test(raw)) {
        tokens.push({ tok: '$NUM', line: l.lineNo });
      } else if (/^[a-zA-Z_]/.test(raw)) {
        if (BOILERPLATE_TOKENS.has(raw) || KNOWN_C_SYNC_APIS.has(raw) || KNOWN_PY_THREADING_ATTRS.has(raw) || RESERVED_KEYWORDS.has(raw)) {
          tokens.push({ tok: raw, line: l.lineNo });
        } else {
          tokens.push({ tok: '$ID', line: l.lineNo });
        }
      } else {
        tokens.push({ tok: raw, line: l.lineNo });
      }
    }
  }
  return tokens;
}

function buildShingles(tokens: NormalizedToken[], k = 5): Map<string, SourceRange[]> {
  const map = new Map<string, SourceRange[]>();
  if (tokens.length < k) return map;
  for (let i = 0; i <= tokens.length - k; i++) {
    const slice = tokens.slice(i, i + k);
    const key = slice.map((t) => t.tok).join(' ');
    // Exclude trivial all-punctuation / boilerplate k-grams
    const nonTrivial = slice.some((t) => t.tok === '$ID' || t.tok === 'acquire' || t.tok === 'release' || t.tok === 'sem_wait' || t.tok === 'sem_post');
    if (!nonTrivial) continue;
    const range = makeRange(slice[0].line, slice[slice.length - 1].line);
    const existing = map.get(key);
    if (existing) {
      if (existing.length < 3) existing.push(range);
    } else {
      map.set(key, [range]);
    }
  }
  return map;
}

function mergeRanges(ranges: SourceRange[]): SourceRange[] {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((a, b) => a.start_line - b.start_line || a.end_line - b.end_line);
  const merged: SourceRange[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const last = merged[merged.length - 1];
    if (sorted[i].start_line <= last.end_line + 2) {
      last.end_line = Math.max(last.end_line, sorted[i].end_line);
    } else {
      merged.push({ ...sorted[i] });
    }
  }
  return merged.slice(0, MAX_RANGES_PER_SIGNAL);
}

export function computeSimilarityMatches(
  submissionId: string,
  ownerId: string,
  problem: ProblemId,
  language: 'python' | 'c',
  code: string,
  peers: PeerSubmissionRef[]
): SimilarityMatch[] {
  const targetTokens = tokenizeNormalized(code, language);
  const targetShingles = buildShingles(targetTokens, 5);
  if (targetShingles.size < 8) return [];

  const matches: SimilarityMatch[] = [];
  for (const peer of peers) {
    if (peer.id === submissionId || peer.ownerId === ownerId) continue;
    if (peer.problem !== problem || peer.language !== language) continue;

    const peerTokens = tokenizeNormalized(peer.code, peer.language);
    const peerShingles = buildShingles(peerTokens, 5);
    if (peerShingles.size < 8) continue;

    let intersection = 0;
    const hitRanges: SourceRange[] = [];
    for (const [k, ranges] of targetShingles.entries()) {
      if (peerShingles.has(k)) {
        intersection += 1;
        hitRanges.push(...ranges);
      }
    }
    if (intersection < 6) continue;
    const union = targetShingles.size + peerShingles.size - intersection;
    const jaccard = union > 0 ? intersection / union : 0;
    if (jaccard < 0.45) continue;

    matches.push({
      matched_submission_id: peer.id,
      similarity_kind: 'normalized_tokens',
      score: Math.round(jaccard * 100) / 100,
      matched_ngrams: intersection,
      boilerplate_excluded: true,
      source_ranges: mergeRanges(hitRanges),
      note: 'Normalized token overlap after excluding imports/headers. Standard textbook algorithms naturally produce high overlap; review manually.',
    });
  }

  return matches.sort((a, b) => b.score - a.score).slice(0, 5);
}

function checkStyleConsistency(
  lines: ParsedLine[],
  priorCodes: string[],
  lang: 'python' | 'c'
): AuthenticitySignal[] {
  if (priorCodes.length === 0) return [];
  const countStyle = (srcLines: ParsedLine[]) => {
    const codeText = srcLines.map((l) => l.code).join('\n');
    const snake = (codeText.match(/\b[a-z]+_[a-z]+\b/g) || []).length;
    const camel = (codeText.match(/\b[a-z]+[A-Z][a-zA-Z]+\b/g) || []).length;
    const commentLines = srcLines.filter((l) => l.comment).length;
    const ratio = srcLines.length > 0 ? commentLines / srcLines.length : 0;
    return { snake, camel, ratio };
  };

  const cur = countStyle(lines);
  const prev = countStyle(parseLines(priorCodes[0], lang));

  const prevDom = prev.snake > prev.camel + 2 ? 'snake_case' : prev.camel > prev.snake + 2 ? 'camelCase' : 'mixed';
  const curDom = cur.snake > cur.camel + 2 ? 'snake_case' : cur.camel > cur.snake + 2 ? 'camelCase' : 'mixed';

  const signals: AuthenticitySignal[] = [];
  if (prevDom !== 'mixed' && curDom !== 'mixed' && prevDom !== curDom) {
    signals.push({
      id: 'sig_style_1',
      category: 'style_consistency',
      severity: 'informational',
      description: `Naming convention shifted from ${prevDom} to ${curDom} compared to prior submission.`,
      source_ranges: [makeRange(1)],
      evidence: 'Style changes commonly happen during refactoring, learning, or formatting and do not indicate misconduct.',
      detector_id: 'style-naming-shift',
    });
  }
  if (Math.abs(cur.ratio - prev.ratio) >= 0.25) {
    signals.push({
      id: 'sig_style_2',
      category: 'style_consistency',
      severity: 'informational',
      description: `Comment density changed notably (${Math.round(prev.ratio * 100)}% → ${Math.round(cur.ratio * 100)}%).`,
      source_ranges: [makeRange(1)],
      evidence: 'Variation across revisions is informational only and not proof of authorship change.',
      detector_id: 'style-comment-density',
    });
  }
  return signals;
}

export interface RunAuthenticityInput {
  submissionId: string;
  ownerId: string;
  problem: ProblemId;
  language: 'python' | 'c';
  code: string;
  peerSubmissions?: PeerSubmissionRef[];
  priorStudentCodes?: string[];
}

export interface RunAuthenticityOutput {
  detectorVersion: string;
  signals: AuthenticitySignal[];
  similarityMatches: SimilarityMatch[];
}

export function analyzeCodeAuthenticity(input: RunAuthenticityInput): RunAuthenticityOutput {
  const safeCode = typeof input.code === 'string' ? input.code.slice(0, 16_000) : '';
  const signals: AuthenticitySignal[] = [];
  let similarityMatches: SimilarityMatch[] = [];

  try {
    const lines = parseLines(safeCode, input.language);
    signals.push(...checkStructuralArtifacts(lines, input.language));
    signals.push(...checkDocumentationConsistency(lines, input.language));
    signals.push(...checkApiArtifacts(lines, input.language));
    signals.push(...checkStyleConsistency(lines, input.priorStudentCodes || [], input.language));

    if (input.peerSubmissions && input.peerSubmissions.length > 0) {
      similarityMatches = computeSimilarityMatches(
        input.submissionId,
        input.ownerId,
        input.problem,
        input.language,
        safeCode,
        input.peerSubmissions
      );
      similarityMatches.forEach((m, idx) => {
        signals.push({
          id: `sig_sim_${idx + 1}`,
          category: 'similarity_match',
          severity: m.score >= 0.7 ? 'medium' : 'low',
          description: `Structural token overlap (${Math.round(m.score * 100)}%) with another submission after excluding boilerplate.`,
          source_ranges: m.source_ranges,
          evidence: `Matched ${m.matched_ngrams} normalized 5-token fragments against ${m.matched_submission_id}. Standard textbook patterns may trigger overlap.`,
          detector_id: 'token-similarity',
        });
      });
    }
  } catch {
    signals.push({
      id: 'sig_parser_1',
      category: 'structural_artifact',
      severity: 'informational',
      description: 'Deterministic analysis encountered a parsing issue and stopped safely.',
      source_ranges: [makeRange(1)],
      evidence: 'Source syntax prevented full static inspection.',
      detector_id: 'parser-safe-fallback',
    });
  }

  return {
    detectorVersion: DETECTOR_VERSION,
    signals: signals.slice(0, MAX_SIGNALS),
    similarityMatches,
  };
}

export function extractLineExcerpts(code: string, signals: AuthenticitySignal[]): Array<{ detector_id: string; lines: string; excerpt: string }> {
  const allLines = code.split(/\r?\n/);
  return signals.slice(0, 8).map((sig) => {
    const r = sig.source_ranges[0] || { start_line: 1, end_line: 1 };
    const start = Math.max(1, r.start_line - 1);
    const end = Math.min(allLines.length, r.end_line + 1);
    const excerpt = allLines
      .slice(start - 1, end)
      .map((line, i) => `${start + i}: ${line}`)
      .join('\n')
      .slice(0, 450);
    return {
      detector_id: sig.detector_id,
      lines: `${r.start_line}-${r.end_line}`,
      excerpt,
    };
  });
}
