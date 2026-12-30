import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AnalysisStatus, LetterGrade, ProblemId } from '../shared/ir.ts';
import type {
  AuditTrailEntry,
  AuthenticitySignal,
  ReviewStatus,
  SimilarityMatch,
} from '../shared/authenticity.ts';

export const ADMIN_EMAIL = 'touillokman14@gmail.com';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_STORE_USERS = 2_000;
const MAX_STORE_SUBMISSIONS = 10_000;

export type UserRole = 'student' | 'admin';

export interface PublicUser {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
}

interface StoredUserInternal extends PublicUser {
  passwordHash: string;
}

export interface StoredSubmissionRecord {
  id: string;
  ownerId: string;
  studentName: string;
  studentEmail: string;
  problem: ProblemId;
  language: 'python' | 'c';
  analysisStatus: AnalysisStatus;
  letterGrade: LetterGrade;
  numericScore: number | null;
  deadlocked: boolean;
  violationCount: number;
  strategySummary: string;
  code: string;
  createdAt: string;
}

export interface StoredAuthenticityRecord {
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
  createdAt: string;
  updatedAt: string;
}

interface StoreShape {
  users: StoredUserInternal[];
  submissions: StoredSubmissionRecord[];
  authenticityReports: Record<string, StoredAuthenticityRecord>;
}

const VALID_PROBLEMS = new Set<ProblemId>([
  'dining_philosophers',
  'sleeping_barber',
  'readers_writers',
]);

const VALID_STATUSES = new Set<AnalysisStatus>([
  'ANALYSIS_COMPLETED',
  'UNSUPPORTED_CODE',
  'AMBIGUOUS_CONTROL_FLOW',
  'MISSING_SYNCHRONIZATION_DETAILS',
  'IR_SCHEMA_INVALID',
  'IR_SEMANTIC_INVALID',
  'AI_PROVIDER_ERROR',
]);

const VALID_GRADES = new Set<LetterGrade>([
  'A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D', 'F', '—',
]);

const VALID_REVIEW_STATUSES = new Set<ReviewStatus>([
  'pending',
  'under_review',
  'needs_student_explanation',
  'dismissed',
  'resolved',
]);

// Ephemeral fallback secret keeps sessions signed securely without hardcoded secrets.
const SESSION_SECRET = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

const BUNDLED_STORE_PATH = path.resolve(process.cwd(), 'data.json');
const RUNTIME_DIR = process.env.VERCEL ? '/tmp' : process.cwd();
const STORE_PATH = path.resolve(RUNTIME_DIR, 'data.json');

// Confine store paths strictly inside their expected directories
if (!BUNDLED_STORE_PATH.startsWith(process.cwd() + path.sep)) {
  throw new Error('Invalid bundled store path.');
}
if (!STORE_PATH.startsWith(RUNTIME_DIR + path.sep)) {
  throw new Error('Invalid runtime store path.');
}

let cachedStore: StoreShape | null = null;

function createEmptyStore(): StoreShape {
  return {
    users: [],
    submissions: [],
    authenticityReports: {},
  };
}

function loadStore(): StoreShape {
  if (cachedStore) return cachedStore;
  const candidates =
    STORE_PATH === BUNDLED_STORE_PATH
      ? [BUNDLED_STORE_PATH]
      : [STORE_PATH, BUNDLED_STORE_PATH];

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const raw = fs.readFileSync(candidate, 'utf8');
        const parsed = JSON.parse(raw) as Partial<StoreShape>;
        cachedStore = {
          users: Array.isArray(parsed.users) ? parsed.users : [],
          submissions: Array.isArray(parsed.submissions) ? parsed.submissions : [],
          authenticityReports:
            parsed.authenticityReports && typeof parsed.authenticityReports === 'object'
              ? parsed.authenticityReports
              : {},
        };
        return cachedStore;
      }
    } catch {
      // Try next candidate or fall back cleanly
    }
  }
  cachedStore = createEmptyStore();
  return cachedStore;
}

export function warmStore(): void {
  loadStore();
}

function persistStore(store: StoreShape): void {
  cachedStore = store;
  try {
    fs.mkdirSync(RUNTIME_DIR, { recursive: true });
    const tmpPath = path.resolve(RUNTIME_DIR, `.data-${process.pid}-${Date.now()}.tmp`);
    if (!tmpPath.startsWith(RUNTIME_DIR + path.sep)) return;
    fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, STORE_PATH);
  } catch {
    // Best-effort persistence (read-only/restricted filesystems keep in-memory state)
  }
}

function safeTrunc(value: unknown, max: number, fallback = ''): string {
  const s = typeof value === 'string' ? value.trim() : fallback;
  return s.length > max ? s.slice(0, max) : s;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  if (email.length < 3 || email.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasswordHash(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derived = crypto.scryptSync(password, salt, keyBuf.length);
    if (keyBuf.length !== derived.length) return false;
    return crypto.timingSafeEqual(keyBuf, derived);
  } catch {
    return false;
  }
}

function timingSafeStringMatch(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a).digest();
  const digestB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function toPublicUser(u: StoredUserInternal): PublicUser {
  return {
    uid: u.uid,
    email: u.email,
    displayName: u.displayName,
    role: u.role,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

export function getEnvAdminPassword(): string {
  const val = process.env.ADMIN_PASSWORD;
  return typeof val === 'string' && val.length > 0 ? val : '';
}

export function isAdminSetupRequired(): boolean {
  if (getEnvAdminPassword().length > 0) return false;
  const store = loadStore();
  return !store.users.some((u) => normalizeEmail(u.email) === ADMIN_EMAIL);
}

export interface SessionPayload {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  exp: number;
}

export function signSessionToken(user: PublicUser): string {
  const payload: SessionPayload = {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  try {
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (
      !payload ||
      typeof payload.uid !== 'string' ||
      typeof payload.email !== 'string' ||
      (payload.role !== 'student' && payload.role !== 'admin') ||
      typeof payload.exp !== 'number' ||
      payload.exp <= Date.now()
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function claimInitialAdminPassword(
  password: string,
  displayNameInput?: string
): { user: PublicUser; token: string } {
  if (getEnvAdminPassword().length > 0) {
    throw new Error('ADMIN_ALREADY_CONFIGURED');
  }
  const store = loadStore();
  if (store.users.some((u) => normalizeEmail(u.email) === ADMIN_EMAIL)) {
    throw new Error('ADMIN_ALREADY_CONFIGURED');
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new Error('INVALID_PASSWORD');
  }
  const now = new Date().toISOString();
  const adminUser: StoredUserInternal = {
    uid: 'admin_primary',
    email: ADMIN_EMAIL,
    displayName: safeTrunc(displayNameInput, 120, 'Instructor') || 'Instructor',
    role: 'admin',
    passwordHash: hashPassword(password),
    createdAt: now,
    updatedAt: now,
  };
  store.users.push(adminUser);
  persistStore(store);
  const pub = toPublicUser(adminUser);
  return { user: pub, token: signSessionToken(pub) };
}

export function registerStudent(
  emailRaw: string,
  displayNameRaw: string,
  password: string
): { user: PublicUser; token: string } {
  const email = normalizeEmail(emailRaw || '');
  if (!isValidEmail(email)) {
    throw new Error('INVALID_EMAIL');
  }
  if (email === ADMIN_EMAIL) {
    throw new Error('EMAIL_RESERVED');
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new Error('INVALID_PASSWORD');
  }
  const displayName = safeTrunc(displayNameRaw, 120, '') || email.split('@')[0];

  const store = loadStore();
  if (store.users.length >= MAX_STORE_USERS) {
    throw new Error('USER_LIMIT_REACHED');
  }
  if (store.users.some((u) => normalizeEmail(u.email) === email)) {
    throw new Error('EMAIL_EXISTS');
  }

  const now = new Date().toISOString();
  const uid = `usr_${crypto.randomBytes(8).toString('hex')}`;
  const created: StoredUserInternal = {
    uid,
    email,
    displayName,
    role: 'student',
    passwordHash: hashPassword(password),
    createdAt: now,
    updatedAt: now,
  };
  store.users.push(created);
  persistStore(store);
  const pub = toPublicUser(created);
  return { user: pub, token: signSessionToken(pub) };
}

export function authenticateUser(
  emailRaw: string,
  password: string
): { user: PublicUser; token: string } | null {
  const email = normalizeEmail(emailRaw || '');
  if (!email || typeof password !== 'string' || password.length === 0 || password.length > 128) {
    return null;
  }

  const store = loadStore();
  const envAdminPass = getEnvAdminPassword();

  // Configured ADMIN_PASSWORD always overrides any stored fallback admin hash.
  if (email === ADMIN_EMAIL && envAdminPass.length > 0) {
    if (!timingSafeStringMatch(password, envAdminPass)) return null;
    const now = new Date().toISOString();
    let existing = store.users.find((u) => normalizeEmail(u.email) === ADMIN_EMAIL);
    if (!existing) {
      existing = {
        uid: 'admin_primary',
        email: ADMIN_EMAIL,
        displayName: 'Instructor',
        role: 'admin',
        passwordHash: '',
        createdAt: now,
        updatedAt: now,
      };
      store.users.push(existing);
    } else {
      existing.role = 'admin';
      existing.updatedAt = now;
    }
    persistStore(store);
    const pub = toPublicUser(existing);
    return { user: pub, token: signSessionToken(pub) };
  }

  const found = store.users.find((u) => normalizeEmail(u.email) === email);
  if (!found || !found.passwordHash) return null;
  if (!verifyPasswordHash(password, found.passwordHash)) return null;

  found.updatedAt = new Date().toISOString();
  persistStore(store);
  const pub = toPublicUser(found);
  return { user: pub, token: signSessionToken(pub) };
}

export function getPublicUserById(uid: string): PublicUser | null {
  const store = loadStore();
  const found = store.users.find((u) => u.uid === uid);
  return found ? toPublicUser(found) : null;
}

export function buildStudentSubmissionId(uid: string, problem: ProblemId): string {
  return `${uid}_${problem}`;
}

export interface CreateSubmissionPayload {
  problem: string;
  language: string;
  analysisStatus: string;
  letterGrade: string;
  numericScore: number | null;
  deadlocked: boolean;
  violationCount: number;
  strategySummary: string;
  code: string;
}

export function createSubmissionRecord(
  caller: SessionPayload,
  input: CreateSubmissionPayload
): StoredSubmissionRecord {
  if (!VALID_PROBLEMS.has(input.problem as ProblemId)) {
    throw new Error('INVALID_SUBMISSION');
  }
  const problem = input.problem as ProblemId;
  const language: 'python' | 'c' = input.language === 'c' ? 'c' : 'python';
  const analysisStatus: AnalysisStatus = VALID_STATUSES.has(input.analysisStatus as AnalysisStatus)
    ? (input.analysisStatus as AnalysisStatus)
    : 'ANALYSIS_COMPLETED';
  const letterGrade: LetterGrade = VALID_GRADES.has(input.letterGrade as LetterGrade)
    ? (input.letterGrade as LetterGrade)
    : '—';
  const code = typeof input.code === 'string' ? input.code.slice(0, 16_000) : '';
  if (code.trim().length < 1) {
    throw new Error('INVALID_SUBMISSION');
  }

  const store = loadStore();
  if (store.submissions.length >= MAX_STORE_SUBMISSIONS) {
    throw new Error('STORE_LIMIT_REACHED');
  }

  const isAdmin = caller.role === 'admin';
  const id = isAdmin
    ? `sub_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`
    : buildStudentSubmissionId(caller.uid, problem);

  // Strict server-side one-time submission check per student per challenge
  if (!isAdmin) {
    const alreadyExists = store.submissions.some(
      (s) => s.id === id || (s.ownerId === caller.uid && s.problem === problem)
    );
    if (alreadyExists) {
      throw new Error('ALREADY_SUBMITTED');
    }
  }

  const numericScore =
    input.numericScore === null || input.numericScore === undefined || !Number.isFinite(input.numericScore)
      ? null
      : Math.max(0, Math.min(100, Math.round(input.numericScore)));

  const record: StoredSubmissionRecord = {
    id,
    ownerId: caller.uid,
    studentName: safeTrunc(caller.displayName || caller.email.split('@')[0], 120, 'Student'),
    studentEmail: safeTrunc(caller.email, 254, ''),
    problem,
    language,
    analysisStatus,
    letterGrade,
    numericScore,
    deadlocked: Boolean(input.deadlocked),
    violationCount: Math.max(0, Math.min(10_000, Math.trunc(Number(input.violationCount) || 0))),
    strategySummary: safeTrunc(input.strategySummary, 600, ''),
    code,
    createdAt: new Date().toISOString(),
  };

  store.submissions.unshift(record);
  persistStore(store);
  return record;
}

export function listSubmissionsForUser(uid: string): StoredSubmissionRecord[] {
  const store = loadStore();
  return store.submissions
    .filter((s) => s.ownerId === uid)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function listAllUsersAdmin(): PublicUser[] {
  const store = loadStore();
  return store.users
    .map(toPublicUser)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export function listAllSubmissionsAdmin(): StoredSubmissionRecord[] {
  const store = loadStore();
  return [...store.submissions].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function listAllAuthenticityReportsAdmin(): Record<string, StoredAuthenticityRecord> {
  const store = loadStore();
  return { ...store.authenticityReports };
}

export function deleteSubmissionByAdmin(submissionId: string): boolean {
  const store = loadStore();
  const prevLen = store.submissions.length;
  store.submissions = store.submissions.filter((s) => s.id !== submissionId);
  if (store.submissions.length === prevLen) return false;
  delete store.authenticityReports[submissionId];
  persistStore(store);
  return true;
}

export function saveInitialAuthenticityReport(
  caller: SessionPayload,
  submissionId: string,
  input: {
    detectorVersion: string;
    signals: AuthenticitySignal[];
    similarityMatches: SimilarityMatch[];
    auditTrail?: AuditTrailEntry[];
  }
): StoredAuthenticityRecord {
  const store = loadStore();
  const sub = store.submissions.find((s) => s.id === submissionId);
  if (!sub) {
    throw new Error('SUBMISSION_NOT_FOUND');
  }
  if (caller.role !== 'admin' && sub.ownerId !== caller.uid) {
    throw new Error('FORBIDDEN');
  }

  const now = new Date().toISOString();
  const sanitizedSignals = (Array.isArray(input.signals) ? input.signals : []).slice(0, 30);
  const sanitizedMatches = (Array.isArray(input.similarityMatches) ? input.similarityMatches : []).slice(0, 10);
  const report: StoredAuthenticityRecord = {
    submissionId: sub.id,
    ownerId: sub.ownerId,
    problem: sub.problem,
    language: sub.language,
    detectorVersion: safeTrunc(input.detectorVersion, 32, '0.1.0'),
    reviewStatus: 'pending',
    signals: sanitizedSignals,
    similarityMatches: sanitizedMatches,
    instructorNotes: '',
    studentResponse: '',
    auditTrail: Array.isArray(input.auditTrail) && input.auditTrail.length > 0
      ? input.auditTrail.slice(-40)
      : [
          {
            at: now,
            actor: 'deterministic-analyzer',
            action: 'report_created',
            detail: `Detector v${safeTrunc(input.detectorVersion, 32, '0.1.0')} recorded ${sanitizedSignals.length} signal(s).`,
          },
        ],
    createdAt: now,
    updatedAt: now,
  };
  store.authenticityReports[sub.id] = report;
  persistStore(store);
  return report;
}

export function listAuthenticityReportsForUser(uid: string): Record<string, StoredAuthenticityRecord> {
  const store = loadStore();
  const out: Record<string, StoredAuthenticityRecord> = {};
  for (const [id, rep] of Object.entries(store.authenticityReports)) {
    if (rep.ownerId === uid) out[id] = rep;
  }
  return out;
}

export function updateAuthenticityReportAdmin(
  submissionId: string,
  input: {
    reviewStatus: ReviewStatus;
    signals: AuthenticitySignal[];
    similarityMatches?: SimilarityMatch[];
    instructorNotes: string;
    auditTrail: AuditTrailEntry[];
    aiExplanation?: string;
    aiQuestions?: string[];
    aiUncertainty?: string;
  }
): StoredAuthenticityRecord {
  const store = loadStore();
  const existing = store.authenticityReports[submissionId];
  if (!existing) {
    throw new Error('REPORT_NOT_FOUND');
  }
  const nextStatus: ReviewStatus = VALID_REVIEW_STATUSES.has(input.reviewStatus)
    ? input.reviewStatus
    : existing.reviewStatus;

  const updated: StoredAuthenticityRecord = {
    ...existing,
    reviewStatus: nextStatus,
    signals: (Array.isArray(input.signals) ? input.signals : existing.signals).slice(0, 30),
    similarityMatches: Array.isArray(input.similarityMatches)
      ? input.similarityMatches.slice(0, 10)
      : existing.similarityMatches,
    instructorNotes: safeTrunc(input.instructorNotes, 2000, ''),
    auditTrail: (Array.isArray(input.auditTrail) ? input.auditTrail : existing.auditTrail).slice(-40),
    updatedAt: new Date().toISOString(),
  };
  if (typeof input.aiExplanation === 'string') {
    updated.aiExplanation = safeTrunc(input.aiExplanation, 1600, '');
  }
  if (Array.isArray(input.aiQuestions)) {
    updated.aiQuestions = input.aiQuestions.slice(0, 6).map((q) => safeTrunc(q, 280, ''));
  }
  if (typeof input.aiUncertainty === 'string') {
    updated.aiUncertainty = safeTrunc(input.aiUncertainty, 800, '');
  }
  store.authenticityReports[submissionId] = updated;
  persistStore(store);
  return updated;
}

export function updateAuthenticityStudentResponse(
  caller: SessionPayload,
  submissionId: string,
  responseText: string
): StoredAuthenticityRecord {
  const store = loadStore();
  const existing = store.authenticityReports[submissionId];
  if (!existing) {
    throw new Error('REPORT_NOT_FOUND');
  }
  if (existing.ownerId !== caller.uid) {
    throw new Error('FORBIDDEN');
  }
  const updated: StoredAuthenticityRecord = {
    ...existing,
    studentResponse: safeTrunc(responseText, 1500, ''),
    updatedAt: new Date().toISOString(),
  };
  store.authenticityReports[submissionId] = updated;
  persistStore(store);
  return updated;
}
