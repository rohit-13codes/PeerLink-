import type {
  BrowserFamily,
  FailureCategory,
  RouteType,
  RtcStatsSnapshot,
  TelemetrySampleInput,
  TransferOutcomeStatus,
  TransferTelemetrySubmission,
} from '@peerlink/shared-types';
import type { TransferRecord } from '@peerlink/transfer-engine';

export function detectBrowserMetadata(
  ua: string = typeof navigator !== 'undefined' ? navigator.userAgent : '',
): { browserFamily: BrowserFamily; browserVersionMajor: number | null } {
  const edgeMatch = /Edg\/(\d+)/.exec(ua);
  if (edgeMatch) {
    return { browserFamily: 'edge', browserVersionMajor: Number(edgeMatch[1]) };
  }
  const firefoxMatch = /Firefox\/(\d+)/.exec(ua);
  if (firefoxMatch) {
    return { browserFamily: 'firefox', browserVersionMajor: Number(firefoxMatch[1]) };
  }
  const chromeMatch = /Chrome\/(\d+)/.exec(ua);
  if (chromeMatch) {
    return { browserFamily: 'chrome', browserVersionMajor: Number(chromeMatch[1]) };
  }
  return { browserFamily: 'other', browserVersionMajor: null };
}

function mapFailureReason(record: TransferRecord): {
  status: TransferOutcomeStatus;
  failureReason: FailureCategory;
} {
  if (record.state === 'COMPLETED') {
    return { status: 'completed', failureReason: 'none' };
  }
  if (record.state === 'CANCELLED') {
    return { status: 'cancelled', failureReason: 'cancelled_by_user' };
  }
  if (record.state === 'REJECTED') {
    return { status: 'failed', failureReason: 'rejected_by_receiver' };
  }
  if (record.errorReason?.toLowerCase().includes('sha-256')) {
    return { status: 'integrity_failed', failureReason: 'integrity_mismatch' };
  }
  if (record.errorReason?.toLowerCase().includes('turn')) {
    return { status: 'failed', failureReason: 'turn_unavailable' };
  }
  if (record.errorReason?.toLowerCase().includes('connection')) {
    return { status: 'failed', failureReason: 'transport_interrupted' };
  }
  return { status: 'failed', failureReason: 'unknown' };
}

export class TransferTelemetryTracker {
  private readonly samples: TelemetrySampleInput[] = [];
  private readonly startMs = Date.now();
  private submitted = false;

  constructor(
    public readonly anonTransferId: string,
    private readonly experimentId: string | null,
  ) {}

  recordSample(
    record: TransferRecord,
    stats: RtcStatsSnapshot | null,
    bufferedAmountBytes: number | null,
  ): void {
    if (this.submitted) return;
    this.samples.push({
      sampledAt: new Date().toISOString(),
      rttMs: stats?.rttMs ?? null,
      throughputBps: record.throughputBps > 0 ? record.throughputBps : null,
      bytesSent: stats?.bytesSent ?? null,
      bytesReceived: stats?.bytesReceived ?? null,
      bufferedAmountBytes,
      routeType: stats?.routeType ?? 'unknown',
    });
  }

  buildSubmission(
    record: TransferRecord,
    finalRoute: RouteType,
    reconnectCount: number,
  ): TransferTelemetrySubmission | null {
    if (this.submitted) return null;
    this.submitted = true;

    const endedAt = record.completedAt ?? new Date().toISOString();
    const durationSeconds = Math.max(
      0.001,
      Math.round(((Date.parse(endedAt) - Date.parse(record.startedAt)) / 1000) * 1000) / 1000,
    );

    const earlyWindowEnd = this.startMs + 2000;
    const earlyThroughputs = this.samples
      .filter((s) => Date.parse(s.sampledAt) <= earlyWindowEnd && s.throughputBps !== null)
      .map((s) => s.throughputBps!);

    const initialThroughputBps =
      earlyThroughputs.length > 0
        ? Math.round(earlyThroughputs.reduce((a, b) => a + b, 0) / earlyThroughputs.length)
        : record.throughputBps > 0
          ? record.throughputBps
          : null;

    const averageThroughputBps =
      record.state === 'COMPLETED' && durationSeconds > 0
        ? Math.round((record.fileSizeBytes * 8) / durationSeconds)
        : record.throughputBps > 0
          ? record.throughputBps
          : null;

    const { status, failureReason } = mapFailureReason(record);
    const { browserFamily } = detectBrowserMetadata();

    return {
      anonTransferId: this.anonTransferId,
      experimentId: this.experimentId,
      fileSizeBytes: record.fileSizeBytes,
      chunkSizeBytes: record.chunkSizeBytes,
      durationSeconds,
      initialThroughputBps,
      averageThroughputBps,
      reconnectCount,
      routeType: finalRoute,
      browserFamily,
      transferSuccess: record.state === 'COMPLETED',
      status,
      failureReason,
      startedAt: record.startedAt,
      endedAt,
      samples: [...this.samples],
    };
  }
}
