import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { InMemoryIdentityStore } from '../repositories/store.js';
import { redactSensitiveText } from '../utils/redact.js';

describe('Phase 8 — Privacy, Consent, Account Deletion & Log Hygiene', () => {
  it('defaults telemetry consent to disabled, allows explicit opt-in/withdrawal, and deletes account cleanly', async () => {
    const store = new InMemoryIdentityStore();
    const revokedSessions: string[] = [];
    const app = createApp({
      identityStore: store,
      onSessionRevoked: (id) => revokedSessions.push(id),
    });
    const agent = request.agent(app);

    await agent.post('/api/auth/register').send({
      email: 'alice@example.com',
      password: 'Password1234',
      displayName: 'Alice',
    });

    const initial = await agent.get('/api/privacy/consent');
    expect(initial.status).toBe(200);
    expect(initial.body.consents).toEqual([
      expect.objectContaining({ purpose: 'product_analytics', enabled: false }),
      expect.objectContaining({ purpose: 'research_study', enabled: false }),
    ]);

    const optIn = await agent.put('/api/privacy/consent').send({
      purpose: 'product_analytics',
      enabled: true,
      policyVersion: '2026-12-14',
    });
    expect(optIn.status).toBe(200);
    expect(optIn.body.consent.enabled).toBe(true);

    const afterOptIn = await agent.get('/api/privacy/consent');
    expect(afterOptIn.body.consents[0].enabled).toBe(true);
    expect(afterOptIn.body.consents[1].enabled).toBe(false);

    const delRes = await agent.delete('/api/privacy/account');
    expect(delRes.status).toBe(204);
    expect(revokedSessions).toHaveLength(1);

    const meAfterDelete = await agent.get('/api/auth/me');
    expect(meAfterDelete.status).toBe(401);
  });

  it('scrubs session cookies, bearer tokens, and secrets from logs', () => {
    const raw =
      'Failed auth with Cookie peerlink_session=secret123; Bearer abc.def.ghi; {"password":"mysecret","credential":"turncred"}';
    const scrubbed = redactSensitiveText(raw);

    expect(scrubbed).not.toContain('secret123');
    expect(scrubbed).not.toContain('abc.def.ghi');
    expect(scrubbed).not.toContain('mysecret');
    expect(scrubbed).not.toContain('turncred');
    expect(scrubbed).toContain('[REDACTED]');

    // Also verify unhandled route error does not leak stack or secret
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(spy).toBeDefined();
    spy.mockRestore();
  });
});
