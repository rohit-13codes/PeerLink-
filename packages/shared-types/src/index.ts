export type DatabaseHealthStatus = 'connected' | 'disconnected' | 'unconfigured';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  timestamp: string;
  uptimeSeconds: number;
  database: {
    status: DatabaseHealthStatus;
    latencyMs: number | null;
  };
}

export type ConnectionStatus =
  | 'Offline'
  | 'Online'
  | 'Request pending'
  | 'Connecting'
  | 'Connected - Direct'
  | 'Connected - Relayed'
  | 'Reconnecting'
  | 'Failed';

export interface PeerProfileDTO {
  peerId: string;
  publicKey: string | null;
  keyFingerprint: string | null;
  keyVersion: number;
}

export interface UserDTO {
  id: string;
  email: string;
  displayName: string;
  status: string;
  createdAt: string;
  peerProfile: PeerProfileDTO;
}

export interface AuthSessionResponse {
  user: UserDTO;
}

export type InvitationStatus = 'pending' | 'accepted' | 'rejected' | 'expired' | 'revoked';

export interface InvitationDTO {
  id: string;
  requesterPeerId: string;
  requesterDisplayName: string;
  inviteePeerId: string | null;
  status: InvitationStatus;
  expiresAt: string;
  createdAt: string;
  /** Raw token is returned only once upon creation and never persisted on the server. */
  token?: string;
}

export type TrustState = 'trusted' | 'pending' | 'blocked';

export interface ContactDTO {
  id: string;
  peerId: string;
  displayName: string;
  keyFingerprint: string | null;
  trustState: TrustState;
  createdAt: string;
}

export type SignalingSessionStatus = 'pending' | 'active' | 'rejected' | 'ended';

export interface PeerSummaryDTO {
  peerId: string;
  displayName: string;
  publicKey: string | null;
  keyFingerprint: string | null;
}

export type ClientSignalingMessage =
  | { type: 'auth'; token?: string }
  | { type: 'peer:request'; targetPeerId: string; invitationToken?: string }
  | { type: 'peer:accept'; sessionId: string }
  | { type: 'peer:reject'; sessionId: string; reason?: string }
  | { type: 'rtc:offer'; sessionId: string; sdp: { type: 'offer'; sdp: string } }
  | { type: 'rtc:answer'; sessionId: string; sdp: { type: 'answer'; sdp: string } }
  | {
      type: 'rtc:ice';
      sessionId: string;
      candidate: {
        candidate: string;
        sdpMid?: string | null;
        sdpMLineIndex?: number | null;
        usernameFragment?: string | null;
      };
    }
  | { type: 'peer:close'; sessionId: string; reason?: string };

export type ServerSignalingMessage =
  | { type: 'auth:ok'; peerId: string; onlinePeerIds: string[] }
  | { type: 'presence:update'; peerId: string; online: boolean; timestamp: string }
  | { type: 'peer:request'; sessionId: string; from: PeerSummaryDTO }
  | { type: 'peer:requested'; sessionId: string; target: PeerSummaryDTO }
  | { type: 'peer:accept'; sessionId: string; peer: PeerSummaryDTO }
  | { type: 'peer:reject'; sessionId: string; byPeerId: string; reason?: string }
  | { type: 'rtc:offer'; sessionId: string; fromPeerId: string; sdp: { type: 'offer'; sdp: string } }
  | { type: 'rtc:answer'; sessionId: string; fromPeerId: string; sdp: { type: 'answer'; sdp: string } }
  | {
      type: 'rtc:ice';
      sessionId: string;
      fromPeerId: string;
      candidate: {
        candidate: string;
        sdpMid?: string | null;
        sdpMLineIndex?: number | null;
        usernameFragment?: string | null;
      };
    }
  | { type: 'peer:close'; sessionId: string; byPeerId: string; reason?: string }
  | { type: 'error'; code: string; message: string };

export type RouteType = 'direct' | 'relay' | 'unknown';

export interface RtcStatsSnapshot {
  sampledAt: string;
  routeType: RouteType;
  localCandidateType: string | null;
  remoteCandidateType: string | null;
  rttMs: number | null;
  bytesSent: number | null;
  bytesReceived: number | null;
  maxMessageSize: number | null;
}

export type IceTransportMode = 'all' | 'relay';

export interface IceServerDTO {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface IceConfigResponse {
  iceServers: IceServerDTO[];
  turnEnabled: boolean;
  expiresAt: string | null;
  ttlSeconds: number | null;
}

export type PeerIdentityVerificationStatus = 'unverified' | 'verifying' | 'verified' | 'mismatch';

export type ConsentPurpose = 'product_analytics' | 'research_study';

export interface ConsentRecordDTO {
  purpose: ConsentPurpose;
  enabled: boolean;
  policyVersion: string;
  changedAt: string;
}

export type NetworkScenarioCode =
  | 'same_wifi'
  | 'cross_network'
  | 'mobile_hotspot'
  | 'forced_relay'
  | 'throttled';

export type BrowserFamily = 'chrome' | 'edge' | 'firefox' | 'other';

export type TransferOutcomeStatus = 'completed' | 'cancelled' | 'failed' | 'integrity_failed';

export type FailureCategory =
  | 'none'
  | 'rejected_by_receiver'
  | 'cancelled_by_user'
  | 'transport_interrupted'
  | 'integrity_mismatch'
  | 'turn_unavailable'
  | 'unknown';

export interface ExperimentSessionDTO {
  id: string;
  participantCode: string;
  scenarioCode: NetworkScenarioCode;
  browserFamily: BrowserFamily;
  browserVersionMajor: number | null;
  networkLabel: string | null;
  startedAt: string;
  endedAt: string | null;
}

export interface TelemetrySampleInput {
  sampledAt: string;
  rttMs: number | null;
  throughputBps: number | null;
  bytesSent: number | null;
  bytesReceived: number | null;
  bufferedAmountBytes: number | null;
  routeType: RouteType;
}

export interface TransferTelemetrySubmission {
  anonTransferId: string;
  experimentId: string | null;
  fileSizeBytes: number;
  chunkSizeBytes: number;
  durationSeconds: number;
  initialThroughputBps: number | null;
  averageThroughputBps: number | null;
  reconnectCount: number;
  routeType: RouteType;
  browserFamily: BrowserFamily;
  transferSuccess: boolean;
  status: TransferOutcomeStatus;
  failureReason: FailureCategory;
  startedAt: string;
  endedAt: string;
  samples: TelemetrySampleInput[];
}

export interface TransferTelemetryRecordDTO {
  anonTransferId: string;
  experimentId: string | null;
  scenarioCode: NetworkScenarioCode | null;
  fileSizeBytes: number;
  chunkSizeBytes: number;
  durationSeconds: number;
  initialThroughputBps: number | null;
  averageThroughputBps: number | null;
  reconnectCount: number;
  routeType: RouteType;
  browserFamily: BrowserFamily;
  transferSuccess: boolean;
  status: TransferOutcomeStatus;
  failureReason: FailureCategory;
  startedAt: string;
  endedAt: string;
}

export interface DurationPredictionRequest {
  fileSizeBytes: number;
  chunkSizeBytes?: number;
  earlyThroughputBpsMean?: number | null;
  earlyThroughputTrendBpsPerSec?: number | null;
  earlyRttMsMean?: number | null;
  routeType: RouteType;
  browserFamily: BrowserFamily;
}

export interface DurationPredictionResponse {
  available: boolean;
  predictionStatus: 'experimental_estimate' | 'low_confidence' | 'model_unavailable';
  estimatedDurationSeconds: number;
  baselineDurationSeconds: number;
  modelVersion: string | null;
  algorithm: string;
  beatsBaseline: boolean;
  containsSyntheticData: boolean;
}

export interface AnomalyDetectionResponse {
  isUnusual: boolean;
  severity: 'normal' | 'advisory';
  ruleTriggered: boolean;
  isolationForestTriggered: boolean;
  advisoryMessage: string;
  modelVersion: string | null;
  samplesEvaluated: number;
}

export interface IntelligenceSummaryResponse {
  mlServiceAvailable: boolean;
  analyticsConsentEnabled: boolean;
  userTransfers: TransferTelemetryRecordDTO[];
  durationModel: Record<string, unknown> | null;
  anomalyModel: Record<string, unknown> | null;
  benchmarkSummary: Record<string, unknown> | null;
}


