import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Mail,
  MessageSquareWarning,
  Search,
  Send,
  X,
} from 'lucide-react';
import {
  generateDeletionLetter,
  getDaysRemaining,
  isRequestQuietOrOverdue,
} from '../lib/brokerEngine';
import type {
  DataBroker,
  ExcuseAnalysisResult,
  FamilyMember,
  RemovalRequest,
  RemovalStatus,
} from '../types/homelab';

interface RemovalDashboardViewProps {
  members: FamilyMember[];
  brokers: DataBroker[];
  requests: RemovalRequest[];
  selectedMemberId: string;
  onSendRequest: (requestId: string, customBody?: string) => Promise<void>;
  onSendRebuttal: (requestId: string, subject: string, body: string) => Promise<void>;
  onMarkRemoved: (requestId: string) => Promise<void>;
  onChaseQuiet: () => Promise<number>;
  onClassifyReply: (
    requestId: string,
    replyText: string,
    applyUpdate: boolean,
  ) => Promise<ExcuseAnalysisResult>;
  onNavigateDirectory: () => void;
  onNavigateAccounts: () => void;
}

type StatusFilter = 'all' | 'action' | 'awaiting' | 'queued' | 'removed';

const STATUS_META: Record<
  RemovalStatus,
  { label: string; colorClass: string; kind: 'ok' | 'warn' | 'alert' | 'muted' }
> = {
  queued: { label: 'Queued', colorClass: 'text-slate-600', kind: 'muted' },
  sent: { label: 'Sent · Awaiting', colorClass: 'text-amber-700', kind: 'warn' },
  acknowledged: { label: 'Acknowledged', colorClass: 'text-amber-700', kind: 'warn' },
  rebuttal_needed: { label: 'Needs Rebuttal', colorClass: 'text-red-700', kind: 'alert' },
  rebuttal_sent: { label: 'Rebuttal Sent', colorClass: 'text-amber-700', kind: 'warn' },
  overdue: { label: 'Overdue · Quiet', colorClass: 'text-red-700', kind: 'alert' },
  final_notice: { label: 'Final Notice Sent', colorClass: 'text-red-700', kind: 'alert' },
  confirmed_removed: { label: 'Confirmed Removed', colorClass: 'text-emerald-700', kind: 'ok' },
  regulator_escalated: { label: 'Regulator Filed', colorClass: 'text-red-700', kind: 'alert' },
};

function StatusLabel({ status }: { status: RemovalStatus }) {
  const meta = STATUS_META[status];
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${meta.colorClass}`}>
      {meta.kind === 'ok' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      {meta.kind === 'warn' && <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      {meta.kind === 'alert' && <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      {meta.kind === 'muted' && <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
      <span>{meta.label}</span>
    </span>
  );
}

export function RemovalDashboardView({
  members,
  brokers,
  requests,
  selectedMemberId,
  onSendRequest,
  onSendRebuttal,
  onMarkRemoved,
  onChaseQuiet,
  onClassifyReply,
  onNavigateDirectory,
  onNavigateAccounts,
}: RemovalDashboardViewProps) {
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [chasing, setChasing] = useState(false);
  const [chaseFeedback, setChaseFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [letterModalReqId, setLetterModalReqId] = useState<string | null>(null);
  const [draftBody, setDraftBody] = useState('');
  const [sendingLetter, setSendingLetter] = useState(false);
  const [letterError, setLetterError] = useState<string | null>(null);

  const [replyModalReqId, setReplyModalReqId] = useState<string | null>(null);
  const [replyInput, setReplyInput] = useState('');
  const [replyError, setReplyError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<ExcuseAnalysisResult | null>(null);
  const [rebuttalDraft, setRebuttalDraft] = useState('');
  const [classifying, setClassifying] = useState(false);
  const [sendingRebuttal, setSendingRebuttal] = useState(false);

  const memberMap = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const brokerMap = useMemo(() => new Map(brokers.map((b) => [b.id, b])), [brokers]);

  const scopedRequests = useMemo(() => {
    if (selectedMemberId === 'all') return requests;
    return requests.filter((r) => r.memberId === selectedMemberId);
  }, [requests, selectedMemberId]);

  const metrics = useMemo(() => {
    const total = scopedRequests.length;
    const removed = scopedRequests.filter((r) => r.status === 'confirmed_removed').length;
    const awaiting = scopedRequests.filter((r) =>
      ['sent', 'acknowledged', 'rebuttal_sent'].includes(r.status),
    ).length;
    const actionNeeded = scopedRequests.filter((r) =>
      ['rebuttal_needed', 'overdue', 'final_notice'].includes(r.status),
    ).length;
    const quietEligible = scopedRequests.filter((r) => {
      const check = isRequestQuietOrOverdue(r);
      return check.isOverdue || check.isQuiet;
    }).length;
    const rate = total > 0 ? Math.round((removed / total) * 100) : 0;
    return { total, removed, awaiting, actionNeeded, quietEligible, rate };
  }, [scopedRequests]);

  const filteredRequests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedRequests.filter((req) => {
      if (filter === 'action' && !['rebuttal_needed', 'overdue', 'final_notice'].includes(req.status)) {
        return false;
      }
      if (filter === 'awaiting' && !['sent', 'acknowledged', 'rebuttal_sent'].includes(req.status)) {
        return false;
      }
      if (filter === 'queued' && req.status !== 'queued') {
        return false;
      }
      if (filter === 'removed' && req.status !== 'confirmed_removed') {
        return false;
      }
      if (!q) return true;
      const broker = brokerMap.get(req.brokerId);
      const member = memberMap.get(req.memberId);
      return (
        req.referenceId.toLowerCase().includes(q) ||
        (broker?.name.toLowerCase().includes(q) ?? false) ||
        (broker?.privacyEmail.toLowerCase().includes(q) ?? false) ||
        (member?.fullName.toLowerCase().includes(q) ?? false)
      );
    });
  }, [scopedRequests, filter, search, brokerMap, memberMap]);

  const activeLetterReq = letterModalReqId
    ? requests.find((r) => r.id === letterModalReqId) ?? null
    : null;
  const activeLetterMember = activeLetterReq ? memberMap.get(activeLetterReq.memberId) : null;
  const activeLetterBroker = activeLetterReq ? brokerMap.get(activeLetterReq.brokerId) : null;

  const activeReplyReq = replyModalReqId
    ? requests.find((r) => r.id === replyModalReqId) ?? null
    : null;
  const activeReplyMember = activeReplyReq ? memberMap.get(activeReplyReq.memberId) : null;
  const activeReplyBroker = activeReplyReq ? brokerMap.get(activeReplyReq.brokerId) : null;

  function openLetterModal(req: RemovalRequest) {
    const member = memberMap.get(req.memberId);
    const broker = brokerMap.get(req.brokerId);
    if (member && broker) {
      const generated = generateDeletionLetter(member, broker, req.referenceId);
      setDraftBody(generated.body);
    }
    setLetterError(null);
    setLetterModalReqId(req.id);
  }

  function openReplyModal(req: RemovalRequest) {
    setReplyModalReqId(req.id);
    const lastInbound = [...req.correspondence].reverse().find((c) => c.direction === 'inbound');
    setReplyInput(lastInbound?.body ?? '');
    setReplyError(null);
    setAnalysis(null);
    setRebuttalDraft('');
  }

  async function handleChase() {
    setChasing(true);
    setChaseFeedback(null);
    setActionError(null);
    try {
      const count = await onChaseQuiet();
      setChaseFeedback(
        count > 0
          ? `Dispatched ${count} follow-up or final notice ${count === 1 ? 'letter' : 'letters'}.`
          : 'No quiet (14+ days) or overdue brokers need chasing.',
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to send follow-up emails.');
    } finally {
      setChasing(false);
    }
  }

  async function handleDispatchLetter() {
    if (!activeLetterReq) return;
    setSendingLetter(true);
    setLetterError(null);
    try {
      await onSendRequest(activeLetterReq.id, draftBody);
      setLetterModalReqId(null);
    } catch (err) {
      setLetterError(err instanceof Error ? err.message : 'Unable to send email.');
    } finally {
      setSendingLetter(false);
    }
  }

  async function handleRunClassifier(applyUpdate: boolean) {
    if (!activeReplyReq) return;
    if (replyInput.trim().length < 5) {
      setReplyError('Paste the broker email reply text before analyzing.');
      return;
    }
    setReplyError(null);
    setClassifying(true);
    try {
      const result = await onClassifyReply(activeReplyReq.id, replyInput.trim(), applyUpdate);
      setAnalysis(result);
      setRebuttalDraft(result.rebuttalBody);
    } catch (err) {
      setReplyError(err instanceof Error ? err.message : 'Unable to classify reply.');
    } finally {
      setClassifying(false);
    }
  }

  async function handleSendRebuttal() {
    if (!activeReplyReq || !analysis) return;
    setSendingRebuttal(true);
    setReplyError(null);
    try {
      await onSendRebuttal(activeReplyReq.id, analysis.rebuttalSubject, rebuttalDraft);
      setReplyModalReqId(null);
      setAnalysis(null);
    } catch (err) {
      setReplyError(err instanceof Error ? err.message : 'Unable to send rebuttal.');
    } finally {
      setSendingRebuttal(false);
    }
  }

  return (
    <div className="space-y-4">
      <section
        aria-label="Removal metrics"
        className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-lg overflow-hidden"
      >
        <div className="px-4 py-3.5 border-b border-r lg:border-b-0 border-slate-200">
          <p className="text-xs text-slate-500">Total</p>
          <p className="mt-1 text-xl font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.total}
          </p>
        </div>
        <div className="px-4 py-3.5 border-b lg:border-b-0 lg:border-r border-slate-200">
          <p className="text-xs text-slate-500">Removed</p>
          <p className="mt-1 text-xl font-semibold text-emerald-700 font-mono tabular-nums">
            {metrics.removed}
          </p>
        </div>
        <div className="px-4 py-3.5 border-r border-slate-200">
          <p className="text-xs text-slate-500">Awaiting</p>
          <p className="mt-1 text-xl font-semibold text-amber-700 font-mono tabular-nums">
            {metrics.awaiting}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-xs text-slate-500">Action Needed</p>
          <p className="mt-1 text-xl font-semibold text-red-700 font-mono tabular-nums">
            {metrics.actionNeeded}
          </p>
        </div>
      </section>

      {actionError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-4 px-4 py-2.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss error"
            className="text-red-500 hover:text-red-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {chaseFeedback && (
        <div
          role="status"
          className="flex items-center justify-between gap-4 px-4 py-2.5 text-xs text-slate-800 bg-white border border-slate-200 rounded-lg"
        >
          <span>{chaseFeedback}</span>
          <button
            type="button"
            onClick={() => setChaseFeedback(null)}
            aria-label="Dismiss follow-up notice"
            className="text-slate-400 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="flex flex-col gap-3 p-3.5 border-b border-slate-200 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md overflow-x-auto max-w-full">
            {(
              [
                ['all', `All (${metrics.total})`],
                ['action', `Action (${metrics.actionNeeded})`],
                ['awaiting', `Awaiting (${metrics.awaiting})`],
                ['queued', 'Queued'],
                ['removed', `Removed (${metrics.removed})`],
              ] as Array<[StatusFilter, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  filter === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search..."
                aria-label="Filter removal requests"
                className="w-full sm:w-52 pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
              />
            </div>

            <button
              type="button"
              onClick={handleChase}
              disabled={chasing}
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              {chasing ? 'Chasing...' : `Chase Quiet (${metrics.quietEligible})`}
            </button>
          </div>
        </div>

        {filteredRequests.length === 0 ? (
          <div className="py-10 px-6 text-center space-y-3">
            <p className="text-sm text-slate-600">
              {members.length === 0
                ? 'No family members configured.'
                : filter !== 'all' || search
                  ? 'No matching requests.'
                  : 'No removal requests queued.'}
            </p>
            <div className="flex items-center justify-center gap-2">
              {(filter !== 'all' || search) && (
                <button
                  type="button"
                  onClick={() => {
                    setFilter('all');
                    setSearch('');
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                >
                  Reset
                </button>
              )}
              {members.length === 0 ? (
                <button
                  type="button"
                  onClick={onNavigateAccounts}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md"
                >
                  Add Member
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onNavigateDirectory}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md"
                >
                  Queue Brokers
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Mobile Stacked List (< md) */}
            <div className="md:hidden divide-y divide-slate-200">
              {filteredRequests.map((req) => {
                const broker = brokerMap.get(req.brokerId);
                const member = memberMap.get(req.memberId);
                if (!broker || !member) return null;
                const daysLeft = getDaysRemaining(req.deadlineAt);

                return (
                  <div key={req.id} className="p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-sm text-slate-900 truncate">
                        {broker.name}
                      </span>
                      <StatusLabel status={req.status} />
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                      <span>{member.fullName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{req.referenceId}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {req.status === 'confirmed_removed'
                          ? 'Closed'
                          : daysLeft === null
                            ? 'Not sent'
                            : daysLeft < 0
                              ? `${Math.abs(daysLeft)}d overdue`
                              : `${daysLeft}d left`}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openLetterModal(req)}
                        aria-label={
                          req.status === 'queued'
                            ? `Send letter to ${broker.name}`
                            : `Log for ${broker.name}`
                        }
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
                      >
                        {req.status === 'queued' ? (
                          <>
                            <Send className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Send</span>
                          </>
                        ) : (
                          <>
                            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Log ({req.correspondence.length})</span>
                          </>
                        )}
                      </button>

                      {req.status !== 'queued' && req.status !== 'confirmed_removed' && (
                        <button
                          type="button"
                          onClick={() => openReplyModal(req)}
                          aria-label={`Classify reply from ${broker.name}`}
                          className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                            req.status === 'rebuttal_needed'
                              ? 'text-red-700 bg-red-50/70 border border-red-200 hover:bg-red-100/70'
                              : 'text-slate-700 bg-white border border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <MessageSquareWarning className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Reply</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Data Table (>= md) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-2 px-4 whitespace-nowrap">Broker</th>
                    {selectedMemberId === 'all' && (
                      <th className="py-2 px-4 whitespace-nowrap">Member</th>
                    )}
                    <th className="py-2 px-4 whitespace-nowrap">Reference</th>
                    <th className="py-2 px-4 whitespace-nowrap">Status</th>
                    <th className="py-2 px-4 text-right whitespace-nowrap">Deadline</th>
                    <th className="py-2 px-4 text-right whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {filteredRequests.map((req) => {
                    const broker = brokerMap.get(req.brokerId);
                    const member = memberMap.get(req.memberId);
                    if (!broker || !member) return null;
                    const daysLeft = getDaysRemaining(req.deadlineAt);

                    return (
                      <tr key={req.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2.5 px-4 align-middle max-w-[260px]">
                          <div className="font-medium text-slate-900 truncate">{broker.name}</div>
                        </td>
                        {selectedMemberId === 'all' && (
                          <td className="py-2.5 px-4 align-middle text-xs text-slate-700 whitespace-nowrap">
                            {member.fullName}
                          </td>
                        )}
                        <td className="py-2.5 px-4 align-middle font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {req.referenceId}
                        </td>
                        <td className="py-2.5 px-4 align-middle whitespace-nowrap">
                          <StatusLabel status={req.status} />
                        </td>
                        <td className="py-2.5 px-4 align-middle text-right font-mono text-xs tabular-nums whitespace-nowrap">
                          {req.status === 'confirmed_removed' ? (
                            <span className="text-emerald-700">Closed</span>
                          ) : daysLeft === null ? (
                            <span className="text-slate-400">—</span>
                          ) : daysLeft < 0 ? (
                            <span className="text-red-700 font-semibold">
                              {Math.abs(daysLeft)}d overdue
                            </span>
                          ) : (
                            <span className="text-slate-700">{daysLeft}d left</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 align-middle text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openLetterModal(req)}
                              aria-label={
                                req.status === 'queued'
                                  ? `Send letter to ${broker.name}`
                                  : `Log for ${broker.name}`
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0"
                            >
                              {req.status === 'queued' ? (
                                <>
                                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Send</span>
                                </>
                              ) : (
                                <>
                                  <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                                  <span>Log ({req.correspondence.length})</span>
                                </>
                              )}
                            </button>

                            {req.status !== 'queued' && req.status !== 'confirmed_removed' && (
                              <button
                                type="button"
                                onClick={() => openReplyModal(req)}
                                aria-label={`Classify reply from ${broker.name}`}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                                  req.status === 'rebuttal_needed'
                                    ? 'text-red-700 bg-red-50/70 border border-red-200 hover:bg-red-100/70'
                                    : 'text-slate-700 bg-white border border-slate-200 hover:bg-slate-50'
                                }`}
                              >
                                <MessageSquareWarning className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Reply</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Modal 1: Legal Letter Draft & Correspondence Log */}
      {activeLetterReq && activeLetterMember && activeLetterBroker && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="letter-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
        >
          <div className="w-full max-w-2xl max-h-[86vh] flex flex-col bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden">
            <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-200">
              <div className="min-w-0">
                <h2 id="letter-modal-title" className="text-sm font-semibold text-slate-900 truncate">
                  {activeLetterBroker.name} · {activeLetterReq.referenceId}
                </h2>
                <p className="text-xs text-slate-500 font-mono truncate">
                  {activeLetterBroker.privacyEmail}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLetterModalReqId(null)}
                aria-label="Close letter modal"
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {letterError && (
                <div role="alert" className="px-3 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
                  {letterError}
                </div>
              )}
              {activeLetterReq.status === 'queued' ? (
                <textarea
                  id="deletion-letter-body"
                  aria-label="Deletion letter body"
                  rows={14}
                  value={draftBody}
                  onChange={(e) => setDraftBody(e.target.value)}
                  className="w-full p-3 text-xs font-mono leading-relaxed text-slate-800 bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
                />
              ) : (
                <div className="space-y-3">
                  {activeLetterReq.correspondence.map((entry) => (
                    <div key={entry.id} className="border border-slate-200 rounded-md p-3.5 bg-slate-50/50">
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500 mb-1.5">
                        <span className="font-medium text-slate-800">
                          {entry.direction === 'outbound' ? 'Sent' : 'Received'}
                        </span>
                        <span className="font-mono tabular-nums">
                          {entry.timestamp.slice(0, 16).replace('T', ' ')} UTC
                        </span>
                      </div>
                      <pre className="whitespace-pre-wrap text-xs font-mono text-slate-700 leading-relaxed">
                        {entry.body}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 px-5 py-3 border-t border-slate-200 bg-slate-50/60">
              <a
                href={activeLetterBroker.optOutUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                <span>Opt-out URL</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
              <div className="flex items-center gap-2">
                {activeLetterReq.status !== 'confirmed_removed' && activeLetterReq.status !== 'queued' && (
                  <button
                    type="button"
                    onClick={async () => {
                      await onMarkRemoved(activeLetterReq.id);
                      setLetterModalReqId(null);
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-md whitespace-nowrap"
                  >
                    Mark Removed
                  </button>
                )}
                {activeLetterReq.status === 'queued' && (
                  <button
                    type="button"
                    onClick={handleDispatchLetter}
                    disabled={sendingLetter}
                    className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md whitespace-nowrap"
                  >
                    {sendingLetter ? 'Sending...' : 'Send Request'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLetterModalReqId(null)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal 2: Reply Classifier & Rebuttal */}
      {activeReplyReq && activeReplyMember && activeReplyBroker && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reply-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
        >
          <div className="w-full max-w-2xl max-h-[88vh] flex flex-col bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden">
            <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-200">
              <h2 id="reply-modal-title" className="text-sm font-semibold text-slate-900 truncate">
                Reply · {activeReplyBroker.name} ({activeReplyReq.referenceId})
              </h2>
              <button
                type="button"
                onClick={() => setReplyModalReqId(null)}
                aria-label="Close reply classifier modal"
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="space-y-2">
                <label htmlFor="broker-reply-input" className="block text-xs font-medium text-slate-700">
                  Broker Reply
                </label>
                <textarea
                  id="broker-reply-input"
                  rows={4}
                  value={replyInput}
                  onChange={(e) => setReplyInput(e.target.value)}
                  placeholder="Paste broker reply..."
                  className="w-full p-2.5 text-xs text-slate-900 bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
                />
                {replyError && <p className="text-xs text-red-700">{replyError}</p>}
                <button
                  type="button"
                  onClick={() => handleRunClassifier(true)}
                  disabled={classifying}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md whitespace-nowrap"
                >
                  {classifying ? 'Analyzing...' : 'Classify Reply'}
                </button>
              </div>

              {analysis && (
                <div className="space-y-3 pt-3 border-t border-slate-200">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {analysis.label}
                      {analysis.extractedTicketId ? ` · ${analysis.extractedTicketId}` : ''}
                    </span>
                    <a
                      href={analysis.regulatorUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline"
                    >
                      <span>Regulator</span>
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </a>
                  </div>

                  {analysis.excuseType !== 'compliance_confirmed' && (
                    <textarea
                      id="rebuttal-draft-input"
                      aria-label="Drafted rebuttal"
                      rows={8}
                      value={rebuttalDraft}
                      onChange={(e) => setRebuttalDraft(e.target.value)}
                      className="w-full p-3 text-xs font-mono leading-relaxed text-slate-800 bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
                    />
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-slate-200 bg-slate-50/60">
              <button
                type="button"
                onClick={() => setReplyModalReqId(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
              >
                Close
              </button>
              {analysis && analysis.excuseType !== 'compliance_confirmed' && (
                <button
                  type="button"
                  onClick={handleSendRebuttal}
                  disabled={sendingRebuttal}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md whitespace-nowrap"
                >
                  {sendingRebuttal ? 'Sending...' : 'Send Rebuttal'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
