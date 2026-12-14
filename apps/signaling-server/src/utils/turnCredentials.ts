import { createHmac } from 'node:crypto';
import type { IceConfigResponse, IceServerDTO } from '@peerlink/shared-types';

export interface IceConfigParams {
  peerId: string;
  stunUrls: string[];
  turnUrls: string[];
  turnSharedSecret?: string;
  ttlSeconds: number;
  nowMs?: number;
}

export function parseCsvUrls(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((u) => u.trim())
    .filter((u) => u.length > 0);
}

/**
 * Generates coturn REST API short-lived HMAC-SHA1 TURN credentials.
 * Never exposes the shared secret to clients.
 */
export function buildIceConfig(params: IceConfigParams): IceConfigResponse {
  const iceServers: IceServerDTO[] = [];

  if (params.stunUrls.length > 0) {
    iceServers.push({
      urls: params.stunUrls.length === 1 ? params.stunUrls[0]! : params.stunUrls,
    });
  }

  const hasTurn = params.turnUrls.length > 0 && Boolean(params.turnSharedSecret?.trim());
  if (!hasTurn) {
    return {
      iceServers,
      turnEnabled: false,
      expiresAt: null,
      ttlSeconds: null,
    };
  }

  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const expirySec = nowSec + params.ttlSeconds;
  const username = `${expirySec}:${params.peerId}`;
  const credential = createHmac('sha1', params.turnSharedSecret!)
    .update(username)
    .digest('base64');

  iceServers.push({
    urls: params.turnUrls.length === 1 ? params.turnUrls[0]! : params.turnUrls,
    username,
    credential,
  });

  return {
    iceServers,
    turnEnabled: true,
    expiresAt: new Date(expirySec * 1000).toISOString(),
    ttlSeconds: params.ttlSeconds,
  };
}
