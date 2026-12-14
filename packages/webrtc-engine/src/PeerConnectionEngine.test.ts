import { describe, expect, it } from 'vitest';
import {
  PeerConnectionEngine,
  classifyCandidateType,
  extractStatsSnapshot,
} from './PeerConnectionEngine.js';

class MockDataChannel {
  readyState: RTCDataChannelState = 'connecting';
  binaryType: BinaryType = 'blob';
  onopen: ((ev: Event) => void) | null = null;
  onclose: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  peerChannel: MockDataChannel | null = null;

  constructor(public readonly label: string) {}

  openWith(peer: MockDataChannel): void {
    this.peerChannel = peer;
    peer.peerChannel = this;
    this.readyState = 'open';
    peer.readyState = 'open';
    this.onopen?.(new Event('open'));
    peer.onopen?.(new Event('open'));
  }

  send(data: string | ArrayBuffer): void {
    if (this.readyState !== 'open') {
      throw new Error('Channel not open');
    }
    this.peerChannel?.onmessage?.({ data } as MessageEvent);
  }

  close(): void {
    this.readyState = 'closed';
    this.onclose?.(new Event('close'));
  }
}

class MockRTCPeerConnection {
  localDescription: RTCSessionDescription | null = null;
  remoteDescription: RTCSessionDescription | null = null;
  connectionState: RTCPeerConnectionState = 'new';
  iceConnectionState: RTCIceConnectionState = 'new';
  sctp: { maxMessageSize: number } | null = { maxMessageSize: 262144 };
  onicecandidate: ((ev: RTCPeerConnectionIceEvent) => void) | null = null;
  ondatachannel: ((ev: RTCDataChannelEvent) => void) | null = null;
  onconnectionstatechange: ((ev: Event) => void) | null = null;
  oniceconnectionstatechange: ((ev: Event) => void) | null = null;

  readonly createdChannels: MockDataChannel[] = [];
  readonly addedIceCandidates: RTCIceCandidateInit[] = [];
  lastOfferOptions: RTCOfferOptions | undefined;
  iceRestartCalled = false;
  private statsEntries: Array<[string, Record<string, unknown>]> = [];

  createDataChannel(label: string): RTCDataChannel {
    const ch = new MockDataChannel(label);
    this.createdChannels.push(ch);
    return ch as unknown as RTCDataChannel;
  }

  async createOffer(options?: RTCOfferOptions): Promise<RTCSessionDescriptionInit> {
    this.lastOfferOptions = options;
    return { type: 'offer', sdp: options?.iceRestart ? 'v=0 restart-offer' : 'v=0 offer' };
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'answer', sdp: 'v=0 answer' };
  }

  async setLocalDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = desc as RTCSessionDescription;
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = desc as RTCSessionDescription;
  }

  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    this.addedIceCandidates.push(candidate);
  }

  restartIce(): void {
    this.iceRestartCalled = true;
  }

  setMockStats(entries: Array<[string, Record<string, unknown>]>): void {
    this.statsEntries = entries;
  }

  async getStats(): Promise<RTCStatsReport> {
    const map = new Map(this.statsEntries);
    return map as unknown as RTCStatsReport;
  }

  emitConnectionState(state: RTCPeerConnectionState): void {
    this.connectionState = state;
    this.onconnectionstatechange?.(new Event('connectionstatechange'));
  }

  close(): void {
    this.connectionState = 'closed';
  }
}

describe('PeerConnectionEngine (Phase 4)', () => {
  it('negotiates SDP, buffers ICE before remoteDescription, opens 3 DataChannels, and relays data', async () => {
    const pcA = new MockRTCPeerConnection();
    const pcB = new MockRTCPeerConnection();

    pcA.setMockStats([
      ['transport-1', { type: 'transport', selectedCandidatePairId: 'pair-1' }],
      [
        'pair-1',
        {
          type: 'candidate-pair',
          localCandidateId: 'loc-1',
          remoteCandidateId: 'rem-1',
          currentRoundTripTime: 0.0245,
          bytesSent: 1024,
          bytesReceived: 512,
        },
      ],
      ['loc-1', { type: 'local-candidate', candidateType: 'host' }],
      ['rem-1', { type: 'remote-candidate', candidateType: 'srflx' }],
    ]);

    const receivedB: Array<{ channel: string; data: string | ArrayBuffer }> = [];
    let offerSdp: { type: 'offer'; sdp: string } | null = null;
    let answerSdp: { type: 'answer'; sdp: string } | null = null;
    const statusesA: string[] = [];

    const engineA = new PeerConnectionEngine({
      createPeerConnection: () => pcA as unknown as RTCPeerConnection,
      onLocalOffer: (sdp) => {
        offerSdp = sdp;
      },
      onStatusChange: (status) => statusesA.push(status),
    });

    const engineB = new PeerConnectionEngine({
      createPeerConnection: () => pcB as unknown as RTCPeerConnection,
      onLocalAnswer: (sdp) => {
        answerSdp = sdp;
      },
      onChannelMessage: (channel, data) => {
        receivedB.push({ channel, data });
      },
    });

    // Candidate arrives before remote offer -> must queue cleanly
    await engineB.addRemoteIceCandidate({ candidate: 'candidate:early-1', sdpMid: '0' });
    expect(pcB.addedIceCandidates).toHaveLength(0);

    await engineA.startAsOfferer();
    expect(pcA.createdChannels.map((c) => c.label)).toEqual(['control', 'chat', 'file']);
    expect(offerSdp).toEqual({ type: 'offer', sdp: 'v=0 offer' });

    await engineB.handleRemoteOffer(offerSdp!);
    expect(pcB.addedIceCandidates).toHaveLength(1);
    expect(pcB.addedIceCandidates[0]?.candidate).toBe('candidate:early-1');
    expect(answerSdp).toEqual({ type: 'answer', sdp: 'v=0 answer' });

    await engineA.handleRemoteAnswer(answerSdp!);

    // Wire remote channels for B and open all 3 channels
    for (const chA of pcA.createdChannels) {
      const chB = new MockDataChannel(chA.label);
      pcB.ondatachannel?.({ channel: chB as unknown as RTCDataChannel } as RTCDataChannelEvent);
      chA.openWith(chB);
    }

    expect(engineA.getChannelStates()).toEqual({
      control: 'open',
      chat: 'open',
      file: 'open',
    });

    expect(engineA.sendText('chat', 'hello p2p')).toBe(true);
    const bytes = new Uint8Array([1, 2, 3, 4]);
    expect(engineA.sendBinary(bytes)).toBe(true);

    expect(receivedB).toHaveLength(2);
    expect(receivedB[0]).toEqual({ channel: 'chat', data: 'hello p2p' });
    expect(new Uint8Array(receivedB[1]!.data as ArrayBuffer)).toEqual(bytes);

    pcA.emitConnectionState('connected');
    await Promise.resolve();
    await Promise.resolve();
    expect(statusesA).toContain('Connected - Direct');

    const stats = await engineA.collectStats();
    expect(stats.routeType).toBe('direct');
    expect(stats.rttMs).toBe(24.5);
    expect(stats.maxMessageSize).toBe(262144);
  });

  it('classifies TURN relay routes, handles missing stats safely, and supports ICE restart & failure states', async () => {
    const pc = new MockRTCPeerConnection();
    let capturedConfig: RTCConfiguration | null = null;
    pc.setMockStats([
      ['pair-r', { type: 'candidate-pair', nominated: true, localCandidateId: 'loc-r', remoteCandidateId: 'rem-r' }],
      ['loc-r', { type: 'local-candidate', candidateType: 'relay' }],
      ['rem-r', { type: 'remote-candidate', candidateType: 'srflx' }],
    ]);

    const statuses: string[] = [];
    const offers: string[] = [];
    const errors: string[] = [];

    const engine = new PeerConnectionEngine({
      iceTransportPolicy: 'relay',
      isOfferer: true,
      createPeerConnection: (cfg) => {
        capturedConfig = cfg;
        return pc as unknown as RTCPeerConnection;
      },
      onStatusChange: (s) => statuses.push(s),
      onLocalOffer: (o) => offers.push(o.sdp),
      onError: (e) => errors.push(e.message),
    });

    expect(capturedConfig).toMatchObject({ iceTransportPolicy: 'relay' });
    expect(engine.getIceTransportPolicy()).toBe('relay');

    pc.emitConnectionState('connected');
    await Promise.resolve();
    await Promise.resolve();
    expect(statuses).toContain('Connected - Relayed');

    // Offerer automatically triggers 1 ICE restart on disconnect
    pc.emitConnectionState('disconnected');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(engine.getStatus()).toBe('Reconnecting');
    expect(engine.getReconnectCount()).toBe(1);
    expect(pc.iceRestartCalled).toBe(true);
    expect(pc.lastOfferOptions).toEqual({ iceRestart: true });
    expect(offers.at(-1)).toBe('v=0 restart-offer');

    pc.emitConnectionState('failed');
    expect(engine.getStatus()).toBe('Failed');
    expect(errors.some((e) => e.includes('Forced TURN relay connection failed'))).toBe(true);

    // Empty stats map must not crash and must return null/unknown
    const emptySnapshot = extractStatsSnapshot(new Map() as unknown as RTCStatsReport, null);
    expect(emptySnapshot.routeType).toBe('unknown');
    expect(emptySnapshot.rttMs).toBeNull();
    expect(classifyCandidateType(null)).toBe('unknown');

    engine.close();
    expect(engine.getStatus()).toBe('Offline');
  });
});
