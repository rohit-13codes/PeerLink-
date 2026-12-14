import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { SignalingController } from '../../apps/signaling-server/dist/ws/signalingServer.js';

const ROOT_DIR = process.cwd();

async function waitForHttpOk(url: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Wait for server startup
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function killProcessTree(proc: ChildProcess | null): void {
  if (!proc || proc.pid == null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    proc.kill('SIGTERM');
  }
}

test.describe('Phase 13 — Two-Browser Real WebRTC E2E (Microsoft Edge)', () => {
  let httpServer: HttpServer | null = null;
  let signaling: SignalingController | null = null;
  let mlProc: ChildProcess | null = null;
  let webProc: ChildProcess | null = null;

  test.beforeAll(async () => {
    const [{ createApp }, { InMemoryIdentityStore }, { attachSignalingServer }] = await Promise.all([
      import('../../apps/signaling-server/dist/app.js'),
      import('../../apps/signaling-server/dist/repositories/store.js'),
      import('../../apps/signaling-server/dist/ws/signalingServer.js'),
    ]);

    const store = new InMemoryIdentityStore();
    let disconnectFn: (id: string) => void = () => undefined;

    const app = createApp({
      identityStore: store,
      checkDb: async () => ({ status: 'connected', latencyMs: 1.0 }),
      onSessionRevoked: (id) => disconnectFn(id),
      iceConfig: { stunUrls: [] },
    });
    httpServer = createServer(app);
    signaling = attachSignalingServer(httpServer, {
      getStore: () => store,
      allowedOrigins: ['http://localhost:5173'],
      heartbeatIntervalMs: 60_000,
    });
    disconnectFn = signaling.disconnectAuthSession;

    await new Promise<void>((res) => httpServer!.listen(4000, '127.0.0.1', () => res()));

    mlProc = spawn(
      resolve(ROOT_DIR, 'services/ml-service/.venv/Scripts/python.exe'),
      ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000'],
      { cwd: resolve(ROOT_DIR, 'services/ml-service'), stdio: 'ignore' },
    );
    await waitForHttpOk('http://127.0.0.1:8000/health');

    const viteBinRoot = resolve(ROOT_DIR, 'node_modules/vite/bin/vite.js');
    const viteBinWeb = resolve(ROOT_DIR, 'apps/web/node_modules/vite/bin/vite.js');
    const viteBin = existsSync(viteBinWeb) ? viteBinWeb : viteBinRoot;
    webProc = spawn(
      process.execPath,
      [viteBin, 'preview', '--host', 'localhost', '--port', '5173', '--strictPort'],
      { cwd: resolve(ROOT_DIR, 'apps/web'), stdio: 'ignore' },
    );
    await waitForHttpOk('http://localhost:5173');
  });

  test.afterAll(async () => {
    killProcessTree(webProc);
    killProcessTree(mlProc);
    if (signaling) {
      await signaling.close();
    }
    if (httpServer) {
      await new Promise<void>((res) => httpServer!.close(() => res()));
    }
  });

  test('executes full P2P lifecycle: signup, signaling, ECDSA key verification, WebRTC chat + IndexedDB, SHA-256 chunked transfer + reject, zero telemetry when consent off, and live ML duration estimation', async ({
    browser,
  }) => {
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    let telemetryUploads = 0;
    pageA.on('request', (req) => {
      if (req.url().includes('/api/telemetry/transfers') && req.method() === 'POST') {
        telemetryUploads += 1;
      }
    });

    try {
      await Promise.all([pageA.goto('/'), pageB.goto('/')]);

      // Register Alice on Browser Context A
      await pageA.getByRole('button', { name: 'Register' }).click();
      await pageA.locator('#auth-display-name').fill('Alice');
      await pageA.locator('#auth-email').fill('alice-e2e@example.com');
      await pageA.locator('#auth-password').fill('Password1234');
      await pageA.getByRole('button', { name: 'Create PeerLink Account' }).click();
      const welcomeAlice = await pageA.getByText(/Welcome, Alice \(PL-[A-Z0-9-]+\)/).textContent();
      const alicePeerId = welcomeAlice?.match(/PL-[23456789A-HJ-NP-Z]{4}-[23456789A-HJ-NP-Z]{4}/)?.[0];
      expect(alicePeerId).toBeTruthy();

      // Register Bob on Browser Context B
      await pageB.getByRole('button', { name: 'Register' }).click();
      await pageB.locator('#auth-display-name').fill('Bob');
      await pageB.locator('#auth-email').fill('bob-e2e@example.com');
      await pageB.locator('#auth-password').fill('Password1234');
      await pageB.getByRole('button', { name: 'Create PeerLink Account' }).click();
      await expect(pageB.getByText(/Welcome, Bob \(PL-/)).toBeVisible();

      // Open Connect to Peer on both browsers
      await pageA.getByRole('button', { name: /Connect to Peer Phase/i }).click();
      await pageB.getByRole('button', { name: /Connect to Peer Phase/i }).click();
      await expect(pageA.getByText('Signaling Online')).toBeVisible();
      await expect(pageB.getByText('Signaling Online')).toBeVisible();

      // Bob requests PeerLink connection to Alice
      await pageB.getByPlaceholder('PL-7K92-AB31').fill(alicePeerId!);
      await pageB.getByRole('button', { name: 'Send Request' }).click();

      // Alice accepts incoming request
      await expect(pageA.getByText('Incoming Request')).toBeVisible();
      await pageA.getByRole('button', { name: 'Accept' }).click();

      // Verify real WebRTC DataChannels open & E2E-12 ECDSA key verification succeeds on both peers
      await expect(pageA.getByText('control:open · chat:open · file:open')).toBeVisible();
      await expect(pageB.getByText('control:open · chat:open · file:open')).toBeVisible();
      await expect(pageA.getByText('Identity: Key Verified')).toBeVisible();
      await expect(pageB.getByText('Identity: Key Verified')).toBeVisible();

      // E2E-04: Real-time P2P chat + Ack + IndexedDB persistence
      await pageA.getByRole('button', { name: /Messages Phase/i }).click();
      await pageB.getByRole('button', { name: /Messages Phase/i }).click();
      await pageA.getByPlaceholder(/Type a P2P message/i).fill('Hello Bob from real WebRTC DataChannel!');
      await pageA.getByRole('button', { name: 'Send' }).click();
      await expect(pageB.getByText('Hello Bob from real WebRTC DataChannel!').last()).toBeVisible();
      await expect(pageA.getByText('Delivered')).toBeVisible();

      await pageB.reload();
      await pageB.getByRole('button', { name: /Messages Phase/i }).click();
      await expect(pageB.getByText('Hello Bob from real WebRTC DataChannel!').last()).toBeVisible();

      // Reconnect after Bob's reload to test real WebRTC file transfer (E2E-05 & E2E-06)
      await pageB.getByRole('button', { name: /Connect to Peer Phase/i }).click();
      await expect(pageB.getByText('Signaling Online')).toBeVisible();
      await pageB.getByPlaceholder('PL-7K92-AB31').fill(alicePeerId!);
      await pageB.getByRole('button', { name: 'Send Request' }).click();
      await pageA.getByRole('button', { name: /Connect to Peer Phase/i }).click();
      await expect(pageA.getByText('Incoming Request')).toBeVisible();
      await pageA.getByRole('button', { name: 'Accept' }).click();
      await expect(pageA.getByText('control:open · chat:open · file:open')).toBeVisible();
      await expect(pageB.getByText('control:open · chat:open · file:open')).toBeVisible();

      // E2E-05: Chunked file offer, receiver approval, SHA-256 verified completion
      await pageA.getByRole('button', { name: /File Transfers Phase/i }).click();
      await pageB.getByRole('button', { name: /File Transfers Phase/i }).click();
      await pageA.getByLabel('Choose file to send').setInputFiles({
        name: 'e2e-256kb.bin',
        mimeType: 'application/octet-stream',
        buffer: Buffer.alloc(256 * 1024, 0x42),
      });
      await pageA.getByRole('button', { name: 'Offer File' }).click();

      await expect(pageB.getByText('Incoming File Offers')).toBeVisible();
      await pageB.getByRole('button', { name: 'Accept File' }).click();
      await expect(pageA.getByText('SHA-256 Verified')).toBeVisible();
      await expect(pageB.getByText('SHA-256 Verified')).toBeVisible();

      // E2E-06: Reject incoming file offer cleanly
      await pageA.getByLabel('Choose file to send').setInputFiles({
        name: 'e2e-reject.bin',
        mimeType: 'application/octet-stream',
        buffer: Buffer.alloc(32 * 1024, 0x11),
      });
      await pageA.getByRole('button', { name: 'Offer File' }).click();
      await expect(pageB.getByText('e2e-reject.bin').first()).toBeVisible();
      await pageB.getByRole('button', { name: 'Reject' }).click();
      await expect(pageA.getByText('REJECTED')).toBeVisible();

      // E2E-10: Default-off consent sends zero telemetry uploads
      expect(telemetryUploads).toBe(0);

      // Phase 12 Live Intelligence: Verify ML service connected + live duration estimate
      await pageA.getByRole('button', { name: /Intelligence Phase/i }).click();
      await expect(pageA.getByText(/ML Service: Connected/i)).toBeVisible();
      await pageA.getByRole('button', { name: /Estimate Duration/i }).click();
      await expect(pageA.getByText(/ML Estimate:/i)).toBeVisible();
      await expect(pageA.getByText(/Math Baseline:/i)).toBeVisible();
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });
});
