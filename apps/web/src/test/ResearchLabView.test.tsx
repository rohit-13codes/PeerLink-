import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ResearchLabView } from '../components/ResearchLabView';
import { TransferTelemetryTracker, detectBrowserMetadata } from '../services/telemetryCollector';
import type { TransferRecord } from '@peerlink/transfer-engine';

describe('ResearchLabView & TelemetryCollector (Phase 9)', () => {
  it('detects browser metadata and builds anonymized submission without filenames', () => {
    expect(detectBrowserMetadata('Mozilla/5.0 Chrome/132.0.0.0 Safari/537.36')).toEqual({
      browserFamily: 'chrome',
      browserVersionMajor: 132,
    });
    expect(detectBrowserMetadata('Mozilla/5.0 Chrome/132.0.0.0 Edg/132.0.0.0')).toEqual({
      browserFamily: 'edge',
      browserVersionMajor: 132,
    });

    const tracker = new TransferTelemetryTracker('550e8400-e29b-41d4-a716-446655440999', null);
    const rec: TransferRecord = {
      transferId: 't1',
      direction: 'outgoing',
      peerId: 'PL-8M34-CD56',
      fileName: 'private-tax-return.pdf',
      mimeHint: 'application/pdf',
      fileSizeBytes: 1_048_576,
      chunkSizeBytes: 32_768,
      totalChunks: 32,
      chunksTransferred: 32,
      bytesTransferred: 1_048_576,
      progressPercent: 100,
      throughputBps: 8_000_000,
      expectedSha256: 'a'.repeat(64),
      verifiedSha256: 'a'.repeat(64),
      state: 'COMPLETED',
      errorReason: null,
      startedAt: '2026-12-14T10:00:00.000Z',
      completedAt: '2026-12-14T10:00:01.000Z',
    };

    tracker.recordSample(rec, null, 0);
    const sub = tracker.buildSubmission(rec, 'direct', 0);
    expect(sub).not.toBeNull();
    expect(JSON.stringify(sub)).not.toContain('private-tax-return.pdf');
    expect(JSON.stringify(sub)).not.toContain('PL-8M34-CD56');
    expect(sub?.samples[0]?.rttMs).toBeNull();
  });

  it('renders ResearchLabView consent state and starts an experiment session', () => {
    const onStartExperiment = vi.fn().mockResolvedValue(undefined);
    render(
      <ResearchLabView
        analyticsConsent={true}
        researchConsent={true}
        experiments={[]}
        activeExperiment={null}
        recordedTransfers={[]}
        onStartExperiment={onStartExperiment}
        onStopExperiment={async () => undefined}
        onRefreshExports={async () => undefined}
      />,
    );

    expect(screen.getByText('Recording Anonymized Telemetry')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Start Experiment/i }));
    expect(onStartExperiment).toHaveBeenCalled();
  });
});
