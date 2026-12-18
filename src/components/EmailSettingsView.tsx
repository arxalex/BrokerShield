import { useMemo, useState, type FormEvent } from 'react';
import { CheckCircle2 } from 'lucide-react';
import {
  EMAIL_PROVIDER_PRESETS,
  buildContainerDnsRecords,
} from '../lib/brokerEngine';
import type {
  EmailProviderKey,
  EmailSettings,
  EmailSettingsInput,
  EmailTransportMode,
} from '../types/homelab';

interface EmailSettingsViewProps {
  settings: EmailSettings;
  onSave: (payload: EmailSettingsInput) => Promise<EmailSettings>;
  onTest: (payload: EmailSettingsInput) => Promise<{ ok: boolean; verifiedAt: string; summary: string }>;
}

const MODE_TABS: Array<{ mode: EmailTransportMode; label: string }> = [
  { mode: 'provider', label: 'Email Provider' },
  { mode: 'host_server', label: 'Host Mail Server' },
  { mode: 'container_mailserver', label: 'Container Mail Server' },
];

export function EmailSettingsView({
  settings,
  onSave,
  onTest,
}: EmailSettingsViewProps) {
  const [form, setForm] = useState<EmailSettingsInput>({
    mode: settings.mode,
    providerKey: settings.providerKey,
    smtpHost: settings.smtpHost,
    smtpPort: settings.smtpPort,
    smtpSecurity: settings.smtpSecurity,
    smtpUsername: settings.smtpUsername,
    smtpPassword: '',
    imapHost: settings.imapHost,
    imapPort: settings.imapPort,
    imapSecurity: settings.imapSecurity,
    imapFolder: settings.imapFolder,
    imapPollMinutes: settings.imapPollMinutes,
    imapUseBodyPeek: settings.imapUseBodyPeek,
    batchDelaySeconds: settings.batchDelaySeconds,
    dailySendLimit: settings.dailySendLimit,
    containerDomain: settings.containerDomain,
    containerHostname: settings.containerHostname,
    containerDkimSelector: settings.containerDkimSelector,
    containerEnableSpfDkim: settings.containerEnableSpfDkim,
    containerEnableImap: settings.containerEnableImap,
  });
  const [hasStoredPassword, setHasStoredPassword] = useState(settings.hasPassword);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const dnsRecords = useMemo(
    () =>
      buildContainerDnsRecords({
        ...form,
        hasPassword: hasStoredPassword,
        lastVerifiedAt: settings.lastVerifiedAt,
      }),
    [form, hasStoredPassword, settings.lastVerifiedAt],
  );

  function selectMode(mode: EmailTransportMode) {
    setError(null);
    setStatusMessage(null);
    if (mode === 'host_server') {
      setForm((prev) => ({
        ...prev,
        mode,
        smtpHost: 'host.docker.internal',
        smtpPort: 587,
        smtpSecurity: 'STARTTLS',
        imapHost: 'host.docker.internal',
        imapPort: 993,
        imapSecurity: 'SSL_TLS',
      }));
      return;
    }
    if (mode === 'container_mailserver') {
      setForm((prev) => ({
        ...prev,
        mode,
        smtpHost: 'mailserver',
        smtpPort: 587,
        smtpSecurity: 'STARTTLS',
        imapHost: 'mailserver',
        imapPort: 993,
        imapSecurity: 'SSL_TLS',
      }));
      return;
    }
    const preset = EMAIL_PROVIDER_PRESETS[form.providerKey];
    setForm((prev) => ({
      ...prev,
      mode,
      smtpHost: preset.smtpHost,
      smtpPort: preset.smtpPort,
      smtpSecurity: preset.smtpSecurity,
      imapHost: preset.imapHost,
      imapPort: preset.imapPort,
      imapSecurity: preset.imapSecurity,
    }));
  }

  function applyProviderPreset(key: EmailProviderKey) {
    const preset = EMAIL_PROVIDER_PRESETS[key];
    setForm((prev) => ({
      ...prev,
      providerKey: key,
      smtpHost: preset.smtpHost,
      smtpPort: preset.smtpPort,
      smtpSecurity: preset.smtpSecurity,
      imapHost: preset.imapHost,
      imapPort: preset.imapPort,
      imapSecurity: preset.imapSecurity,
    }));
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);
    setSaving(true);
    try {
      const updated = await onSave(form);
      setHasStoredPassword(updated.hasPassword);
      setForm((prev) => ({ ...prev, smtpPassword: '' }));
      setStatusMessage('Settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setError(null);
    setStatusMessage(null);
    setTesting(true);
    try {
      const result = await onTest(form);
      setStatusMessage(result.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Validation failed.');
    } finally {
      setTesting(false);
    }
  }

  return (
    <form onSubmit={handleSave} noValidate className="space-y-4 max-w-4xl">
      <div
        role="radiogroup"
        aria-label="Email transport mode"
        className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md"
      >
        {MODE_TABS.map((opt) => {
          const active = form.mode === opt.mode;
          return (
            <button
              key={opt.mode}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => selectMode(opt.mode)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                active
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {error && (
        <div role="alert" className="px-3.5 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
          {error}
        </div>
      )}

      {statusMessage && (
        <div role="status" className="flex items-center gap-2 px-3.5 py-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{statusMessage}</span>
        </div>
      )}

      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        {form.mode === 'provider' && (
          <div className="max-w-xs">
            <label htmlFor="provider-preset" className="block text-xs font-medium text-slate-700 mb-1">
              Provider Preset
            </label>
            <select
              id="provider-preset"
              value={form.providerKey}
              onChange={(e) => applyProviderPreset(e.target.value as EmailProviderKey)}
              className="w-full px-3 py-1.5 text-sm bg-white border border-slate-200 rounded-md"
            >
              {Object.entries(EMAIL_PROVIDER_PRESETS).map(([key, preset]) => (
                <option key={key} value={key}>
                  {preset.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {form.mode === 'container_mailserver' && (
          <div className="space-y-4 pb-4 border-b border-slate-200">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              <div>
                <label htmlFor="container-domain" className="block text-xs font-medium text-slate-700 mb-1">
                  Domain
                </label>
                <input
                  id="container-domain"
                  type="text"
                  value={form.containerDomain}
                  onChange={(e) => setForm({ ...form, containerDomain: e.target.value })}
                  placeholder="yourdomain.net"
                  className="w-full px-3 py-1.5 text-sm font-mono border border-slate-200 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="container-hostname" className="block text-xs font-medium text-slate-700 mb-1">
                  Mail Hostname
                </label>
                <input
                  id="container-hostname"
                  type="text"
                  value={form.containerHostname}
                  onChange={(e) => setForm({ ...form, containerHostname: e.target.value })}
                  placeholder="mail.yourdomain.net"
                  className="w-full px-3 py-1.5 text-sm font-mono border border-slate-200 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="container-dkim" className="block text-xs font-medium text-slate-700 mb-1">
                  DKIM Selector
                </label>
                <input
                  id="container-dkim"
                  type="text"
                  value={form.containerDkimSelector}
                  onChange={(e) => setForm({ ...form, containerDkimSelector: e.target.value })}
                  placeholder="bs2026"
                  className="w-full px-3 py-1.5 text-sm font-mono border border-slate-200 rounded-md"
                />
              </div>
            </div>

            {form.containerDomain.trim().includes('.') && (
              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <th className="py-1.5 px-3">DNS</th>
                      <th className="py-1.5 px-3">Host</th>
                      <th className="py-1.5 px-3">Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-mono">
                    {dnsRecords.map((rec) => (
                      <tr key={`${rec.type}-${rec.host}`}>
                        <td className="py-1.5 px-3 font-semibold text-slate-800">{rec.type}</td>
                        <td className="py-1.5 px-3 text-slate-700">{rec.host}</td>
                        <td className="py-1.5 px-3 text-slate-600 break-all">{rec.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-800">SMTP</h3>
            <div className="grid grid-cols-3 gap-2.5">
              <div className="col-span-2">
                <label htmlFor="smtp-host" className="block text-xs text-slate-600 mb-1">
                  Host
                </label>
                <input
                  id="smtp-host"
                  type="text"
                  disabled={form.mode === 'container_mailserver'}
                  value={form.smtpHost}
                  onChange={(e) => setForm({ ...form, smtpHost: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md disabled:bg-slate-50 disabled:text-slate-500"
                />
              </div>
              <div>
                <label htmlFor="smtp-port" className="block text-xs text-slate-600 mb-1">
                  Port
                </label>
                <input
                  id="smtp-port"
                  type="number"
                  value={form.smtpPort}
                  onChange={(e) => setForm({ ...form, smtpPort: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-200 rounded-md"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="smtp-security" className="block text-xs text-slate-600 mb-1">
                  TLS
                </label>
                <select
                  id="smtp-security"
                  value={form.smtpSecurity}
                  onChange={(e) =>
                    setForm({ ...form, smtpSecurity: e.target.value as EmailSettings['smtpSecurity'] })
                  }
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                >
                  <option value="STARTTLS">STARTTLS</option>
                  <option value="SSL_TLS">SSL / TLS</option>
                  <option value="NONE">None (LAN)</option>
                </select>
              </div>
              <div>
                <label htmlFor="smtp-user" className="block text-xs text-slate-600 mb-1">
                  Username
                </label>
                <input
                  id="smtp-user"
                  type="text"
                  value={form.smtpUsername}
                  onChange={(e) => setForm({ ...form, smtpUsername: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                />
              </div>
            </div>

            <div>
              <label htmlFor="smtp-pass" className="block text-xs text-slate-600 mb-1">
                Password {hasStoredPassword ? '(stored)' : ''}
              </label>
              <input
                id="smtp-pass"
                type="password"
                autoComplete="new-password"
                value={form.smtpPassword ?? ''}
                onChange={(e) => setForm({ ...form, smtpPassword: e.target.value })}
                placeholder={hasStoredPassword ? '••••••••••••' : 'App password'}
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
              />
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-800">IMAP & Limits</h3>
            <div className="grid grid-cols-3 gap-2.5">
              <div className="col-span-2">
                <label htmlFor="imap-host" className="block text-xs text-slate-600 mb-1">
                  Host
                </label>
                <input
                  id="imap-host"
                  type="text"
                  disabled={form.mode === 'container_mailserver'}
                  value={form.imapHost}
                  onChange={(e) => setForm({ ...form, imapHost: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md disabled:bg-slate-50 disabled:text-slate-500"
                />
              </div>
              <div>
                <label htmlFor="imap-port" className="block text-xs text-slate-600 mb-1">
                  Port
                </label>
                <input
                  id="imap-port"
                  type="number"
                  value={form.imapPort}
                  onChange={(e) => setForm({ ...form, imapPort: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-200 rounded-md"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="imap-folder" className="block text-xs text-slate-600 mb-1">
                  Folder
                </label>
                <input
                  id="imap-folder"
                  type="text"
                  value={form.imapFolder}
                  onChange={(e) => setForm({ ...form, imapFolder: e.target.value })}
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="batch-delay" className="block text-xs text-slate-600 mb-1">
                  Delay (s)
                </label>
                <input
                  id="batch-delay"
                  type="number"
                  value={form.batchDelaySeconds}
                  onChange={(e) => setForm({ ...form, batchDelaySeconds: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-200 rounded-md"
                />
              </div>
              <div>
                <label htmlFor="daily-limit" className="block text-xs text-slate-600 mb-1">
                  Daily Cap
                </label>
                <input
                  id="daily-limit"
                  type="number"
                  value={form.dailySendLimit}
                  onChange={(e) => setForm({ ...form, dailySendLimit: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums border border-slate-200 rounded-md"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={form.imapUseBodyPeek}
                onChange={(e) => setForm({ ...form, imapUseBodyPeek: e.target.checked })}
                className="rounded border-slate-300 text-[#1D4ED8] focus:ring-[#1D4ED8]"
              />
              <span>Use IMAP BODY.PEEK[] (keep unread)</span>
            </label>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-200">
          <button
            type="button"
            onClick={handleTest}
            disabled={testing}
            className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap"
          >
            {testing ? 'Testing...' : 'Test SMTP'}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md whitespace-nowrap"
          >
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </section>
    </form>
  );
}
