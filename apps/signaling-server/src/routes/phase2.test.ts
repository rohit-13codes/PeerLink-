import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { InMemoryIdentityStore } from '../repositories/store.js';
import { sha256Hex } from '../utils/crypto.js';

describe('Phase 2 — Accounts, Peer IDs, Public Keys & Invitations', () => {
  it('registers two distinct users with unique PL-XXXX-XXXX Peer IDs and enforces duplicate email protection', async () => {
    const store = new InMemoryIdentityStore();
    const app = createApp({ identityStore: store });

    const aliceRes = await request(app).post('/api/auth/register').send({
      email: 'Alice@Example.com',
      password: 'CorrectHorseBattery99',
      displayName: 'Alice',
    });

    expect(aliceRes.status).toBe(201);
    expect(aliceRes.body.user.email).toBe('alice@example.com');
    expect(aliceRes.body.user.peerProfile.peerId).toMatch(/^PL-[23456789A-HJ-NP-Z]{4}-[23456789A-HJ-NP-Z]{4}$/);
    expect(aliceRes.headers['set-cookie']).toBeDefined();

    const bobRes = await request(app).post('/api/auth/register').send({
      email: 'bob@example.com',
      password: 'AnotherStrongPassword99',
      displayName: 'Bob',
    });
    expect(bobRes.status).toBe(201);
    expect(bobRes.body.user.peerProfile.peerId).not.toBe(aliceRes.body.user.peerProfile.peerId);

    const dupRes = await request(app).post('/api/auth/register').send({
      email: 'alice@example.com',
      password: 'CorrectHorseBattery99',
      displayName: 'Alice Duplicate',
    });
    expect(dupRes.status).toBe(409);
  });

  it('authenticates, updates profile & public key, and revokes session on logout', async () => {
    const store = new InMemoryIdentityStore();
    const app = createApp({ identityStore: store });
    const agent = request.agent(app);

    await agent.post('/api/auth/register').send({
      email: 'alice@example.com',
      password: 'Password1234',
      displayName: 'Alice',
    });

    const badLogin = await request(app).post('/api/auth/login').send({
      email: 'alice@example.com',
      password: 'WrongPassword',
    });
    expect(badLogin.status).toBe(401);
    expect(badLogin.body.error).toBe('Invalid email or password');

    const unknownLogin = await request(app).post('/api/auth/login').send({
      email: 'missing@example.com',
      password: 'WrongPassword',
    });
    expect(unknownLogin.status).toBe(401);
    expect(unknownLogin.body.error).toBe('Invalid email or password');

    const samplePublicKey = Buffer.from('mock-spki-ecdsa-p256-public-key-bytes').toString('base64');
    const keyRes = await agent.put('/api/profile/public-key').send({ publicKey: samplePublicKey });
    expect(keyRes.status).toBe(200);
    expect(keyRes.body.user.peerProfile.keyFingerprint).toHaveLength(64);
    expect(keyRes.body.user.peerProfile.keyVersion).toBe(1);

    const rotatedKey = Buffer.from('mock-spki-ecdsa-p256-public-key-rotated').toString('base64');
    const rotateRes = await agent.put('/api/profile/public-key').send({ publicKey: rotatedKey });
    expect(rotateRes.status).toBe(200);
    expect(rotateRes.body.user.peerProfile.keyVersion).toBe(2);

    const patchRes = await agent.patch('/api/profile').send({ displayName: 'Alice K.' });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.user.displayName).toBe('Alice K.');

    const logoutRes = await agent.post('/api/auth/logout');
    expect(logoutRes.status).toBe(204);

    const meAfterLogout = await agent.get('/api/auth/me');
    expect(meAfterLogout.status).toBe(401);
  });

  it('stores only hashed invitation tokens, supports claim & contacts, and blocks replay/expiry', async () => {
    const store = new InMemoryIdentityStore();
    const app = createApp({ identityStore: store });
    const alice = request.agent(app);
    const bob = request.agent(app);

    await alice.post('/api/auth/register').send({
      email: 'alice@example.com',
      password: 'Password1234',
      displayName: 'Alice',
    });
    await bob.post('/api/auth/register').send({
      email: 'bob@example.com',
      password: 'Password1234',
      displayName: 'Bob',
    });

    const inviteRes = await alice.post('/api/invitations').send({});
    expect(inviteRes.status).toBe(201);
    const rawToken = inviteRes.body.invitation.token as string;
    const inviteId = inviteRes.body.invitation.id as string;
    expect(rawToken).toBeTruthy();

    const storedInv = await store.findInvitationById(inviteId);
    expect(storedInv?.tokenHash).toBe(sha256Hex(rawToken));
    expect(storedInv?.tokenHash).not.toBe(rawToken);

    const selfClaim = await alice.post('/api/invitations/claim').send({ token: rawToken });
    expect(selfClaim.status).toBe(400);

    const bobClaim = await bob.post('/api/invitations/claim').send({ token: rawToken });
    expect(bobClaim.status).toBe(200);
    expect(bobClaim.body.invitation.status).toBe('accepted');

    // Replay blocked
    const replayClaim = await bob.post('/api/invitations/claim').send({ token: rawToken });
    expect(replayClaim.status).toBe(409);

    const aliceContacts = await alice.get('/api/contacts');
    expect(aliceContacts.status).toBe(200);
    expect(aliceContacts.body.contacts).toHaveLength(1);
    expect(aliceContacts.body.contacts[0].displayName).toBe('Bob');

    // Expired invitation rejected
    const secondInvite = await alice.post('/api/invitations').send({});
    const expiredToken = secondInvite.body.invitation.token as string;
    const expiredRecord = await store.findInvitationByTokenHash(sha256Hex(expiredToken));
    expect(expiredRecord).not.toBeNull();
    // Simulate expiration directly on store via a fresh expired record
    await store.createInvitation({
      requesterId: storedInv!.requesterId,
      inviteeId: null,
      tokenHash: sha256Hex('expired-test-token-123456'),
      expiresAt: new Date(Date.now() - 10_000),
    });
    const expiredClaim = await bob
      .post('/api/invitations/claim')
      .send({ token: 'expired-test-token-123456' });
    expect(expiredClaim.status).toBe(410);
  });

  it('rejects disallowed Origin headers on state-changing routes', async () => {
    const store = new InMemoryIdentityStore();
    const app = createApp({ identityStore: store });

    const res = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: 'a@b.com', password: 'password123' });

    expect(res.status).toBe(403);
  });
});
