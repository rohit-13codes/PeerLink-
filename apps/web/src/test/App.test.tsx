import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../App';

describe('PeerLink App Shell (Phase 3)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows AuthScreen when unauthenticated and renders navigation shell', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: string | URL) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({
              status: 'ok',
              service: '@peerlink/signaling-server',
              version: '0.1.0',
              timestamp: '2026-12-14T00:00:00.000Z',
              uptimeSeconds: 1,
              database: { status: 'connected', latencyMs: 1.2 },
            }),
          });
        }
        return Promise.resolve({
          ok: false,
          status: 401,
          json: async () => ({ error: 'Authentication required' }),
        });
      }),
    );

    render(<App />);

    expect(screen.getByRole('heading', { name: 'PeerLink' })).toBeInTheDocument();
    expect(await screen.findByText('Healthy (200 OK)')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: /Sign in to PeerLink/i })).toBeInTheDocument();
  });

  it('renders authenticated Peer ID and navigates to My Peer ID, Connect to Peer, and Contacts', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: string | URL) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({
              status: 'ok',
              service: '@peerlink/signaling-server',
              version: '0.1.0',
              timestamp: '2026-12-14T00:00:00.000Z',
              uptimeSeconds: 1,
              database: { status: 'connected', latencyMs: 1.1 },
            }),
          });
        }
        if (url.endsWith('/api/auth/me')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({
              user: {
                id: 'u1',
                email: 'alice@example.com',
                displayName: 'Alice',
                status: 'active',
                createdAt: '2026-12-14T00:00:00.000Z',
                peerProfile: {
                  peerId: 'PL-7K92-AB31',
                  publicKey: 'bW9jay1rZXk=',
                  keyFingerprint: 'a'.repeat(64),
                  keyVersion: 1,
                },
              },
            }),
          });
        }
        if (url.endsWith('/api/contacts')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ contacts: [] }),
          });
        }
        if (url.endsWith('/api/invitations')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ invitations: [] }),
          });
        }
        if (url.endsWith('/api/ice-config')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({
              iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
              turnEnabled: true,
              expiresAt: '2026-12-14T11:00:00.000Z',
              ttlSeconds: 300,
            }),
          });
        }
        if (url.endsWith('/api/privacy/consent')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({
              consents: [
                {
                  purpose: 'product_analytics',
                  enabled: false,
                  policyVersion: '2026-12-14',
                  changedAt: '2026-12-14T00:00:00.000Z',
                },
                {
                  purpose: 'research_study',
                  enabled: false,
                  policyVersion: '2026-12-14',
                  changedAt: '2026-12-14T00:00:00.000Z',
                },
              ],
            }),
          });
        }
        if (url.endsWith('/api/telemetry/experiments')) {
          return Promise.resolve({ ok: true, status: 200, json: async () => ({ experiments: [] }) });
        }
        if (url.includes('/api/telemetry/export')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ transfers: [], samples: [] }),
          });
        }
        if (url.endsWith('/api/intelligence/summary')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({
              mlServiceAvailable: true,
              analyticsConsentEnabled: false,
              userTransfers: [],
              durationModel: null,
              anomalyModel: null,
              benchmarkSummary: null,
            }),
          });
        }
        return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
      }),
    );

    render(<App />);

    expect(await screen.findByText('Welcome, Alice (PL-7K92-AB31)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /My Peer ID Phase 2/i }));
    expect(await screen.findByText('Your PeerLink ID')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Connect to Peer Phase 3-4/i }));
    expect(await screen.findByText('Request Peer Connection')).toBeInTheDocument();
    expect(screen.getByText('Connection Requests & Session')).toBeInTheDocument();
    expect(await screen.findByText('TURN Relay Configured')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Force TURN Relay/i }));

    fireEvent.click(screen.getByRole('button', { name: /Network Monitor Phase 4-9/i }));
    expect(await screen.findByText('WebRTC Connection Diagnostics')).toBeInTheDocument();
    expect(screen.getByText(/Forced Relay · TURN On/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Settings Phase 2 & 8/i }));
    expect(await screen.findByText(/Telemetry & Research Consent \(Opt-In\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Research Lab Phase 9-11/i }));
    expect(await screen.findByText('Controlled Network Experiment Runner')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Intelligence Phase 12/i }));
    expect(await screen.findByText(/PeerLink Intelligence Status/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Contacts Phase 2/i }));
    expect(await screen.findByText(/Trusted Contacts \(0\)/i)).toBeInTheDocument();
  });
});
