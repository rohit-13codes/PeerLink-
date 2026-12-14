import { useState, type FormEvent } from 'react';
import type {
  AnomalyDetectionResponse,
  DurationPredictionResponse,
  IntelligenceSummaryResponse,
  RouteType,
} from '@peerlink/shared-types';
import {
  Activity,
  AlertTriangle,
  BrainCircuit,
  Clock,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { detectBrowserMetadata } from '../services/telemetryCollector';

interface IntelligenceViewProps {
  summary: IntelligenceSummaryResponse | null;
  loading: boolean;
  latestAnomaly: AnomalyDetectionResponse | null;
  onRefresh: () => Promise<void>;
  onPredictDuration: (req: {
    fileSizeBytes: number;
    earlyThroughputBpsMean: number | null;
    earlyRttMsMean: number | null;
    routeType: RouteType;
  }) => Promise<DurationPredictionResponse>;
  onRunAnomalyCheck: () => Promise<void>;
}

export function IntelligenceView({
  summary,
  loading,
  latestAnomaly,
  onRefresh,
  onPredictDuration,
  onRunAnomalyCheck,
}: IntelligenceViewProps) {
  const [sizeMb, setSizeMb] = useState('50');
  const [speedMbps, setSpeedMbps] = useState('18');
  const [rttMs, setRttMs] = useState('28');
  const [routeType, setRouteType] = useState<RouteType>('direct');
  const [prediction, setPrediction] = useState<DurationPredictionResponse | null>(null);
  const [predicting, setPredicting] = useState(false);

  const userTransfers = summary?.userTransfers ?? [];
  const hasRealTransfers = userTransfers.length > 0;
  const benchmark = summary?.benchmarkSummary as
    | {
        transfer_count?: number;
        contains_synthetic?: boolean;
        summary_stats?: {
          avg_throughput_mbps?: { mean?: number | null };
          sample_rtt_ms?: { mean?: number | null };
        };
        route_comparison?: Record<
          string,
          { transfer_count?: number; avg_throughput_mbps?: { mean?: number | null } }
        >;
      }
    | null
    | undefined;

  const avgThroughputMbps = hasRealTransfers
    ? (() => {
        const vals = userTransfers
          .map((t) => t.averageThroughputBps)
          .filter((v): v is number => v !== null);
        return vals.length > 0
          ? `${(vals.reduce((a, b) => a + b, 0) / vals.length / 1_000_000).toFixed(2)} Mbps`
          : 'N/A';
      })()
    : benchmark?.summary_stats?.avg_throughput_mbps?.mean != null
      ? `${benchmark.summary_stats.avg_throughput_mbps.mean.toFixed(2)} Mbps`
      : 'No data yet';

  const avgRttMs = benchmark?.summary_stats?.sample_rtt_ms?.mean != null
    ? `${benchmark.summary_stats.sample_rtt_ms.mean.toFixed(1)} ms`
    : 'N/A';

  const successRate = hasRealTransfers
    ? `${Math.round(
        (userTransfers.filter((t) => t.transferSuccess).length / userTransfers.length) * 100,
      )}%`
    : benchmark?.transfer_count
      ? '100% (Benchmark)'
      : 'No data yet';

  const directCount = hasRealTransfers
    ? userTransfers.filter((t) => t.routeType === 'direct').length
    : benchmark?.route_comparison?.direct?.transfer_count ?? 0;
  const relayCount = hasRealTransfers
    ? userTransfers.filter((t) => t.routeType === 'relay').length
    : benchmark?.route_comparison?.relay?.transfer_count ?? 0;

  const analyticsStateLabel = !summary?.analyticsConsentEnabled
    ? 'Consent Off'
    : !summary.mlServiceAvailable
      ? 'Model Unavailable'
      : hasRealTransfers
        ? 'Prediction Available'
        : 'No User Data Yet';

  const handlePredict = async (e: FormEvent) => {
    e.preventDefault();
    setPredicting(true);
    try {
      const mb = Math.max(0.1, Number(sizeMb) || 1);
      const mbps = Number(speedMbps);
      const rtt = Number(rttMs);
      const res = await onPredictDuration({
        fileSizeBytes: Math.round(mb * 1024 * 1024),
        earlyThroughputBpsMean: Number.isFinite(mbps) && mbps > 0 ? mbps * 1_000_000 : null,
        earlyRttMsMean: Number.isFinite(rtt) && rtt >= 0 ? rtt : null,
        routeType,
      });
      setPrediction(res);
    } finally {
      setPredicting(false);
    }
  };

  const durationModel = summary?.durationModel as
    | {
        model_version?: string;
        selected_algorithm?: string;
        beats_baseline?: boolean;
        contains_synthetic_data?: boolean;
      }
    | null
    | undefined;

  const browser = detectBrowserMetadata();

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1F2937] bg-[#111827] px-5 py-4">
        <div className="flex items-center gap-2.5">
          <BrainCircuit className="h-5 w-5 text-[#3B82F6]" />
          <div>
            <h3 className="text-sm font-semibold">PeerLink Intelligence Status: {analyticsStateLabel}</h3>
            <p className="text-xs text-[#9CA3AF]">
              ML Service: {summary?.mlServiceAvailable ? 'Connected' : 'Offline (Baseline Fallback)'}{' '}
              {durationModel?.model_version ? `· Model ${durationModel.model_version}` : ''}
              {!hasRealTransfers && benchmark?.contains_synthetic
                ? ' · Showing labeled synthetic benchmark metrics'
                : ''}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void onRefresh()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-1.5 text-xs font-medium text-[#F9FAFB] hover:bg-[#1F2937] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Analytics
        </button>
      </section>

      {/* KPI Grid */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-[#1F2937] bg-[#111827] p-4">
          <p className="text-xs text-[#9CA3AF]">Average Throughput</p>
          <p className="mt-1 font-mono text-xl font-semibold text-[#34D399]">{avgThroughputMbps}</p>
        </div>
        <div className="rounded-xl border border-[#1F2937] bg-[#111827] p-4">
          <p className="text-xs text-[#9CA3AF]">Average Sample RTT</p>
          <p className="mt-1 font-mono text-xl font-semibold text-[#F9FAFB]">{avgRttMs}</p>
        </div>
        <div className="rounded-xl border border-[#1F2937] bg-[#111827] p-4">
          <p className="text-xs text-[#9CA3AF]">Transfer Success Rate</p>
          <p className="mt-1 font-mono text-xl font-semibold text-[#F9FAFB]">{successRate}</p>
        </div>
        <div className="rounded-xl border border-[#1F2937] bg-[#111827] p-4">
          <p className="text-xs text-[#9CA3AF]">Direct vs. Relay Runs</p>
          <p className="mt-1 font-mono text-xl font-semibold text-[#3B82F6]">
            {directCount} Direct / {relayCount} Relay
          </p>
        </div>
      </section>

      {/* Duration Predictor + Anomaly Advisory */}
      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-[#3B82F6]" />
            <h3 className="text-base font-semibold">Transfer Duration Estimator</h3>
          </div>

          <form onSubmit={(e) => void handlePredict(e)} className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs text-[#9CA3AF]">
              File Size (MB)
              <input
                type="number"
                step="any"
                min="0.1"
                value={sizeMb}
                onChange={(e) => setSizeMb(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-1.5 font-mono text-xs text-[#F9FAFB]"
              />
            </label>
            <label className="text-xs text-[#9CA3AF]">
              Early Throughput (Mbps)
              <input
                type="number"
                step="any"
                min="0"
                value={speedMbps}
                onChange={(e) => setSpeedMbps(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-1.5 font-mono text-xs text-[#F9FAFB]"
              />
            </label>
            <label className="text-xs text-[#9CA3AF]">
              Observed RTT (ms)
              <input
                type="number"
                step="1"
                min="0"
                value={rttMs}
                onChange={(e) => setRttMs(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-1.5 font-mono text-xs text-[#F9FAFB]"
              />
            </label>
            <label className="text-xs text-[#9CA3AF]">
              Connection Route
              <select
                value={routeType}
                onChange={(e) => setRouteType(e.target.value as RouteType)}
                className="mt-1 w-full rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-1.5 text-xs text-[#F9FAFB]"
              >
                <option value="direct">Direct P2P</option>
                <option value="relay">TURN Relay</option>
                <option value="unknown">Unknown</option>
              </select>
            </label>
            <button
              type="submit"
              disabled={predicting}
              className="sm:col-span-2 rounded-lg bg-[#3B82F6] px-4 py-2 text-xs font-medium text-white hover:bg-[#2563EB] disabled:opacity-50"
            >
              {predicting ? 'Estimating...' : `Estimate Duration (${browser.browserFamily})`}
            </button>
          </form>

          {prediction && (
            <div className="rounded-lg border border-[#1F2937] bg-[#0B1120] p-4 space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#F9FAFB]">
                  ML Estimate: {prediction.estimatedDurationSeconds.toFixed(2)}s
                </span>
                <span className="rounded bg-[#111827] px-2 py-0.5 font-mono text-[11px] text-[#FBBF24]">
                  {prediction.predictionStatus}
                </span>
              </div>
              <p className="font-mono text-[#9CA3AF]">
                Math Baseline: {prediction.baselineDurationSeconds.toFixed(2)}s · Algorithm:{' '}
                {prediction.algorithm} {prediction.modelVersion ?? ''}
              </p>
              {prediction.containsSyntheticData && (
                <p className="text-[11px] text-[#9CA3AF]">
                  Note: Model trained on labeled synthetic validation data; experimental estimate only.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#FBBF24]" />
              <h3 className="text-base font-semibold">Network Anomaly Advisory</h3>
            </div>
            <button
              type="button"
              onClick={() => void onRunAnomalyCheck()}
              className="rounded-lg border border-[#1F2937] bg-[#0B1120] px-3 py-1.5 text-xs text-[#F9FAFB] hover:bg-[#1F2937]"
            >
              Evaluate Latest Session
            </button>
          </div>

          {latestAnomaly ? (
            <div
              className={`rounded-lg border p-4 space-y-2 text-xs ${
                latestAnomaly.isUnusual
                  ? 'border-[#FBBF24]/40 bg-[#FBBF24]/10 text-[#FBBF24]'
                  : 'border-[#34D399]/30 bg-[#34D399]/10 text-[#34D399]'
              }`}
            >
              <p className="flex items-center gap-1.5 font-semibold">
                {latestAnomaly.isUnusual ? (
                  <AlertTriangle className="h-4 w-4" />
                ) : (
                  <ShieldAlert className="h-4 w-4" />
                )}
                Network Condition: {latestAnomaly.isUnusual ? 'Unusual (Advisory)' : 'Normal'}
              </p>
              <p>{latestAnomaly.advisoryMessage}</p>
              <p className="font-mono text-[11px] text-[#9CA3AF]">
                Samples evaluated: {latestAnomaly.samplesEvaluated} · Rule:{' '}
                {latestAnomaly.ruleTriggered ? 'triggered' : 'ok'} · IsolationForest:{' '}
                {latestAnomaly.isolationForestTriggered ? 'triggered' : 'ok'}
              </p>
            </div>
          ) : (
            <p className="text-xs text-[#9CA3AF]">
              Click Evaluate Latest Session to run rolling throughput statistics and Isolation Forest
              checks. Alerts are strictly advisory and do not claim root-cause certainty.
            </p>
          )}

          {durationModel && (
            <div className="rounded-lg border border-[#1F2937] bg-[#0B1120] p-4 space-y-1 text-xs">
              <p className="font-medium text-[#F9FAFB]">Active Model Registry Metadata</p>
              <p className="font-mono text-[#9CA3AF]">
                Version: {durationModel.model_version ?? 'N/A'} · Algorithm:{' '}
                {durationModel.selected_algorithm ?? 'N/A'} · Beats Baseline:{' '}
                {String(Boolean(durationModel.beats_baseline))}
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
