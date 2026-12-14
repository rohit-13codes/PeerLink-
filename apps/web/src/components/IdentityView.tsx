import { useEffect, useState, type FormEvent } from 'react';
import type { InvitationDTO, UserDTO } from '@peerlink/shared-types';
import QRCode from 'qrcode';
import { Check, Copy, KeyRound, QrCode, RefreshCw, ShieldAlert, XCircle } from 'lucide-react';
import { api, ApiError } from '../services/api';
import { ensureLocalIdentityKey, formatFingerprintShort } from '../services/identityKeys';

interface IdentityViewProps {
  user: UserDTO;
  onUserUpdated: (user: UserDTO) => void;
  onContactAdded: () => void;
}

export function IdentityView({ user, onUserUpdated, onContactAdded }: IdentityViewProps) {
  const [copiedPeerId, setCopiedPeerId] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [rotatingKey, setRotatingKey] = useState(false);
  const [invitations, setInvitations] = useState<InvitationDTO[]>([]);
  const [activeInvite, setActiveInvite] = useState<InvitationDTO | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [targetPeerId, setTargetPeerId] = useState('');
  const [claimToken, setClaimToken] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadInvitations = async () => {
    try {
      const res = await api.listInvitations();
      setInvitations(res.invitations);
    } catch {
      // Ignore transient load error on mount
    }
  };

  useEffect(() => {
    void loadInvitations();
  }, []);

  useEffect(() => {
    if (!activeInvite?.token) {
      setQrDataUrl(null);
      return;
    }

    const qrPayload = JSON.stringify({
      app: 'PeerLink',
      v: 1,
      peerId: user.peerProfile.peerId,
      token: activeInvite.token,
      expiresAt: activeInvite.expiresAt,
    });

    void QRCode.toDataURL(qrPayload, {
      width: 200,
      margin: 2,
      color: { dark: '#0B1120', light: '#F8FAFC' },
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(null));
  }, [activeInvite, user.peerProfile.peerId]);

  const copyText = async (text: string, which: 'peerId' | 'token') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'peerId') {
        setCopiedPeerId(true);
        setTimeout(() => setCopiedPeerId(false), 1800);
      } else {
        setCopiedToken(true);
        setTimeout(() => setCopiedToken(false), 1800);
      }
    } catch {
      setFeedback({ kind: 'err', text: 'Clipboard access unavailable in this browser context.' });
    }
  };

  const handleRotateKey = async () => {
    setRotatingKey(true);
    setFeedback(null);
    try {
      const keyInfo = await ensureLocalIdentityKey(user.peerProfile.peerId, true);
      if (!keyInfo) {
        throw new Error('WebCrypto or IndexedDB is unavailable in this browser.');
      }
      const res = await api.registerPublicKey(keyInfo.publicKeyBase64);
      onUserUpdated(res.user);
      setFeedback({
        kind: 'ok',
        text: `Identity key rotated to version v${res.user.peerProfile.keyVersion}.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to rotate identity key',
      });
    } finally {
      setRotatingKey(false);
    }
  };

  const handleCreateInvitation = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const trimmed = targetPeerId.trim().toUpperCase();
      const res = await api.createInvitation(trimmed || undefined);
      setActiveInvite(res.invitation);
      setTargetPeerId('');
      await loadInvitations();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to create invitation',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleClaimInvitation = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      let tokenToClaim = claimToken.trim();
      if (tokenToClaim.startsWith('{')) {
        const parsed = JSON.parse(tokenToClaim) as { token?: string };
        if (parsed.token) tokenToClaim = parsed.token;
      }
      const res = await api.claimInvitation(tokenToClaim);
      setClaimToken('');
      setFeedback({
        kind: 'ok',
        text: `Connected with ${res.invitation.requesterDisplayName} (${res.invitation.requesterPeerId}). Added to Contacts.`,
      });
      onContactAdded();
      await loadInvitations();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to claim invitation',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (id: string) => {
    setFeedback(null);
    try {
      await api.revokeInvitation(id);
      if (activeInvite?.id === id) setActiveInvite(null);
      await loadInvitations();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to revoke invitation',
      });
    }
  };

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          role="status"
          className={`rounded-lg border px-4 py-3 text-sm ${
            feedback.kind === 'ok'
              ? 'border-[#34D399]/30 bg-[#34D399]/10 text-[#34D399]'
              : 'border-[#F87171]/30 bg-[#F87171]/10 text-[#F87171]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Peer ID & Public Key Card */}
      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-[#9CA3AF]">
              Your PeerLink ID
            </span>
            <span className="rounded-full bg-[#34D399]/15 px-2.5 py-0.5 text-xs font-medium text-[#34D399]">
              Active Identity
            </span>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-[#1F2937] bg-[#0B1120] px-4 py-3">
            <span className="font-mono text-2xl font-bold tracking-wider text-[#F9FAFB]">
              {user.peerProfile.peerId}
            </span>
            <button
              type="button"
              onClick={() => void copyText(user.peerProfile.peerId, 'peerId')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F2937] bg-[#111827] px-3 py-1.5 text-xs font-medium text-[#F9FAFB] hover:bg-[#1F2937]"
            >
              {copiedPeerId ? <Check className="h-3.5 w-3.5 text-[#34D399]" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedPeerId ? 'Copied' : 'Copy ID'}
            </button>
          </div>

          <div className="rounded-lg border border-[#1F2937] bg-[#0B1120] p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-[#9CA3AF]">
                <KeyRound className="h-3.5 w-3.5 text-[#3B82F6]" />
                Identity Key Fingerprint (v{user.peerProfile.keyVersion})
              </span>
              <button
                type="button"
                disabled={rotatingKey}
                onClick={() => void handleRotateKey()}
                className="inline-flex items-center gap-1 text-xs text-[#3B82F6] hover:underline disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${rotatingKey ? 'animate-spin' : ''}`} />
                Rotate Key
              </button>
            </div>
            <p className="font-mono text-xs text-[#F9FAFB] break-all">
              {formatFingerprintShort(user.peerProfile.keyFingerprint)}
            </p>
            {!user.peerProfile.keyFingerprint && (
              <p className="flex items-center gap-1.5 text-xs text-[#FBBF24]">
                <ShieldAlert className="h-3.5 w-3.5" />
                Click Rotate Key in a WebCrypto-capable browser to register your ECDSA key.
              </p>
            )}
          </div>
        </div>

        {/* Create Expiring Invitation + QR */}
        <div className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-4">
          <div className="flex items-center gap-2">
            <QrCode className="h-4 w-4 text-[#3B82F6]" />
            <h3 className="text-base font-semibold">Generate Expiring Invitation</h3>
          </div>

          <form onSubmit={(e) => void handleCreateInvitation(e)} className="flex gap-2">
            <input
              type="text"
              value={targetPeerId}
              onChange={(e) => setTargetPeerId(e.target.value)}
              placeholder="Optional target Peer ID (PL-XXXX-XXXX)"
              className="flex-1 rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-2 font-mono text-xs text-[#F9FAFB] focus:border-[#3B82F6] focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
            >
              Create Invite
            </button>
          </form>

          {activeInvite?.token && (
            <div className="flex flex-col sm:flex-row items-center gap-4 rounded-lg border border-[#1F2937] bg-[#0B1120] p-4">
              {qrDataUrl && (
                <img
                  src={qrDataUrl}
                  alt="PeerLink Invitation QR Code"
                  className="h-32 w-32 rounded-lg border border-[#1F2937] bg-white p-1"
                />
              )}
              <div className="flex-1 space-y-2 text-xs">
                <p className="font-medium text-[#F9FAFB]">One-time invitation token:</p>
                <p className="break-all rounded bg-[#111827] p-2 font-mono text-[#34D399]">
                  {activeInvite.token}
                </p>
                <div className="flex items-center justify-between text-[#9CA3AF]">
                  <span>Expires: {new Date(activeInvite.expiresAt).toLocaleTimeString()}</span>
                  <button
                    type="button"
                    onClick={() => void copyText(activeInvite.token!, 'token')}
                    className="inline-flex items-center gap-1 text-[#3B82F6] hover:underline"
                  >
                    {copiedToken ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {copiedToken ? 'Copied' : 'Copy Token'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Claim Invitation + Recent Invitations */}
      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-4">
          <h3 className="text-base font-semibold">Accept an Invitation Token</h3>
          <p className="text-xs text-[#9CA3AF]">
            Paste an invitation token (or scanned QR JSON payload) from another peer to pair and add
            them to Contacts.
          </p>
          <form onSubmit={(e) => void handleClaimInvitation(e)} className="flex gap-2">
            <input
              type="text"
              required
              value={claimToken}
              onChange={(e) => setClaimToken(e.target.value)}
              placeholder="Paste invitation token"
              className="flex-1 rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-2 font-mono text-xs text-[#F9FAFB] focus:border-[#3B82F6] focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-[#10B981] px-4 py-2 text-xs font-medium text-[#0B1120] hover:bg-[#34D399] disabled:opacity-50"
            >
              Accept
            </button>
          </form>
        </div>

        <div className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-3">
          <h3 className="text-base font-semibold">Recent Invitations</h3>
          {invitations.length === 0 ? (
            <p className="text-xs text-[#9CA3AF]">No invitations created or received yet.</p>
          ) : (
            <ul className="space-y-2 max-h-48 overflow-y-auto">
              {invitations.map((inv) => (
                <li
                  key={inv.id}
                  className="flex items-center justify-between rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-mono text-[#F9FAFB]">
                      {inv.requesterPeerId}
                      {inv.inviteePeerId ? ` -> ${inv.inviteePeerId}` : ' (Open QR)'}
                    </span>
                    <p className="text-[#9CA3AF]">
                      Status: <span className="capitalize text-[#F9FAFB]">{inv.status}</span>
                    </p>
                  </div>
                  {inv.status === 'pending' && inv.requesterPeerId === user.peerProfile.peerId && (
                    <button
                      type="button"
                      onClick={() => void handleRevoke(inv.id)}
                      className="inline-flex items-center gap-1 text-[#F87171] hover:underline"
                    >
                      <XCircle className="h-3.5 w-3.5" />
                      Revoke
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
