import { useState } from 'react';
import {
  AlertTriangle,
  Info,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
} from 'lucide-react';
import {
  AuditTrailEntry,
  AuthenticityReportData,
  AuthenticitySignal,
  ReviewStatus,
  SignalReviewDecision,
  analyzeCodeAuthenticity,
  extractLineExcerpts,
} from '../../shared/authenticity.ts';
import {
  StoredSubmission,
  saveAuthenticityReport,
  updateAuthenticityReviewAdmin,
  auth,
} from '../lib/firebase.ts';

interface AuthenticityReportPanelProps {
  submission: StoredSubmission;
  allSubmissions: StoredSubmission[];
  report: AuthenticityReportData | null;
  onReportUpdated: (updated: AuthenticityReportData) => void;
}

const REVIEW_LABELS: Record<ReviewStatus, string> = {
  pending: 'Pending review',
  under_review: 'Under review',
  needs_student_explanation: 'Needs student explanation',
  dismissed: 'Dismissed',
  resolved: 'Resolved',
};

const SEVERITY_COLORS: Record<string, string> = {
  high: 'text-[#ff7a7a]',
  medium: 'text-[#f2c46d]',
  low: 'text-[#7db3f5]',
  informational: 'text-[#9aa5b8]',
};

export function AuthenticityReportPanel({
  submission,
  allSubmissions,
  report,
  onReportUpdated,
}: AuthenticityReportPanelProps) {
  const [signals, setSignals] = useState<AuthenticitySignal[]>(report?.signals ?? []);
  const [similarityMatches, setSimilarityMatches] = useState(report?.similarityMatches ?? []);
  const [reviewStatus, setReviewStatus] = useState<ReviewStatus>(report?.reviewStatus ?? 'pending');
  const [instructorNotes, setInstructorNotes] = useState(report?.instructorNotes ?? '');
  const [auditTrail, setAuditTrail] = useState<AuditTrailEntry[]>(report?.auditTrail ?? []);
  const [aiExplanation, setAiExplanation] = useState(report?.aiExplanation ?? '');
  const [aiQuestions, setAiQuestions] = useState<string[]>(report?.aiQuestions ?? []);
  const [aiUncertainty, setAiUncertainty] = useState(report?.aiUncertainty ?? '');

  const [isRunningCheck, setIsRunningCheck] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleRunAnalysisWithPeers = async () => {
    setIsRunningCheck(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const peers = allSubmissions
        .filter((s) => s.id !== submission.id && s.problem === submission.problem && s.language === submission.language)
        .map((s) => ({
          id: s.id,
          ownerId: s.ownerId,
          problem: s.problem,
          language: s.language,
          code: s.code,
          createdAtMs: s.createdAt?.getTime(),
        }));
      const priorCodes = allSubmissions
        .filter((s) => s.id !== submission.id && s.ownerId === submission.ownerId && s.problem === submission.problem)
        .sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0))
        .map((s) => s.code)
        .slice(0, 1);

      const output = analyzeCodeAuthenticity({
        submissionId: submission.id,
        ownerId: submission.ownerId,
        problem: submission.problem,
        language: submission.language,
        code: submission.code,
        peerSubmissions: peers,
        priorStudentCodes: priorCodes,
      });

      const entry: AuditTrailEntry = {
        at: new Date().toISOString(),
        actor: auth.currentUser?.email || 'admin',
        action: 'peer_similarity_run',
        detail: `Re-ran deterministic checks v${output.detectorVersion} across ${peers.length} peer submission(s): ${output.signals.length} signal(s), ${output.similarityMatches.length} similarity match(es).`,
      };
      const nextTrail = [...auditTrail, entry].slice(-40);

      setSignals(output.signals);
      setSimilarityMatches(output.similarityMatches);
      setAuditTrail(nextTrail);

      if (report) {
        await updateAuthenticityReviewAdmin(submission.id, {
          reviewStatus,
          signals: output.signals,
          instructorNotes,
          auditTrail: nextTrail,
        });
      } else if (auth.currentUser) {
        await saveAuthenticityReport(
          auth.currentUser,
          submission.id,
          submission.problem,
          submission.language,
          output
        );
      }

      onReportUpdated({
        submissionId: submission.id,
        ownerId: submission.ownerId,
        problem: submission.problem,
        language: submission.language,
        detectorVersion: output.detectorVersion,
        reviewStatus,
        signals: output.signals,
        similarityMatches: output.similarityMatches,
        instructorNotes,
        studentResponse: report?.studentResponse ?? '',
        auditTrail: nextTrail,
        aiExplanation: aiExplanation || undefined,
        aiQuestions: aiQuestions.length ? aiQuestions : undefined,
        aiUncertainty: aiUncertainty || undefined,
        createdAt: report?.createdAt ?? new Date(),
        updatedAt: new Date(),
      });
      setStatusMsg(`Checked against ${peers.length} peer submission(s).`);
    } catch {
      setErrorMsg('Could not run authenticity check.');
    } finally {
      setIsRunningCheck(false);
    }
  };

  const handleSetSignalDecision = (sigId: string, decision: SignalReviewDecision) => {
    setSignals((prev) => prev.map((s) => (s.id === sigId ? { ...s, decision } : s)));
  };

  const handleSummarizeWithGemini = async () => {
    if (signals.length === 0) return;
    setIsSummarizing(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const excerpts = extractLineExcerpts(submission.code, signals);
      const res = await fetch('/api/authenticity/explain', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          language: submission.language,
          problem: submission.problem,
          detector_version: report?.detectorVersion ?? '0.1.0',
          signals,
          excerpts,
        }),
      });
      const data = (await res.json()) as {
        summary?: string;
        suggested_questions?: string[];
        uncertainty_notes?: string;
        error?: string;
      };
      if (!res.ok || !data.summary) {
        setErrorMsg(data.error || 'Could not generate explanation.');
        return;
      }
      setAiExplanation(data.summary);
      setAiQuestions(data.suggested_questions || []);
      setAiUncertainty(data.uncertainty_notes || '');
      setStatusMsg('Generated evidence summary. Click Save Review to persist it.');
    } catch {
      setErrorMsg('Network error contacting /api/authenticity/explain.');
    } finally {
      setIsSummarizing(false);
    }
  };

  const handleSaveReview = async () => {
    if (!report) {
      setErrorMsg('Run the deterministic check first to initialize this report.');
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const entry: AuditTrailEntry = {
        at: new Date().toISOString(),
        actor: auth.currentUser?.email || 'admin',
        action: 'review_updated',
        detail: `Status set to "${REVIEW_LABELS[reviewStatus]}".`,
      };
      const nextTrail = [...auditTrail, entry].slice(-40);
      await updateAuthenticityReviewAdmin(submission.id, {
        reviewStatus,
        signals,
        instructorNotes,
        auditTrail: nextTrail,
        aiExplanation: aiExplanation || undefined,
        aiQuestions: aiQuestions.length ? aiQuestions : undefined,
        aiUncertainty: aiUncertainty || undefined,
      });
      setAuditTrail(nextTrail);
      onReportUpdated({
        ...report,
        reviewStatus,
        signals,
        similarityMatches,
        instructorNotes,
        auditTrail: nextTrail,
        aiExplanation: aiExplanation || undefined,
        aiQuestions: aiQuestions.length ? aiQuestions : undefined,
        aiUncertainty: aiUncertainty || undefined,
        updatedAt: new Date(),
      });
      setStatusMsg('Review saved with audit trail entry.');
    } catch {
      setErrorMsg('Failed to save review decision.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Mandatory non-accusatory framing */}
      <div className="flex items-start gap-2.5 rounded-md border border-[#2d3648] bg-[#12161f] p-3 text-xs leading-relaxed text-[#b2bdd0]">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#7db3f5]" />
        <p>
          Observable code artifacts, API checks, documentation mismatches, and structural token overlap only. Source-code-only analysis cannot prove AI authorship and never alters the student&apos;s A+–F grade.
        </p>
      </div>

      {/* Action bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-[#8d98ac] font-mono tabular-nums">
          Detector v{report?.detectorVersion ?? '0.1.0'} · {signals.length} signal(s) · {similarityMatches.length} similarity match(es)
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleRunAnalysisWithPeers()}
            disabled={isRunningCheck}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#303849] bg-[#1a202c] px-3 py-1.5 text-xs font-medium text-[#dce3ee] hover:bg-[#242c3c] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRunningCheck ? 'animate-spin' : ''}`} />
            Run Peer Check
          </button>
          <button
            type="button"
            onClick={() => void handleSummarizeWithGemini()}
            disabled={isSummarizing || signals.length === 0}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#3d3522] bg-[#241f14] px-3 py-1.5 text-xs font-medium text-[#f2cb79] hover:bg-[#2f281a] disabled:opacity-50 cursor-pointer"
          >
            {isSummarizing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            Summarize Findings
          </button>
        </div>
      </div>

      {statusMsg && <p className="text-xs text-[#4be0a3]">{statusMsg}</p>}
      {errorMsg && <p className="text-xs text-[#ff9b9b]">{errorMsg}</p>}

      {/* Optional Gemini evidence-grounded summary */}
      {aiExplanation && (
        <div className="rounded-md border border-[#303849] bg-[#141822] p-3.5 space-y-2 text-xs">
          <p className="font-semibold text-[#e5a93b]">
            Evidence summary (read-only · no authorship verdict)
          </p>
          <p className="leading-relaxed text-[#d5dce8]">{aiExplanation}</p>
          {aiQuestions.length > 0 && (
            <div className="pt-1">
              <p className="font-medium text-[#c5cede]">Suggested oral or modification questions</p>
              <ul className="mt-1 space-y-1 list-disc pl-4 text-[#b4bece]">
                {aiQuestions.map((q, idx) => (
                  <li key={idx}>{q}</li>
                ))}
              </ul>
            </div>
          )}
          {aiUncertainty && (
            <p className="text-[11px] text-[#8d98ac]">
              Context note: {aiUncertainty}
            </p>
          )}
        </div>
      )}

      {/* Student contextual response (if submitted) */}
      {report?.studentResponse && (
        <div className="rounded-md border border-[#2c3b34] bg-[#141d19] p-3 text-xs space-y-1">
          <p className="font-semibold text-[#4be0a3]">Student response</p>
          <p className="leading-relaxed text-[#d5e5dd] whitespace-pre-wrap">
            {report.studentResponse}
          </p>
        </div>
      )}

      {/* Signals list */}
      <div className="space-y-2">
        <h3 className="text-xs font-semibold text-[#c9d2e2]">Deterministic Signals</h3>
        {signals.length === 0 ? (
          <p className="text-xs text-[#8d98ac]">
            No structural, documentation, API, or similarity signals recorded for this submission.
          </p>
        ) : (
          <div className="space-y-2">
            {signals.map((sig) => (
              <div
                key={sig.id}
                className="rounded-md border border-[#262d3c] bg-[#12161f] p-3 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                      <span className={SEVERITY_COLORS[sig.severity] || 'text-[#9aa5b8]'}>
                        {sig.severity.toUpperCase()}
                      </span>
                      <span className="text-[#5d687b]">·</span>
                      <span className="text-[#b8c2d4]">{sig.detector_id}</span>
                      <span className="text-[#5d687b]">·</span>
                      <span className="text-[#8d98ac]">
                        Lines {sig.source_ranges.map((r) => (r.start_line === r.end_line ? r.start_line : `${r.start_line}-${r.end_line}`)).join(', ')}
                      </span>
                    </div>
                    <p className="text-[#e8ecf2]">{sig.description}</p>
                    <p className="text-[#9aa5b8]">{sig.evidence}</p>
                  </div>

                  {/* Per-signal review decision */}
                  <div className="flex shrink-0 items-center gap-1 rounded bg-[#181d28] p-0.5">
                    {(['relevant', 'inconclusive', 'dismissed'] as const).map((dec) => (
                      <button
                        key={dec}
                        type="button"
                        onClick={() => handleSetSignalDecision(sig.id, dec)}
                        className={`rounded px-2 py-1 text-[11px] capitalize cursor-pointer ${
                          sig.decision === dec
                            ? 'bg-[#2a3346] text-[#f4f7fb]'
                            : 'text-[#8490a4] hover:text-[#cbd5e1]'
                        }`}
                      >
                        {dec}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Similarity matches (opaque peer ID only — never exposes peer source code or PII) */}
      {similarityMatches.length > 0 && (
        <div className="space-y-2 border-t border-[#242b38] pt-3">
          <h3 className="text-xs font-semibold text-[#c9d2e2]">
            Similarity Matches (Boilerplate Excluded)
          </h3>
          <div className="space-y-1.5">
            {similarityMatches.map((m) => (
              <div
                key={m.matched_submission_id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#262d3c] bg-[#12161f] px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 text-[#f2c46d]" />
                  <span className="font-mono text-[#e3e9f2]">{m.matched_submission_id}</span>
                  <span className="text-[#8d98ac]">
                    {Math.round(m.score * 100)}% token overlap ({m.matched_ngrams} n-grams)
                  </span>
                </div>
                <span className="font-mono text-[11px] text-[#9aa5b8]">
                  Lines {m.source_ranges.map((r) => `${r.start_line}-${r.end_line}`).join(', ')}
                </span>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-[#7e899c]">
            Peer source code and student identities are not exposed inside similarity matches. Standard textbook patterns can cause overlap.
          </p>
        </div>
      )}

      {/* Instructor Review Form & Save */}
      <div className="space-y-3 border-t border-[#242b38] pt-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-xs text-[#c9d2e2]">
            <span>Review status</span>
            <select
              value={reviewStatus}
              onChange={(e) => setReviewStatus(e.target.value as ReviewStatus)}
              className="rounded-md border border-[#2d3545] bg-[#12161f] px-2.5 py-1.5 text-xs text-[#e3e9f2] outline-none focus:border-[#e5a93b]"
            >
              {(Object.keys(REVIEW_LABELS) as ReviewStatus[]).map((st) => (
                <option key={st} value={st}>
                  {REVIEW_LABELS[st]}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => void handleSaveReview()}
            disabled={isSaving || !report}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#e5a93b] px-3.5 py-1.5 text-xs font-semibold text-[#18130a] hover:bg-[#f0b951] disabled:opacity-50 cursor-pointer"
          >
            {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Save Review
          </button>
        </div>

        <textarea
          value={instructorNotes}
          onChange={(e) => setInstructorNotes(e.target.value)}
          rows={3}
          maxLength={2000}
          placeholder="Add private instructor review notes..."
          className="w-full rounded-md border border-[#2d3545] bg-[#12161f] px-3 py-2 text-xs text-[#e3e9f2] outline-none placeholder:text-[#667185] focus:border-[#e5a93b]"
        />

        {auditTrail.length > 0 && (
          <div className="space-y-1">
            <h4 className="text-[11px] font-semibold text-[#8d98ac]">Audit trail</h4>
            <ul className="max-h-28 overflow-auto space-y-1 text-[11px] text-[#7e899c] font-mono">
              {[...auditTrail].reverse().map((ev, idx) => (
                <li key={idx}>
                  {ev.at.slice(0, 16).replace('T', ' ')} · {ev.actor} · {ev.detail}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
