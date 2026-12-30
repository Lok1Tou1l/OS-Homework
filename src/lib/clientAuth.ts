import type { AnalysisStatus, LetterGrade, ProblemId } from '../../shared/ir.ts';
import type {
  AuditTrailEntry,
  AuthenticityReportData,
  AuthenticitySignal,
  ReviewStatus,
  RunAuthenticityOutput,
  SimilarityMatch,
} from '../../shared/authenticity.ts';

export const ADMIN_EMAIL = 'touillokman14@gmail.com';

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  role: 'student' | 'admin';
  createdAt: string;
  updatedAt: string;
}

export interface StoredSubmission {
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
  createdAt: Date | null;
}

export interface StoredUserRecord {
  uid: string;
  displayName: string;
  email: string;
  role: 'student' | 'admin';
  createdAt: Date | null;
  updatedAt: Date | null;
}

export class AlreadySubmittedError extends Error {
  constructor() {
    super('ALREADY_SUBMITTED');
    this.name = 'AlreadySubmittedError';
  }
}

// Keep session token strictly in memory (never localStorage or sessionStorage).
let activeToken: string | null = null;

export function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) };
  if (activeToken) {
    headers.Authorization = `Bearer ${activeToken}`;
  }
  return headers;
}

export function isUserAdmin(user: AuthUser | null): boolean {
  return Boolean(user && user.role === 'admin');
}

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function mapSubmission(raw: Record<string, unknown>): StoredSubmission {
  return {
    id: String(raw.id ?? ''),
    ownerId: String(raw.ownerId ?? ''),
    studentName: String(raw.studentName ?? 'Student'),
    studentEmail: String(raw.studentEmail ?? ''),
    problem: (raw.problem as ProblemId) || 'dining_philosophers',
    language: raw.language === 'c' ? 'c' : 'python',
    analysisStatus: (raw.analysisStatus as AnalysisStatus) || 'ANALYSIS_COMPLETED',
    letterGrade: (raw.letterGrade as LetterGrade) || '—',
    numericScore: typeof raw.numericScore === 'number' ? raw.numericScore : null,
    deadlocked: Boolean(raw.deadlocked),
    violationCount: typeof raw.violationCount === 'number' ? raw.violationCount : 0,
    strategySummary: String(raw.strategySummary ?? ''),
    code: String(raw.code ?? ''),
    createdAt: parseDate(raw.createdAt),
  };
}

function mapReport(id: string, raw: Record<string, unknown>): AuthenticityReportData {
  return {
    submissionId: String(raw.submissionId ?? id),
    ownerId: String(raw.ownerId ?? ''),
    problem: (raw.problem as ProblemId) || 'dining_philosophers',
    language: raw.language === 'c' ? 'c' : 'python',
    detectorVersion: String(raw.detectorVersion ?? '0.1.0'),
    reviewStatus: (raw.reviewStatus as ReviewStatus) || 'pending',
    signals: Array.isArray(raw.signals) ? (raw.signals as AuthenticitySignal[]) : [],
    similarityMatches: Array.isArray(raw.similarityMatches)
      ? (raw.similarityMatches as SimilarityMatch[])
      : [],
    instructorNotes: String(raw.instructorNotes ?? ''),
    studentResponse: String(raw.studentResponse ?? ''),
    auditTrail: Array.isArray(raw.auditTrail) ? (raw.auditTrail as AuditTrailEntry[]) : [],
    aiExplanation: typeof raw.aiExplanation === 'string' ? raw.aiExplanation : undefined,
    aiQuestions: Array.isArray(raw.aiQuestions) ? (raw.aiQuestions as string[]) : undefined,
    aiUncertainty: typeof raw.aiUncertainty === 'string' ? raw.aiUncertainty : undefined,
    createdAt: parseDate(raw.createdAt),
    updatedAt: parseDate(raw.updatedAt),
  };
}

export async function fetchAuthStatus(): Promise<{
  adminEmail: string;
  adminSetupRequired: boolean;
}> {
  const res = await fetch('/api/auth/status');
  if (!res.ok) {
    return { adminEmail: ADMIN_EMAIL, adminSetupRequired: false };
  }
  return (await res.json()) as { adminEmail: string; adminSetupRequired: boolean };
}

export async function setupInitialAdmin(
  password: string,
  displayName: string
): Promise<AuthUser> {
  const res = await fetch('/api/auth/setup-admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password, displayName }),
  });
  const data = (await res.json()) as { user?: AuthUser; token?: string; error?: string };
  if (!res.ok || !data.user || !data.token) {
    throw new Error(data.error || 'Could not configure admin account.');
  }
  activeToken = data.token;
  return data.user;
}

export async function registerWithEmail(
  email: string,
  displayName: string,
  password: string
): Promise<AuthUser> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, displayName, password }),
  });
  const data = (await res.json()) as { user?: AuthUser; token?: string; error?: string };
  if (!res.ok || !data.user || !data.token) {
    throw new Error(data.error || 'Could not create account.');
  }
  activeToken = data.token;
  return data.user;
}

export async function loginWithEmail(
  email: string,
  password: string
): Promise<AuthUser> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const data = (await res.json()) as { user?: AuthUser; token?: string; error?: string };
  if (!res.ok || !data.user || !data.token) {
    throw new Error(data.error || 'Invalid email or password.');
  }
  activeToken = data.token;
  return data.user;
}

export async function signOutUser(): Promise<void> {
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: getAuthHeaders(),
    });
  } catch {
    // Ignore network errors during sign-out
  }
  activeToken = null;
}

export interface SaveSubmissionInput {
  problem: ProblemId;
  language: 'python' | 'c';
  analysisStatus: AnalysisStatus;
  letterGrade: LetterGrade;
  numericScore: number | null;
  deadlocked: boolean;
  violationCount: number;
  strategySummary: string;
  code: string;
}

export async function saveSubmission(input: SaveSubmissionInput): Promise<string> {
  const res = await fetch('/api/submissions', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  const data = (await res.json()) as {
    submission?: { id: string };
    code?: string;
    error?: string;
  };
  if (res.status === 409 || data.code === 'ALREADY_SUBMITTED') {
    throw new AlreadySubmittedError();
  }
  if (!res.ok || !data.submission?.id) {
    throw new Error(data.error || 'Could not save submission.');
  }
  return data.submission.id;
}

export async function fetchStudentSubmissions(): Promise<StoredSubmission[]> {
  const res = await fetch('/api/submissions/mine', {
    headers: getAuthHeaders(),
  });
  if (!res.ok) throw new Error('Could not load submissions.');
  const data = (await res.json()) as { submissions?: Record<string, unknown>[] };
  return (data.submissions || []).map(mapSubmission);
}

export async function saveAuthenticityReport(
  submissionId: string,
  output: RunAuthenticityOutput,
  auditTrail?: AuditTrailEntry[]
): Promise<AuthenticityReportData> {
  const res = await fetch('/api/authenticity', {
    method: 'POST',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      submissionId,
      detectorVersion: output.detectorVersion,
      signals: output.signals,
      similarityMatches: output.similarityMatches,
      auditTrail,
    }),
  });
  const data = (await res.json()) as { report?: Record<string, unknown>; error?: string };
  if (!res.ok || !data.report) {
    throw new Error(data.error || 'Could not save authenticity report.');
  }
  return mapReport(submissionId, data.report);
}

export async function fetchStudentAuthenticityReports(): Promise<
  Record<string, AuthenticityReportData>
> {
  const res = await fetch('/api/authenticity/mine', {
    headers: getAuthHeaders(),
  });
  if (!res.ok) throw new Error('Could not load reports.');
  const data = (await res.json()) as { reports?: Record<string, Record<string, unknown>> };
  const out: Record<string, AuthenticityReportData> = {};
  for (const [id, raw] of Object.entries(data.reports || {})) {
    out[id] = mapReport(id, raw);
  }
  return out;
}

export async function updateStudentAuthenticityResponse(
  submissionId: string,
  responseText: string
): Promise<void> {
  const res = await fetch(`/api/authenticity/${encodeURIComponent(submissionId)}/response`, {
    method: 'PATCH',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ studentResponse: responseText }),
  });
  if (!res.ok) {
    throw new Error('Could not save response.');
  }
}

export async function fetchAdminOverview(): Promise<{
  submissions: StoredSubmission[];
  users: StoredUserRecord[];
  reports: Record<string, AuthenticityReportData>;
}> {
  const res = await fetch('/api/admin/overview', {
    headers: getAuthHeaders(),
  });
  if (!res.ok) {
    throw new Error('Could not load database records.');
  }
  const data = (await res.json()) as {
    submissions?: Record<string, unknown>[];
    users?: Record<string, unknown>[];
    reports?: Record<string, Record<string, unknown>>;
  };
  const reports: Record<string, AuthenticityReportData> = {};
  for (const [id, raw] of Object.entries(data.reports || {})) {
    reports[id] = mapReport(id, raw);
  }
  return {
    submissions: (data.submissions || []).map(mapSubmission),
    users: (data.users || []).map((u) => ({
      uid: String(u.uid ?? ''),
      displayName: String(u.displayName ?? 'Student'),
      email: String(u.email ?? ''),
      role: u.role === 'admin' ? 'admin' : 'student',
      createdAt: parseDate(u.createdAt),
      updatedAt: parseDate(u.updatedAt),
    })),
    reports,
  };
}

export async function deleteSubmissionAdmin(submissionId: string): Promise<void> {
  const res = await fetch(`/api/admin/submissions/${encodeURIComponent(submissionId)}`, {
    method: 'DELETE',
    headers: getAuthHeaders(),
  });
  if (!res.ok) {
    throw new Error('Failed to delete submission.');
  }
}

export async function fetchAdminBackupJson(): Promise<string> {
  const res = await fetch('/api/admin/export', {
    headers: getAuthHeaders(),
  });
  if (!res.ok) {
    throw new Error('Could not export backup.');
  }
  return res.text();
}

export interface AdminReviewUpdateInput {
  reviewStatus: ReviewStatus;
  signals: AuthenticitySignal[];
  similarityMatches?: SimilarityMatch[];
  instructorNotes: string;
  auditTrail: AuditTrailEntry[];
  aiExplanation?: string;
  aiQuestions?: string[];
  aiUncertainty?: string;
}

export async function updateAuthenticityReviewAdmin(
  submissionId: string,
  input: AdminReviewUpdateInput
): Promise<void> {
  const res = await fetch(`/api/admin/authenticity/${encodeURIComponent(submissionId)}`, {
    method: 'PATCH',
    headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    throw new Error('Could not update authenticity review.');
  }
}
