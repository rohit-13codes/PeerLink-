import type {
  AnomalyDetectionResponse,
  BrowserFamily,
  ConsentPurpose,
  ConsentRecordDTO,
  ContactDTO,
  DurationPredictionRequest,
  DurationPredictionResponse,
  ExperimentSessionDTO,
  HealthResponse,
  IceConfigResponse,
  IntelligenceSummaryResponse,
  InvitationDTO,
  NetworkScenarioCode,
  TransferTelemetryRecordDTO,
  TransferTelemetrySubmission,
  UserDTO,
} from '@peerlink/shared-types';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:4000';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const data = (await response.json().catch(() => ({}))) as { error?: string } & T;
  if (!response.ok) {
    throw new ApiError(response.status, data.error ?? `Request failed (${response.status})`);
  }

  return data;
}

export const api = {
  baseUrl: API_BASE_URL,
  getHealth: () => requestJson<HealthResponse>('/health', { method: 'GET' }),
  register: (payload: { email: string; password: string; displayName: string }) =>
    requestJson<{ user: UserDTO }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload: { email: string; password: string }) =>
    requestJson<{ user: UserDTO }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => requestJson<void>('/api/auth/logout', { method: 'POST' }),
  me: () => requestJson<{ user: UserDTO }>('/api/auth/me', { method: 'GET' }),
  updateProfile: (displayName: string) =>
    requestJson<{ user: UserDTO }>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify({ displayName }),
    }),
  registerPublicKey: (publicKey: string) =>
    requestJson<{ user: UserDTO }>('/api/profile/public-key', {
      method: 'PUT',
      body: JSON.stringify({ publicKey }),
    }),
  createInvitation: (targetPeerId?: string) =>
    requestJson<{ invitation: InvitationDTO }>('/api/invitations', {
      method: 'POST',
      body: JSON.stringify(targetPeerId ? { targetPeerId } : {}),
    }),
  listInvitations: () =>
    requestJson<{ invitations: InvitationDTO[] }>('/api/invitations', { method: 'GET' }),
  revokeInvitation: (id: string) =>
    requestJson<{ invitation: InvitationDTO }>(`/api/invitations/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
    }),
  claimInvitation: (token: string) =>
    requestJson<{ invitation: InvitationDTO }>('/api/invitations/claim', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  listContacts: () => requestJson<{ contacts: ContactDTO[] }>('/api/contacts', { method: 'GET' }),
  getIceConfig: () => requestJson<IceConfigResponse>('/api/ice-config', { method: 'GET' }),
  getConsents: () => requestJson<{ consents: ConsentRecordDTO[] }>('/api/privacy/consent', { method: 'GET' }),
  updateConsent: (payload: { purpose: ConsentPurpose; enabled: boolean; policyVersion?: string }) =>
    requestJson<{ consent: ConsentRecordDTO }>('/api/privacy/consent', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteAccount: () => requestJson<void>('/api/privacy/account', { method: 'DELETE' }),
  createExperiment: (payload: {
    participantCode: string;
    scenarioCode: NetworkScenarioCode;
    browserFamily: BrowserFamily;
    browserVersionMajor: number | null;
    networkLabel: string | null;
  }) =>
    requestJson<{ experiment: ExperimentSessionDTO }>('/api/telemetry/experiments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  stopExperiment: (experimentId: string) =>
    requestJson<{ experiment: ExperimentSessionDTO }>(
      `/api/telemetry/experiments/${encodeURIComponent(experimentId)}/stop`,
      { method: 'PATCH' },
    ),
  listExperiments: () =>
    requestJson<{ experiments: ExperimentSessionDTO[] }>('/api/telemetry/experiments', {
      method: 'GET',
    }),
  submitTransferTelemetry: (payload: TransferTelemetrySubmission) =>
    requestJson<{ transfer: TransferTelemetryRecordDTO }>('/api/telemetry/transfers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  exportTelemetryJson: () =>
    requestJson<{ transfers: TransferTelemetryRecordDTO[] }>('/api/telemetry/export?format=json', {
      method: 'GET',
    }),
  getIntelligenceSummary: () =>
    requestJson<IntelligenceSummaryResponse>('/api/intelligence/summary', { method: 'GET' }),
  predictDuration: (payload: DurationPredictionRequest) =>
    requestJson<DurationPredictionResponse>('/api/intelligence/predict-duration', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  detectAnomaly: (samples: Array<{ throughputBps: number | null; rttMs?: number | null; bufferedAmountBytes?: number | null }>) =>
    requestJson<AnomalyDetectionResponse>('/api/intelligence/detect-anomaly', {
      method: 'POST',
      body: JSON.stringify({ samples }),
    }),
};
