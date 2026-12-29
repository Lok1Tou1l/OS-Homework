import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  User,
  getAuth,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  Timestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { AnalysisStatus, LetterGrade, ProblemId } from '../../shared/ir.ts';
import type {
  AuditTrailEntry,
  AuthenticityReportData,
  AuthenticitySignal,
  ReviewStatus,
  RunAuthenticityOutput,
  SimilarityMatch,
} from '../../shared/authenticity.ts';

export const ADMIN_EMAIL = 'touillokman14@gmail.com';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Mandatory startup connectivity check
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export function isUserAdmin(user: User | null): boolean {
  if (!user || !user.emailVerified || !user.email) return false;
  return user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase();
}

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function signOutUser() {
  return signOut(auth);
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
  photoURL: string;
  email: string;
  createdAt: Date | null;
  updatedAt: Date | null;
}

function toDate(value: unknown): Date | null {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return null;
}

function safeTrunc(str: string | null | undefined, max: number, fallback = ''): string {
  const val = (str ?? fallback).trim();
  return val.length > max ? val.slice(0, max) : val;
}

export async function syncUserProfile(user: User): Promise<void> {
  if (!user.emailVerified || !user.email) return;

  const uid = user.uid;
  const userPath = `users/${uid}`;
  const privatePath = `users/${uid}/private/info`;

  const displayName = safeTrunc(user.displayName || user.email.split('@')[0], 120, 'Student');
  const photoURL = safeTrunc(user.photoURL, 600, '');
  const email = safeTrunc(user.email, 254, '');

  try {
    const userRef = doc(db, 'users', uid);
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid,
        displayName,
        photoURL,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(userRef, {
        displayName,
        photoURL,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  try {
    const privRef = doc(db, 'users', uid, 'private', 'info');
    const privSnap = await getDoc(privRef);
    if (!privSnap.exists()) {
      await setDoc(privRef, {
        uid,
        email,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(privRef, {
        email,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, privatePath);
  }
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

export async function saveSubmission(
  user: User,
  input: SaveSubmissionInput
): Promise<string> {
  const path = 'submissions';
  const id = `sub_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const docRef = doc(db, path, id);

  const numericScore =
    input.numericScore === null || input.numericScore === undefined
      ? null
      : Math.max(0, Math.min(100, Math.round(input.numericScore)));

  const payload = {
    ownerId: user.uid,
    studentName: safeTrunc(user.displayName || user.email?.split('@')[0], 120, 'Student'),
    studentEmail: safeTrunc(user.email, 254, ''),
    problem: input.problem,
    language: input.language,
    analysisStatus: input.analysisStatus,
    letterGrade: input.letterGrade,
    numericScore,
    deadlocked: Boolean(input.deadlocked),
    violationCount: Math.max(0, Math.min(10000, Math.trunc(input.violationCount))),
    strategySummary: safeTrunc(input.strategySummary, 600, ''),
    code: safeTrunc(input.code, 16000, ' '),
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(docRef, payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${path}/${id}`);
  }
}

function mapSubmissionDoc(id: string, data: Record<string, unknown>): StoredSubmission {
  return {
    id,
    ownerId: String(data.ownerId ?? ''),
    studentName: String(data.studentName ?? 'Student'),
    studentEmail: String(data.studentEmail ?? ''),
    problem: (data.problem as ProblemId) || 'dining_philosophers',
    language: data.language === 'c' ? 'c' : 'python',
    analysisStatus: (data.analysisStatus as AnalysisStatus) || 'ANALYSIS_COMPLETED',
    letterGrade: (data.letterGrade as LetterGrade) || '—',
    numericScore: typeof data.numericScore === 'number' ? data.numericScore : null,
    deadlocked: Boolean(data.deadlocked),
    violationCount: typeof data.violationCount === 'number' ? data.violationCount : 0,
    strategySummary: String(data.strategySummary ?? ''),
    code: String(data.code ?? ''),
    createdAt: toDate(data.createdAt),
  };
}

export async function fetchStudentSubmissions(uid: string): Promise<StoredSubmission[]> {
  const path = 'submissions';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapSubmissionDoc(d.id, d.data()))
      .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllSubmissionsAdmin(): Promise<StoredSubmission[]> {
  const path = 'submissions';
  try {
    const q = query(
      collection(db, path),
      orderBy('createdAt', 'desc'),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapSubmissionDoc(d.id, d.data()));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllUsersAdmin(): Promise<StoredUserRecord[]> {
  const path = 'users';
  try {
    const q = query(collection(db, path), limit(200));
    const snap = await getDocs(q);
    const results: StoredUserRecord[] = [];
    for (const d of snap.docs) {
      const data = d.data();
      let email = '';
      try {
        const privSnap = await getDoc(doc(db, 'users', d.id, 'private', 'info'));
        if (privSnap.exists()) {
          email = String(privSnap.data().email ?? '');
        }
      } catch {
        // Ignore single missing private doc
      }
      results.push({
        uid: String(data.uid ?? d.id),
        displayName: String(data.displayName ?? 'Student'),
        photoURL: String(data.photoURL ?? ''),
        email,
        createdAt: toDate(data.createdAt),
        updatedAt: toDate(data.updatedAt),
      });
    }
    return results.sort((a, b) => (b.updatedAt?.getTime() ?? 0) - (a.updatedAt?.getTime() ?? 0));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteSubmissionAdmin(submissionId: string): Promise<void> {
  const path = `submissions/${submissionId}`;
  try {
    await deleteDoc(doc(db, 'submissions', submissionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
  // Best-effort cleanup of companion authenticity report
  try {
    await deleteDoc(doc(db, 'authenticity_reports', submissionId));
  } catch {
    // Report may not exist for older submissions
  }
}

function mapAuthenticityDoc(id: string, data: Record<string, unknown>): AuthenticityReportData {
  return {
    submissionId: String(data.submissionId ?? id),
    ownerId: String(data.ownerId ?? ''),
    problem: (data.problem as ProblemId) || 'dining_philosophers',
    language: data.language === 'c' ? 'c' : 'python',
    detectorVersion: String(data.detectorVersion ?? '0.1.0'),
    reviewStatus: (data.reviewStatus as ReviewStatus) || 'pending',
    signals: Array.isArray(data.signals) ? (data.signals as AuthenticitySignal[]) : [],
    similarityMatches: Array.isArray(data.similarityMatches)
      ? (data.similarityMatches as SimilarityMatch[])
      : [],
    instructorNotes: String(data.instructorNotes ?? ''),
    studentResponse: String(data.studentResponse ?? ''),
    auditTrail: Array.isArray(data.auditTrail) ? (data.auditTrail as AuditTrailEntry[]) : [],
    aiExplanation: typeof data.aiExplanation === 'string' ? data.aiExplanation : undefined,
    aiQuestions: Array.isArray(data.aiQuestions) ? (data.aiQuestions as string[]) : undefined,
    aiUncertainty: typeof data.aiUncertainty === 'string' ? data.aiUncertainty : undefined,
    createdAt: toDate(data.createdAt),
    updatedAt: toDate(data.updatedAt),
  };
}

export async function saveAuthenticityReport(
  user: User,
  submissionId: string,
  problem: ProblemId,
  language: 'python' | 'c',
  output: RunAuthenticityOutput
): Promise<void> {
  const path = `authenticity_reports/${submissionId}`;
  const docRef = doc(db, 'authenticity_reports', submissionId);

  const sanitizedSignals = output.signals.slice(0, 30).map((s) => ({
    id: safeTrunc(s.id, 64, 'sig'),
    category: s.category,
    severity: s.severity,
    description: safeTrunc(s.description, 400, ''),
    source_ranges: s.source_ranges.slice(0, 5),
    evidence: safeTrunc(s.evidence, 500, ''),
    detector_id: safeTrunc(s.detector_id, 64, 'unknown'),
    decision: s.decision || 'unreviewed',
  }));

  const sanitizedMatches = output.similarityMatches.slice(0, 10).map((m) => ({
    matched_submission_id: safeTrunc(m.matched_submission_id, 128, ''),
    similarity_kind: m.similarity_kind,
    score: Math.max(0, Math.min(1, Number(m.score.toFixed(2)))),
    matched_ngrams: Math.max(0, Math.trunc(m.matched_ngrams)),
    boilerplate_excluded: Boolean(m.boilerplate_excluded),
    source_ranges: m.source_ranges.slice(0, 5),
    note: safeTrunc(m.note, 300, ''),
  }));

  try {
    await setDoc(docRef, {
      submissionId,
      ownerId: user.uid,
      problem,
      language,
      detectorVersion: safeTrunc(output.detectorVersion, 32, '0.1.0'),
      reviewStatus: 'pending',
      signals: sanitizedSignals,
      similarityMatches: sanitizedMatches,
      instructorNotes: '',
      studentResponse: '',
      auditTrail: [
        {
          at: new Date().toISOString(),
          actor: 'deterministic-analyzer',
          action: 'report_created',
          detail: `Detector v${output.detectorVersion} recorded ${sanitizedSignals.length} signal(s).`,
        },
      ],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchStudentAuthenticityReports(
  uid: string
): Promise<Record<string, AuthenticityReportData>> {
  const path = 'authenticity_reports';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    const out: Record<string, AuthenticityReportData> = {};
    for (const d of snap.docs) {
      out[d.id] = mapAuthenticityDoc(d.id, d.data());
    }
    return out;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchAllAuthenticityReportsAdmin(): Promise<
  Record<string, AuthenticityReportData>
> {
  const path = 'authenticity_reports';
  try {
    const q = query(collection(db, path), limit(200));
    const snap = await getDocs(q);
    const out: Record<string, AuthenticityReportData> = {};
    for (const d of snap.docs) {
      out[d.id] = mapAuthenticityDoc(d.id, d.data());
    }
    return out;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface AdminReviewUpdateInput {
  reviewStatus: ReviewStatus;
  signals: AuthenticitySignal[];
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
  const path = `authenticity_reports/${submissionId}`;
  const docRef = doc(db, 'authenticity_reports', submissionId);
  const payload: Record<string, unknown> = {
    reviewStatus: input.reviewStatus,
    signals: input.signals.slice(0, 30),
    instructorNotes: safeTrunc(input.instructorNotes, 2000, ''),
    auditTrail: input.auditTrail.slice(-40),
    updatedAt: serverTimestamp(),
  };
  if (input.aiExplanation !== undefined) {
    payload.aiExplanation = safeTrunc(input.aiExplanation, 1600, '');
  }
  if (input.aiQuestions !== undefined) {
    payload.aiQuestions = input.aiQuestions.slice(0, 6).map((q) => safeTrunc(q, 280, ''));
  }
  if (input.aiUncertainty !== undefined) {
    payload.aiUncertainty = safeTrunc(input.aiUncertainty, 800, '');
  }
  try {
    await updateDoc(docRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateStudentAuthenticityResponse(
  submissionId: string,
  responseText: string
): Promise<void> {
  const path = `authenticity_reports/${submissionId}`;
  const docRef = doc(db, 'authenticity_reports', submissionId);
  try {
    await updateDoc(docRef, {
      studentResponse: safeTrunc(responseText, 1500, ''),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

