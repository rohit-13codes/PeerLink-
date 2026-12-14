import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageDeduplicator,
  createEnvelope,
  parseDataChannelEnvelope,
} from '@peerlink/messaging-protocol';
import type {
  AnomalyDetectionResponse,
  ConnectionStatus,
  ConsentRecordDTO,
  ContactDTO,
  ExperimentSessionDTO,
  HealthResponse,
  IceConfigResponse,
  IceTransportMode,
  IntelligenceSummaryResponse,
  PeerIdentityVerificationStatus,
  RtcStatsSnapshot,
  TransferTelemetryRecordDTO,
  UserDTO,
} from '@peerlink/shared-types';
import {
  DEFAULT_CHUNK_SIZE_BYTES,
  TransferEngine,
  type TransferRecord,
} from '@peerlink/transfer-engine';
import { PeerConnectionEngine, type ChannelName } from '@peerlink/webrtc-engine';
import {
  Activity,
  BrainCircuit,
  FlaskConical,
  FolderUp,
  LayoutDashboard,
  Link2,
  Menu,
  MessageSquare,
  QrCode,
  RefreshCw,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import {
  ConnectView,
  type IncomingPeerRequest,
  type SignalingSessionState,
} from './components/ConnectView';

const ContactsView = lazy(() =>
  import('./components/ContactsView').then((m) => ({ default: m.ContactsView })),
);
const FileTransfersView = lazy(() =>
  import('./components/FileTransfersView').then((m) => ({ default: m.FileTransfersView })),
);
const IdentityView = lazy(() =>
  import('./components/IdentityView').then((m) => ({ default: m.IdentityView })),
);
const IntelligenceView = lazy(() =>
  import('./components/IntelligenceView').then((m) => ({ default: m.IntelligenceView })),
);
const MessagesView = lazy(() =>
  import('./components/MessagesView').then((m) => ({ default: m.MessagesView })),
);
const NetworkMonitorView = lazy(() =>
  import('./components/NetworkMonitorView').then((m) => ({ default: m.NetworkMonitorView })),
);
const ResearchLabView = lazy(() =>
  import('./components/ResearchLabView').then((m) => ({ default: m.ResearchLabView })),
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView })),
);
import { api } from './services/api';
import {
  buildConversationId,
  clearAllChatHistory,
  clearConversationHistory,
  getMessagesForPeer,
  listConversations,
  saveChatMessage,
  updateChatMessageStatus,
  type LocalChatMessage,
  type LocalConversation,
} from './services/chatStore';
import {
  ensureLocalIdentityKey,
  generateRandomNonce,
  signIdentityChallenge,
  verifyPeerIdentityProof,
} from './services/identityKeys';
import { SignalingClient, type SignalingSocketState } from './services/signalingClient';
import {
  TransferTelemetryTracker,
  detectBrowserMetadata,
} from './services/telemetryCollector';

type NavSectionId =
  | 'dashboard'
  | 'identity'
  | 'connect'
  | 'contacts'
  | 'messages'
  | 'files'
  | 'monitor'
  | 'intelligence'
  | 'research'
  | 'settings';

interface NavItem {
  id: NavSectionId;
  label: string;
  phase: string;
  description: string;
  icon: typeof LayoutDashboard;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    phase: 'Phase 1-6',
    description: 'System health, active identity summary, and P2P communication readiness.',
    icon: LayoutDashboard,
  },
  {
    id: 'identity',
    label: 'My Peer ID',
    phase: 'Phase 2',
    description: 'Unique PL-XXXX-XXXX identity, QR invitation, and public key fingerprint.',
    icon: QrCode,
  },
  {
    id: 'connect',
    label: 'Connect to Peer',
    phase: 'Phase 3-4',
    description: 'Send connection requests and establish WebRTC DataChannels.',
    icon: Link2,
  },
  {
    id: 'contacts',
    label: 'Contacts',
    phase: 'Phase 2',
    description: 'Trusted peer relationships and key verification state.',
    icon: Users,
  },
  {
    id: 'messages',
    label: 'Messages',
    phase: 'Phase 5',
    description: 'Direct P2P chat over DataChannel with local IndexedDB history.',
    icon: MessageSquare,
  },
  {
    id: 'files',
    label: 'File Transfers',
    phase: 'Phase 6',
    description: 'Receiver-approved chunked transfers with backpressure and SHA-256 verification.',
    icon: FolderUp,
  },
  {
    id: 'monitor',
    label: 'Network Monitor',
    phase: 'Phase 4-9',
    description: 'Live route classification (Direct vs. Relayed), RTT, and DataChannel diagnostics.',
    icon: Activity,
  },
  {
    id: 'intelligence',
    label: 'Intelligence',
    phase: 'Phase 12',
    description: 'Experimental ML duration estimates and advisory network anomaly alerts.',
    icon: BrainCircuit,
  },
  {
    id: 'research',
    label: 'Research Lab',
    phase: 'Phase 9-11',
    description: 'Controlled network experiment sessions and anonymized dataset exports.',
    icon: FlaskConical,
  },
  {
    id: 'settings',
    label: 'Settings',
    phase: 'Phase 2 & 8',
    description: 'Account profile, local storage controls, and opt-in telemetry consent.',
    icon: Settings,
  },
];

const INITIAL_CHANNELS: Record<ChannelName, RTCDataChannelState | 'uninitialized'> = {
  control: 'uninitialized',
  chat: 'uninitialized',
  file: 'uninitialized',
};

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSectionId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [user, setUser] = useState<UserDTO | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [contacts, setContacts] = useState<ContactDTO[]>([]);

  const signalingRef = useRef<SignalingClient | null>(null);
  if (!signalingRef.current) {
    signalingRef.current = new SignalingClient();
  }
  const rtcEngineRef = useRef<PeerConnectionEngine | null>(null);
  const transferEngineRef = useRef<TransferEngine | null>(null);
  const rtcSessionIdRef = useRef<string | null>(null);
  const pendingOffererSessionsRef = useRef<Set<string>>(new Set());
  const dedupRef = useRef<MessageDeduplicator>(new MessageDeduplicator(2000));
  const userRef = useRef<UserDTO | null>(null);
  const activeSessionRef = useRef<SignalingSessionState | null>(null);

  const [socketState, setSocketState] = useState<SignalingSocketState>('disconnected');
  const [onlinePeerIds, setOnlinePeerIds] = useState<string[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<IncomingPeerRequest[]>([]);
  const [activeSession, setActiveSession] = useState<SignalingSessionState | null>(null);
  const [signalingLog, setSignalingLog] = useState<string[]>([]);
  const [rtcStatus, setRtcStatus] = useState<ConnectionStatus>('Offline');
  const [channelStates, setChannelStates] =
    useState<Record<ChannelName, RTCDataChannelState | 'uninitialized'>>(INITIAL_CHANNELS);
  const [rtcStats, setRtcStats] = useState<RtcStatsSnapshot | null>(null);

  const [conversations, setConversations] = useState<LocalConversation[]>([]);
  const [selectedChatPeerId, setSelectedChatPeerId] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<LocalChatMessage[]>([]);

  const [transfers, setTransfers] = useState<TransferRecord[]>([]);
  const [chunkSizeBytes, setChunkSizeBytes] = useState<number>(DEFAULT_CHUNK_SIZE_BYTES);
  const chunkSizeRef = useRef<number>(chunkSizeBytes);
  chunkSizeRef.current = chunkSizeBytes;

  const [iceConfig, setIceConfig] = useState<IceConfigResponse>({
    iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    turnEnabled: false,
    expiresAt: null,
    ttlSeconds: null,
  });
  const [iceTransportMode, setIceTransportMode] = useState<IceTransportMode>('all');
  const [reconnectCount, setReconnectCount] = useState(0);
  const [lastIceError, setLastIceError] = useState<string | null>(null);
  const [consents, setConsents] = useState<ConsentRecordDTO[]>([]);
  const [identityStatus, setIdentityStatus] =
    useState<PeerIdentityVerificationStatus>('unverified');
  const [experiments, setExperiments] = useState<ExperimentSessionDTO[]>([]);
  const [recordedTelemetry, setRecordedTelemetry] = useState<TransferTelemetryRecordDTO[]>([]);
  const [intelligenceSummary, setIntelligenceSummary] =
    useState<IntelligenceSummaryResponse | null>(null);
  const [intelligenceLoading, setIntelligenceLoading] = useState(false);
  const [latestAnomaly, setLatestAnomaly] = useState<AnomalyDetectionResponse | null>(null);
  const [durationHintSeconds, setDurationHintSeconds] = useState<number | null>(null);
  const pendingChallengeNonceRef = useRef<string | null>(null);
  const telemetryTrackersRef = useRef<Map<string, TransferTelemetryTracker>>(new Map());
  const consentsRef = useRef<ConsentRecordDTO[]>(consents);
  const activeExperimentRef = useRef<ExperimentSessionDTO | null>(null);
  const rtcStatsRef = useRef<RtcStatsSnapshot | null>(rtcStats);
  const iceConfigRef = useRef<IceConfigResponse>(iceConfig);
  const iceTransportModeRef = useRef<IceTransportMode>(iceTransportMode);
  consentsRef.current = consents;
  rtcStatsRef.current = rtcStats;
  iceConfigRef.current = iceConfig;
  iceTransportModeRef.current = iceTransportMode;

  const activeExperiment = useMemo(
    () => experiments.find((exp) => exp.endedAt === null) ?? null,
    [experiments],
  );
  activeExperimentRef.current = activeExperiment;

  userRef.current = user;
  activeSessionRef.current = activeSession;

  const appendLog = useCallback((line: string) => {
    const stamp = new Date().toLocaleTimeString();
    setSignalingLog((prev) => [`[${stamp}] ${line}`, ...prev].slice(0, 30));
  }, []);

  const refreshConversations = useCallback(async (ownerPeerId: string) => {
    const list = await listConversations(ownerPeerId);
    setConversations(list);
  }, []);

  const refreshMessages = useCallback(async (ownerPeerId: string, peerId: string) => {
    const msgs = await getMessagesForPeer(ownerPeerId, peerId);
    setChatMessages(msgs);
  }, []);

  const syncTransferSnapshot = useCallback((record: TransferRecord) => {
    setTransfers((prev) => {
      const idx = prev.findIndex((t) => t.transferId === record.transferId);
      if (idx === -1) return [record, ...prev];
      const next = [...prev];
      next[idx] = record;
      return next;
    });

    const analyticsOn =
      consentsRef.current.find((c) => c.purpose === 'product_analytics')?.enabled ?? false;
    if (!analyticsOn) return;

    const researchOn =
      consentsRef.current.find((c) => c.purpose === 'research_study')?.enabled ?? false;
    let tracker = telemetryTrackersRef.current.get(record.transferId);
    if (!tracker) {
      const anonId =
        typeof globalThis.crypto?.randomUUID === 'function'
          ? globalThis.crypto.randomUUID()
          : record.transferId;
      tracker = new TransferTelemetryTracker(
        anonId,
        researchOn && activeExperimentRef.current ? activeExperimentRef.current.id : null,
      );
      telemetryTrackersRef.current.set(record.transferId, tracker);
    }

    const buffered = rtcEngineRef.current?.getBufferedAmount('file') ?? null;
    tracker.recordSample(record, rtcStatsRef.current, buffered);

    const isTerminal =
      record.state === 'COMPLETED' ||
      record.state === 'FAILED' ||
      record.state === 'CANCELLED' ||
      record.state === 'REJECTED';

    if (isTerminal) {
      const submission = tracker.buildSubmission(
        record,
        rtcStatsRef.current?.routeType ?? 'unknown',
        rtcEngineRef.current?.getReconnectCount() ?? 0,
      );
      telemetryTrackersRef.current.delete(record.transferId);
      if (submission) {
        void api
          .submitTransferTelemetry(submission)
          .then((res) => setRecordedTelemetry((prev) => [res.transfer, ...prev]))
          .catch(() => undefined);
      }
    }
  }, []);

  const flushQueuedMessages = useCallback(
    async (peerId: string, sessionId: string) => {
      const currentUser = userRef.current;
      const engine = rtcEngineRef.current;
      if (!currentUser || !engine) return;

      const ownerPeerId = currentUser.peerProfile.peerId;
      const msgs = await getMessagesForPeer(ownerPeerId, peerId);
      for (const msg of msgs) {
        if (msg.direction === 'outgoing' && msg.status === 'queued') {
          const envelope = createEnvelope(
            'chat.message',
            {
              sessionId,
              senderPeerId: ownerPeerId,
              messageId: msg.id,
              sentAt: msg.sentAt,
            },
            { text: msg.text },
          );
          if (engine.sendText('chat', JSON.stringify(envelope))) {
            await updateChatMessageStatus(msg.id, 'sent');
          }
        }
      }
      await refreshMessages(ownerPeerId, peerId);
    },
    [refreshMessages],
  );

  const teardownRtc = useCallback(() => {
    if (transferEngineRef.current) {
      transferEngineRef.current.handleTransportInterrupted('Peer session closed');
      transferEngineRef.current = null;
    }
    if (rtcEngineRef.current) {
      rtcEngineRef.current.close();
      rtcEngineRef.current = null;
    }
    rtcSessionIdRef.current = null;
    setRtcStatus('Offline');
    setChannelStates(INITIAL_CHANNELS);
    setRtcStats(null);
    setReconnectCount(0);
    setLastIceError(null);
    setIdentityStatus('unverified');
    pendingChallengeNonceRef.current = null;
  }, []);

  const createRtcEngineForSession = useCallback(
    (
      sessionId: string,
      remotePeer: {
        peerId: string;
        displayName: string;
        publicKey: string | null;
        keyFingerprint: string | null;
      },
      isOfferer: boolean,
    ) => {
      teardownRtc();
      if (typeof RTCPeerConnection === 'undefined') {
        appendLog('WebRTC RTCPeerConnection unavailable in this environment');
        return null;
      }

      const currentUser = userRef.current;
      if (!currentUser) return null;

      const client = signalingRef.current!;
      const engine = new PeerConnectionEngine({
        iceServers: iceConfigRef.current.iceServers,
        iceTransportPolicy: iceTransportModeRef.current,
        isOfferer,
        onLocalOffer: (sdp) => {
          client.send({ type: 'rtc:offer', sessionId, sdp });
          appendLog(`Sent rtc:offer for session ${sessionId.slice(0, 8)}`);
        },
        onLocalAnswer: (sdp) => {
          client.send({ type: 'rtc:answer', sessionId, sdp });
          appendLog(`Sent rtc:answer for session ${sessionId.slice(0, 8)}`);
        },
        onIceCandidate: (candidate) => {
          client.send({ type: 'rtc:ice', sessionId, candidate });
        },
        onStatusChange: (status) => {
          setRtcStatus(status);
          setReconnectCount(engine.getReconnectCount());
          setLastIceError(engine.getLastIceError());
          appendLog(`WebRTC state -> ${status}`);
          if (status === 'Failed' || status === 'Offline') {
            transferEngineRef.current?.handleTransportInterrupted(`Connection ${status.toLowerCase()}`);
          }
        },
        onChannelStateChange: (channel, state) => {
          setChannelStates((prev) => ({ ...prev, [channel]: state }));
          if (channel === 'chat' && state === 'open') {
            void flushQueuedMessages(remotePeer.peerId, sessionId);
          }
          if (channel === 'control' && state === 'open') {
            const activeUser = userRef.current;
            if (activeUser && typeof globalThis.crypto?.getRandomValues === 'function') {
              const nonce = generateRandomNonce(16);
              pendingChallengeNonceRef.current = nonce;
              setIdentityStatus('verifying');
              const challenge = createEnvelope(
                'identity.challenge',
                { sessionId, senderPeerId: activeUser.peerProfile.peerId },
                { nonce },
              );
              engine.sendText('control', JSON.stringify(challenge));
            }
          }
        },
        onChannelMessage: (channel, data) => {
          if (channel === 'file' && data instanceof ArrayBuffer) {
            void transferEngineRef.current?.handleBinaryChunk(data);
            return;
          }

          if (channel === 'control' && typeof data === 'string') {
            if (data === 'ping') {
              engine.sendText('control', 'pong');
              appendLog('Received P2P control ping -> replied pong');
              return;
            }
            if (data === 'pong') {
              appendLog('Received P2P control pong over DataChannel');
              return;
            }
            const parsedCtrl = parseDataChannelEnvelope(data, {
              senderPeerId: remotePeer.peerId,
              sessionId,
            });
            if (parsedCtrl.ok) {
              const ctrlEnv = parsedCtrl.envelope;
              if (ctrlEnv.type === 'identity.challenge') {
                const activeUser = userRef.current;
                if (activeUser) {
                  void signIdentityChallenge(
                    activeUser.peerProfile.peerId,
                    sessionId,
                    ctrlEnv.payload.nonce,
                  ).then((proofData) => {
                    if (!proofData) return;
                    const proof = createEnvelope(
                      'identity.proof',
                      { sessionId, senderPeerId: activeUser.peerProfile.peerId },
                      {
                        nonce: ctrlEnv.payload.nonce,
                        publicKey: proofData.publicKeyBase64,
                        signature: proofData.signatureBase64,
                      },
                    );
                    engine.sendText('control', JSON.stringify(proof));
                  });
                }
                return;
              }
              if (ctrlEnv.type === 'identity.proof') {
                const expectedNonce = pendingChallengeNonceRef.current;
                if (!expectedNonce || ctrlEnv.payload.nonce !== expectedNonce) {
                  setIdentityStatus('mismatch');
                  appendLog('Identity verification failed: unexpected challenge nonce');
                  return;
                }
                void verifyPeerIdentityProof({
                  sessionId,
                  expectedPeerId: remotePeer.peerId,
                  expectedPublicKey: remotePeer.publicKey,
                  expectedFingerprint: remotePeer.keyFingerprint,
                  nonce: expectedNonce,
                  publicKey: ctrlEnv.payload.publicKey,
                  signature: ctrlEnv.payload.signature,
                }).then((outcome) => {
                  setIdentityStatus(outcome);
                  appendLog(
                    outcome === 'verified'
                      ? `Peer identity verified cryptographically (${remotePeer.peerId})`
                      : `ALERT: Peer identity key mismatch for ${remotePeer.peerId}`,
                  );
                });
                return;
              }
            }
            void transferEngineRef.current?.handleControlMessage(data);
            return;
          }

          if (channel === 'chat' && typeof data === 'string') {
            const activeUser = userRef.current;
            if (!activeUser) return;

            const parsed = parseDataChannelEnvelope(data, {
              senderPeerId: remotePeer.peerId,
              sessionId,
            });
            if (!parsed.ok) {
              appendLog(`Rejected invalid chat envelope: ${parsed.error}`);
              return;
            }

            const env = parsed.envelope;
            if (env.type === 'chat.message') {
              if (!dedupRef.current.checkAndMark(env.messageId)) {
                return;
              }
              const ownerPeerId = activeUser.peerProfile.peerId;
              const localMsg: LocalChatMessage = {
                id: env.messageId,
                conversationId: buildConversationId(ownerPeerId, remotePeer.peerId),
                ownerPeerId,
                peerId: remotePeer.peerId,
                senderPeerId: env.senderPeerId,
                direction: 'incoming',
                text: env.payload.text,
                sentAt: env.sentAt,
                status: 'delivered',
              };
              void saveChatMessage(localMsg, remotePeer.displayName).then(async () => {
                await refreshConversations(ownerPeerId);
                await refreshMessages(ownerPeerId, remotePeer.peerId);
              });

              const ack = createEnvelope(
                'chat.ack',
                { sessionId, senderPeerId: ownerPeerId },
                { acknowledgedMessageId: env.messageId, receivedAt: new Date().toISOString() },
              );
              engine.sendText('chat', JSON.stringify(ack));
              return;
            }

            if (env.type === 'chat.ack') {
              const ownerPeerId = activeUser.peerProfile.peerId;
              void updateChatMessageStatus(env.payload.acknowledgedMessageId, 'delivered').then(
                () => refreshMessages(ownerPeerId, remotePeer.peerId),
              );
            }
          }
        },
        onStats: (snapshot) => {
          setRtcStats(snapshot);
        },
        onError: (err) => {
          appendLog(`WebRTC error: ${err.message}`);
        },
      });

      const transferEngine = new TransferEngine({
        localPeerId: currentUser.peerProfile.peerId,
        remotePeerId: remotePeer.peerId,
        sessionId,
        chunkSizeBytes: chunkSizeRef.current,
        transport: {
          sendControl: (rawJson) => engine.sendText('control', rawJson),
          sendFileChunk: (buffer) => engine.sendBinary(buffer),
          getBufferedAmount: () => engine.getBufferedAmount('file'),
          waitForLowBuffer: (lowWaterMarkBytes, signal) =>
            engine.waitForLowBuffer('file', lowWaterMarkBytes, signal),
          getMaxMessageSize: () => engine.getMaxMessageSize(),
        },
        onTransferChange: syncTransferSnapshot,
      });

      rtcEngineRef.current = engine;
      transferEngineRef.current = transferEngine;
      rtcSessionIdRef.current = sessionId;
      setRtcStatus('Connecting');
      return engine;
    },
    [
      appendLog,
      flushQueuedMessages,
      refreshConversations,
      refreshMessages,
      syncTransferSnapshot,
      teardownRtc,
    ],
  );

  const checkBackendHealth = useCallback(async () => {
    setCheckingHealth(true);
    setHealthError(null);
    try {
      const data = await api.getHealth();
      setHealth(data);
    } catch (error) {
      setHealth(null);
      setHealthError(error instanceof Error ? error.message : 'Unable to reach signaling API');
    } finally {
      setCheckingHealth(false);
    }
  }, []);

  const refreshContacts = useCallback(async () => {
    try {
      const res = await api.listContacts();
      setContacts(res.contacts);
    } catch {
      setContacts([]);
    }
  }, []);

  const syncLocalPublicKey = useCallback(
    async (authenticatedUser: UserDTO) => {
      setUser(authenticatedUser);
      if (!authenticatedUser.peerProfile.publicKey) {
        try {
          const keyInfo = await ensureLocalIdentityKey(authenticatedUser.peerProfile.peerId);
          if (keyInfo) {
            const updated = await api.registerPublicKey(keyInfo.publicKeyBase64);
            setUser(updated.user);
          }
        } catch {
          // Non-blocking if browser lacks WebCrypto/IndexedDB
        }
      }
      await Promise.all([
        refreshContacts(),
        refreshConversations(authenticatedUser.peerProfile.peerId),
        api
          .getIceConfig()
          .then((cfg) => setIceConfig(cfg))
          .catch(() => undefined),
        api
          .getConsents()
          .then((res) => setConsents(res.consents))
          .catch(() => undefined),
        api
          .listExperiments()
          .then((res) => setExperiments(res.experiments))
          .catch(() => undefined),
        api
          .exportTelemetryJson()
          .then((res) => setRecordedTelemetry(res.transfers))
          .catch(() => undefined),
        api
          .getIntelligenceSummary()
          .then((res) => setIntelligenceSummary(res))
          .catch(() => undefined),
      ]);
    },
    [refreshContacts, refreshConversations],
  );

  useEffect(() => {
    const client = signalingRef.current!;
    const unsubState = client.onStateChange(setSocketState);
    const unsubMsg = client.onMessage((msg) => {
      if (msg.type === 'auth:ok') {
        setOnlinePeerIds(msg.onlinePeerIds);
        appendLog(`Authenticated signaling socket as ${msg.peerId}`);
        return;
      }
      if (msg.type === 'presence:update') {
        setOnlinePeerIds((prev) => {
          const next = new Set(prev);
          if (msg.online) next.add(msg.peerId);
          else next.delete(msg.peerId);
          return Array.from(next);
        });
        appendLog(`Presence: ${msg.peerId} is ${msg.online ? 'online' : 'offline'}`);
        return;
      }
      if (msg.type === 'peer:requested') {
        pendingOffererSessionsRef.current.add(msg.sessionId);
        setActiveSession({
          sessionId: msg.sessionId,
          peer: msg.target,
          status: 'pending',
          note: 'Waiting for peer acceptance...',
        });
        appendLog(`Sent peer:request to ${msg.target.peerId}`);
        return;
      }
      if (msg.type === 'peer:request') {
        setIncomingRequests((prev) => [
          ...prev.filter((r) => r.sessionId !== msg.sessionId),
          { sessionId: msg.sessionId, from: msg.from },
        ]);
        appendLog(`Received peer:request from ${msg.from.peerId}`);
        return;
      }
      if (msg.type === 'peer:accept') {
        setIncomingRequests((prev) => prev.filter((r) => r.sessionId !== msg.sessionId));
        setActiveSession({
          sessionId: msg.sessionId,
          peer: msg.peer,
          status: 'active',
          note: 'Negotiating WebRTC DataChannels...',
        });
        setSelectedChatPeerId(msg.peer.peerId);
        appendLog(`Session ${msg.sessionId.slice(0, 8)} accepted with ${msg.peer.peerId}`);
        const isOfferer = pendingOffererSessionsRef.current.has(msg.sessionId);
        pendingOffererSessionsRef.current.delete(msg.sessionId);
        const engine = createRtcEngineForSession(msg.sessionId, msg.peer, isOfferer);
        if (engine && isOfferer) {
          void engine.startAsOfferer();
        }
        return;
      }
      if (msg.type === 'rtc:offer') {
        if (rtcSessionIdRef.current === msg.sessionId && rtcEngineRef.current) {
          void rtcEngineRef.current.handleRemoteOffer(msg.sdp);
          appendLog(`Received rtc:offer from ${msg.fromPeerId}`);
        }
        return;
      }
      if (msg.type === 'rtc:answer') {
        if (rtcSessionIdRef.current === msg.sessionId && rtcEngineRef.current) {
          void rtcEngineRef.current.handleRemoteAnswer(msg.sdp);
          appendLog(`Received rtc:answer from ${msg.fromPeerId}`);
        }
        return;
      }
      if (msg.type === 'rtc:ice') {
        if (rtcSessionIdRef.current === msg.sessionId && rtcEngineRef.current) {
          void rtcEngineRef.current.addRemoteIceCandidate(msg.candidate);
        }
        return;
      }
      if (msg.type === 'peer:reject') {
        pendingOffererSessionsRef.current.delete(msg.sessionId);
        setIncomingRequests((prev) => prev.filter((r) => r.sessionId !== msg.sessionId));
        setActiveSession((prev) =>
          prev?.sessionId === msg.sessionId
            ? { ...prev, status: 'rejected', note: msg.reason ?? 'Request rejected by peer' }
            : prev,
        );
        appendLog(`Session ${msg.sessionId.slice(0, 8)} rejected by ${msg.byPeerId}`);
        return;
      }
      if (msg.type === 'peer:close') {
        pendingOffererSessionsRef.current.delete(msg.sessionId);
        if (rtcSessionIdRef.current === msg.sessionId) {
          teardownRtc();
        }
        setIncomingRequests((prev) => prev.filter((r) => r.sessionId !== msg.sessionId));
        setActiveSession((prev) =>
          prev?.sessionId === msg.sessionId
            ? { ...prev, status: 'ended', note: msg.reason ?? 'Session closed' }
            : prev,
        );
        appendLog(`Session ${msg.sessionId.slice(0, 8)} closed by ${msg.byPeerId}`);
        return;
      }
      if (msg.type === 'error') {
        appendLog(`Error [${msg.code}]: ${msg.message}`);
      }
    });

    return () => {
      unsubState();
      unsubMsg();
      teardownRtc();
      client.disconnect();
    };
  }, [appendLog, createRtcEngineForSession, teardownRtc]);

  useEffect(() => {
    if (!rtcStatus.startsWith('Connected')) return;
    const timer = setInterval(() => {
      void rtcEngineRef.current?.collectStats();
    }, 3000);
    return () => clearInterval(timer);
  }, [rtcStatus]);

  useEffect(() => {
    const client = signalingRef.current!;
    if (user) {
      client.connect();
    } else {
      teardownRtc();
      client.disconnect();
      setOnlinePeerIds([]);
      setIncomingRequests([]);
      setActiveSession(null);
      setConversations([]);
      setChatMessages([]);
      setSelectedChatPeerId(null);
      setTransfers([]);
      setConsents([]);
      setExperiments([]);
      setRecordedTelemetry([]);
      setIntelligenceSummary(null);
      setLatestAnomaly(null);
      setDurationHintSeconds(null);
      telemetryTrackersRef.current.clear();
    }
  }, [user, teardownRtc]);

  useEffect(() => {
    if (user && selectedChatPeerId) {
      void refreshMessages(user.peerProfile.peerId, selectedChatPeerId);
    } else {
      setChatMessages([]);
    }
  }, [user, selectedChatPeerId, refreshMessages]);

  useEffect(() => {
    void checkBackendHealth();
    void api
      .me()
      .then((res) => syncLocalPublicKey(res.user))
      .catch(() => setUser(null))
      .finally(() => setAuthChecked(true));
  }, [checkBackendHealth, syncLocalPublicKey]);

  const mergedConversations = useMemo(() => {
    if (!user) return conversations;
    const ownerPeerId = user.peerProfile.peerId;
    const map = new Map<string, LocalConversation>();
    for (const conv of conversations) {
      map.set(conv.peerId, conv);
    }
    if (activeSession?.status === 'active' && !map.has(activeSession.peer.peerId)) {
      map.set(activeSession.peer.peerId, {
        id: buildConversationId(ownerPeerId, activeSession.peer.peerId),
        ownerPeerId,
        peerId: activeSession.peer.peerId,
        displayName: activeSession.peer.displayName,
        lastMessageAt: new Date().toISOString(),
        lastMessagePreview: '',
      });
    }
    for (const c of contacts) {
      if (!map.has(c.peerId)) {
        map.set(c.peerId, {
          id: buildConversationId(ownerPeerId, c.peerId),
          ownerPeerId,
          peerId: c.peerId,
          displayName: c.displayName,
          lastMessageAt: c.createdAt,
          lastMessagePreview: '',
        });
      }
    }
    return Array.from(map.values());
  }, [user, conversations, activeSession, contacts]);

  const handleSendChatMessage = async (peerId: string, text: string) => {
    if (!user) return;
    const ownerPeerId = user.peerProfile.peerId;
    const session = activeSessionRef.current;
    const sessionId =
      session?.status === 'active' && session.peer.peerId === peerId
        ? session.sessionId
        : 'offline-queue';
    const envelope = createEnvelope('chat.message', { sessionId, senderPeerId: ownerPeerId }, { text });
    const canSendNow =
      session?.status === 'active' &&
      session.peer.peerId === peerId &&
      channelStates.chat === 'open' &&
      rtcEngineRef.current !== null;

    const sentOverWire = canSendNow
      ? rtcEngineRef.current!.sendText('chat', JSON.stringify(envelope))
      : false;

    const peerDisplayName =
      mergedConversations.find((c) => c.peerId === peerId)?.displayName ?? peerId;

    await saveChatMessage(
      {
        id: envelope.messageId,
        conversationId: buildConversationId(ownerPeerId, peerId),
        ownerPeerId,
        peerId,
        senderPeerId: ownerPeerId,
        direction: 'outgoing',
        text,
        sentAt: envelope.sentAt,
        status: sentOverWire ? 'sent' : 'queued',
      },
      peerDisplayName,
    );

    await Promise.all([
      refreshConversations(ownerPeerId),
      refreshMessages(ownerPeerId, peerId),
    ]);
  };

  const pendingIncomingFiles = transfers.filter(
    (t) => t.direction === 'incoming' && t.state === 'OFFERED',
  );
  const currentItem = NAV_ITEMS.find((item) => item.id === activeSection) ?? NAV_ITEMS[0]!;
  const connectionBadgeLabel = !user
    ? 'Offline'
    : rtcStatus.startsWith('Connected')
      ? rtcStatus
      : socketState === 'connected'
        ? 'Online'
        : 'Connecting';

  return (
    <div className="min-h-screen bg-[#0B1120] text-[#F9FAFB] flex flex-col md:flex-row">
      {/* Mobile Header */}
      <header className="flex items-center justify-between border-b border-[#1F2937] bg-[#111827] px-4 py-3 md:hidden">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-[#3B82F6]" />
          <span className="font-semibold tracking-tight">PeerLink</span>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          className="rounded-lg border border-[#1F2937] p-2 text-[#9CA3AF] hover:bg-[#1F2937] hover:text-white focus:outline-none focus:ring-2 focus:ring-[#3B82F6]"
        >
          {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </header>

      {/* Left Navigation Rail */}
      <aside
        aria-label="Primary Navigation"
        className={`${
          mobileMenuOpen ? 'block' : 'hidden'
        } w-full shrink-0 border-b border-[#1F2937] bg-[#111827] md:block md:w-64 md:border-b-0 md:border-r`}
      >
        <div className="hidden items-center justify-between border-b border-[#1F2937] px-5 py-4 md:flex">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-6 w-6 text-[#3B82F6]" />
            <div>
              <h1 className="text-base font-semibold leading-none tracking-tight">PeerLink</h1>
              <p className="mt-1 font-mono text-[11px] text-[#9CA3AF]">
                {user ? user.peerProfile.peerId : 'Phase 6 P2P'}
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#1F2937] bg-[#0B1120] px-2.5 py-0.5 text-xs text-[#9CA3AF]">
            <span
              className={`h-2 w-2 rounded-full ${
                rtcStatus === 'Connected - Direct'
                  ? 'bg-[#34D399]'
                  : rtcStatus === 'Connected - Relayed'
                    ? 'bg-[#FBBF24]'
                    : socketState === 'connected'
                      ? 'bg-[#34D399]'
                      : user
                        ? 'bg-[#FBBF24]'
                        : 'bg-[#9CA3AF]'
              }`}
            />
            {connectionBadgeLabel}
          </span>
        </div>

        <nav className="space-y-1 p-3">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === activeSection;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveSection(item.id);
                  setMobileMenuOpen(false);
                }}
                aria-current={isActive ? 'page' : undefined}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors focus:outline-none focus:ring-2 focus:ring-[#3B82F6] ${
                  isActive
                    ? 'bg-[#3B82F6]/15 text-[#F9FAFB] font-medium border border-[#3B82F6]/30'
                    : 'text-[#9CA3AF] hover:bg-[#1F2937]/60 hover:text-[#F9FAFB] border border-transparent'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className={`h-4 w-4 ${isActive ? 'text-[#3B82F6]' : 'text-[#9CA3AF]'}`} />
                  {item.label}
                </span>
                <span className="rounded bg-[#0B1120] px-1.5 py-0.5 font-mono text-[10px] text-[#9CA3AF]">
                  {item.phase}
                </span>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-6 md:p-8">
        <div className="mx-auto max-w-5xl space-y-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-2xl font-semibold tracking-tight">{currentItem.label}</h2>
                <span className="rounded-md border border-[#1F2937] bg-[#111827] px-2 py-0.5 font-mono text-xs text-[#9CA3AF]">
                  {currentItem.phase}
                </span>
              </div>
              <p className="mt-1 text-sm text-[#9CA3AF]">{currentItem.description}</p>
            </div>

            <button
              type="button"
              onClick={() => void checkBackendHealth()}
              disabled={checkingHealth}
              className="inline-flex items-center gap-2 self-start rounded-lg border border-[#1F2937] bg-[#111827] px-3.5 py-2 text-sm font-medium text-[#F9FAFB] hover:bg-[#1F2937] focus:outline-none focus:ring-2 focus:ring-[#3B82F6] disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${checkingHealth ? 'animate-spin' : ''}`} />
              Check API Health
            </button>
          </div>

          {user && incomingRequests.length > 0 && activeSection !== 'connect' && (
            <div className="flex items-center justify-between rounded-xl border border-[#3B82F6]/40 bg-[#3B82F6]/10 px-4 py-3 text-sm">
              <span>
                Incoming connection request from{' '}
                <strong className="font-mono">{incomingRequests[0]!.from.peerId}</strong>
              </span>
              <button
                type="button"
                onClick={() => setActiveSection('connect')}
                className="rounded-lg bg-[#3B82F6] px-3 py-1 text-xs font-medium text-white hover:bg-[#2563EB]"
              >
                Review Request
              </button>
            </div>
          )}

          {user && pendingIncomingFiles.length > 0 && activeSection !== 'files' && (
            <div className="flex items-center justify-between rounded-xl border border-[#34D399]/40 bg-[#34D399]/10 px-4 py-3 text-sm">
              <span>
                Incoming file offer: <strong>{pendingIncomingFiles[0]!.fileName}</strong> from{' '}
                <strong className="font-mono">{pendingIncomingFiles[0]!.peerId}</strong>
              </span>
              <button
                type="button"
                onClick={() => setActiveSection('files')}
                className="rounded-lg bg-[#10B981] px-3 py-1 text-xs font-medium text-[#0B1120] hover:bg-[#34D399]"
              >
                Review Offer
              </button>
            </div>
          )}

          {/* Status Grid */}
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-[#1F2937] bg-[#111827] p-4">
              <p className="text-xs font-medium uppercase tracking-wider text-[#9CA3AF]">
                Signaling API
              </p>
              <p className="mt-2 flex items-center gap-2 text-lg font-semibold">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    health ? 'bg-[#34D399]' : healthError ? 'bg-[#F87171]' : 'bg-[#FBBF24]'
                  }`}
                />
                {health ? 'Healthy (200 OK)' : healthError ? 'Unreachable' : 'Checking...'}
              </p>
              <p className="mt-1 font-mono text-xs text-[#9CA3AF]">{api.baseUrl}/health</p>
            </div>

            <div className="rounded-xl border border-[#1F2937] bg-[#111827] p-4">
              <p className="text-xs font-medium uppercase tracking-wider text-[#9CA3AF]">
                WebRTC Route
              </p>
              <p className="mt-2 text-lg font-semibold">{rtcStatus}</p>
              <p className="mt-1 font-mono text-xs text-[#9CA3AF]">
                {rtcStats?.rttMs !== null && rtcStats?.rttMs !== undefined
                  ? `RTT: ${rtcStats.rttMs} ms`
                  : user
                    ? `${onlinePeerIds.length} peer(s) online`
                    : 'Sign in to connect'}
              </p>
            </div>

            <div className="rounded-xl border border-[#1F2937] bg-[#111827] p-4">
              <p className="text-xs font-medium uppercase tracking-wider text-[#9CA3AF]">
                Peer Identity
              </p>
              <p className="mt-2 font-mono text-lg font-semibold text-[#F9FAFB]">
                {user ? user.peerProfile.peerId : 'Not Signed In'}
              </p>
              <p className="mt-1 text-xs text-[#9CA3AF]">
                {user ? `${user.displayName} · ${contacts.length} contact(s)` : 'Sign in to claim ID'}
              </p>
            </div>

            <div className="rounded-xl border border-[#1F2937] bg-[#111827] p-4">
              <p className="text-xs font-medium uppercase tracking-wider text-[#9CA3AF]">
                Telemetry Consent
              </p>
              <p
                className={`mt-2 text-lg font-semibold ${
                  consents.some((c) => c.enabled) ? 'text-[#34D399]' : 'text-[#FBBF24]'
                }`}
              >
                {consents.some((c) => c.enabled) ? 'Opt-In On' : 'Opt-In Off'}
              </p>
              <p className="mt-1 text-xs text-[#9CA3AF]">
                {consents.some((c) => c.enabled)
                  ? 'Minimized metrics enabled'
                  : 'Zero data collected by default'}
              </p>
            </div>
          </section>

          {identityStatus === 'mismatch' && (
            <div
              role="alert"
              className="rounded-xl border border-[#EF4444]/50 bg-[#EF4444]/15 px-4 py-3 text-sm text-[#F87171]"
            >
              Security Warning: Remote peer cryptographic key verification failed (KEY MISMATCH).
              Do not trust or accept files from this session.
            </div>
          )}

          {!authChecked ? (
            <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 text-sm text-[#9CA3AF]">
              Checking session status...
            </section>
          ) : !user ? (
            <AuthScreen onAuthenticated={(authedUser) => void syncLocalPublicKey(authedUser)} />
          ) : (
            <Suspense
              fallback={
                <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 text-sm text-[#9CA3AF]">
                  Loading PeerLink module...
                </section>
              }
            >
              {activeSection === 'identity' ? (
            <IdentityView
              user={user}
              onUserUpdated={setUser}
              onContactAdded={() => void refreshContacts()}
            />
          ) : activeSection === 'connect' ? (
            <ConnectView
              socketState={socketState}
              onlinePeerIds={onlinePeerIds}
              contacts={contacts}
              incomingRequests={incomingRequests}
              activeSession={activeSession}
              rtcStatus={rtcStatus}
              identityStatus={identityStatus}
              channelStates={channelStates}
              iceTransportMode={iceTransportMode}
              turnEnabled={iceConfig.turnEnabled}
              signalingLog={signalingLog}
              onIceTransportModeChange={setIceTransportMode}
              onSendRequest={(peerId) => {
                void api
                  .getIceConfig()
                  .then((cfg) => setIceConfig(cfg))
                  .catch(() => undefined)
                  .finally(() => {
                    signalingRef.current?.send({ type: 'peer:request', targetPeerId: peerId });
                  });
              }}
              onAcceptRequest={(sessionId) => {
                void api
                  .getIceConfig()
                  .then((cfg) => setIceConfig(cfg))
                  .catch(() => undefined)
                  .finally(() => {
                    signalingRef.current?.send({ type: 'peer:accept', sessionId });
                  });
              }}
              onRejectRequest={(sessionId) => {
                signalingRef.current?.send({ type: 'peer:reject', sessionId });
                setIncomingRequests((prev) => prev.filter((r) => r.sessionId !== sessionId));
              }}
              onCloseSession={(sessionId) => {
                signalingRef.current?.send({ type: 'peer:close', sessionId });
                teardownRtc();
                setActiveSession((prev) =>
                  prev?.sessionId === sessionId ? { ...prev, status: 'ended' } : prev,
                );
              }}
              onSendControlPing={() => {
                if (rtcEngineRef.current?.sendText('control', 'ping')) {
                  appendLog('Sent P2P control ping over DataChannel');
                }
              }}
              onRestartIce={() => {
                void rtcEngineRef.current?.restartIce();
              }}
              onReconnectSocket={() => signalingRef.current?.connect()}
            />
          ) : activeSection === 'messages' ? (
            <MessagesView
              conversations={mergedConversations}
              selectedPeerId={selectedChatPeerId ?? mergedConversations[0]?.peerId ?? null}
              activePeerId={activeSession?.status === 'active' ? activeSession.peer.peerId : null}
              chatChannelOpen={channelStates.chat === 'open'}
              rtcStatus={rtcStatus}
              messages={chatMessages}
              onSelectPeer={(peerId) => setSelectedChatPeerId(peerId)}
              onSendMessage={handleSendChatMessage}
              onClearConversation={async (peerId) => {
                await clearConversationHistory(user.peerProfile.peerId, peerId);
                await refreshConversations(user.peerProfile.peerId);
                await refreshMessages(user.peerProfile.peerId, peerId);
              }}
            />
          ) : activeSection === 'files' ? (
            <FileTransfersView
              connectedPeerId={activeSession?.status === 'active' ? activeSession.peer.peerId : null}
              channelsReady={
                activeSession?.status === 'active' &&
                channelStates.control === 'open' &&
                channelStates.file === 'open'
              }
              transfers={transfers}
              chunkSizeBytes={chunkSizeBytes}
              durationHintSeconds={durationHintSeconds}
              onChunkSizeChange={setChunkSizeBytes}
              onFileSelectedForEstimate={(fileSizeBytes) => {
                const browser = detectBrowserMetadata();
                void api
                  .predictDuration({
                    fileSizeBytes,
                    chunkSizeBytes,
                    routeType: rtcStats?.routeType ?? 'direct',
                    browserFamily: browser.browserFamily,
                    earlyRttMsMean: rtcStats?.rttMs ?? null,
                  })
                  .then((res) => setDurationHintSeconds(res.estimatedDurationSeconds))
                  .catch(() => setDurationHintSeconds(null));
              }}
              onSendFile={async (file) => {
                if (!transferEngineRef.current) {
                  throw new Error('No active WebRTC transfer session');
                }
                await transferEngineRef.current.offerFile(file);
              }}
              onAcceptOffer={(transferId) => transferEngineRef.current?.acceptOffer(transferId)}
              onRejectOffer={(transferId) => transferEngineRef.current?.rejectOffer(transferId)}
              onCancelTransfer={(transferId) =>
                transferEngineRef.current?.cancelTransfer(transferId)
              }
            />
          ) : activeSection === 'intelligence' ? (
            <IntelligenceView
              summary={intelligenceSummary}
              loading={intelligenceLoading}
              latestAnomaly={latestAnomaly}
              onRefresh={async () => {
                setIntelligenceLoading(true);
                try {
                  const res = await api.getIntelligenceSummary();
                  setIntelligenceSummary(res);
                } finally {
                  setIntelligenceLoading(false);
                }
              }}
              onPredictDuration={async (req) => {
                const browser = detectBrowserMetadata();
                return api.predictDuration({
                  fileSizeBytes: req.fileSizeBytes,
                  chunkSizeBytes,
                  earlyThroughputBpsMean: req.earlyThroughputBpsMean,
                  earlyRttMsMean: req.earlyRttMsMean,
                  routeType: req.routeType,
                  browserFamily: browser.browserFamily,
                });
              }}
              onRunAnomalyCheck={async () => {
                const latestTransfer = transfers[0];
                const sampleTp =
                  latestTransfer && latestTransfer.throughputBps > 0
                    ? latestTransfer.throughputBps
                    : 18_000_000;
                const res = await api.detectAnomaly([
                  { throughputBps: sampleTp, rttMs: rtcStats?.rttMs ?? 25, bufferedAmountBytes: 32768 },
                ]);
                setLatestAnomaly(res);
              }}
            />
          ) : activeSection === 'monitor' ? (
            <NetworkMonitorView
              rtcStatus={rtcStatus}
              channelStates={channelStates}
              stats={rtcStats}
              iceTransportMode={iceTransportMode}
              turnEnabled={iceConfig.turnEnabled}
              reconnectCount={reconnectCount}
              lastIceError={lastIceError}
              hasActiveSession={activeSession?.status === 'active'}
              onRefreshStats={() => void rtcEngineRef.current?.collectStats()}
              onRestartIce={() => void rtcEngineRef.current?.restartIce()}
            />
          ) : activeSection === 'research' ? (
            <ResearchLabView
              analyticsConsent={
                consents.find((c) => c.purpose === 'product_analytics')?.enabled ?? false
              }
              researchConsent={
                consents.find((c) => c.purpose === 'research_study')?.enabled ?? false
              }
              experiments={experiments}
              activeExperiment={activeExperiment}
              recordedTransfers={recordedTelemetry}
              onStartExperiment={async (payload) => {
                const browser = detectBrowserMetadata();
                const res = await api.createExperiment({
                  ...payload,
                  browserFamily: browser.browserFamily,
                  browserVersionMajor: browser.browserVersionMajor,
                });
                setExperiments((prev) => [res.experiment, ...prev]);
              }}
              onStopExperiment={async (experimentId) => {
                const res = await api.stopExperiment(experimentId);
                setExperiments((prev) =>
                  prev.map((e) => (e.id === experimentId ? res.experiment : e)),
                );
              }}
              onRefreshExports={async () => {
                const [expRes, dataRes] = await Promise.all([
                  api.listExperiments(),
                  api.exportTelemetryJson(),
                ]);
                setExperiments(expRes.experiments);
                setRecordedTelemetry(dataRes.transfers);
              }}
            />
          ) : activeSection === 'contacts' ? (
            <ContactsView contacts={contacts} />
          ) : activeSection === 'settings' ? (
            <SettingsView
              user={user}
              consents={consents}
              onUserUpdated={setUser}
              onConsentUpdated={(updated) => {
                setConsents((prev) => [
                  ...prev.filter((c) => c.purpose !== updated.purpose),
                  updated,
                ]);
                if (updated.purpose === 'product_analytics') {
                  setIntelligenceSummary((prev) =>
                    prev ? { ...prev, analyticsConsentEnabled: updated.enabled } : prev,
                  );
                }
              }}
              onClearAllHistory={async () => {
                await clearAllChatHistory(user.peerProfile.peerId);
                setConversations([]);
                setChatMessages([]);
              }}
              onAccountDeleted={() => {
                teardownRtc();
                setUser(null);
                setContacts([]);
              }}
              onLoggedOut={() => {
                teardownRtc();
                setUser(null);
                setContacts([]);
              }}
            />
          ) : activeSection === 'dashboard' ? (
            <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-6 space-y-4">
              <h3 className="text-base font-semibold">
                Welcome, {user.displayName} ({user.peerProfile.peerId})
              </h3>
              <p className="text-sm leading-relaxed text-[#9CA3AF]">
                Core P2P communication (Signaling, WebRTC DataChannels, IndexedDB Messaging, and
                SHA-256 Chunked File Sharing) is ready. Open{' '}
                <button
                  type="button"
                  onClick={() => setActiveSection('connect')}
                  className="text-[#3B82F6] hover:underline"
                >
                  Connect to Peer
                </button>{' '}
                to pair with another computer, then chat in{' '}
                <button
                  type="button"
                  onClick={() => setActiveSection('messages')}
                  className="text-[#3B82F6] hover:underline"
                >
                  Messages
                </button>{' '}
                or send files in{' '}
                <button
                  type="button"
                  onClick={() => setActiveSection('files')}
                  className="text-[#3B82F6] hover:underline"
                >
                  File Transfers
                </button>
                .
              </p>
              {healthError && (
                <div className="rounded-lg border border-[#F87171]/30 bg-[#F87171]/10 px-4 py-3 text-sm text-[#F87171]">
                  Backend health check returned: <span className="font-mono">{healthError}</span>.
                </div>
              )}
            </section>
          ) : (
            <section className="rounded-xl border border-[#1F2937] bg-[#111827] p-6">
              <h3 className="text-base font-semibold">Planned Module — {currentItem.phase}</h3>
              <p className="mt-2 text-sm text-[#9CA3AF]">{currentItem.description}</p>
            </section>
          )}
            </Suspense>
          )}
        </div>
      </main>
    </div>
  );
}
