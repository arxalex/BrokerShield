import { useState, type FormEvent } from 'react';
import { Trash2, UserPlus } from 'lucide-react';
import { JURISDICTIONS } from '../lib/brokerEngine';
import type { FamilyMember, JurisdictionCode, RemovalRequest } from '../types/homelab';

interface FamilyAccountsViewProps {
  members: FamilyMember[];
  requests: RemovalRequest[];
  onCreateMember: (payload: {
    fullName: string;
    relationship: string;
    privacyEmail: string;
    jurisdiction: JurisdictionCode;
    city: string;
    region: string;
    aliases: string[];
    queueStarterBrokers: boolean;
  }) => Promise<void>;
  onDeleteMember: (id: string) => Promise<void>;
  onSelectMemberDashboard: (memberId: string) => void;
}

export function FamilyAccountsView({
  members,
  requests,
  onCreateMember,
  onDeleteMember,
  onSelectMemberDashboard,
}: FamilyAccountsViewProps) {
  const [showForm, setShowForm] = useState(false);
  const [fullName, setFullName] = useState('');
  const [relationship, setRelationship] = useState('Family Member');
  const [privacyEmail, setPrivacyEmail] = useState('');
  const [jurisdiction, setJurisdiction] = useState<JurisdictionCode>('US-CA');
  const [city, setCity] = useState('');
  const [region, setRegion] = useState('');
  const [aliasesText, setAliasesText] = useState('');
  const [queueStarterBrokers, setQueueStarterBrokers] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (fullName.trim().length < 2) {
      setError('Enter the family member full name (at least 2 characters).');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(privacyEmail.trim())) {
      setError('Enter a valid dedicated privacy email address.');
      return;
    }

    setSubmitting(true);
    try {
      await onCreateMember({
        fullName: fullName.trim(),
        relationship: relationship.trim() || 'Family Member',
        privacyEmail: privacyEmail.trim().toLowerCase(),
        jurisdiction,
        city: city.trim(),
        region: region.trim(),
        aliases: aliasesText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        queueStarterBrokers,
      });
      setFullName('');
      setRelationship('Family Member');
      setPrivacyEmail('');
      setCity('');
      setRegion('');
      setAliasesText('');
      setShowForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save family member.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-sm font-semibold text-slate-900">Members ({members.length})</h2>
        <button
          type="button"
          onClick={() => {
            setShowForm((prev) => !prev);
            setError(null);
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md whitespace-nowrap shrink-0"
        >
          <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{showForm ? 'Close' : 'Add Member'}</span>
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          noValidate
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
        >
          {error && (
            <div role="alert" className="px-3 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            <div>
              <label htmlFor="member-full-name" className="block text-xs font-medium text-slate-700 mb-1">
                Full Name *
              </label>
              <input
                id="member-full-name"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Full name"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
              />
            </div>

            <div>
              <label htmlFor="member-email" className="block text-xs font-medium text-slate-700 mb-1">
                Privacy Email *
              </label>
              <input
                id="member-email"
                type="email"
                value={privacyEmail}
                onChange={(e) => setPrivacyEmail(e.target.value)}
                placeholder="name@domain.com"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
              />
            </div>

            <div>
              <label htmlFor="member-jurisdiction" className="block text-xs font-medium text-slate-700 mb-1">
                Jurisdiction *
              </label>
              <select
                id="member-jurisdiction"
                value={jurisdiction}
                onChange={(e) => setJurisdiction(e.target.value as JurisdictionCode)}
                className="w-full px-3 py-1.5 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
              >
                {Object.values(JURISDICTIONS).map((j) => (
                  <option key={j.code} value={j.code}>
                    {j.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="member-relationship" className="block text-xs font-medium text-slate-700 mb-1">
                Role
              </label>
              <input
                id="member-relationship"
                type="text"
                value={relationship}
                onChange={(e) => setRelationship(e.target.value)}
                placeholder="Spouse, Child"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
              />
            </div>

            <div>
              <label htmlFor="member-city" className="block text-xs font-medium text-slate-700 mb-1">
                City
              </label>
              <input
                id="member-city"
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Optional"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
              />
            </div>

            <div>
              <label htmlFor="member-aliases" className="block text-xs font-medium text-slate-700 mb-1">
                Aliases
              </label>
              <input
                id="member-aliases"
                type="text"
                value={aliasesText}
                onChange={(e) => setAliasesText(e.target.value)}
                placeholder="Comma separated"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={queueStarterBrokers}
                onChange={(e) => setQueueStarterBrokers(e.target.checked)}
                className="rounded border-slate-300 text-[#1D4ED8] focus:ring-[#1D4ED8]"
              />
              <span>Queue starter brokers</span>
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md"
              >
                {submitting ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </form>
      )}

      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {members.length === 0 ? (
          <div className="py-10 px-6 text-center space-y-3">
            <p className="text-sm text-slate-600">No family members added yet.</p>
            {!showForm && (
              <button
                type="button"
                onClick={() => setShowForm(true)}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md"
              >
                Add Member
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-2 px-4">Member</th>
                  <th className="py-2 px-4">Email</th>
                  <th className="py-2 px-4">Law</th>
                  <th className="py-2 px-4 text-right">Removed</th>
                  <th className="py-2 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {members.map((member) => {
                  const memberReqs = requests.filter((r) => r.memberId === member.id);
                  const removed = memberReqs.filter((r) => r.status === 'confirmed_removed').length;

                  return (
                    <tr key={member.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-2.5 px-4 align-middle whitespace-nowrap">
                        <span className="font-medium text-slate-900">{member.fullName}</span>
                      </td>
                      <td className="py-2.5 px-4 align-middle font-mono text-xs text-slate-600 whitespace-nowrap">
                        {member.privacyEmail}
                      </td>
                      <td className="py-2.5 px-4 align-middle text-xs text-slate-700 whitespace-nowrap">
                        {member.jurisdiction}
                      </td>
                      <td className="py-2.5 px-4 align-middle text-right font-mono text-xs tabular-nums whitespace-nowrap">
                        {removed} / {memberReqs.length}
                      </td>
                      <td className="py-2.5 px-4 align-middle text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectMemberDashboard(member.id)}
                            className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
                          >
                            Queue
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteMember(member.id)}
                            aria-label={`Remove ${member.fullName}`}
                            className="p-1 text-slate-400 hover:text-red-700 rounded-md"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
