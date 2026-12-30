import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Lock,
  LogOut,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  AnalysisResponse,
  AnalysisStatus,
  ExecutionIR,
  GradeReport,
  IRDiagnostic,
  PROBLEMS,
  ProblemId,
  SimulationResult,
} from '../shared/ir.ts';
import { detectLanguage } from '../shared/languageAdapter.ts';
import { validateIR } from '../shared/irValidator.ts';
import { simulateIR } from '../shared/simulator.ts';
import { createUngradedReport, gradeIR } from '../shared/grader.ts';
import { PixelStage } from './components/PixelStage.tsx';
import { CodeEditor } from './components/CodeEditor.tsx';
import { SignInScreen } from './components/SignInScreen.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';
import {
  AlreadySubmittedError,
  AuthUser,
  StoredSubmission,
  fetchStudentAuthenticityReports,
  fetchStudentSubmissions,
  getAuthHeaders,
  isUserAdmin,
  loginWithEmail,
  registerWithEmail,
  saveAuthenticityReport,
  saveSubmission,
  signOutUser,
  updateStudentAuthenticityResponse,
} from './lib/clientAuth.ts';
import {
  AuthenticityReportData,
  analyzeCodeAuthenticity,
} from '../shared/authenticity.ts';
import { soundEngine } from './lib/audio.ts';

type ActiveRoute = ProblemId | 'admin';

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [route, setRoute] = useState<ActiveRoute>('dining_philosophers');
  const [codeByProblem, setCodeByProblem] = useState<Record<ProblemId, string>>({
    dining_philosophers: '',
    sleeping_barber: '',
    readers_writers: '',
  });

  // Simulation result derived strictly from validated submission IR
  const [simResult, setSimResult] = useState<SimulationResult | null>(null);
  const [gradeReport, setGradeReport] = useState<GradeReport | null>(null);
  const [eventIndex, setEventIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<number>(2);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);

  // Submission / analysis status
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [analysisStatus, setAnalysisStatus] = useState<AnalysisStatus | null>(null);
  const [strategySummary, setStrategySummary] = useState<string>('');
  const [diagnostics, setDiagnostics] = useState<IRDiagnostic[]>([]);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  // Student's own saved grades & authenticity report context from Firestore
  const [myGrades, setMyGrades] = useState<StoredSubmission[]>([]);
  const [myReports, setMyReports] = useState<Record<string, AuthenticityReportData>>({});
  const [gradesLoading, setGradesLoading] = useState(false);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [responseDraft, setResponseDraft] = useState('');
  const [responseSavedMsg, setResponseSavedMsg] = useState<string | null>(null);
  const [confirmingSubmit, setConfirmingSubmit] = useState(false);

  const playTimerRef = useRef<number | null>(null);

  const isAdmin = isUserAdmin(user);
  const problemId: ProblemId = route === 'admin' ? 'dining_philosophers' : route;
  const problemMeta = useMemo(
    () => PROBLEMS.find((p) => p.id === problemId) || PROBLEMS[0],
    [problemId]
  );

  const existingSubmissionForProblem = useMemo(
    () => myGrades.find((g) => g.problem === problemId) ?? null,
    [myGrades, problemId]
  );
  const isChallengeLocked = !isAdmin && existingSubmissionForProblem !== null;

  const currentCode = isChallengeLocked
    ? existingSubmissionForProblem.code
    : codeByProblem[problemId] || '';
  const detectedLang: 'python' | 'c' | null = useMemo(() => {
    if (isChallengeLocked) return existingSubmissionForProblem.language;
    if (currentCode.trim().length < 6) return null;
    const d = detectLanguage(currentCode);
    return d === 'c' ? 'c' : 'python';
  }, [currentCode, isChallengeLocked, existingSubmissionForProblem]);

  const maxIndex = Math.max(0, (simResult?.events.length ?? 1) - 1);
  const clampedIndex = Math.min(eventIndex, maxIndex);
  const activeEvent = simResult?.events[clampedIndex] || null;
  const activeSnapshot = activeEvent?.snapshot || simResult?.final_snapshot || null;

  const loadUserRecords = useCallback(async () => {
    setGradesLoading(true);
    try {
      const [own, ownReps] = await Promise.all([
        fetchStudentSubmissions(),
        fetchStudentAuthenticityReports(),
      ]);
      setMyGrades(own);
      setMyReports(ownReps);
    } catch {
      setMyGrades([]);
      setMyReports({});
    } finally {
      setGradesLoading(false);
    }
  }, []);

  // Sound preference sync
  useEffect(() => {
    soundEngine.enabled = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    if (isPlaying && activeEvent && clampedIndex > 0) {
      soundEngine.playForEvent(activeEvent.event_type);
    }
  }, [clampedIndex, isPlaying, activeEvent]);

  // Playback loop
  useEffect(() => {
    if (!isPlaying || !simResult) {
      if (playTimerRef.current !== null) {
        window.clearTimeout(playTimerRef.current);
        playTimerRef.current = null;
      }
      return;
    }
    if (clampedIndex >= maxIndex) {
      setIsPlaying(false);
      return;
    }
    const delayMs = Math.max(70, Math.round(500 / speed));
    playTimerRef.current = window.setTimeout(() => {
      setEventIndex((prev) => Math.min(prev + 1, maxIndex));
    }, delayMs);

    return () => {
      if (playTimerRef.current !== null) {
        window.clearTimeout(playTimerRef.current);
        playTimerRef.current = null;
      }
    };
  }, [isPlaying, clampedIndex, maxIndex, speed, simResult]);

  const handleAuthenticated = async (nextUser: AuthUser) => {
    setUser(nextUser);
    setAuthError(null);
    setRoute('dining_philosophers');
    await loadUserRecords();
  };

  const handleLogin = async (email: string, password: string) => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      const nextUser = await loginWithEmail(email, password);
      await handleAuthenticated(nextUser);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Invalid email or password.');
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleRegister = async (email: string, displayName: string, password: string) => {
    setIsSigningIn(true);
    setAuthError(null);
    try {
      const nextUser = await registerWithEmail(email, displayName, password);
      await handleAuthenticated(nextUser);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not create account.');
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    setIsPlaying(false);
    setSimResult(null);
    setGradeReport(null);
    setDiagnostics([]);
    setAnalysisStatus(null);
    setStrategySummary('');
    setSaveMessage(null);
    setMyGrades([]);
    setMyReports({});
    setConfirmingSubmit(false);
    await signOutUser();
    setUser(null);
    setRoute('dining_philosophers');
  };

  const handleRouteChange = (nextRoute: ActiveRoute) => {
    if (nextRoute === 'admin' && !isAdmin) return;
    setIsPlaying(false);
    setConfirmingSubmit(false);
    setRoute(nextRoute);
    if (nextRoute !== 'admin' && nextRoute !== problemId) {
      setSimResult(null);
      setGradeReport(null);
      setEventIndex(0);
      setDiagnostics([]);
      setAnalysisStatus(null);
      setStrategySummary('');
      setSaveMessage(null);
    }
  };

  const handleCodeChange = useCallback(
    (next: string) => {
      if (isChallengeLocked) return;
      setConfirmingSubmit(false);
      setCodeByProblem((prev) => ({
        ...prev,
        [problemId]: next,
      }));
    },
    [problemId, isChallengeLocked]
  );

  const handleRequestSubmit = () => {
    if (!user || route === 'admin' || gradesLoading || isChallengeLocked) return;
    const trimmed = currentCode.trim();
    if (trimmed.length < 8) {
      setDiagnostics([
        {
          code: 'EMPTY_CODE',
          message: 'Paste or write your Python or C solution before submitting.',
          line: null,
          blocking: true,
        },
      ]);
      return;
    }
    if (isAdmin) {
      void handleSubmitAndRun();
      return;
    }
    setConfirmingSubmit(true);
  };

  const handleSubmitAndRun = async () => {
    if (!user || route === 'admin' || gradesLoading || isChallengeLocked) return;
    setConfirmingSubmit(false);
    const trimmed = currentCode.trim();
    if (trimmed.length < 8) {
      setDiagnostics([
        {
          code: 'EMPTY_CODE',
          message: 'Paste or write your Python or C solution before submitting.',
          line: null,
          blocking: true,
        },
      ]);
      return;
    }

    setIsPlaying(false);
    setIsSubmitting(true);
    setSaveMessage(null);
    setDiagnostics([]);
    setStrategySummary('');

    try {
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          problem: problemId,
          code: currentCode,
        }),
      });
      const data = (await res.json()) as AnalysisResponse;
      const resolvedLang: 'python' | 'c' =
        data.detected_language === 'c'
          ? 'c'
          : detectedLang === 'c'
            ? 'c'
            : 'python';

      setAnalysisStatus(data.analysis_status);
      setDiagnostics(data.diagnostics || []);
      setStrategySummary(data.strategy_summary || '');

      let report: GradeReport;
      let deadlocked = false;
      let violationCount = 0;

      if (data.analysis_status === 'ANALYSIS_COMPLETED' && data.ir) {
        const check = validateIR(data.ir as ExecutionIR);
        if (!check.valid) {
          setSimResult(null);
          setDiagnostics((prev) => [...prev, ...check.diagnostics]);
          report = createUngradedReport(
            problemId,
            check.diagnostics.map((d) => d.message).join(' ')
          );
        } else {
          // Fixed deterministic execution for students (no user-configurable seeds)
          const sim = simulateIR(data.ir, {
            seed: 101,
            schedulerMode: 'stress_deadlock',
            maxSteps: 160,
            maxEvents: 220,
          });
          setSimResult(sim);
          setEventIndex(0);
          setIsPlaying(true);
          deadlocked = sim.deadlocked;
          violationCount = sim.violations.length;
          report = gradeIR(data.ir, currentCode);
        }
      } else {
        setSimResult(null);
        const msg =
          data.diagnostics?.[0]?.message ||
          'Code could not be converted to a valid execution trace.';
        report = createUngradedReport(problemId, msg);
      }

      setGradeReport(report);

      // Do not consume a student's one-time submission on provider outages or ungraded rejections.
      if (!isAdmin && report.status === 'UNGRADED') {
        setSaveMessage('Not submitted — fix the issue above and try again.');
        return;
      }

      // Persist grade automatically on the server (enforced one-time per challenge for students)
      try {
        const subId = await saveSubmission({
          problem: problemId,
          language: resolvedLang,
          analysisStatus: data.analysis_status,
          letterGrade: report.letter_grade,
          numericScore: report.numeric_score,
          deadlocked,
          violationCount,
          strategySummary: data.strategy_summary || '',
          code: currentCode,
        });

        // Run deterministic authenticity analysis independently of grading (never alters A+–F score!)
        try {
          const priorCodes = myGrades
            .filter((g) => g.problem === problemId && g.language === resolvedLang)
            .map((g) => g.code)
            .slice(0, 1);
          const authOut = analyzeCodeAuthenticity({
            submissionId: subId,
            ownerId: user.uid,
            problem: problemId,
            language: resolvedLang,
            code: currentCode,
            priorStudentCodes: priorCodes,
          });
          await saveAuthenticityReport(subId, authOut);
        } catch {
          // Authenticity report failure never blocks grading or student workflow
        }

        setSaveMessage(isAdmin ? 'Grade saved.' : 'One-time submission saved.');
        await loadUserRecords();
      } catch (err) {
        if (err instanceof AlreadySubmittedError) {
          setSaveMessage('You have already used your one-time submission for this challenge.');
          await loadUserRecords();
        } else {
          setSaveMessage('Run completed, but saving grade failed.');
        }
      }
    } catch {
      setAnalysisStatus('AI_PROVIDER_ERROR');
      setDiagnostics([
        {
          code: 'NETWORK_ERROR',
          message: 'Could not reach the analysis service. Please try again.',
          line: null,
          blocking: true,
        },
      ]);
      setGradeReport(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleTogglePlay = () => {
    if (!simResult) return;
    if (clampedIndex >= maxIndex) {
      setEventIndex(0);
      setIsPlaying(true);
    } else {
      setIsPlaying((p) => !p);
    }
  };

  const diagnosticLines = useMemo(
    () => diagnostics.map((d) => d.line).filter((n): n is number => typeof n === 'number'),
    [diagnostics]
  );

  // Local Email/Password Sign-In Gate
  if (!user) {
    return (
      <SignInScreen
        onLogin={handleLogin}
        onRegister={handleRegister}
        isSubmitting={isSigningIn}
        error={authError}
        onClearError={() => setAuthError(null)}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#12151b] text-[#e8ecf2]">
      {/* Strict 3-zone header */}
      <header className="sticky top-0 z-30 border-b border-[#222835] bg-[#12151b]/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-8 px-6">
          <button
            type="button"
            onClick={() => handleRouteChange('dining_philosophers')}
            className="font-display text-lg font-semibold tracking-tight text-[#f4f7fb] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Semaphore Quest
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#9aa5b8]">
            {PROBLEMS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleRouteChange(p.id)}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                  route === p.id
                    ? 'border-b border-[#e5a93b] text-[#f4f7fb]'
                    : 'hover:text-[#e8ecf2]'
                }`}
              >
                {p.title}
              </button>
            ))}
            {isAdmin && (
              <button
                type="button"
                onClick={() => handleRouteChange('admin')}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors cursor-pointer ${
                  route === 'admin'
                    ? 'border-b border-[#e5a93b] text-[#f4f7fb]'
                    : 'hover:text-[#e8ecf2]'
                }`}
              >
                Admin
              </button>
            )}
          </nav>

          <div className="flex shrink-0 items-center gap-4">
            <span className="hidden sm:inline text-xs text-[#9aa5b8] whitespace-nowrap max-w-[180px] truncate">
              {user.displayName || user.email}
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#2f3748] px-3 py-1.5 text-xs font-medium text-[#d5dce8] hover:bg-[#1f2532] transition-colors cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </div>
        </div>
      </header>

      {/* Mobile challenge bar */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-[#222835] bg-[#141821] px-4 py-2 md:hidden">
        {PROBLEMS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => handleRouteChange(p.id)}
            className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
              route === p.id ? 'bg-[#252c3b] text-[#f4f7fb]' : 'text-[#8e99ad]'
            }`}
          >
            {p.shortTitle}
          </button>
        ))}
        {isAdmin && (
          <button
            type="button"
            onClick={() => handleRouteChange('admin')}
            className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
              route === 'admin' ? 'bg-[#252c3b] text-[#f4f7fb]' : 'text-[#8e99ad]'
            }`}
          >
            Admin
          </button>
        )}
      </div>

      {route === 'admin' && isAdmin ? (
        <AdminDashboard adminEmail={user.email} />
      ) : (
        <main className="mx-auto max-w-[1440px] px-6 py-6">
          <div className="mb-5">
            <h1 className="font-display text-2xl font-semibold tracking-tight text-[#f4f7fb] sm:text-3xl">
              {problemMeta.title}
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-[#9aa5b8]">
              {problemMeta.goal}
            </p>
          </div>

          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            {/* Left Stage: Pixel-art execution & playback */}
            <section className="space-y-4 lg:col-span-7">
              <PixelStage
                problem={problemId}
                snapshot={activeSnapshot}
                activeEvent={activeEvent}
                isPlaying={isPlaying}
              />

              {/* Minimal playback controls only (no seeds, no scheduler options) */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#2a3140] bg-[#171b24] p-3">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    disabled={!simResult}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#262e3e] px-3.5 text-xs font-semibold text-[#f3f6fb] hover:bg-[#313b50] disabled:opacity-40 transition-colors cursor-pointer"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="h-3.5 w-3.5" />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" />
                        {simResult && clampedIndex >= maxIndex ? 'Replay' : 'Play'}
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsPlaying(false);
                      setEventIndex((p) => Math.max(p - 1, 0));
                    }}
                    disabled={!simResult || clampedIndex <= 0}
                    aria-label="Step backward"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#2d3545] text-[#c5cede] hover:bg-[#222938] disabled:opacity-40 cursor-pointer"
                  >
                    <SkipBack className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsPlaying(false);
                      setEventIndex((p) => Math.min(p + 1, maxIndex));
                    }}
                    disabled={!simResult || clampedIndex >= maxIndex}
                    aria-label="Step forward"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#2d3545] text-[#c5cede] hover:bg-[#222938] disabled:opacity-40 cursor-pointer"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsPlaying(false);
                      setEventIndex(0);
                    }}
                    disabled={!simResult}
                    aria-label="Reset playback"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#2d3545] text-[#c5cede] hover:bg-[#222938] disabled:opacity-40 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSoundEnabled((s) => !s)}
                    aria-label={soundEnabled ? 'Mute sound' : 'Unmute sound'}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#2d3545] text-[#c5cede] hover:bg-[#222938] cursor-pointer"
                  >
                    {soundEnabled ? (
                      <Volume2 className="h-3.5 w-3.5" />
                    ) : (
                      <VolumeX className="h-3.5 w-3.5 text-[#788396]" />
                    )}
                  </button>
                </div>

                <label className="flex items-center gap-2 text-xs text-[#8e99ad]">
                  <span>Speed</span>
                  <select
                    value={speed}
                    onChange={(e) => setSpeed(Number(e.target.value))}
                    className="rounded-md border border-[#2d3545] bg-[#12161f] px-2 py-1 font-mono text-xs text-[#e3e9f2] outline-none focus:border-[#e5a93b]"
                  >
                    <option value={0.5}>0.5×</option>
                    <option value={1}>1×</option>
                    <option value={2}>2×</option>
                    <option value={4}>4×</option>
                  </select>
                </label>
              </div>

              {/* Latest Grade Summary */}
              {gradeReport && (
                <div className="rounded-lg border border-[#2a3140] bg-[#171b24] p-4 space-y-2">
                  <div className="flex items-baseline justify-between gap-4">
                    <div className="flex items-baseline gap-3">
                      <span
                        className={`font-display text-3xl font-bold tabular-nums ${
                          gradeReport.status === 'UNGRADED'
                            ? 'text-[#9aa5b8]'
                            : gradeReport.letter_grade === 'F'
                              ? 'text-[#ff7a7a]'
                              : gradeReport.letter_grade.startsWith('A')
                                ? 'text-[#4be0a3]'
                                : 'text-[#e5a93b]'
                        }`}
                      >
                        {gradeReport.letter_grade}
                      </span>
                      <span className="text-sm font-medium text-[#e8ecf2] tabular-nums">
                        {gradeReport.numeric_score !== null
                          ? `${gradeReport.numeric_score} / 100`
                          : 'Ungraded'}
                      </span>
                    </div>
                    {saveMessage && (
                      <span className="text-xs text-[#8d98ac]">{saveMessage}</span>
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-[#a8b2c4]">
                    {gradeReport.summary}
                  </p>
                  <p className="text-[11px] text-[#758196]">
                    {gradeReport.caveat}
                  </p>
                </div>
              )}

              {/* Student's own saved grades */}
              <div className="rounded-lg border border-[#2a3140] bg-[#171b24] p-4 space-y-3">
                <h2 className="text-xs font-semibold text-[#c9d2e2]">
                  My Recent Grades
                </h2>
                {gradesLoading ? (
                  <p className="text-xs text-[#8d98ac]">Loading your submissions…</p>
                ) : myGrades.length === 0 ? (
                  <p className="text-xs text-[#8d98ac]">
                    No grades recorded yet. Submit your code to see it graded and saved here.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#252c3a] text-[#7e899c]">
                          <th className="pb-2 pr-3 font-medium">Challenge</th>
                          <th className="pb-2 pr-3 font-medium">Language</th>
                          <th className="pb-2 pr-3 font-medium">Outcome</th>
                          <th className="pb-2 text-right font-medium">Grade</th>
                        </tr>
                      </thead>
                      <tbody className="tabular-nums">
                        {myGrades.slice(0, 8).map((g) => {
                          const rep = myReports[g.id];
                          const needsContext = rep?.reviewStatus === 'needs_student_explanation';
                          return (
                            <tr key={g.id} className="border-b border-[#1f2531] last:border-0">
                              <td className="py-2 pr-3 text-[#e8ecf2]">
                                <div>{PROBLEMS.find((p) => p.id === g.problem)?.title ?? g.problem}</div>
                                {needsContext && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRespondingId(g.id);
                                      setResponseDraft(rep.studentResponse || '');
                                      setResponseSavedMsg(null);
                                    }}
                                    className="mt-0.5 text-[11px] font-medium text-[#e5a93b] hover:underline cursor-pointer"
                                  >
                                    Add context response
                                  </button>
                                )}
                              </td>
                              <td className="py-2 pr-3 font-mono uppercase text-[#8f9ab0]">
                                {g.language}
                              </td>
                              <td
                                className={`py-2 pr-3 ${
                                  g.deadlocked
                                    ? 'text-[#ff8787]'
                                    : g.analysisStatus === 'ANALYSIS_COMPLETED'
                                      ? 'text-[#4be0a3]'
                                      : 'text-[#f59f5b]'
                                }`}
                              >
                                {g.deadlocked
                                  ? 'Deadlock'
                                  : g.analysisStatus === 'ANALYSIS_COMPLETED'
                                    ? 'Evaluated'
                                    : 'Check code'}
                              </td>
                              <td className="py-2 text-right font-mono font-semibold text-[#e8ecf2]">
                                {g.letterGrade}
                                {g.numericScore !== null ? ` (${g.numericScore})` : ''}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {respondingId && (
                      <div className="mt-3 space-y-2 rounded-md border border-[#2d3545] bg-[#12161f] p-3 text-xs">
                        <p className="font-medium text-[#e8ecf2]">
                          Optional note for your instructor
                        </p>
                        <p className="text-[11px] text-[#8d98ac]">
                          Your instructor asked for brief context on how you designed or modified this submission. This does not change your automatic grade.
                        </p>
                        <textarea
                          value={responseDraft}
                          onChange={(e) => setResponseDraft(e.target.value)}
                          rows={3}
                          maxLength={1500}
                          placeholder="Briefly explain your approach..."
                          className="w-full rounded-md border border-[#2d3545] bg-[#171b24] px-2.5 py-2 text-xs text-[#e3e9f2] outline-none focus:border-[#e5a93b]"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={async () => {
                                await updateStudentAuthenticityResponse(respondingId, responseDraft);
                                setMyReports((prev) => ({
                                  ...prev,
                                  [respondingId]: {
                                    ...prev[respondingId],
                                    studentResponse: responseDraft,
                                  },
                                }));
                                setResponseSavedMsg('Response saved.');
                                setTimeout(() => setRespondingId(null), 700);
                              }}
                              className="rounded-md bg-[#e5a93b] px-3 py-1.5 text-xs font-semibold text-[#18130a] hover:bg-[#f0b951] cursor-pointer"
                            >
                              Send response
                            </button>
                            <button
                              type="button"
                              onClick={() => setRespondingId(null)}
                              className="rounded-md border border-[#303849] px-3 py-1.5 text-xs text-[#c5cede] hover:bg-[#1f2532] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                          {responseSavedMsg && (
                            <span className="text-[#4be0a3]">{responseSavedMsg}</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* Right Column: Empty Code Editor + Auto-detect Language + Submit */}
            <section className="space-y-4 lg:col-span-5">
              <div className="rounded-lg border border-[#2a3140] bg-[#171b24] p-4 space-y-3.5">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="font-display text-base font-semibold text-[#f1f5f9]">
                    Your Code
                  </h2>
                  <span className="font-mono text-xs text-[#9aa5b8]">
                    {detectedLang
                      ? `Detected: ${detectedLang === 'c' ? 'C' : 'Python'}`
                      : 'Language: auto-detect'}
                  </span>
                </div>

                <CodeEditor
                  code={currentCode}
                  onChange={handleCodeChange}
                  activeLine={activeEvent?.source_line ?? null}
                  diagnosticLines={diagnosticLines}
                  language={detectedLang || 'python'}
                  readOnly={isChallengeLocked}
                  placeholder="Write or paste your Python or C semaphore solution here..."
                />

                {isChallengeLocked && existingSubmissionForProblem ? (
                  <div className="space-y-2 rounded-md border border-[#2f3748] bg-[#12161f] p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#e5a93b]">
                        <Lock className="h-3.5 w-3.5" />
                        One-time submission recorded
                      </span>
                      <span className="font-mono font-semibold text-[#e8ecf2]">
                        {existingSubmissionForProblem.letterGrade}
                        {existingSubmissionForProblem.numericScore !== null
                          ? ` (${existingSubmissionForProblem.numericScore}/100)`
                          : ''}
                      </span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-[#9aa5b8]">
                      Your solution for this challenge is locked and saved. Only your instructor can reset this submission if a retake is allowed.
                    </p>
                  </div>
                ) : confirmingSubmit ? (
                  <div className="space-y-2.5 rounded-md border border-[#5b441d] bg-[#211a10] p-3 text-xs">
                    <p className="leading-relaxed text-[#f2c46d]">
                      You only get one graded submission for this challenge. Once graded, your code and score are locked.
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleSubmitAndRun()}
                        disabled={isSubmitting}
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#e5a93b] px-3.5 py-2 text-xs font-semibold text-[#18130a] hover:bg-[#f0b951] disabled:opacity-50 cursor-pointer"
                      >
                        {isSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Confirm & Submit
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingSubmit(false)}
                        disabled={isSubmitting}
                        className="rounded-md border border-[#3a4253] px-3 py-2 text-xs font-medium text-[#d5dce8] hover:bg-[#1f2532] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={handleRequestSubmit}
                        disabled={isSubmitting || gradesLoading || currentCode.trim().length === 0}
                        className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-md bg-[#e5a93b] px-4 py-2.5 text-xs font-semibold text-[#18130a] hover:bg-[#f0b951] disabled:opacity-50 transition-colors cursor-pointer"
                      >
                        {isSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        {isSubmitting ? 'Analyzing & Running…' : 'Submit & Run'}
                      </button>
                      {currentCode.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleCodeChange('')}
                          className="text-xs text-[#8d98ac] hover:text-[#e8ecf2] cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    {!isAdmin && (
                      <p className="text-[11px] text-[#7e899c]">
                        One graded submission allowed per challenge.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Diagnostics panel */}
              {(diagnostics.length > 0 || strategySummary || analysisStatus) && (
                <div className="rounded-lg border border-[#2a3140] bg-[#171b24] p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-xs font-semibold text-[#c9d2e2]">
                      Feedback
                    </h3>
                    {analysisStatus && (
                      <span className="font-mono text-[11px] text-[#8d98ac]">
                        {analysisStatus.replace(/_/g, ' ')}
                      </span>
                    )}
                  </div>

                  {strategySummary && (
                    <p className="text-xs leading-relaxed text-[#b5bfd0]">
                      {strategySummary}
                    </p>
                  )}

                  {diagnostics.length > 0 ? (
                    <ul className="space-y-1.5 border-t border-[#242b38] pt-2.5 text-xs">
                      {diagnostics.map((d, idx) => (
                        <li
                          key={`${d.code}-${idx}`}
                          className={`flex items-start gap-2 ${
                            d.blocking ? 'text-[#ff9b9b]' : 'text-[#f2c46d]'
                          }`}
                        >
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <div className="min-w-0">
                            <span>
                              {d.line ? `Line ${d.line}: ` : ''}
                              {d.message}
                            </span>
                            {d.suggestion && (
                              <p className="mt-0.5 text-[11px] text-[#9aa5b8]">
                                {d.suggestion}
                              </p>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : analysisStatus === 'ANALYSIS_COMPLETED' ? (
                    <div className="flex items-center gap-2 border-t border-[#242b38] pt-2.5 text-xs text-[#4be0a3]">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Code parsed and validated successfully.</span>
                    </div>
                  ) : null}
                </div>
              )}
            </section>
          </div>
        </main>
      )}
    </div>
  );
}
