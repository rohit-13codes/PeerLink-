import { useState, type FormEvent } from 'react';
import type {
  ConnectionStatus,
  ContactDTO,
  IceTransportMode,
  PeerIdentityVerificationStatus,
  PeerSummaryDTO,
} from '@peerlink/shared-types';
import type { ChannelName } from '@peerlink/webrtc-engine';
import { Check, Link2, Radio, ShieldAlert, X } from 'lucide-react';
import { formatFingerprintShort } from '../services/identityKeys';
import type { SignalingSocketState } from '../services/signalingClient';

export interface IncomingPeerRequest {
  sessionId: string;
  from: PeerSummaryDTO;
}

export interface SignalingSessionState {
  sessionId: string;
  peer: PeerSummaryDTO;
  status: 'pending' | 'active' | 'rejected' | 'ended';
  note?: string;
}

interface ConnectViewProps {
  socketState: SignalingSocketState;
  onlinePeerIds: string[];
  contacts: ContactDTO[];
  incomingRequests: IncomingPeerRequest[];
  activeSession: SignalingSessionState | null;
  rtcStatus: ConnectionStatus;
  identityStatus: PeerIdentityVerificationStatus;
  channelStates: Record<ChannelName, RTCDataChannelState | 'uninitialized'>;
  iceTransportMode: IceTransportMode;
  turnEnabled: boolean;
  signalingLog: string[];
  onIceTransportModeChange: (mode: IceTransportMode) => void;
  onSendRequest: (targetPeerId: string) => void;
  onAcceptRequest: (sessionId: string) => void;
  onRejectRequest: (sessionId: string) => void;
  onCloseSession: (sessionId: string) => void;
  onSendControlPing: () => void;
  onRestartIce: () => void;
  onReconnectSocket: () => void;
}

export function ConnectView({
  socketState,
  onlinePeerIds,
  contacts,
  incomingRequests,
  activeSession,
  rtcStatus,
  identityStatus,
  channelStates,
  iceTransportMode,
  turnEnabled,
  signalingLog,
  onIceTransportModeChange,
  onSendRequest,
  onAcceptRequest,
  onRejectRequest,
  onCloseSession,
  onSendControlPing,
  onRestartIce,
  onReconnectSocket,
}: ConnectViewProps) {
  const [targetPeerId, setTargetPeerId] = useState('');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const normalized = targetPeerId.trim().toUpperCase();
    if (!normalized) return;
    onSendRequest(normalized);
  };

  return (
    <div className="space-y-6">
      <section className="grid gap-6 lg:grid-cols-2">
        {/* Initiate Connection */}
        <div className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Link2 className="h-4 w-4 text-[#3B82F6]" />
              <h3 className="text-base font-semibold">Request Peer Connection</h3>
            </div>
            <button
              type="button"
              onClick={onReconnectSocket}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#1F2937] bg-[#0B1120] px-2.5 py-1 text-xs text-[#9CA3AF] hover:text-white"
            >
              <Radio
                className={`h-3 w-3 ${
                  socketState === 'connected' ? 'text-[#34D399]' : 'text-[#FBBF24]'
                }`}
              />
              {socketState === 'connected' ? 'Signaling Online' : 'Reconnect WS'}
            </button>
          </div>

          <form onSubmit={handleSubmit} className="flex gap-2">
            <input
              type="text"
              required
              pattern="PL-[23456789A-HJ-NP-Z]{4}-[23456789A-HJ-NP-Z]{4}"
              value={targetPeerId}
              onChange={(e) => setTargetPeerId(e.target.value)}
              placeholder="PL-7K92-AB31"
              className="flex-1 rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-2 font-mono text-sm uppercase text-[#F9FAFB] focus:border-[#3B82F6] focus:outline-none"
            />
            <button
              type="submit"
              disabled={socketState !== 'connected'}
              className="rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
            >
              Send Request
            </button>
          </form>

          <div className="rounded-lg border border-[#1F2937] bg-[#0B1120] p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[#9CA3AF]">ICE Routing Mode</span>
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[11px] ${
                  turnEnabled
                    ? 'bg-[#34D399]/15 text-[#34D399]'
                    : 'bg-[#FBBF24]/15 text-[#FBBF24]'
                }`}
              >
                {turnEnabled ? 'TURN Relay Configured' : 'STUN Only (No TURN)'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onIceTransportModeChange('all')}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium border ${
                  iceTransportMode === 'all'
                    ? 'border-[#3B82F6]/50 bg-[#3B82F6]/15 text-[#F9FAFB]'
                    : 'border-[#1F2937] text-[#9CA3AF] hover:text-white'
                }`}
              >
                Direct-First + TURN
              </button>
              <button
                type="button"
                onClick={() => onIceTransportModeChange('relay')}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium border ${
                  iceTransportMode === 'relay'
                    ? 'border-[#FBBF24]/50 bg-[#FBBF24]/15 text-[#FBBF24]'
                    : 'border-[#1F2937] text-[#9CA3AF] hover:text-white'
                }`}
              >
                Force TURN Relay
              </button>
            </div>
            {iceTransportMode === 'relay' && !turnEnabled && (
              <p className="text-[11px] text-[#FBBF24]">
                Warning: Force TURN Relay is active without TURN_URLS/TURN_SHARED_SECRET configured;
                connections will fail until coturn is configured.
              </p>
            )}
          </div>

          {contacts.length > 0 && (
            <div className="space-y-2 pt-2">
              <p className="text-xs font-medium text-[#9CA3AF]">Quick Connect Contacts</p>
              <div className="space-y-2">
                {contacts.map((c) => {
                  const isOnline = onlinePeerIds.includes(c.peerId);
                  return (
                    <div
                      key={c.id}
                      className="flex items-center justify-between rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-medium text-[#F9FAFB]">{c.displayName}</span>
                        <span className="ml-2 font-mono text-[#9CA3AF]">{c.peerId}</span>
                      </div>
                      <button
                        type="button"
                        disabled={!isOnline || socketState !== 'connected'}
                        onClick={() => onSendRequest(c.peerId)}
                        className="rounded bg-[#111827] px-2.5 py-1 text-[#3B82F6] border border-[#1F2937] hover:bg-[#1F2937] disabled:opacity-40"
                      >
                        {isOnline ? 'Connect' : 'Offline'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Incoming Requests & Active Session */}
        <div className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-4">
          <h3 className="text-base font-semibold">Connection Requests &amp; Session</h3>

          {incomingRequests.length > 0 && (
            <div className="space-y-2">
              {incomingRequests.map((req) => (
                <div
                  key={req.sessionId}
                  className="rounded-lg border border-[#3B82F6]/40 bg-[#3B82F6]/10 p-4 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-[#F9FAFB]">
                      {req.from.displayName} ({req.from.peerId})
                    </span>
                    <span className="text-xs text-[#3B82F6]">Incoming Request</span>
                  </div>
                  <p className="font-mono text-[11px] text-[#9CA3AF]">
                    Key: {formatFingerprintShort(req.from.keyFingerprint)}
                  </p>
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onAcceptRequest(req.sessionId)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#10B981] px-3 py-1.5 text-xs font-medium text-[#0B1120] hover:bg-[#34D399]"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => onRejectRequest(req.sessionId)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#F87171]/40 bg-[#F87171]/10 px-3 py-1.5 text-xs font-medium text-[#F87171] hover:bg-[#F87171]/20"
                    >
                      <X className="h-3.5 w-3.5" />
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeSession ? (
            <div className="rounded-lg border border-[#1F2937] bg-[#0B1120] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-[#F9FAFB]">
                  {activeSession.peer.displayName}{' '}
                  <span className="font-mono text-xs text-[#3B82F6]">
                    ({activeSession.peer.peerId})
                  </span>
                </span>
                <span className="rounded-full bg-[#111827] px-2.5 py-0.5 text-xs capitalize text-[#34D399] border border-[#1F2937]">
                  {activeSession.status}
                </span>
              </div>
              <p className="font-mono text-[11px] text-[#9CA3AF]">
                Session: {activeSession.sessionId}
              </p>
              <p className="font-mono text-[11px] text-[#9CA3AF]">
                Key: {formatFingerprintShort(activeSession.peer.keyFingerprint)}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="rounded bg-[#111827] px-2 py-0.5 font-mono text-[11px] text-[#3B82F6] border border-[#1F2937]">
                  WebRTC: {rtcStatus}
                </span>
                <span
                  className={`rounded px-2 py-0.5 font-mono text-[11px] border ${
                    identityStatus === 'verified'
                      ? 'border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399]'
                      : identityStatus === 'mismatch'
                        ? 'border-[#F87171]/40 bg-[#F87171]/10 text-[#F87171]'
                        : 'border-[#1F2937] bg-[#111827] text-[#FBBF24]'
                  }`}
                >
                  Identity:{' '}
                  {identityStatus === 'verified'
                    ? 'Key Verified'
                    : identityStatus === 'mismatch'
                      ? 'KEY MISMATCH'
                      : identityStatus === 'verifying'
                        ? 'Verifying...'
                        : 'Unverified'}
                </span>
                <span className="rounded bg-[#111827] px-2 py-0.5 font-mono text-[11px] text-[#9CA3AF] border border-[#1F2937]">
                  control:{channelStates.control} · chat:{channelStates.chat} · file:{channelStates.file}
                </span>
              </div>
              {activeSession.note && (
                <p className="flex items-center gap-1.5 text-xs text-[#FBBF24]">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  {activeSession.note}
                </p>
              )}
              {(activeSession.status === 'pending' || activeSession.status === 'active') && (
                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    disabled={channelStates.control !== 'open'}
                    onClick={onSendControlPing}
                    className="rounded-lg bg-[#3B82F6] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#2563EB] disabled:opacity-40"
                  >
                    Send P2P Ping
                  </button>
                  <button
                    type="button"
                    disabled={activeSession.status !== 'active'}
                    onClick={onRestartIce}
                    className="rounded-lg border border-[#1F2937] bg-[#111827] px-3 py-1.5 text-xs font-medium text-[#FBBF24] hover:bg-[#1F2937] disabled:opacity-40"
                  >
                    Restart ICE
                  </button>
                  <button
                    type="button"
                    onClick={() => onCloseSession(activeSession.sessionId)}
                    className="rounded-lg border border-[#F87171]/40 bg-[#F87171]/10 px-3 py-1.5 text-xs font-medium text-[#F87171] hover:bg-[#F87171]/20"
                  >
                    End Session
                  </button>
                </div>
              )}
            </div>
          ) : (
            incomingRequests.length === 0 && (
              <p className="text-xs text-[#9CA3AF]">
                No active signaling session. Enter a peer&apos;s ID to send a connection request.
              </p>
            )
          )}
        </div>
      </section>

      {/* Sanitized Signaling Event Trace */}
      <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-3">
        <h3 className="text-sm font-semibold">Signaling Event Log</h3>
        {signalingLog.length === 0 ? (
          <p className="text-xs text-[#9CA3AF]">No signaling events yet.</p>
        ) : (
          <ul className="max-h-40 overflow-y-auto space-y-1 font-mono text-xs text-[#9CA3AF]">
            {signalingLog.map((entry, idx) => (
              <li key={`${idx}-${entry}`}>{entry}</li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
