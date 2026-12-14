import type {
  BrowserFamily,
  ConsentPurpose,
  ConsentRecordDTO,
  ContactDTO,
  ExperimentSessionDTO,
  FailureCategory,
  InvitationDTO,
  InvitationStatus,
  NetworkScenarioCode,
  RouteType,
  SignalingSessionStatus,
  TelemetrySampleInput,
  TransferOutcomeStatus,
  TransferTelemetryRecordDTO,
  TransferTelemetrySubmission,
  TrustState,
  UserDTO,
} from '@peerlink/shared-types';
import { Prisma, type PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { generatePeerId } from '../utils/crypto.js';

export interface StoredUserRecord {
  id: string;
  email: string;
  passwordHash: string;
  displayName: string;
  status: string;
  createdAt: Date;
  peerProfile: {
    peerId: string;
    publicKey: string | null;
    keyFingerprint: string | null;
    keyVersion: number;
  };
}

export interface StoredSessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface StoredInvitationRecord {
  id: string;
  requesterId: string;
  requesterPeerId: string;
  requesterDisplayName: string;
  inviteeId: string | null;
  inviteePeerId: string | null;
  tokenHash: string;
  status: InvitationStatus;
  expiresAt: Date;
  createdAt: Date;
}

export interface IdentityStore {
  createUserWithPeerProfile(input: {
    email: string;
    passwordHash: string;
    displayName: string;
  }): Promise<StoredUserRecord>;
  findUserByEmail(email: string): Promise<StoredUserRecord | null>;
  findUserById(userId: string): Promise<StoredUserRecord | null>;
  findUserByPeerId(peerId: string): Promise<StoredUserRecord | null>;
  updateDisplayName(userId: string, displayName: string): Promise<StoredUserRecord>;
  updatePublicKey(
    userId: string,
    publicKey: string,
    keyFingerprint: string,
  ): Promise<StoredUserRecord>;
  createSession(input: { userId: string; tokenHash: string; expiresAt: Date }): Promise<StoredSessionRecord>;
  findActiveSessionByTokenHash(
    tokenHash: string,
    now: Date,
  ): Promise<{ session: StoredSessionRecord; user: StoredUserRecord } | null>;
  revokeSession(sessionId: string): Promise<void>;
  createInvitation(input: {
    requesterId: string;
    inviteeId: string | null;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<StoredInvitationRecord>;
  listInvitationsForUser(userId: string): Promise<StoredInvitationRecord[]>;
  findInvitationById(id: string): Promise<StoredInvitationRecord | null>;
  findInvitationByTokenHash(tokenHash: string): Promise<StoredInvitationRecord | null>;
  updateInvitationStatus(id: string, status: InvitationStatus, inviteeId?: string): Promise<StoredInvitationRecord>;
  upsertTrustedContactPair(userAId: string, userBId: string): Promise<void>;
  listContacts(userId: string): Promise<ContactDTO[]>;
  createPeerSession(input: { id?: string; peerAId: string; peerBId: string }): Promise<{ id: string }>;
  updatePeerSessionStatus(id: string, status: SignalingSessionStatus): Promise<void>;
  getConsents(userId: string): Promise<ConsentRecordDTO[]>;
  upsertConsent(
    userId: string,
    purpose: ConsentPurpose,
    enabled: boolean,
    policyVersion: string,
  ): Promise<ConsentRecordDTO>;
  listActiveSessionIdsForUser(userId: string): Promise<string[]>;
  deleteUserAccount(userId: string): Promise<void>;
  createExperimentSession(
    userId: string,
    input: {
      participantCode: string;
      scenarioCode: NetworkScenarioCode;
      browserFamily: BrowserFamily;
      browserVersionMajor: number | null;
      networkLabel: string | null;
    },
  ): Promise<ExperimentSessionDTO>;
  stopExperimentSession(userId: string, experimentId: string): Promise<ExperimentSessionDTO | null>;
  listExperimentSessions(userId: string): Promise<ExperimentSessionDTO[]>;
  recordTransferTelemetry(
    userId: string,
    submission: TransferTelemetrySubmission,
  ): Promise<TransferTelemetryRecordDTO>;
  exportAnonymizedTelemetry(userId: string): Promise<{
    transfers: TransferTelemetryRecordDTO[];
    samples: Array<TelemetrySampleInput & { anonTransferId: string; experimentId: string | null }>;
  }>;
}

const DEFAULT_CONSENT_PURPOSES: ConsentPurpose[] = ['product_analytics', 'research_study'];
const DEFAULT_POLICY_VERSION = '2026-12-14';

export function toUserDTO(user: StoredUserRecord): UserDTO {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    status: user.status,
    createdAt: user.createdAt.toISOString(),
    peerProfile: {
      peerId: user.peerProfile.peerId,
      publicKey: user.peerProfile.publicKey,
      keyFingerprint: user.peerProfile.keyFingerprint,
      keyVersion: user.peerProfile.keyVersion,
    },
  };
}

export function resolveEffectiveInvitationStatus(
  inv: Pick<StoredInvitationRecord, 'status' | 'expiresAt'>,
  now = new Date(),
): InvitationStatus {
  if (inv.status === 'pending' && inv.expiresAt.getTime() <= now.getTime()) {
    return 'expired';
  }
  return inv.status;
}

export function toInvitationDTO(inv: StoredInvitationRecord, rawToken?: string): InvitationDTO {
  return {
    id: inv.id,
    requesterPeerId: inv.requesterPeerId,
    requesterDisplayName: inv.requesterDisplayName,
    inviteePeerId: inv.inviteePeerId,
    status: resolveEffectiveInvitationStatus(inv),
    expiresAt: inv.expiresAt.toISOString(),
    createdAt: inv.createdAt.toISOString(),
    ...(rawToken ? { token: rawToken } : {}),
  };
}

export class DuplicateEmailError extends Error {
  constructor() {
    super('Email is already registered');
    this.name = 'DuplicateEmailError';
  }
}

export class PrismaIdentityStore implements IdentityStore {
  constructor(private readonly prisma: PrismaClient) {}

  private mapUser(row: {
    id: string;
    email: string;
    passwordHash: string;
    displayName: string;
    status: string;
    createdAt: Date;
    peerProfile: {
      peerId: string;
      publicKey: string | null;
      keyFingerprint: string | null;
      keyVersion: number;
    } | null;
  }): StoredUserRecord {
    if (!row.peerProfile) {
      throw new Error(`Missing peerProfile for user ${row.id}`);
    }
    return {
      id: row.id,
      email: row.email,
      passwordHash: row.passwordHash,
      displayName: row.displayName,
      status: row.status,
      createdAt: row.createdAt,
      peerProfile: {
        peerId: row.peerProfile.peerId,
        publicKey: row.peerProfile.publicKey,
        keyFingerprint: row.peerProfile.keyFingerprint,
        keyVersion: row.peerProfile.keyVersion,
      },
    };
  }

  async createUserWithPeerProfile(input: {
    email: string;
    passwordHash: string;
    displayName: string;
  }): Promise<StoredUserRecord> {
    const maxAttempts = 5;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const peerId = generatePeerId();
      try {
        const created = await this.prisma.user.create({
          data: {
            email: input.email,
            passwordHash: input.passwordHash,
            displayName: input.displayName,
            peerProfile: {
              create: {
                peerId,
              },
            },
          },
          include: { peerProfile: true },
        });
        return this.mapUser(created);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          const target = Array.isArray(error.meta?.target) ? error.meta.target.join(',') : String(error.meta?.target ?? '');
          if (target.includes('email')) {
            throw new DuplicateEmailError();
          }
          if (target.includes('peer_id') || target.includes('peerId')) {
            continue;
          }
        }
        throw error;
      }
    }
    throw new Error('Failed to generate unique Peer ID');
  }

  async findUserByEmail(email: string): Promise<StoredUserRecord | null> {
    const row = await this.prisma.user.findUnique({
      where: { email },
      include: { peerProfile: true },
    });
    return row ? this.mapUser(row) : null;
  }

  async findUserById(userId: string): Promise<StoredUserRecord | null> {
    const row = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { peerProfile: true },
    });
    return row ? this.mapUser(row) : null;
  }

  async findUserByPeerId(peerId: string): Promise<StoredUserRecord | null> {
    const profile = await this.prisma.peerProfile.findUnique({
      where: { peerId },
      include: { user: { include: { peerProfile: true } } },
    });
    return profile?.user ? this.mapUser(profile.user) : null;
  }

  async updateDisplayName(userId: string, displayName: string): Promise<StoredUserRecord> {
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { displayName },
      include: { peerProfile: true },
    });
    return this.mapUser(updated);
  }

  async updatePublicKey(
    userId: string,
    publicKey: string,
    keyFingerprint: string,
  ): Promise<StoredUserRecord> {
    const existing = await this.prisma.peerProfile.findUnique({ where: { userId } });
    if (!existing) {
      throw new Error('Peer profile not found');
    }

    const nextVersion =
      existing.publicKey && existing.keyFingerprint !== keyFingerprint
        ? existing.keyVersion + 1
        : existing.keyVersion;

    await this.prisma.peerProfile.update({
      where: { userId },
      data: {
        publicKey,
        keyFingerprint,
        keyVersion: nextVersion,
      },
    });

    const user = await this.findUserById(userId);
    if (!user) {
      throw new Error('User not found');
    }
    return user;
  }

  async createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<StoredSessionRecord> {
    return this.prisma.userSession.create({
      data: {
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
      },
    });
  }

  async findActiveSessionByTokenHash(
    tokenHash: string,
    now: Date,
  ): Promise<{ session: StoredSessionRecord; user: StoredUserRecord } | null> {
    const row = await this.prisma.userSession.findUnique({
      where: { tokenHash },
      include: { user: { include: { peerProfile: true } } },
    });
    if (!row || row.revokedAt !== null || row.expiresAt.getTime() <= now.getTime()) {
      return null;
    }
    return {
      session: {
        id: row.id,
        userId: row.userId,
        tokenHash: row.tokenHash,
        expiresAt: row.expiresAt,
        revokedAt: row.revokedAt,
      },
      user: this.mapUser(row.user),
    };
  }

  async revokeSession(sessionId: string): Promise<void> {
    await this.prisma.userSession.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });
  }

  private mapInvitation(row: {
    id: string;
    requesterId: string;
    inviteeId: string | null;
    tokenHash: string;
    status: string;
    expiresAt: Date;
    createdAt: Date;
    requester: { displayName: string; peerProfile: { peerId: string } | null };
    invitee: { peerProfile: { peerId: string } | null } | null;
  }): StoredInvitationRecord {
    return {
      id: row.id,
      requesterId: row.requesterId,
      requesterPeerId: row.requester.peerProfile?.peerId ?? 'UNKNOWN',
      requesterDisplayName: row.requester.displayName,
      inviteeId: row.inviteeId,
      inviteePeerId: row.invitee?.peerProfile?.peerId ?? null,
      tokenHash: row.tokenHash,
      status: row.status as InvitationStatus,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
    };
  }

  async createInvitation(input: {
    requesterId: string;
    inviteeId: string | null;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<StoredInvitationRecord> {
    const created = await this.prisma.connectionInvitation.create({
      data: {
        requesterId: input.requesterId,
        inviteeId: input.inviteeId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
      },
      include: {
        requester: { include: { peerProfile: true } },
        invitee: { include: { peerProfile: true } },
      },
    });
    return this.mapInvitation(created);
  }

  async listInvitationsForUser(userId: string): Promise<StoredInvitationRecord[]> {
    const rows = await this.prisma.connectionInvitation.findMany({
      where: {
        OR: [{ requesterId: userId }, { inviteeId: userId }],
      },
      orderBy: { createdAt: 'desc' },
      take: 25,
      include: {
        requester: { include: { peerProfile: true } },
        invitee: { include: { peerProfile: true } },
      },
    });
    return rows.map((row) => this.mapInvitation(row));
  }

  async findInvitationById(id: string): Promise<StoredInvitationRecord | null> {
    const row = await this.prisma.connectionInvitation.findUnique({
      where: { id },
      include: {
        requester: { include: { peerProfile: true } },
        invitee: { include: { peerProfile: true } },
      },
    });
    return row ? this.mapInvitation(row) : null;
  }

  async findInvitationByTokenHash(tokenHash: string): Promise<StoredInvitationRecord | null> {
    const row = await this.prisma.connectionInvitation.findUnique({
      where: { tokenHash },
      include: {
        requester: { include: { peerProfile: true } },
        invitee: { include: { peerProfile: true } },
      },
    });
    return row ? this.mapInvitation(row) : null;
  }

  async updateInvitationStatus(
    id: string,
    status: InvitationStatus,
    inviteeId?: string,
  ): Promise<StoredInvitationRecord> {
    const row = await this.prisma.connectionInvitation.update({
      where: { id },
      data: {
        status,
        ...(inviteeId !== undefined ? { inviteeId } : {}),
      },
      include: {
        requester: { include: { peerProfile: true } },
        invitee: { include: { peerProfile: true } },
      },
    });
    return this.mapInvitation(row);
  }

  async upsertTrustedContactPair(userAId: string, userBId: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.contact.upsert({
        where: { ownerUserId_contactUserId: { ownerUserId: userAId, contactUserId: userBId } },
        update: { trustState: 'trusted' },
        create: { ownerUserId: userAId, contactUserId: userBId, trustState: 'trusted' },
      }),
      this.prisma.contact.upsert({
        where: { ownerUserId_contactUserId: { ownerUserId: userBId, contactUserId: userAId } },
        update: { trustState: 'trusted' },
        create: { ownerUserId: userBId, contactUserId: userAId, trustState: 'trusted' },
      }),
    ]);
  }

  async listContacts(userId: string): Promise<ContactDTO[]> {
    const rows = await this.prisma.contact.findMany({
      where: { ownerUserId: userId },
      orderBy: { createdAt: 'desc' },
      include: { contact: { include: { peerProfile: true } } },
    });

    return rows.map((row) => ({
      id: row.id,
      peerId: row.contact.peerProfile?.peerId ?? 'UNKNOWN',
      displayName: row.contact.displayName,
      keyFingerprint: row.contact.peerProfile?.keyFingerprint ?? null,
      trustState: row.trustState as TrustState,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async createPeerSession(input: {
    id?: string;
    peerAId: string;
    peerBId: string;
  }): Promise<{ id: string }> {
    const created = await this.prisma.peerSession.create({
      data: {
        ...(input.id ? { id: input.id } : {}),
        peerAId: input.peerAId,
        peerBId: input.peerBId,
        status: 'pending',
      },
      select: { id: true },
    });
    return created;
  }

  async updatePeerSessionStatus(id: string, status: SignalingSessionStatus): Promise<void> {
    const endedAt = status === 'rejected' || status === 'ended' ? new Date() : null;
    await this.prisma.peerSession.updateMany({
      where: { id },
      data: { status, ...(endedAt ? { endedAt } : {}) },
    });
  }

  async getConsents(userId: string): Promise<ConsentRecordDTO[]> {
    const rows = await this.prisma.consentRecord.findMany({ where: { userId } });
    const byPurpose = new Map(rows.map((r) => [r.purpose, r]));
    return DEFAULT_CONSENT_PURPOSES.map((purpose) => {
      const existing = byPurpose.get(purpose);
      return existing
        ? {
            purpose,
            enabled: existing.status,
            policyVersion: existing.policyVersion,
            changedAt: existing.changedAt.toISOString(),
          }
        : {
            purpose,
            enabled: false,
            policyVersion: DEFAULT_POLICY_VERSION,
            changedAt: new Date(0).toISOString(),
          };
    });
  }

  async upsertConsent(
    userId: string,
    purpose: ConsentPurpose,
    enabled: boolean,
    policyVersion: string,
  ): Promise<ConsentRecordDTO> {
    const row = await this.prisma.consentRecord.upsert({
      where: { userId_purpose: { userId, purpose } },
      update: { status: enabled, policyVersion, changedAt: new Date() },
      create: { userId, purpose, status: enabled, policyVersion, changedAt: new Date() },
    });
    return {
      purpose,
      enabled: row.status,
      policyVersion: row.policyVersion,
      changedAt: row.changedAt.toISOString(),
    };
  }

  async listActiveSessionIdsForUser(userId: string): Promise<string[]> {
    const rows = await this.prisma.userSession.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  async deleteUserAccount(userId: string): Promise<void> {
    await this.prisma.user.delete({ where: { id: userId } });
  }

  private mapExperiment(row: {
    id: string;
    participantCode: string;
    scenarioCode: string;
    browserFamily: string;
    browserVersionMajor: number | null;
    networkLabel: string | null;
    startedAt: Date;
    endedAt: Date | null;
  }): ExperimentSessionDTO {
    return {
      id: row.id,
      participantCode: row.participantCode,
      scenarioCode: row.scenarioCode as NetworkScenarioCode,
      browserFamily: row.browserFamily as BrowserFamily,
      browserVersionMajor: row.browserVersionMajor,
      networkLabel: row.networkLabel,
      startedAt: row.startedAt.toISOString(),
      endedAt: row.endedAt ? row.endedAt.toISOString() : null,
    };
  }

  async createExperimentSession(
    userId: string,
    input: {
      participantCode: string;
      scenarioCode: NetworkScenarioCode;
      browserFamily: BrowserFamily;
      browserVersionMajor: number | null;
      networkLabel: string | null;
    },
  ): Promise<ExperimentSessionDTO> {
    const created = await this.prisma.experimentSession.create({
      data: {
        userId,
        participantCode: input.participantCode,
        scenarioCode: input.scenarioCode,
        browserFamily: input.browserFamily,
        browserVersionMajor: input.browserVersionMajor,
        networkLabel: input.networkLabel,
      },
    });
    return this.mapExperiment(created);
  }

  async stopExperimentSession(
    userId: string,
    experimentId: string,
  ): Promise<ExperimentSessionDTO | null> {
    const existing = await this.prisma.experimentSession.findFirst({
      where: { id: experimentId, userId },
    });
    if (!existing) return null;
    const updated = await this.prisma.experimentSession.update({
      where: { id: existing.id },
      data: { endedAt: existing.endedAt ?? new Date() },
    });
    return this.mapExperiment(updated);
  }

  async listExperimentSessions(userId: string): Promise<ExperimentSessionDTO[]> {
    const rows = await this.prisma.experimentSession.findMany({
      where: { userId },
      orderBy: { startedAt: 'desc' },
      take: 50,
    });
    return rows.map((row) => this.mapExperiment(row));
  }

  async recordTransferTelemetry(
    userId: string,
    submission: TransferTelemetrySubmission,
  ): Promise<TransferTelemetryRecordDTO> {
    let scenarioCode: NetworkScenarioCode | null = null;
    if (submission.experimentId) {
      const exp = await this.prisma.experimentSession.findFirst({
        where: { id: submission.experimentId, userId },
      });
      if (!exp) {
        throw new Error('Experiment session not found');
      }
      scenarioCode = exp.scenarioCode as NetworkScenarioCode;
    }

    const created = await this.prisma.transferSession.create({
      data: {
        senderId: userId,
        experimentId: submission.experimentId,
        anonTransferId: submission.anonTransferId,
        fileSizeBytes: BigInt(submission.fileSizeBytes),
        chunkSizeBytes: submission.chunkSizeBytes,
        durationSeconds: submission.durationSeconds,
        initialThroughputBps: submission.initialThroughputBps,
        averageThroughputBps: submission.averageThroughputBps,
        reconnectCount: submission.reconnectCount,
        routeType: submission.routeType,
        browserFamily: submission.browserFamily,
        transferSuccess: submission.transferSuccess,
        status: submission.status,
        failureReason: submission.failureReason,
        startedAt: new Date(submission.startedAt),
        endedAt: new Date(submission.endedAt),
        samples: {
          create: submission.samples.map((s) => ({
            experimentId: submission.experimentId,
            sampledAt: new Date(s.sampledAt),
            rttMs: s.rttMs,
            throughputBps: s.throughputBps,
            bytesSent: s.bytesSent !== null ? BigInt(s.bytesSent) : null,
            bytesReceived: s.bytesReceived !== null ? BigInt(s.bytesReceived) : null,
            bufferedAmountBytes: s.bufferedAmountBytes,
            routeType: s.routeType,
          })),
        },
      },
    });

    return {
      anonTransferId: created.anonTransferId,
      experimentId: created.experimentId,
      scenarioCode,
      fileSizeBytes: Number(created.fileSizeBytes),
      chunkSizeBytes: created.chunkSizeBytes,
      durationSeconds: created.durationSeconds,
      initialThroughputBps: created.initialThroughputBps,
      averageThroughputBps: created.averageThroughputBps,
      reconnectCount: created.reconnectCount,
      routeType: created.routeType as RouteType,
      browserFamily: created.browserFamily as BrowserFamily,
      transferSuccess: created.transferSuccess,
      status: created.status as TransferOutcomeStatus,
      failureReason: created.failureReason as FailureCategory,
      startedAt: created.startedAt.toISOString(),
      endedAt: created.endedAt.toISOString(),
    };
  }

  async exportAnonymizedTelemetry(userId: string): Promise<{
    transfers: TransferTelemetryRecordDTO[];
    samples: Array<TelemetrySampleInput & { anonTransferId: string; experimentId: string | null }>;
  }> {
    const rows = await this.prisma.transferSession.findMany({
      where: { senderId: userId },
      orderBy: { startedAt: 'desc' },
      include: { experiment: true, samples: { orderBy: { sampledAt: 'asc' } } },
    });

    const transfers: TransferTelemetryRecordDTO[] = rows.map((row) => ({
      anonTransferId: row.anonTransferId,
      experimentId: row.experimentId,
      scenarioCode: (row.experiment?.scenarioCode as NetworkScenarioCode | undefined) ?? null,
      fileSizeBytes: Number(row.fileSizeBytes),
      chunkSizeBytes: row.chunkSizeBytes,
      durationSeconds: row.durationSeconds,
      initialThroughputBps: row.initialThroughputBps,
      averageThroughputBps: row.averageThroughputBps,
      reconnectCount: row.reconnectCount,
      routeType: row.routeType as RouteType,
      browserFamily: row.browserFamily as BrowserFamily,
      transferSuccess: row.transferSuccess,
      status: row.status as TransferOutcomeStatus,
      failureReason: row.failureReason as FailureCategory,
      startedAt: row.startedAt.toISOString(),
      endedAt: row.endedAt.toISOString(),
    }));

    const samples: Array<
      TelemetrySampleInput & { anonTransferId: string; experimentId: string | null }
    > = [];
    for (const row of rows) {
      for (const s of row.samples) {
        samples.push({
          anonTransferId: row.anonTransferId,
          experimentId: s.experimentId,
          sampledAt: s.sampledAt.toISOString(),
          rttMs: s.rttMs,
          throughputBps: s.throughputBps,
          bytesSent: s.bytesSent !== null ? Number(s.bytesSent) : null,
          bytesReceived: s.bytesReceived !== null ? Number(s.bytesReceived) : null,
          bufferedAmountBytes: s.bufferedAmountBytes,
          routeType: s.routeType as RouteType,
        });
      }
    }

    return { transfers, samples };
  }
}

export class InMemoryIdentityStore implements IdentityStore {
  private readonly users = new Map<string, StoredUserRecord>();
  private readonly sessions = new Map<string, StoredSessionRecord>();
  private readonly invitations = new Map<string, StoredInvitationRecord>();
  private readonly contacts = new Map<string, { id: string; ownerUserId: string; contactUserId: string; trustState: TrustState; createdAt: Date }>();
  private readonly consents = new Map<string, ConsentRecordDTO>();
  private readonly experiments = new Map<string, ExperimentSessionDTO & { userId: string }>();
  private readonly transferRecords: Array<TransferTelemetryRecordDTO & { userId: string }> = [];
  private readonly telemetrySamples: Array<
    TelemetrySampleInput & { userId: string; anonTransferId: string; experimentId: string | null }
  > = [];

  async createUserWithPeerProfile(input: {
    email: string;
    passwordHash: string;
    displayName: string;
  }): Promise<StoredUserRecord> {
    for (const user of this.users.values()) {
      if (user.email === input.email) {
        throw new DuplicateEmailError();
      }
    }

    let peerId = generatePeerId();
    while (await this.findUserByPeerId(peerId)) {
      peerId = generatePeerId();
    }

    const record: StoredUserRecord = {
      id: randomUUID(),
      email: input.email,
      passwordHash: input.passwordHash,
      displayName: input.displayName,
      status: 'active',
      createdAt: new Date(),
      peerProfile: {
        peerId,
        publicKey: null,
        keyFingerprint: null,
        keyVersion: 1,
      },
    };
    this.users.set(record.id, record);
    return structuredClone(record);
  }

  async findUserByEmail(email: string): Promise<StoredUserRecord | null> {
    for (const user of this.users.values()) {
      if (user.email === email) return structuredClone(user);
    }
    return null;
  }

  async findUserById(userId: string): Promise<StoredUserRecord | null> {
    const user = this.users.get(userId);
    return user ? structuredClone(user) : null;
  }

  async findUserByPeerId(peerId: string): Promise<StoredUserRecord | null> {
    for (const user of this.users.values()) {
      if (user.peerProfile.peerId === peerId) return structuredClone(user);
    }
    return null;
  }

  async updateDisplayName(userId: string, displayName: string): Promise<StoredUserRecord> {
    const user = this.users.get(userId);
    if (!user) throw new Error('User not found');
    user.displayName = displayName;
    return structuredClone(user);
  }

  async updatePublicKey(
    userId: string,
    publicKey: string,
    keyFingerprint: string,
  ): Promise<StoredUserRecord> {
    const user = this.users.get(userId);
    if (!user) throw new Error('User not found');
    const nextVersion =
      user.peerProfile.publicKey && user.peerProfile.keyFingerprint !== keyFingerprint
        ? user.peerProfile.keyVersion + 1
        : user.peerProfile.keyVersion;
    user.peerProfile.publicKey = publicKey;
    user.peerProfile.keyFingerprint = keyFingerprint;
    user.peerProfile.keyVersion = nextVersion;
    return structuredClone(user);
  }

  async createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<StoredSessionRecord> {
    const session: StoredSessionRecord = {
      id: randomUUID(),
      userId: input.userId,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      revokedAt: null,
    };
    this.sessions.set(session.tokenHash, session);
    return { ...session };
  }

  async findActiveSessionByTokenHash(
    tokenHash: string,
    now: Date,
  ): Promise<{ session: StoredSessionRecord; user: StoredUserRecord } | null> {
    const session = this.sessions.get(tokenHash);
    if (!session || session.revokedAt !== null || session.expiresAt.getTime() <= now.getTime()) {
      return null;
    }
    const user = this.users.get(session.userId);
    if (!user) return null;
    return { session: { ...session }, user: structuredClone(user) };
  }

  async revokeSession(sessionId: string): Promise<void> {
    for (const session of this.sessions.values()) {
      if (session.id === sessionId) {
        session.revokedAt = new Date();
      }
    }
  }

  async createInvitation(input: {
    requesterId: string;
    inviteeId: string | null;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<StoredInvitationRecord> {
    const requester = this.users.get(input.requesterId);
    if (!requester) throw new Error('Requester not found');
    const invitee = input.inviteeId ? this.users.get(input.inviteeId) ?? null : null;

    const record: StoredInvitationRecord = {
      id: randomUUID(),
      requesterId: requester.id,
      requesterPeerId: requester.peerProfile.peerId,
      requesterDisplayName: requester.displayName,
      inviteeId: input.inviteeId,
      inviteePeerId: invitee?.peerProfile.peerId ?? null,
      tokenHash: input.tokenHash,
      status: 'pending',
      expiresAt: input.expiresAt,
      createdAt: new Date(),
    };
    this.invitations.set(record.id, record);
    return structuredClone(record);
  }

  async listInvitationsForUser(userId: string): Promise<StoredInvitationRecord[]> {
    return Array.from(this.invitations.values())
      .filter((inv) => inv.requesterId === userId || inv.inviteeId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 25)
      .map((inv) => structuredClone(inv));
  }

  async findInvitationById(id: string): Promise<StoredInvitationRecord | null> {
    const inv = this.invitations.get(id);
    return inv ? structuredClone(inv) : null;
  }

  async findInvitationByTokenHash(tokenHash: string): Promise<StoredInvitationRecord | null> {
    for (const inv of this.invitations.values()) {
      if (inv.tokenHash === tokenHash) return structuredClone(inv);
    }
    return null;
  }

  async updateInvitationStatus(
    id: string,
    status: InvitationStatus,
    inviteeId?: string,
  ): Promise<StoredInvitationRecord> {
    const inv = this.invitations.get(id);
    if (!inv) throw new Error('Invitation not found');
    inv.status = status;
    if (inviteeId !== undefined) {
      inv.inviteeId = inviteeId;
      inv.inviteePeerId = this.users.get(inviteeId)?.peerProfile.peerId ?? null;
    }
    return structuredClone(inv);
  }

  async upsertTrustedContactPair(userAId: string, userBId: string): Promise<void> {
    for (const [owner, target] of [
      [userAId, userBId],
      [userBId, userAId],
    ] as const) {
      const key = `${owner}:${target}`;
      const existing = this.contacts.get(key);
      if (existing) {
        existing.trustState = 'trusted';
      } else {
        this.contacts.set(key, {
          id: randomUUID(),
          ownerUserId: owner,
          contactUserId: target,
          trustState: 'trusted',
          createdAt: new Date(),
        });
      }
    }
  }

  async listContacts(userId: string): Promise<ContactDTO[]> {
    const results: ContactDTO[] = [];
    for (const contact of this.contacts.values()) {
      if (contact.ownerUserId !== userId) continue;
      const target = this.users.get(contact.contactUserId);
      if (!target) continue;
      results.push({
        id: contact.id,
        peerId: target.peerProfile.peerId,
        displayName: target.displayName,
        keyFingerprint: target.peerProfile.keyFingerprint,
        trustState: contact.trustState,
        createdAt: contact.createdAt.toISOString(),
      });
    }
    return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createPeerSession(input: {
    id?: string;
    peerAId: string;
    peerBId: string;
  }): Promise<{ id: string }> {
    return { id: input.id ?? randomUUID() };
  }

  async updatePeerSessionStatus(id: string, status: SignalingSessionStatus): Promise<void> {
    void id;
    void status;
  }

  async getConsents(userId: string): Promise<ConsentRecordDTO[]> {
    return DEFAULT_CONSENT_PURPOSES.map((purpose) => {
      const existing = this.consents.get(`${userId}:${purpose}`);
      return (
        existing ?? {
          purpose,
          enabled: false,
          policyVersion: DEFAULT_POLICY_VERSION,
          changedAt: new Date(0).toISOString(),
        }
      );
    });
  }

  async upsertConsent(
    userId: string,
    purpose: ConsentPurpose,
    enabled: boolean,
    policyVersion: string,
  ): Promise<ConsentRecordDTO> {
    const record: ConsentRecordDTO = {
      purpose,
      enabled,
      policyVersion,
      changedAt: new Date().toISOString(),
    };
    this.consents.set(`${userId}:${purpose}`, record);
    return { ...record };
  }

  async listActiveSessionIdsForUser(userId: string): Promise<string[]> {
    const now = Date.now();
    return Array.from(this.sessions.values())
      .filter((s) => s.userId === userId && s.revokedAt === null && s.expiresAt.getTime() > now)
      .map((s) => s.id);
  }

  async deleteUserAccount(userId: string): Promise<void> {
    this.users.delete(userId);
    for (const [tokenHash, session] of this.sessions.entries()) {
      if (session.userId === userId) this.sessions.delete(tokenHash);
    }
    for (const [key, contact] of this.contacts.entries()) {
      if (contact.ownerUserId === userId || contact.contactUserId === userId) {
        this.contacts.delete(key);
      }
    }
    for (const [id, inv] of this.invitations.entries()) {
      if (inv.requesterId === userId) this.invitations.delete(id);
    }
    for (const purpose of DEFAULT_CONSENT_PURPOSES) {
      this.consents.delete(`${userId}:${purpose}`);
    }
  }

  async createExperimentSession(
    userId: string,
    input: {
      participantCode: string;
      scenarioCode: NetworkScenarioCode;
      browserFamily: BrowserFamily;
      browserVersionMajor: number | null;
      networkLabel: string | null;
    },
  ): Promise<ExperimentSessionDTO> {
    const record: ExperimentSessionDTO & { userId: string } = {
      id: randomUUID(),
      userId,
      participantCode: input.participantCode,
      scenarioCode: input.scenarioCode,
      browserFamily: input.browserFamily,
      browserVersionMajor: input.browserVersionMajor,
      networkLabel: input.networkLabel,
      startedAt: new Date().toISOString(),
      endedAt: null,
    };
    this.experiments.set(record.id, record);
    const { userId: _u, ...dto } = record;
    void _u;
    return dto;
  }

  async stopExperimentSession(
    userId: string,
    experimentId: string,
  ): Promise<ExperimentSessionDTO | null> {
    const existing = this.experiments.get(experimentId);
    if (!existing || existing.userId !== userId) return null;
    if (!existing.endedAt) {
      existing.endedAt = new Date().toISOString();
    }
    const { userId: _u, ...dto } = existing;
    void _u;
    return dto;
  }

  async listExperimentSessions(userId: string): Promise<ExperimentSessionDTO[]> {
    return Array.from(this.experiments.values())
      .filter((e) => e.userId === userId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .map(({ userId: _u, ...dto }) => {
        void _u;
        return dto;
      });
  }

  async recordTransferTelemetry(
    userId: string,
    submission: TransferTelemetrySubmission,
  ): Promise<TransferTelemetryRecordDTO> {
    let scenarioCode: NetworkScenarioCode | null = null;
    if (submission.experimentId) {
      const exp = this.experiments.get(submission.experimentId);
      if (!exp || exp.userId !== userId) {
        throw new Error('Experiment session not found');
      }
      scenarioCode = exp.scenarioCode;
    }

    const record: TransferTelemetryRecordDTO & { userId: string } = {
      userId,
      anonTransferId: submission.anonTransferId,
      experimentId: submission.experimentId,
      scenarioCode,
      fileSizeBytes: submission.fileSizeBytes,
      chunkSizeBytes: submission.chunkSizeBytes,
      durationSeconds: submission.durationSeconds,
      initialThroughputBps: submission.initialThroughputBps,
      averageThroughputBps: submission.averageThroughputBps,
      reconnectCount: submission.reconnectCount,
      routeType: submission.routeType,
      browserFamily: submission.browserFamily,
      transferSuccess: submission.transferSuccess,
      status: submission.status,
      failureReason: submission.failureReason,
      startedAt: submission.startedAt,
      endedAt: submission.endedAt,
    };
    this.transferRecords.push(record);
    for (const s of submission.samples) {
      this.telemetrySamples.push({
        ...s,
        userId,
        anonTransferId: submission.anonTransferId,
        experimentId: submission.experimentId,
      });
    }

    const { userId: _u, ...dto } = record;
    void _u;
    return dto;
  }

  async exportAnonymizedTelemetry(userId: string): Promise<{
    transfers: TransferTelemetryRecordDTO[];
    samples: Array<TelemetrySampleInput & { anonTransferId: string; experimentId: string | null }>;
  }> {
    return {
      transfers: this.transferRecords
        .filter((t) => t.userId === userId)
        .map(({ userId: _u, ...dto }) => {
          void _u;
          return dto;
        }),
      samples: this.telemetrySamples
        .filter((s) => s.userId === userId)
        .map(({ userId: _u, ...dto }) => {
          void _u;
          return dto;
        }),
    };
  }
}
