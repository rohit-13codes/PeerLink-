import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { IntelligenceView } from '../components/IntelligenceView';

describe('IntelligenceView (Phase 12)', () => {
  it('renders KPI cards, runs duration prediction, and shows advisory anomaly state', async () => {
    const onPredictDuration = vi.fn().mockResolvedValue({
      available: true,
      predictionStatus: 'experimental_estimate',
      estimatedDurationSeconds: 22.4,
      baselineDurationSeconds: 23.3,
      modelVersion: 'v1.0.0',
      algorithm: 'random_forest',
      beatsBaseline: true,
      containsSyntheticData: true,
    });
    const onRunAnomalyCheck = vi.fn().mockResolvedValue(undefined);

    render(
      <IntelligenceView
        summary={{
          mlServiceAvailable: true,
          analyticsConsentEnabled: true,
          userTransfers: [],
          durationModel: {
            model_version: 'v1.0.0',
            selected_algorithm: 'random_forest',
            beats_baseline: true,
          },
          anomalyModel: { model_version: 'v1.0.0' },
          benchmarkSummary: {
            transfer_count: 16,
            contains_synthetic: true,
            summary_stats: {
              avg_throughput_mbps: { mean: 19.25 },
              sample_rtt_ms: { mean: 42.1 },
            },
            route_comparison: {
              direct: { transfer_count: 8 },
              relay: { transfer_count: 8 },
            },
          },
        }}
        loading={false}
        latestAnomaly={{
          isUnusual: true,
          severity: 'advisory',
          ruleTriggered: true,
          isolationForestTriggered: true,
          advisoryMessage: 'Significant throughput degradation detected — check connection stability.',
          modelVersion: 'v1.0.0',
          samplesEvaluated: 3,
        }}
        onRefresh={async () => undefined}
        onPredictDuration={onPredictDuration}
        onRunAnomalyCheck={onRunAnomalyCheck}
      />,
    );

    expect(screen.getByText('19.25 Mbps')).toBeInTheDocument();
    expect(screen.getByText('8 Direct / 8 Relay')).toBeInTheDocument();
    expect(screen.getByText(/Network Condition: Unusual \(Advisory\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Estimate Duration/i }));
    expect(onPredictDuration).toHaveBeenCalled();
    expect(await screen.findByText(/ML Estimate: 22.40s/i)).toBeInTheDocument();
    expect(screen.getByText(/Math Baseline: 23.30s/i)).toBeInTheDocument();
  });
});
