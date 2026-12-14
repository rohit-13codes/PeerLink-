import type { ConnectionStatus, RouteType, RtcStatsSnapshot } from '@peerlink/shared-types';

export const CHANNEL_NAMES = ['control', 'chat', 'file'] as const;
export type ChannelName = (typeof CHANNEL_NAMES)[number];

export interface SdpPayload {
  type: 'offer' | 'answer';
  sdp: string;
}

export interface IceCandidatePayload {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

export interface PeerConnectionEngineOptions {
  iceServers?: RTCIceServer[];
  iceTransportPolicy?: RTCIceTransportPolicy;
  autoRestartOnDisconnect?: boolean;
  isOfferer?: boolean;
  createPeerConnection?: (config: RTCConfiguration) => RTCPeerConnection;
  onLocalOffer?: (sdp: { type: 'offer'; sdp: string }) => void;
  onLocalAnswer?: (sdp: { type: 'answer'; sdp: string }) => void;
  onIceCandidate?: (candidate: IceCandidatePayload) => void;
  onStatusChange?: (status: ConnectionStatus) => void;
  onChannelStateChange?: (channel: ChannelName, state: RTCDataChannelState) => void;
  onChannelMessage?: (channel: ChannelName, data: string | ArrayBuffer) => void;
  onStats?: (snapshot: RtcStatsSnapshot) => void;
  onError?: (error: Error) => void;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

function isChannelName(label: string): label is ChannelName {
  return (CHANNEL_NAMES as readonly string[]).includes(label);
}

export function classifyCandidateType(candidateType: string | null): RouteType {
  if (!candidateType) return 'unknown';
  if (candidateType === 'relay') return 'relay';
  if (candidateType === 'host' || candidateType === 'srflx' || candidateType === 'prflx') {
    return 'direct';
  }
  return 'unknown';
}

export function extractStatsSnapshot(
  report: RTCStatsReport,
  maxMessageSize: number | null,
): RtcStatsSnapshot {
  const byId = new Map<string, Record<string, unknown>>();
  report.forEach((stat, id) => {
    byId.set(id, stat as unknown as Record<string, unknown>);
  });

  let selectedPair: Record<string, unknown> | undefined;

  for (const stat of byId.values()) {
    if (stat.type === 'transport' && typeof stat.selectedCandidatePairId === 'string') {
      selectedPair = byId.get(stat.selectedCandidatePairId);
      if (selectedPair) break;
    }
  }

  if (!selectedPair) {
    for (const stat of byId.values()) {
      if (
        stat.type === 'candidate-pair' &&
        (stat.nominated === true || stat.state === 'succeeded')
      ) {
        selectedPair = stat;
        break;
      }
    }
  }

  const localCandidate =
    selectedPair && typeof selectedPair.localCandidateId === 'string'
      ? byId.get(selectedPair.localCandidateId)
      : undefined;
  const remoteCandidate =
    selectedPair && typeof selectedPair.remoteCandidateId === 'string'
      ? byId.get(selectedPair.remoteCandidateId)
      : undefined;

  const localCandidateType =
    typeof localCandidate?.candidateType === 'string' ? localCandidate.candidateType : null;
  const remoteCandidateType =
    typeof remoteCandidate?.candidateType === 'string' ? remoteCandidate.candidateType : null;

  const routeType: RouteType =
    localCandidateType === 'relay' || remoteCandidateType === 'relay'
      ? 'relay'
      : classifyCandidateType(localCandidateType ?? remoteCandidateType);

  const rttSec =
    selectedPair && typeof selectedPair.currentRoundTripTime === 'number'
      ? selectedPair.currentRoundTripTime
      : null;

  const bytesSent =
    selectedPair && typeof selectedPair.bytesSent === 'number' ? selectedPair.bytesSent : null;
  const bytesReceived =
    selectedPair && typeof selectedPair.bytesReceived === 'number'
      ? selectedPair.bytesReceived
      : null;

  return {
    sampledAt: new Date().toISOString(),
    routeType,
    localCandidateType,
    remoteCandidateType,
    rttMs: rttSec !== null ? Math.round(rttSec * 1000 * 100) / 100 : null,
    bytesSent,
    bytesReceived,
    maxMessageSize,
  };
}

export class PeerConnectionEngine {
  private readonly pc: RTCPeerConnection;
  private readonly channels = new Map<ChannelName, RTCDataChannel>();
  private readonly pendingRemoteCandidates: IceCandidatePayload[] = [];
  private readonly iceTransportPolicy: RTCIceTransportPolicy;
  private readonly autoRestartOnDisconnect: boolean;
  private isOfferer: boolean;
  private status: ConnectionStatus = 'Connecting';
  private lastRouteType: RouteType = 'unknown';
  private reconnectCount = 0;
  private autoRestartAttempted = false;
  private lastIceError: string | null = null;
  private closed = false;

  constructor(private readonly options: PeerConnectionEngineOptions) {
    this.iceTransportPolicy = options.iceTransportPolicy ?? 'all';
    this.autoRestartOnDisconnect = options.autoRestartOnDisconnect ?? true;
    this.isOfferer = options.isOfferer ?? false;

    const config: RTCConfiguration = {
      iceServers: options.iceServers ?? DEFAULT_ICE_SERVERS,
      iceTransportPolicy: this.iceTransportPolicy,
    };

    const factory = options.createPeerConnection ?? ((cfg) => new RTCPeerConnection(cfg));
    this.pc = factory(config);
    this.bindPeerConnectionEvents();
  }

  getStatus(): ConnectionStatus {
    return this.status;
  }

  getIceTransportPolicy(): RTCIceTransportPolicy {
    return this.iceTransportPolicy;
  }

  getReconnectCount(): number {
    return this.reconnectCount;
  }

  getLastIceError(): string | null {
    return this.lastIceError;
  }

  getChannel(name: ChannelName): RTCDataChannel | null {
    return this.channels.get(name) ?? null;
  }

  getChannelStates(): Record<ChannelName, RTCDataChannelState | 'uninitialized'> {
    return {
      control: this.channels.get('control')?.readyState ?? 'uninitialized',
      chat: this.channels.get('chat')?.readyState ?? 'uninitialized',
      file: this.channels.get('file')?.readyState ?? 'uninitialized',
    };
  }

  private setStatus(next: ConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.options.onStatusChange?.(next);
  }

  private bindPeerConnectionEvents(): void {
    this.pc.onicecandidate = (event) => {
      if (!event.candidate || this.closed) return;
      this.options.onIceCandidate?.({
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid,
        sdpMLineIndex: event.candidate.sdpMLineIndex,
        usernameFragment: event.candidate.usernameFragment,
      });
    };

    this.pc.ondatachannel = (event) => {
      if (isChannelName(event.channel.label)) {
        this.registerChannel(event.channel.label, event.channel);
      }
    };

    this.pc.onicecandidateerror = (event) => {
      const errEvent = event as RTCPeerConnectionIceErrorEvent;
      if (errEvent.errorCode) {
        this.lastIceError = `ICE error ${errEvent.errorCode}: ${errEvent.errorText || 'candidate failure'}`;
      }
    };

    const evaluateState = () => {
      if (this.closed) return;
      const connState = this.pc.connectionState ?? this.pc.iceConnectionState;
      if (connState === 'connected' || (connState as string) === 'completed') {
        this.autoRestartAttempted = false;
        void this.refreshRouteAndStatus();
      } else if (connState === 'disconnected') {
        this.setStatus('Reconnecting');
        if (this.autoRestartOnDisconnect && this.isOfferer && !this.autoRestartAttempted) {
          this.autoRestartAttempted = true;
          void this.restartIce();
        }
      } else if (connState === 'failed') {
        this.setStatus('Failed');
        if (this.iceTransportPolicy === 'relay') {
          this.options.onError?.(
            new Error('Forced TURN relay connection failed — verify TURN server reachability'),
          );
        }
      } else if (connState === 'closed') {
        this.setStatus('Offline');
      } else {
        this.setStatus('Connecting');
      }
    };

    this.pc.onconnectionstatechange = evaluateState;
    this.pc.oniceconnectionstatechange = evaluateState;
  }

  private registerChannel(name: ChannelName, channel: RTCDataChannel): void {
    channel.binaryType = 'arraybuffer';
    this.channels.set(name, channel);

    const notifyState = () => {
      this.options.onChannelStateChange?.(name, channel.readyState);
    };

    channel.onopen = notifyState;
    channel.onclose = notifyState;
    channel.onerror = () => {
      this.options.onError?.(new Error(`DataChannel ${name} error`));
    };
    channel.onmessage = (event) => {
      if (typeof event.data === 'string' || event.data instanceof ArrayBuffer) {
        this.options.onChannelMessage?.(name, event.data);
      } else if (ArrayBuffer.isView(event.data)) {
        const copy = new Uint8Array(event.data.byteLength);
        copy.set(new Uint8Array(event.data.buffer, event.data.byteOffset, event.data.byteLength));
        this.options.onChannelMessage?.(name, copy.buffer);
      }
    };

    notifyState();
  }

  private async refreshRouteAndStatus(): Promise<void> {
    try {
      const snapshot = await this.collectStats();
      this.lastRouteType = snapshot.routeType;
      if (!this.closed) {
        this.setStatus(
          this.lastRouteType === 'relay' ? 'Connected - Relayed' : 'Connected - Direct',
        );
      }
    } catch {
      if (!this.closed) {
        this.setStatus('Connected - Direct');
      }
    }
  }

  async startAsOfferer(): Promise<void> {
    if (this.closed) return;
    this.isOfferer = true;
    for (const name of CHANNEL_NAMES) {
      if (!this.channels.has(name)) {
        const dc = this.pc.createDataChannel(name, { ordered: true });
        this.registerChannel(name, dc);
      }
    }

    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    const localSdp = this.pc.localDescription?.sdp ?? offer.sdp ?? '';
    this.options.onLocalOffer?.({ type: 'offer', sdp: localSdp });
  }

  async handleRemoteOffer(offer: { type: 'offer'; sdp: string }): Promise<void> {
    if (this.closed) return;
    await this.pc.setRemoteDescription(offer);
    await this.flushPendingIceCandidates();

    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);
    const localSdp = this.pc.localDescription?.sdp ?? answer.sdp ?? '';
    this.options.onLocalAnswer?.({ type: 'answer', sdp: localSdp });
  }

  async handleRemoteAnswer(answer: { type: 'answer'; sdp: string }): Promise<void> {
    if (this.closed) return;
    await this.pc.setRemoteDescription(answer);
    await this.flushPendingIceCandidates();
  }

  async addRemoteIceCandidate(candidate: IceCandidatePayload): Promise<void> {
    if (this.closed) return;
    if (!this.pc.remoteDescription) {
      this.pendingRemoteCandidates.push(candidate);
      return;
    }
    await this.pc.addIceCandidate(candidate);
  }

  private async flushPendingIceCandidates(): Promise<void> {
    while (this.pendingRemoteCandidates.length > 0) {
      const candidate = this.pendingRemoteCandidates.shift()!;
      await this.pc.addIceCandidate(candidate);
    }
  }

  async restartIce(): Promise<void> {
    if (this.closed) return;
    this.reconnectCount += 1;
    this.setStatus('Reconnecting');
    if (typeof this.pc.restartIce === 'function') {
      this.pc.restartIce();
    }
    const offer = await this.pc.createOffer({ iceRestart: true });
    await this.pc.setLocalDescription(offer);
    const localSdp = this.pc.localDescription?.sdp ?? offer.sdp ?? '';
    this.options.onLocalOffer?.({ type: 'offer', sdp: localSdp });
  }

  sendText(channelName: 'control' | 'chat', text: string): boolean {
    const dc = this.channels.get(channelName);
    if (!dc || dc.readyState !== 'open') {
      return false;
    }
    dc.send(text);
    return true;
  }

  sendBinary(data: ArrayBuffer | Uint8Array): boolean {
    const dc = this.channels.get('file');
    if (!dc || dc.readyState !== 'open') {
      return false;
    }
    if (data instanceof ArrayBuffer) {
      dc.send(data);
    } else {
      const view = new Uint8Array(data.byteLength);
      view.set(data);
      dc.send(view.buffer);
    }
    return true;
  }

  getBufferedAmount(channelName: ChannelName): number {
    return this.channels.get(channelName)?.bufferedAmount ?? 0;
  }

  getMaxMessageSize(): number | null {
    return this.pc.sctp?.maxMessageSize ?? null;
  }

  waitForLowBuffer(
    channelName: ChannelName,
    lowWaterMarkBytes: number,
    signal?: AbortSignal,
  ): Promise<void> {
    const dc = this.channels.get(channelName);
    if (!dc || dc.readyState !== 'open') {
      return Promise.reject(new Error(`DataChannel ${channelName} is not open`));
    }
    if (dc.bufferedAmount <= lowWaterMarkBytes) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
      dc.bufferedAmountLowThreshold = lowWaterMarkBytes;

      const cleanup = () => {
        dc.removeEventListener?.('bufferedamountlow', onLow);
        dc.removeEventListener?.('close', onClose);
        if (dc.onbufferedamountlow === onLow) dc.onbufferedamountlow = null;
        signal?.removeEventListener('abort', onAbort);
      };

      const onLow = () => {
        cleanup();
        resolve();
      };
      const onClose = () => {
        cleanup();
        reject(new Error(`DataChannel ${channelName} closed while draining buffer`));
      };
      const onAbort = () => {
        cleanup();
        reject(new Error('Transfer aborted'));
      };

      if (signal?.aborted) {
        onAbort();
        return;
      }

      signal?.addEventListener('abort', onAbort, { once: true });
      if (typeof dc.addEventListener === 'function') {
        dc.addEventListener('bufferedamountlow', onLow, { once: true });
        dc.addEventListener('close', onClose, { once: true });
      } else {
        dc.onbufferedamountlow = onLow;
      }
    });
  }

  async collectStats(): Promise<RtcStatsSnapshot> {
    const report = await this.pc.getStats();
    const maxMessageSize = this.pc.sctp?.maxMessageSize ?? null;
    const snapshot = extractStatsSnapshot(report, maxMessageSize);
    this.options.onStats?.(snapshot);
    return snapshot;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.pendingRemoteCandidates.length = 0;
    for (const dc of this.channels.values()) {
      try {
        dc.close();
      } catch {
        // Ignore already-closed channel
      }
    }
    this.channels.clear();
    try {
      this.pc.close();
    } catch {
      // Ignore already-closed PC
    }
    this.setStatus('Offline');
  }
}
