import type { ClientSignalingMessage, ServerSignalingMessage } from '@peerlink/shared-types';

const WS_URL = import.meta.env.VITE_WS_URL ?? 'ws://localhost:4000/ws';

export type SignalingSocketState = 'disconnected' | 'connecting' | 'connected';

export class SignalingClient {
  private ws: WebSocket | null = null;
  private state: SignalingSocketState = 'disconnected';
  private readonly messageListeners = new Set<(msg: ServerSignalingMessage) => void>();
  private readonly stateListeners = new Set<(state: SignalingSocketState) => void>();

  getState(): SignalingSocketState {
    return this.state;
  }

  onMessage(listener: (msg: ServerSignalingMessage) => void): () => void {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  onStateChange(listener: (state: SignalingSocketState) => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private setState(next: SignalingSocketState): void {
    this.state = next;
    for (const listener of this.stateListeners) {
      listener(next);
    }
  }

  connect(): void {
    if (typeof WebSocket === 'undefined') return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.setState('connecting');
    const socket = new WebSocket(WS_URL);
    this.ws = socket;

    socket.onopen = () => {
      this.setState('connected');
    };

    socket.onmessage = (event) => {
      try {
        const parsed = JSON.parse(String(event.data)) as ServerSignalingMessage;
        for (const listener of this.messageListeners) {
          listener(parsed);
        }
      } catch {
        // Ignore malformed frame
      }
    };

    socket.onerror = () => {
      // Close event handles state transition
    };

    socket.onclose = () => {
      if (this.ws === socket) {
        this.ws = null;
        this.setState('disconnected');
      }
    };
  }

  send(message: ClientSignalingMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify(message));
    return true;
  }

  disconnect(): void {
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      socket.close();
      this.setState('disconnected');
    }
  }
}
