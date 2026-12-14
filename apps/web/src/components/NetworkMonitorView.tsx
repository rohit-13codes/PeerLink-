import type {
  ConnectionStatus,
  IceTransportMode,
  RtcStatsSnapshot,
} from '@peerlink/shared-types';
import type { ChannelName } from '@peerlink/webrtc-engine';
import { Activity, RefreshCw, RotateCcw } from 'lucide-react';

interface NetworkMonitorViewProps {
  rtcStatus: ConnectionStatus;
  channelStates: Record<ChannelName, RTCDataChannelState | 'uninitialized'>;
  stats: RtcStatsSnapshot | null;
  iceTransportMode: IceTransportMode;
  turnEnabled: boolean;
  reconnectCount: number;
  lastIceError: string | null;
  hasActiveSession: boolean;
  onRefreshStats: () => void;
  onRestartIce: () => void;
}

export function NetworkMonitorView({
  rtcStatus,
  channelStates,
  stats,
  iceTransportMode,
  turnEnabled,
  reconnectCount,
  lastIceError,
  hasActiveSession,
  onRefreshStats,
  onRestartIce,
}: NetworkMonitorViewProps) {
  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#3B82F6]" />
            <h3 className="text-base font-semibold">WebRTC Connection Diagnostics</h3>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={!hasActiveSession}
              onClick={onRefreshStats}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-1.5 text-xs font-medium text-[#F9FAFB] hover:bg-[#1F2937] disabled:opacity-40"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh Stats
            </button>
            <button
              type="button"
              disabled={!hasActiveSession}
              onClick={onRestartIce}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-1.5 text-xs font-medium text-[#FBBF24] hover:bg-[#1F2937] disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restart ICE
            </button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-[#1F2937] bg-[#0B1120] p-4">
            <p className="text-xs text-[#9CA3AF]">Connection Status</p>
            <p className="mt-1 text-base font-semibold text-[#F9FAFB]">{rtcStatus}</p>
          </div>
          <div className="rounded-lg border border-[#1F2937] bg-[#0B1120] p-4">
            <p className="text-xs text-[#9CA3AF]">Observed Route</p>
            <p className="mt-1 font-mono text-base font-semibold capitalize text-[#34D399]">
              {stats?.routeType ?? 'unknown'}
            </p>
          </div>
          <div className="rounded-lg border border-[#1F2937] bg-[#0B1120] p-4">
            <p className="text-xs text-[#9CA3AF]">Round-Trip Time (RTT)</p>
            <p className="mt-1 font-mono text-base font-semibold text-[#F9FAFB]">
              {stats?.rttMs !== null && stats?.rttMs !== undefined ? `${stats.rttMs} ms` : 'N/A'}
            </p>
          </div>
          <div className="rounded-lg border border-[#1F2937] bg-[#0B1120] p-4">
            <p className="text-xs text-[#9CA3AF]">ICE Policy &amp; TURN</p>
            <p className="mt-1 font-mono text-sm font-semibold text-[#F9FAFB]">
              {iceTransportMode === 'relay' ? 'Forced Relay' : 'Direct-First'} ·{' '}
              {turnEnabled ? 'TURN On' : 'STUN Only'}
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-[#1F2937] bg-[#0B1120] p-4 space-y-2">
            <p className="text-xs font-medium text-[#9CA3AF]">DataChannels</p>
            <div className="flex flex-wrap gap-2">
              {(['control', 'chat', 'file'] as const).map((name) => {
                const state = channelStates[name];
                return (
                  <span
                    key={name}
                    className={`rounded-md border px-2.5 py-1 font-mono text-xs ${
                      state === 'open'
                        ? 'border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399]'
                        : 'border-[#1F2937] bg-[#111827] text-[#9CA3AF]'
                    }`}
                  >
                    {name}: {state}
                  </span>
                );
              })}
            </div>
          </div>

          <div className="rounded-lg border border-[#1F2937] bg-[#0B1120] p-4 space-y-1 text-xs">
            <p className="font-medium text-[#9CA3AF]">ICE Candidate Pair &amp; Counters</p>
            <p className="font-mono text-[#F9FAFB]">
              Local: {stats?.localCandidateType ?? 'null'} · Remote:{' '}
              {stats?.remoteCandidateType ?? 'null'} · Restarts: {reconnectCount}
            </p>
            <p className="font-mono text-[#9CA3AF]">
              Sent: {stats?.bytesSent ?? 'null'} B · Received: {stats?.bytesReceived ?? 'null'} B ·
              MaxMsg: {stats?.maxMessageSize ? `${Math.round(stats.maxMessageSize / 1024)} KB` : 'N/A'}
            </p>
            {lastIceError && <p className="font-mono text-[#FBBF24]">{lastIceError}</p>}
          </div>
        </div>
      </section>
    </div>
  );
}
