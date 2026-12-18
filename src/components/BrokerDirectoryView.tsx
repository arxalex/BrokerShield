import { useMemo, useState } from 'react';
import { ExternalLink, Plus, Search } from 'lucide-react';
import type {
  BrokerCategory,
  BrokerRegistrySource,
  DataBroker,
  FamilyMember,
  RemovalRequest,
} from '../types/homelab';

interface BrokerDirectoryViewProps {
  brokers: DataBroker[];
  members: FamilyMember[];
  requests: RemovalRequest[];
  selectedMemberId: string;
  onQueueBrokers: (memberId: string, brokerIds: string[]) => Promise<number>;
  onNavigateAccounts: () => void;
}

const REGISTRIES: Array<BrokerRegistrySource | 'ALL'> = [
  'ALL',
  'CA CPPA',
  'TX Registry',
  'OR Registry',
  'VT Registry',
];

const CATEGORIES: Array<BrokerCategory | 'ALL'> = [
  'ALL',
  'People Search',
  'Consumer Marketing',
  'Identity Graph',
  'B2B Intelligence',
  'Risk & Background',
];

export function BrokerDirectoryView({
  brokers,
  members,
  requests,
  selectedMemberId,
  onQueueBrokers,
  onNavigateAccounts,
}: BrokerDirectoryViewProps) {
  const defaultTarget =
    selectedMemberId !== 'all' ? selectedMemberId : members[0]?.id ?? '';
  const [targetMemberId, setTargetMemberId] = useState(defaultTarget);
  const [registryFilter, setRegistryFilter] = useState<BrokerRegistrySource | 'ALL'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<BrokerCategory | 'ALL'>('ALL');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [queuing, setQueuing] = useState(false);

  const effectiveMemberId = members.some((m) => m.id === targetMemberId)
    ? targetMemberId
    : members[0]?.id ?? '';

  const trackedForMember = useMemo(() => {
    return new Set(
      requests.filter((r) => r.memberId === effectiveMemberId).map((r) => r.brokerId),
    );
  }, [requests, effectiveMemberId]);

  const filteredBrokers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return brokers.filter((b) => {
      if (registryFilter !== 'ALL' && !b.registries.includes(registryFilter)) return false;
      if (categoryFilter !== 'ALL' && b.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        b.name.toLowerCase().includes(q) ||
        b.privacyEmail.toLowerCase().includes(q) ||
        b.notes.toLowerCase().includes(q)
      );
    });
  }, [brokers, registryFilter, categoryFilter, search]);

  function toggleBroker(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  async function handleQueueSelected() {
    if (!effectiveMemberId || selectedIds.length === 0) return;
    setQueuing(true);
    setFeedback(null);
    try {
      const added = await onQueueBrokers(effectiveMemberId, selectedIds);
      const memberName = members.find((m) => m.id === effectiveMemberId)?.fullName ?? 'member';
      setFeedback(`Queued ${added} new data broker request${added === 1 ? '' : 's'} for ${memberName}.`);
      setSelectedIds([]);
    } finally {
      setQueuing(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {members.length === 0 ? (
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <span>Add a family member before queueing brokers.</span>
            <button
              type="button"
              onClick={onNavigateAccounts}
              className="text-[#1D4ED8] font-medium hover:underline"
            >
              Add Member
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <label htmlFor="directory-target-member" className="text-xs font-medium text-slate-600 whitespace-nowrap">
              Member
            </label>
            <select
              id="directory-target-member"
              value={effectiveMemberId}
              onChange={(e) => {
                setTargetMemberId(e.target.value);
                setSelectedIds([]);
              }}
              className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-md text-slate-900"
            >
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.fullName}
                </option>
              ))}
            </select>
          </div>
        )}

        <button
          type="button"
          onClick={handleQueueSelected}
          disabled={!effectiveMemberId || selectedIds.length === 0 || queuing}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-40 rounded-md whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Queue Selected ({selectedIds.length})</span>
        </button>
      </div>

      {feedback && (
        <div role="status" className="px-3.5 py-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md">
          {feedback}
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-3.5 border-b border-slate-200">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md overflow-x-auto max-w-full">
            {REGISTRIES.map((reg) => (
              <button
                key={reg}
                type="button"
                onClick={() => setRegistryFilter(reg)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  registryFilter === reg
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {reg === 'ALL' ? 'All' : reg}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <select
              aria-label="Filter by broker category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as BrokerCategory | 'ALL')}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
            >
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat === 'ALL' ? 'All Categories' : cat}
                </option>
              ))}
            </select>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search..."
                aria-label="Search data brokers"
                className="w-full sm:w-48 pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                <th className="py-2 px-4 w-10">
                  <span className="sr-only">Select</span>
                </th>
                <th className="py-2 px-4">Broker</th>
                <th className="py-2 px-4">Privacy Email</th>
                <th className="py-2 px-4">Category</th>
                <th className="py-2 px-4 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {filteredBrokers.map((broker) => {
                const alreadyTracked = trackedForMember.has(broker.id);
                const checked = selectedIds.includes(broker.id);

                return (
                  <tr key={broker.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-2.5 px-4 align-middle">
                      <input
                        type="checkbox"
                        disabled={!effectiveMemberId || alreadyTracked}
                        checked={checked}
                        onChange={() => toggleBroker(broker.id)}
                        aria-label={`Select ${broker.name}`}
                        className="rounded border-slate-300 text-[#1D4ED8] focus:ring-[#1D4ED8] disabled:opacity-40"
                      />
                    </td>
                    <td className="py-2.5 px-4 align-middle whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <span className="font-medium text-slate-900">{broker.name}</span>
                        <a
                          href={broker.optOutUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${broker.name} opt-out portal`}
                          className="text-slate-400 hover:text-[#1D4ED8]"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 align-middle font-mono text-xs text-slate-600 whitespace-nowrap">
                      {broker.privacyEmail}
                    </td>
                    <td className="py-2.5 px-4 align-middle text-xs text-slate-600 whitespace-nowrap">
                      {broker.category}
                    </td>
                    <td className="py-2.5 px-4 align-middle text-right text-xs whitespace-nowrap">
                      {!effectiveMemberId ? (
                        <span className="text-slate-400">—</span>
                      ) : alreadyTracked ? (
                        <span className="text-slate-400">Tracked</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onQueueBrokers(effectiveMemberId, [broker.id])}
                          className="text-[#1D4ED8] font-medium hover:underline whitespace-nowrap"
                        >
                          Queue
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
