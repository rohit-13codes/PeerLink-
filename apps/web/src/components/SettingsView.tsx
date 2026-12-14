import { useState, type FormEvent } from 'react';
import type { ConsentPurpose, ConsentRecordDTO, UserDTO } from '@peerlink/shared-types';
import { LogOut, Save, ShieldCheck, Trash2, UserX } from 'lucide-react';
import { api, ApiError } from '../services/api';

interface SettingsViewProps {
  user: UserDTO;
  consents: ConsentRecordDTO[];
  onUserUpdated: (user: UserDTO) => void;
  onConsentUpdated: (consent: ConsentRecordDTO) => void;
  onClearAllHistory: () => Promise<void>;
  onAccountDeleted: () => void;
  onLoggedOut: () => void;
}

export function SettingsView({
  user,
  consents,
  onUserUpdated,
  onConsentUpdated,
  onClearAllHistory,
  onAccountDeleted,
  onLoggedOut,
}: SettingsViewProps) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [clearedNotice, setClearedNotice] = useState<string | null>(null);
  const [consentSaving, setConsentSaving] = useState<ConsentPurpose | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const res = await api.updateProfile(displayName);
      onUserUpdated(res.user);
      setMessage('Profile updated.');
    } catch (err) {
      setMessage(err instanceof ApiError ? err.message : 'Failed to update profile');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleConsent = async (purpose: ConsentPurpose, nextEnabled: boolean) => {
    setConsentSaving(purpose);
    try {
      const res = await api.updateConsent({ purpose, enabled: nextEnabled });
      onConsentUpdated(res.consent);
    } finally {
      setConsentSaving(null);
    }
  };

  const handleDeleteAccount = async () => {
    setDeleting(true);
    try {
      await api.deleteAccount();
      onAccountDeleted();
    } finally {
      setDeleting(false);
    }
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } finally {
      onLoggedOut();
    }
  };

  const analyticsConsent = consents.find((c) => c.purpose === 'product_analytics')?.enabled ?? false;
  const researchConsent = consents.find((c) => c.purpose === 'research_study')?.enabled ?? false;

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-4">
        <h3 className="text-base font-semibold">Account Profile</h3>
        <form onSubmit={(e) => void handleSave(e)} className="max-w-md space-y-3">
          <div>
            <label htmlFor="settings-email" className="block text-xs text-[#9CA3AF]">
              Email
            </label>
            <input
              id="settings-email"
              type="text"
              disabled
              value={user.email}
              className="mt-1 w-full rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-2 text-sm text-[#9CA3AF]"
            />
          </div>
          <div>
            <label htmlFor="settings-display-name" className="block text-xs text-[#9CA3AF]">
              Display Name
            </label>
            <input
              id="settings-display-name"
              type="text"
              required
              minLength={2}
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-2 text-sm text-[#F9FAFB] focus:border-[#3B82F6] focus:outline-none"
            />
          </div>
          {message && <p className="text-xs text-[#34D399]">{message}</p>}
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Profile'}
          </button>
        </form>
      </section>

      <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-[#3B82F6]" />
          <h3 className="text-base font-semibold">Telemetry &amp; Research Consent (Opt-In)</h3>
        </div>
        <p className="text-xs text-[#9CA3AF]">
          All telemetry is disabled by default. When enabled, PeerLink collects only anonymized
          WebRTC transport metrics (RTT, throughput, route type, file size, browser family). Chat
          bodies, filenames, file contents, and raw IP addresses are never collected.
        </p>

        <div className="space-y-3">
          <div className="flex items-center justify-between rounded-lg border border-[#1F2937] bg-[#0B1120] p-4">
            <div>
              <p className="text-sm font-medium text-[#F9FAFB]">Product Analytics Telemetry</p>
              <p className="text-xs text-[#9CA3AF]">
                Shares anonymized WebRTC stats for PeerLink Intelligence dashboards.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={analyticsConsent}
              disabled={consentSaving === 'product_analytics'}
              onClick={() => void handleToggleConsent('product_analytics', !analyticsConsent)}
              className={`rounded-full px-3.5 py-1 text-xs font-medium transition-colors ${
                analyticsConsent
                  ? 'bg-[#10B981] text-[#0B1120]'
                  : 'border border-[#1F2937] bg-[#111827] text-[#9CA3AF]'
              }`}
            >
              {analyticsConsent ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[#1F2937] bg-[#0B1120] p-4">
            <div>
              <p className="text-sm font-medium text-[#F9FAFB]">Research Study Participation</p>
              <p className="text-xs text-[#9CA3AF]">
                Includes anonymized experiment runs in PeerLink Research Lab evaluations.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={researchConsent}
              disabled={consentSaving === 'research_study'}
              onClick={() => void handleToggleConsent('research_study', !researchConsent)}
              className={`rounded-full px-3.5 py-1 text-xs font-medium transition-colors ${
                researchConsent
                  ? 'bg-[#10B981] text-[#0B1120]'
                  : 'border border-[#1F2937] bg-[#111827] text-[#9CA3AF]'
              }`}
            >
              {researchConsent ? 'Enabled' : 'Disabled'}
            </button>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 flex items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold">Local Chat Storage (IndexedDB)</h3>
          <p className="text-xs text-[#9CA3AF]">
            Chat history is stored locally in this browser only and is not automatically encrypted
            at rest.
          </p>
          {clearedNotice && <p className="mt-1 text-xs text-[#34D399]">{clearedNotice}</p>}
        </div>
        <button
          type="button"
          onClick={() =>
            void onClearAllHistory().then(() => setClearedNotice('Local chat history cleared.'))
          }
          className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-[#F87171]/40 bg-[#F87171]/10 px-4 py-2 text-xs font-medium text-[#F87171] hover:bg-[#F87171]/20"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Clear All Local History
        </button>
      </section>

      <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold">Session &amp; Account Deletion</h3>
          <p className="text-xs text-[#9CA3AF]">
            Sign out to revoke this session, or permanently delete your account metadata.
          </p>
        </div>
        <div className="flex items-center gap-3">
          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-[#F87171]/40 bg-[#F87171]/10 px-4 py-2 text-xs font-medium text-[#F87171] hover:bg-[#F87171]/20"
            >
              <UserX className="h-3.5 w-3.5" />
              Delete Account
            </button>
          ) : (
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleDeleteAccount()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-medium text-white hover:bg-[#DC2626] disabled:opacity-50"
            >
              Confirm Permanent Delete
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex items-center gap-2 rounded-lg border border-[#1F2937] bg-[#0B1120] px-4 py-2 text-xs font-medium text-[#F9FAFB] hover:bg-[#1F2937]"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </section>
    </div>
  );
}
