import { useState, type FormEvent } from 'react';
import type {
  ExperimentSessionDTO,
  NetworkScenarioCode,
  TransferTelemetryRecordDTO,
} from '@peerlink/shared-types';
import { Download, FlaskConical, Play, Square } from 'lucide-react';
import { api } from '../services/api';
import { detectBrowserMetadata } from '../services/telemetryCollector';

interface ResearchLabViewProps {
  analyticsConsent: boolean;
  researchConsent: boolean;
  experiments: ExperimentSessionDTO[];
  activeExperiment: ExperimentSessionDTO | null;
  recordedTransfers: TransferTelemetryRecordDTO[];
  onStartExperiment: (payload: {
    participantCode: string;
    scenarioCode: NetworkScenarioCode;
    networkLabel: string | null;
  }) => Promise<void>;
  onStopExperiment: (experimentId: string) => Promise<void>;
  onRefreshExports: () => Promise<void>;
}

export function ResearchLabView({
  analyticsConsent,
  researchConsent,
  experiments,
  activeExperiment,
  recordedTransfers,
  onStartExperiment,
  onStopExperiment,
  onRefreshExports,
}: ResearchLabViewProps) {
  const [participantCode, setParticipantCode] = useState('P-01');
  const [scenarioCode, setScenarioCode] = useState<NetworkScenarioCode>('same_wifi');
  const [networkLabel, setNetworkLabel] = useState('');
  const [busy, setBusy] = useState(false);

  const browser = detectBrowserMetadata();

  const handleStart = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onStartExperiment({
        participantCode: participantCode.trim() || 'P-01',
        scenarioCode,
        networkLabel: networkLabel.trim() || null,
      });
      setNetworkLabel('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-[#3B82F6]" />
            <h3 className="text-base font-semibold">Controlled Network Experiment Runner</h3>
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
              analyticsConsent && researchConsent
                ? 'bg-[#34D399]/15 text-[#34D399]'
                : 'bg-[#FBBF24]/15 text-[#FBBF24]'
            }`}
          >
            {analyticsConsent && researchConsent
              ? 'Recording Anonymized Telemetry'
              : 'Consent Off — Collection Disabled'}
          </span>
        </div>

        {(!analyticsConsent || !researchConsent) && (
          <p className="rounded-lg border border-[#FBBF24]/30 bg-[#FBBF24]/10 px-3 py-2 text-xs text-[#FBBF24]">
            Enable both Product Analytics and Research Study consent in Settings before running
            recorded experiments.
          </p>
        )}

        {activeExperiment ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#34D399]/30 bg-[#34D399]/10 p-4">
            <div className="space-y-1 text-xs">
              <p className="font-semibold text-[#34D399]">
                Active Experiment: {activeExperiment.scenarioCode} ({activeExperiment.participantCode})
              </p>
              <p className="font-mono text-[#9CA3AF]">
                ID: {activeExperiment.id} · Browser: {activeExperiment.browserFamily}
                {activeExperiment.browserVersionMajor ? ` ${activeExperiment.browserVersionMajor}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onStopExperiment(activeExperiment.id)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#EF4444] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#DC2626]"
            >
              <Square className="h-3.5 w-3.5" />
              Stop Experiment
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => void handleStart(e)} className="grid gap-3 sm:grid-cols-4">
            <input
              type="text"
              value={participantCode}
              onChange={(e) => setParticipantCode(e.target.value)}
              placeholder="Participant (P-01)"
              aria-label="Participant code"
              className="rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-2 font-mono text-xs text-[#F9FAFB]"
            />
            <select
              value={scenarioCode}
              onChange={(e) => setScenarioCode(e.target.value as NetworkScenarioCode)}
              aria-label="Network scenario"
              className="rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-2 text-xs text-[#F9FAFB]"
            >
              <option value="same_wifi">same_wifi (LAN)</option>
              <option value="cross_network">cross_network (Internet)</option>
              <option value="mobile_hotspot">mobile_hotspot</option>
              <option value="forced_relay">forced_relay (TURN)</option>
              <option value="throttled">throttled (Anomaly Test)</option>
            </select>
            <input
              type="text"
              value={networkLabel}
              onChange={(e) => setNetworkLabel(e.target.value)}
              placeholder="Coarse label (e.g. WiFi-5GHz)"
              aria-label="Network label"
              className="rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-2 text-xs text-[#F9FAFB]"
            />
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              Start Experiment
            </button>
          </form>
        )}

        <p className="font-mono text-[11px] text-[#9CA3AF]">
          Detected Client: {browser.browserFamily}{' '}
          {browser.browserVersionMajor ?? 'unknown'} · Raw IPs, filenames, and messages are excluded.
        </p>
      </section>

      <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-semibold">
            Anonymized Dataset ({recordedTransfers.length} transfers · {experiments.length} sessions)
          </h3>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void onRefreshExports()}
              className="rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-1.5 text-xs text-[#F9FAFB] hover:bg-[#1F2937]"
            >
              Refresh
            </button>
            <a
              href={`${api.baseUrl}/api/telemetry/export?format=csv`}
              download="peerlink-telemetry.csv"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#10B981] px-3 py-1.5 text-xs font-medium text-[#0B1120] hover:bg-[#34D399]"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </a>
          </div>
        </div>

        {recordedTransfers.length === 0 ? (
          <p className="text-xs text-[#9CA3AF]">
            No recorded telemetry transfers yet. Complete a transfer with consent enabled to record
            anonymized performance data.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-xs">
              <thead>
                <tr className="border-b border-[#1F2937] text-[#9CA3AF]">
                  <th className="py-2 pr-3">Transfer ID</th>
                  <th className="py-2 pr-3">Scenario</th>
                  <th className="py-2 pr-3">Route</th>
                  <th className="py-2 pr-3">Size (B)</th>
                  <th className="py-2 pr-3">Duration</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {recordedTransfers.slice(0, 10).map((t) => (
                  <tr key={t.anonTransferId} className="border-b border-[#1F2937]/50">
                    <td className="py-2 pr-3 text-[#3B82F6]">{t.anonTransferId.slice(0, 8)}</td>
                    <td className="py-2 pr-3">{t.scenarioCode ?? 'ad-hoc'}</td>
                    <td className="py-2 pr-3">{t.routeType}</td>
                    <td className="py-2 pr-3">{t.fileSizeBytes}</td>
                    <td className="py-2 pr-3">{t.durationSeconds.toFixed(2)}s</td>
                    <td className="py-2">{t.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
