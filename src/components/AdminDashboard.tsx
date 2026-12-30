import { useEffect, useMemo, useState } from 'react';
import {
  Download,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  StoredSubmission,
  StoredUserRecord,
  deleteSubmissionAdmin,
  fetchAdminBackupJson,
  fetchAdminOverview,
} from '../lib/clientAuth.ts';
import type { AuthenticityReportData } from '../../shared/authenticity.ts';
import { AuthenticityReportPanel } from './AuthenticityReportPanel.tsx';
import { PROBLEMS } from '../../shared/ir.ts';

function formatTime(date: Date | null): string {
  if (!date) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function problemTitle(id: string): string {
  return PROBLEMS.find((p) => p.id === id)?.title ?? id;
}

interface AdminDashboardProps {
  adminEmail: string;
}

export function AdminDashboard({ adminEmail }: AdminDashboardProps) {
  const [subTab, setSubTab] = useState<'grades' | 'users'>('grades');
  const [submissions, setSubmissions] = useState<StoredSubmission[]>([]);
  const [users, setUsers] = useState<StoredUserRecord[]>([]);
  const [reports, setReports] = useState<Record<string, AuthenticityReportData>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [problemFilter, setProblemFilter] = useState<string>('all');
  const [langFilter, setLangFilter] = useState<string>('all');
  const [reviewFilter, setReviewFilter] = useState<string>('all');
  const [selectedSub, setSelectedSub] = useState<StoredSubmission | null>(null);
  const [modalTab, setModalTab] = useState<'code' | 'authenticity'>('code');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const overview = await fetchAdminOverview();
      setSubmissions(overview.submissions);
      setUsers(overview.users);
      setReports(overview.reports);
    } catch {
      setError('Could not load database records. Ensure you are signed in with the admin account.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const filteredSubmissions = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return submissions.filter((s) => {
      if (problemFilter !== 'all' && s.problem !== problemFilter) return false;
      if (langFilter !== 'all' && s.language !== langFilter) return false;
      if (reviewFilter !== 'all') {
        const repStatus = reports[s.id]?.reviewStatus ?? 'pending';
        if (repStatus !== reviewFilter) return false;
      }
      if (!q) return true;
      return (
        s.studentName.toLowerCase().includes(q) ||
        s.studentEmail.toLowerCase().includes(q) ||
        s.letterGrade.toLowerCase().includes(q) ||
        s.analysisStatus.toLowerCase().includes(q)
      );
    });
  }, [submissions, reports, searchTerm, problemFilter, langFilter, reviewFilter]);

  const stats = useMemo(() => {
    const graded = submissions.filter((s) => typeof s.numericScore === 'number');
    const avg =
      graded.length > 0
        ? Math.round(graded.reduce((sum, s) => sum + (s.numericScore ?? 0), 0) / graded.length)
        : null;
    const deadlocks = submissions.filter((s) => s.deadlocked).length;
    const uniqueStudents = new Set(submissions.map((s) => s.ownerId)).size;
    return {
      total: submissions.length,
      uniqueStudents,
      avg,
      deadlocks,
    };
  }, [submissions]);

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await deleteSubmissionAdmin(id);
      setSubmissions((prev) => prev.filter((s) => s.id !== id));
      setReports((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      if (selectedSub?.id === id) setSelectedSub(null);
    } catch {
      setError('Failed to delete submission record.');
    } finally {
      setDeletingId(null);
    }
  };

  const [exportingBackup, setExportingBackup] = useState(false);

  const downloadBlob = (content: string, mime: string, filename: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  // Prevent CSV formula injection in spreadsheet apps
  const csvCell = (v: unknown): string => {
    const raw = String(v ?? '');
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  };

  const handleExportGradesCsv = () => {
    const header = [
      'Student Name',
      'Student Email',
      'Problem',
      'Language',
      'Status',
      'Grade',
      'Score',
      'Deadlocked',
      'Violations',
      'Signals',
      'Review Status',
      'Submitted At',
    ];
    const rows = filteredSubmissions.map((s) => {
      const rep = reports[s.id];
      return [
        s.studentName,
        s.studentEmail,
        problemTitle(s.problem),
        s.language,
        s.analysisStatus,
        s.letterGrade,
        s.numericScore ?? '',
        s.deadlocked ? 'Yes' : 'No',
        s.violationCount,
        rep?.signals.length ?? 0,
        rep?.reviewStatus ?? 'pending',
        s.createdAt?.toISOString() ?? '',
      ]
        .map(csvCell)
        .join(',');
    });
    downloadBlob(
      [header.map(csvCell).join(','), ...rows].join('\n'),
      'text/csv;charset=utf-8;',
      'semaphore-quest-grades.csv'
    );
  };

  const handleExportStudentsCsv = () => {
    const header = [
      'Name',
      'Email',
      'Role',
      'User ID',
      'Submissions',
      'Average Score',
      'Created At',
      'Last Active',
    ];
    const rows = users.map((u) => {
      const userSubs = submissions.filter((s) => s.ownerId === u.uid);
      const scored = userSubs.filter((s) => typeof s.numericScore === 'number');
      const avg =
        scored.length > 0
          ? Math.round(scored.reduce((sum, s) => sum + (s.numericScore ?? 0), 0) / scored.length)
          : '';
      return [
        u.displayName,
        u.email,
        u.role,
        u.uid,
        userSubs.length,
        avg,
        u.createdAt?.toISOString() ?? '',
        u.updatedAt?.toISOString() ?? '',
      ]
        .map(csvCell)
        .join(',');
    });
    downloadBlob(
      [header.map(csvCell).join(','), ...rows].join('\n'),
      'text/csv;charset=utf-8;',
      'semaphore-quest-students.csv'
    );
  };

  const handleExportBackupJson = async () => {
    setExportingBackup(true);
    setError(null);
    try {
      const json = await fetchAdminBackupJson();
      downloadBlob(json, 'application/json;charset=utf-8;', 'semaphore-quest-backup.json');
    } catch {
      setError('Could not export JSON backup.');
    } finally {
      setExportingBackup(false);
    }
  };

  return (
    <main className="mx-auto max-w-[1320px] space-y-6 px-6 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[#f4f7fb]">
            Admin Grades & Database
          </h1>
          <p className="mt-1 text-sm text-[#9aa5b8]">
            View and export student submissions, grades, and registered accounts stored on the server.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportGradesCsv}
            disabled={filteredSubmissions.length === 0}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#303849] bg-[#1a202c] px-3 py-2 text-xs font-medium text-[#dce3ee] hover:bg-[#232b3b] disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Grades CSV
          </button>
          <button
            type="button"
            onClick={handleExportStudentsCsv}
            disabled={users.length === 0}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#303849] bg-[#1a202c] px-3 py-2 text-xs font-medium text-[#dce3ee] hover:bg-[#232b3b] disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Students CSV
          </button>
          <button
            type="button"
            onClick={() => void handleExportBackupJson()}
            disabled={exportingBackup}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-[#303849] bg-[#1a202c] px-3 py-2 text-xs font-medium text-[#dce3ee] hover:bg-[#232b3b] disabled:opacity-50 cursor-pointer"
          >
            {exportingBackup ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            Backup JSON
          </button>
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#e5a93b] px-3.5 py-2 text-xs font-semibold text-[#18130a] hover:bg-[#f0b951] disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Summary metrics strip */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-lg border border-[#2a3140] bg-[#171b24] p-4">
          <p className="text-xs text-[#8d98ac]">Submissions</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-[#f4f7fb]">
            {stats.total}
          </p>
        </div>
        <div className="rounded-lg border border-[#2a3140] bg-[#171b24] p-4">
          <p className="text-xs text-[#8d98ac]">Registered Users</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-[#f4f7fb]">
            {users.length}
          </p>
        </div>
        <div className="rounded-lg border border-[#2a3140] bg-[#171b24] p-4">
          <p className="text-xs text-[#8d98ac]">Average Score</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-[#4be0a3]">
            {stats.avg !== null ? `${stats.avg}/100` : '—'}
          </p>
        </div>
        <div className="rounded-lg border border-[#2a3140] bg-[#171b24] p-4">
          <p className="text-xs text-[#8d98ac]">Deadlocks Observed</p>
          <p className="mt-1 font-display text-2xl font-semibold tabular-nums text-[#ff8787]">
            {stats.deadlocks}
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-[#592b2e] bg-[#281517] px-4 py-3 text-xs text-[#ff9b9b]">
          {error}
        </div>
      )}

      {/* Database table card */}
      <div className="rounded-lg border border-[#2a3140] bg-[#171b24]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#242b38] px-4 py-3">
          <div className="flex items-center gap-1 rounded-md bg-[#11151d] p-0.5">
            <button
              type="button"
              onClick={() => setSubTab('grades')}
              className={`whitespace-nowrap shrink-0 rounded px-3 py-1.5 text-xs font-medium cursor-pointer ${
                subTab === 'grades' ? 'bg-[#262e3e] text-[#f4f7fb]' : 'text-[#8c97aa] hover:text-[#dbe2ee]'
              }`}
            >
              Grades ({submissions.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('users')}
              className={`whitespace-nowrap shrink-0 rounded px-3 py-1.5 text-xs font-medium cursor-pointer ${
                subTab === 'users' ? 'bg-[#262e3e] text-[#f4f7fb]' : 'text-[#8c97aa] hover:text-[#dbe2ee]'
              }`}
            >
              Users ({users.length})
            </button>
          </div>

          {subTab === 'grades' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6e798d]" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search student or email"
                  className="rounded-md border border-[#2d3545] bg-[#12161f] py-1.5 pl-8 pr-3 text-xs text-[#e3e9f2] outline-none placeholder:text-[#667185] focus:border-[#e5a93b]"
                />
              </div>

              <select
                value={problemFilter}
                onChange={(e) => setProblemFilter(e.target.value)}
                className="rounded-md border border-[#2d3545] bg-[#12161f] px-2.5 py-1.5 text-xs text-[#e3e9f2] outline-none focus:border-[#e5a93b]"
              >
                <option value="all">All challenges</option>
                {PROBLEMS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>

              <select
                value={langFilter}
                onChange={(e) => setLangFilter(e.target.value)}
                className="rounded-md border border-[#2d3545] bg-[#12161f] px-2.5 py-1.5 text-xs text-[#e3e9f2] outline-none focus:border-[#e5a93b]"
              >
                <option value="all">All languages</option>
                <option value="python">Python</option>
                <option value="c">C</option>
              </select>

              <select
                value={reviewFilter}
                onChange={(e) => setReviewFilter(e.target.value)}
                className="rounded-md border border-[#2d3545] bg-[#12161f] px-2.5 py-1.5 text-xs text-[#e3e9f2] outline-none focus:border-[#e5a93b]"
              >
                <option value="all">All reviews</option>
                <option value="pending">Pending</option>
                <option value="under_review">Under review</option>
                <option value="needs_student_explanation">Needs explanation</option>
                <option value="dismissed">Dismissed</option>
                <option value="resolved">Resolved</option>
              </select>
            </div>
          )}
        </div>

        <div className="overflow-x-auto p-4">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#8d98ac]">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading records…
            </div>
          ) : subTab === 'grades' ? (
            filteredSubmissions.length === 0 ? (
              <p className="py-10 text-center text-sm text-[#8d98ac]">
                No matching submissions found.
              </p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#252c3a] text-[#7e899c]">
                    <th className="pb-2.5 pr-3 font-medium">Student</th>
                    <th className="pb-2.5 pr-3 font-medium">Challenge</th>
                    <th className="pb-2.5 pr-3 font-medium">Language</th>
                    <th className="pb-2.5 pr-3 font-medium">Status</th>
                    <th className="pb-2.5 pr-3 font-medium">Signals</th>
                    <th className="pb-2.5 pr-3 font-medium text-right">Grade</th>
                    <th className="pb-2.5 pr-3 font-medium">Submitted</th>
                    <th className="pb-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {filteredSubmissions.map((s) => {
                    const rep = reports[s.id];
                    const sigCount = rep?.signals.length ?? 0;
                    const repLabel = rep ? rep.reviewStatus.replace(/_/g, ' ') : 'not run';
                    return (
                      <tr key={s.id} className="border-b border-[#1f2531] last:border-0">
                        <td className="py-3 pr-3">
                          <p className="font-medium text-[#e8ecf2]">{s.studentName}</p>
                          <p className="text-[11px] text-[#7e899c]">{s.studentEmail}</p>
                        </td>
                        <td className="py-3 pr-3 text-[#c5cede]">{problemTitle(s.problem)}</td>
                        <td className="py-3 pr-3 font-mono uppercase text-[#9aa5b8]">{s.language}</td>
                        <td
                          className={`py-3 pr-3 ${
                            s.deadlocked
                              ? 'text-[#ff8787]'
                              : s.analysisStatus === 'ANALYSIS_COMPLETED'
                                ? 'text-[#4be0a3]'
                                : 'text-[#f59f5b]'
                          }`}
                        >
                          {s.deadlocked ? 'Deadlock' : s.analysisStatus.replace(/_/g, ' ')}
                        </td>
                        <td className="py-3 pr-3 text-[#a8b2c4]">
                          <span className="font-mono">{sigCount}</span>
                          <span className="mx-1 text-[#5d687b]">·</span>
                          <span className="capitalize">{repLabel}</span>
                        </td>
                        <td className="py-3 pr-3 text-right font-mono font-semibold text-[#e8ecf2]">
                          {s.letterGrade}
                          {s.numericScore !== null ? ` (${s.numericScore})` : ''}
                        </td>
                        <td className="py-3 pr-3 text-[#8d98ac]">{formatTime(s.createdAt)}</td>
                        <td className="py-3 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedSub(s);
                                setModalTab('authenticity');
                              }}
                              className="whitespace-nowrap rounded border border-[#303849] px-2.5 py-1 text-xs font-medium text-[#d5dce8] hover:bg-[#232b3b] cursor-pointer"
                            >
                              Inspect
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDelete(s.id)}
                              disabled={deletingId === s.id}
                              title="Delete submission (allows student retake)"
                              aria-label={`Delete submission from ${s.studentName} to allow retake`}
                              className="rounded border border-[#4a262a] p-1 text-[#ff8f8f] hover:bg-[#31181b] disabled:opacity-50 cursor-pointer"
                            >
                              {deletingId === s.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          ) : users.length === 0 ? (
            <p className="py-10 text-center text-sm text-[#8d98ac]">
              No registered users yet.
            </p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#252c3a] text-[#7e899c]">
                  <th className="pb-2.5 pr-3 font-medium">Name</th>
                  <th className="pb-2.5 pr-3 font-medium">Email</th>
                  <th className="pb-2.5 pr-3 font-medium">User ID</th>
                  <th className="pb-2.5 pr-3 font-medium text-right">Runs</th>
                  <th className="pb-2.5 font-medium">Last Active</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {users.map((u) => {
                  const runCount = submissions.filter((s) => s.ownerId === u.uid).length;
                  return (
                    <tr key={u.uid} className="border-b border-[#1f2531] last:border-0">
                      <td className="py-3 pr-3 font-medium text-[#e8ecf2]">{u.displayName}</td>
                      <td className="py-3 pr-3 text-[#c5cede]">{u.email || '—'}</td>
                      <td className="py-3 pr-3 font-mono text-[11px] text-[#7e899c]">{u.uid}</td>
                      <td className="py-3 pr-3 text-right font-mono text-[#e8ecf2]">{runCount}</td>
                      <td className="py-3 text-[#8d98ac]">{formatTime(u.updatedAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Submission code inspector drawer */}
      {selectedSub && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Submission inspector"
        >
          <div className="max-h-[88vh] w-full max-w-4xl overflow-hidden rounded-lg border border-[#2f3748] bg-[#161a23] flex flex-col">
            <div className="flex items-start justify-between gap-4 border-b border-[#252c3a] px-5 py-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#f4f7fb]">
                  {selectedSub.studentName} — {problemTitle(selectedSub.problem)}
                </h2>
                <p className="mt-0.5 text-xs text-[#8d98ac]">
                  {selectedSub.studentEmail} · {selectedSub.language.toUpperCase()} · Grade {selectedSub.letterGrade}
                  {selectedSub.numericScore !== null ? ` (${selectedSub.numericScore}/100)` : ''} · {formatTime(selectedSub.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSub(null)}
                aria-label="Close inspector"
                className="rounded-md p-1.5 text-[#9aa5b8] hover:bg-[#242c3b] hover:text-[#f4f7fb] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-center gap-1 border-b border-[#242b38] bg-[#131720] px-5 py-2">
              <button
                type="button"
                onClick={() => setModalTab('authenticity')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                  modalTab === 'authenticity' ? 'bg-[#262e3e] text-[#f4f7fb]' : 'text-[#8c97aa] hover:text-[#dbe2ee]'
                }`}
              >
                Authenticity Report
              </button>
              <button
                type="button"
                onClick={() => setModalTab('code')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                  modalTab === 'code' ? 'bg-[#262e3e] text-[#f4f7fb]' : 'text-[#8c97aa] hover:text-[#dbe2ee]'
                }`}
              >
                Submitted Code
              </button>
            </div>
            <div className="overflow-auto p-5 space-y-4">
              {modalTab === 'code' ? (
                <>
                  {selectedSub.strategySummary && (
                    <p className="text-xs leading-relaxed text-[#c5cede]">
                      {selectedSub.strategySummary}
                    </p>
                  )}
                  <pre className="overflow-x-auto rounded-lg border border-[#262d3c] bg-[#0f1218] p-4 font-mono text-xs leading-relaxed text-[#e3e9f2]">
                    {selectedSub.code}
                  </pre>
                </>
              ) : (
                <AuthenticityReportPanel
                  key={selectedSub.id}
                  submission={selectedSub}
                  allSubmissions={submissions}
                  report={reports[selectedSub.id] ?? null}
                  adminEmail={adminEmail}
                  onReportUpdated={(updated) =>
                    setReports((prev) => ({ ...prev, [updated.submissionId]: updated }))
                  }
                />
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
