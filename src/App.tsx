import { useEffect, useState } from 'react';
import {
  Building2,
  LayoutDashboard,
  Mail,
  Menu,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { homelabApi } from './services/api';
import { RemovalDashboardView } from './components/RemovalDashboardView';
import { FamilyAccountsView } from './components/FamilyAccountsView';
import { BrokerDirectoryView } from './components/BrokerDirectoryView';
import { EmailSettingsView } from './components/EmailSettingsView';
import type {
  DataBroker,
  EmailSettings,
  EmailSettingsInput,
  FamilyMember,
  JurisdictionCode,
  RemovalRequest,
} from './types/homelab';

type NavSection = 'dashboard' | 'accounts' | 'brokers' | 'email';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'accounts', label: 'Accounts', icon: Users },
  { id: 'brokers', label: 'Brokers', icon: Building2 },
  { id: 'email', label: 'Email', icon: Mail },
];

const SECTION_TITLES: Record<NavSection, string> = {
  dashboard: 'Dashboard',
  accounts: 'Family Accounts',
  brokers: 'Brokers',
  email: 'Email',
};

export default function App() {
  const [section, setSection] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [brokers, setBrokers] = useState<DataBroker[]>([]);
  const [requests, setRequests] = useState<RemovalRequest[]>([]);
  const [emailSettings, setEmailSettings] = useState<EmailSettings | null>(null);
  const [selectedMemberId, setSelectedMemberId] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  async function loadBootstrap() {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await homelabApi.getState();
      setMembers(data.members);
      setBrokers(data.brokers);
      setRequests(data.requests);
      setEmailSettings(data.emailSettings);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to reach API.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadBootstrap();
  }, []);

  function patchRequest(updated: RemovalRequest) {
    setRequests((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
  }

  async function handleCreateMember(payload: {
    fullName: string;
    relationship: string;
    privacyEmail: string;
    jurisdiction: JurisdictionCode;
    city: string;
    region: string;
    aliases: string[];
    queueStarterBrokers: boolean;
  }) {
    const res = await homelabApi.createMember(payload);
    setMembers((prev) => [...prev, res.member]);
    setRequests(res.requests);
  }

  async function handleDeleteMember(id: string) {
    await homelabApi.deleteMember(id);
    setMembers((prev) => prev.filter((m) => m.id !== id));
    setRequests((prev) => prev.filter((r) => r.memberId !== id));
    if (selectedMemberId === id) {
      setSelectedMemberId('all');
    }
  }

  async function handleQueueBrokers(memberId: string, brokerIds: string[]) {
    const res = await homelabApi.queueBrokers(memberId, brokerIds);
    setRequests(res.requests);
    return res.addedCount;
  }

  async function handleSendRequest(requestId: string, customBody?: string) {
    const res = await homelabApi.sendRequest(requestId, customBody);
    patchRequest(res.request);
  }

  async function handleSendRebuttal(requestId: string, subject: string, body: string) {
    const res = await homelabApi.sendRebuttal(requestId, subject, body);
    patchRequest(res.request);
  }

  async function handleMarkRemoved(requestId: string) {
    const res = await homelabApi.markRemoved(requestId);
    patchRequest(res.request);
  }

  async function handleChaseQuiet() {
    const res = await homelabApi.chaseQuietBrokers(selectedMemberId);
    setRequests(res.requests);
    return res.chasedCount;
  }

  async function handleClassifyReply(requestId: string, replyText: string, applyUpdate: boolean) {
    const res = await homelabApi.classifyReply(requestId, replyText, applyUpdate);
    patchRequest(res.request);
    return res.analysis;
  }

  async function handleSaveEmailSettings(payload: EmailSettingsInput) {
    const updated = await homelabApi.saveEmailSettings(payload);
    setEmailSettings(updated);
    return updated;
  }

  async function handleTestEmailSettings(payload: EmailSettingsInput) {
    const res = await homelabApi.testEmailSettings(payload);
    setEmailSettings((prev) => (prev ? { ...prev, lastVerifiedAt: res.verifiedAt } : prev));
    return res;
  }

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="h-14 px-5 flex items-center gap-2 border-b border-slate-200 shrink-0">
        <ShieldCheck className="w-4 h-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
        <span className="font-semibold text-sm tracking-tight text-slate-900 whitespace-nowrap">
          BrokerShield
        </span>
      </div>

      <nav aria-label="Primary navigation" className="flex-1 p-3 space-y-0.5">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSection(item.id);
                setMobileMenuOpen(false);
              }}
              aria-current={active ? 'page' : undefined}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm rounded-md transition-colors whitespace-nowrap ${
                active
                  ? 'bg-slate-100 text-slate-900 font-semibold'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50 font-medium'
              }`}
            >
              <Icon
                className={`w-4 h-4 shrink-0 ${active ? 'text-[#1D4ED8]' : 'text-slate-400'}`}
                aria-hidden="true"
              />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-[#0F172A]">
      <aside className="hidden lg:block w-52 shrink-0 bg-white border-r border-slate-200">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-56 max-w-[80vw] bg-white h-full border-r border-slate-200 flex flex-col">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close navigation menu"
              className="absolute top-3.5 right-3 p-1.5 text-slate-500 hover:text-slate-900"
            >
              <X className="w-5 h-5" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-1.5 -ml-1.5 text-slate-600 hover:text-slate-900 rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-sm font-semibold text-slate-900 truncate">
              {SECTION_TITLES[section]}
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <label htmlFor="active-member-select" className="sr-only">
              Active family member filter
            </label>
            <select
              id="active-member-select"
              value={selectedMemberId}
              onChange={(e) => setSelectedMemberId(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-md text-slate-800 max-w-[180px] truncate"
            >
              <option value="all">All Family ({members.length})</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.fullName}
                </option>
              ))}
            </select>
          </div>
        </header>

        <main className="flex-1 w-full max-w-[1120px] mx-auto px-4 sm:px-6 py-5">
          {loading ? (
            <div className="space-y-4" aria-busy="true">
              <div className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
              <div className="h-80 bg-white border border-slate-200 rounded-lg animate-pulse" />
            </div>
          ) : loadError ? (
            <div role="alert" className="p-6 bg-white border border-red-200 rounded-lg space-y-3">
              <p className="text-sm font-semibold text-red-700">Unable to load Home Lab state</p>
              <p className="text-sm text-slate-600">{loadError}</p>
              <button
                type="button"
                onClick={loadBootstrap}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] rounded-lg"
              >
                Retry Connection
              </button>
            </div>
          ) : (
            <>
              {section === 'dashboard' && (
                <RemovalDashboardView
                  members={members}
                  brokers={brokers}
                  requests={requests}
                  selectedMemberId={selectedMemberId}
                  onSendRequest={handleSendRequest}
                  onSendRebuttal={handleSendRebuttal}
                  onMarkRemoved={handleMarkRemoved}
                  onChaseQuiet={handleChaseQuiet}
                  onClassifyReply={handleClassifyReply}
                  onNavigateDirectory={() => setSection('brokers')}
                  onNavigateAccounts={() => setSection('accounts')}
                />
              )}
              {section === 'accounts' && (
                <FamilyAccountsView
                  members={members}
                  requests={requests}
                  onCreateMember={handleCreateMember}
                  onDeleteMember={handleDeleteMember}
                  onSelectMemberDashboard={(id) => {
                    setSelectedMemberId(id);
                    setSection('dashboard');
                  }}
                />
              )}
              {section === 'brokers' && (
                <BrokerDirectoryView
                  brokers={brokers}
                  members={members}
                  requests={requests}
                  selectedMemberId={selectedMemberId}
                  onQueueBrokers={handleQueueBrokers}
                  onNavigateAccounts={() => setSection('accounts')}
                />
              )}
              {section === 'email' && emailSettings && (
                <EmailSettingsView
                  settings={emailSettings}
                  onSave={handleSaveEmailSettings}
                  onTest={handleTestEmailSettings}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
