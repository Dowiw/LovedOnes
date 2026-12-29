import {
  resolveCachedVideoShareGroups,
  type AdminPushOverlandPresetInput,
  type AdminTrackerTokenItem,
  type AppVersionInfo,
  type CachedVideoShareGroupsPreference,
  type ChatMessage,
  type DevAccountsResponse,
  type FeaturePolicies,
  type GroupChatReadCursor,
  type GroupPlace,
  type GroupRole,
  type LocationBroadcast,
  type LocationPoint,
  type LocationRequestItem,
  type LocationShareLinkItem,
  type LocationVideoSnippet,
  type LogPruneResult,
  type LogRetentionSettings,
  type MapDownloadJob,
  type MapRegion,
  type MatchedUserTrail,
  type MessageAttachment,
  type OverlandStatusView,
  type PlaceTransitionEvent,
  type PrivacyMode,
  type PublicLocationShareSnapshot,
  type PublicLoginConfig,
  type QrInvitePayload,
  type RegistrationRequestItem,
  type ResourceLimitsSettings,
  type ResourcePruneResult,
  type ScheduleSystemUpdateInput,
  type SoundLibraryStatus,
  type SystemRole,
  type SystemTelemetry,
  type SystemUpdateStatus,
  type TileDownloadPolicy,
  type TileDownloadRequestItem,
  type UpdateFeaturePoliciesInput,
  type UpdateLogRetentionInput,
  type UpdateOverlandSettingsInput,
  type UpdateResourceLimitsInput,
} from '@loved-ones/shared';

export interface AuthUser {
  id: string;
  email: string;
  username: string;
  role: SystemRole;
  avatarUrl?: string | null;
  haloColor?: string | null;
  fuzzCircleColor?: string | null;
  recoveryEmail?: string | null;
  recoveryEmailVerified?: boolean;
  createdAt?: string;
}

export interface StoredSession {
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

export interface GroupMember {
  userId: string;
  username: string;
  avatarUrl?: string | null;
  haloColor?: string | null;
  fuzzCircleColor?: string | null;
  role: GroupRole;
  privacy: PrivacyMode;
  joinedAt: string;
}

export interface GroupItem {
  id: string;
  name: string;
  createdAt: string;
  myRole: GroupRole;
  myPrivacy: PrivacyMode;
  members: GroupMember[];
}

export interface InvitePreview {
  token: string;
  groupId: string;
  groupName: string;
  assignedRole: GroupRole;
  maxUses: number;
  uses: number;
  expiresAt: string;
  valid: boolean;
}

export interface CreatedInviteResponse extends QrInvitePayload {
  joinUrl: string;
  assignedRole: GroupRole;
  maxUses: number;
  expiresAt: string;
}

export interface TrackerTokenResponse {
  token: string;
  expiresInDays: number;
  expiresAt: string;
  serverUrl: string;
  owntracksUrl: string;
  overlandUrl: string;
  overlandSetupUrl: string;
  overland?: OverlandStatusView;
}

export interface TrackerTokenStatusResponse {
  active: boolean;
  ttlSeconds: number;
  enabled?: boolean;
  overland?: OverlandStatusView;
}

const SESSION_STORAGE_KEY = 'lovedones_session_v1';
export const SESSION_UPDATED_EVENT = 'lovedones:session-updated';
export const ACCOUNT_REMOVED_EVENT = 'lovedones:account-removed';
export const ACCOUNT_REMOVED_DEFAULT_MESSAGE =
  'Your account was removed from the server by an administrator.';

export function triggerAccountRemovedNotification(
  reason = ACCOUNT_REMOVED_DEFAULT_MESSAGE,
): void {
  saveSession(null);
  if (typeof window === 'undefined') return;
  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification('Account Removed', {
        body: reason,
        tag: 'lovedones-account-removed',
      });
    } catch {
      // Ignore browser notification errors
    }
  }
  window.dispatchEvent(new CustomEvent<string>(ACCOUNT_REMOVED_EVENT, { detail: reason }));
}

export function getServiceBaseUrls(): {
  authBase: string;
  realtimeBase: string;
  tilesBase: string;
} {
  const configured = process.env.NEXT_PUBLIC_GATEWAY_URL;
  if (configured && configured.trim().length > 0) {
    const clean = configured.replace(/\/$/, '');
    return { authBase: clean, realtimeBase: clean, tilesBase: clean };
  }

  const devWebPort = process.env.NEXT_PUBLIC_WEB_PORT || '3000';
  if (
    typeof window !== 'undefined' &&
    (window.location.port === '3000' || window.location.port === devWebPort)
  ) {
    const proto = window.location.protocol;
    const host = window.location.hostname;
    return {
      authBase: `${proto}//${host}:4001`,
      realtimeBase: `${proto}//${host}:4002`,
      tilesBase: `${proto}//${host}:8080`,
    };
  }

  return { authBase: '', realtimeBase: '', tilesBase: '' };
}

export function getLogsWsUrl(token: string): string {
  const { authBase } = getServiceBaseUrls();
  if (authBase.startsWith('http://') || authBase.startsWith('https://')) {
    const wsBase = authBase.replace(/^http/, 'ws');
    return `${wsBase}/api/admin/logs/stream?token=${encodeURIComponent(token)}`;
  }
  if (typeof window !== 'undefined') {
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProto}//${window.location.host}/api/admin/logs/stream?token=${encodeURIComponent(token)}`;
  }
  return `/api/admin/logs/stream?token=${encodeURIComponent(token)}`;
}

export function loadSession(): StoredSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredSession;
  } catch {
    return null;
  }
}

export function saveSession(session: StoredSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!session) {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignore quota or restricted storage errors
  }
  try {
    window.dispatchEvent(
      new CustomEvent<StoredSession | null>(SESSION_UPDATED_EVENT, { detail: session }),
    );
  } catch {
    // Ignore event dispatch errors
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / 1024 ** i;
  return `${val.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

let inFlightRefresh: Promise<StoredSession | null> | null = null;

/**
 * Exchanges the stored 7-day refreshToken for a new token pair, deduplicating
 * concurrent 401 refreshes. Clears the stored session if refresh is rejected.
 */
export async function refreshStoredSession(): Promise<StoredSession | null> {
  if (inFlightRefresh) return inFlightRefresh;
  inFlightRefresh = (async () => {
    const current = loadSession();
    if (!current?.refreshToken) {
      saveSession(null);
      return null;
    }
    const { authBase } = getServiceBaseUrls();
    try {
      const res = await fetch(`${authBase}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      });
      if (!res.ok) {
        const body = (await res.clone().json().catch(() => null)) as {
          code?: string;
          error?: string;
        } | null;
        if (body?.code === 'ACCOUNT_REMOVED') {
          triggerAccountRemovedNotification(body.error);
          return null;
        }
        if (res.status === 400 || res.status === 401) {
          saveSession(null);
        }
        return null;
      }
      const tokens = (await res.json()) as { accessToken?: string; refreshToken?: string };
      if (!tokens.accessToken || !tokens.refreshToken) {
        saveSession(null);
        return null;
      }
      const next: StoredSession = {
        ...current,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
      };
      saveSession(next);
      return next;
    } catch {
      return null;
    } finally {
      inFlightRefresh = null;
    }
  })();
  return inFlightRefresh;
}

async function parseErrorMessage(res: Response): Promise<string> {
  const text = await res.text();
  if (!text) return `HTTP ${res.status}`;
  try {
    const data = JSON.parse(text) as unknown;
    if (typeof data === 'object' && data && 'error' in data) {
      return String((data as { error: unknown }).error);
    }
  } catch {
    // plain text fallback
  }
  return `HTTP ${res.status}`;
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : {};
  if (!res.ok) {
    const errMsg =
      typeof data === 'object' && data && 'error' in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return data as T;
}

export async function requestAuthedJson<T>(
  url: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<T> {
  const sendWithToken = async (token: string): Promise<Response> => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return fetch(url, { ...init, headers });
  };

  const latestStoredToken = loadSession()?.accessToken;
  let res = await sendWithToken(latestStoredToken || accessToken);

  if (res.status === 401) {
    const body = (await res.clone().json().catch(() => null)) as {
      code?: string;
      error?: string;
    } | null;
    if (body?.code === 'ACCOUNT_REMOVED') {
      triggerAccountRemovedNotification(body.error);
      throw new Error(body.error ?? ACCOUNT_REMOVED_DEFAULT_MESSAGE);
    }
    const refreshed = await refreshStoredSession();
    if (refreshed?.accessToken) {
      res = await sendWithToken(refreshed.accessToken);
    } else {
      throw new Error('Session expired — please sign in again.');
    }
  }

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

export async function apiLogin(identifier: string, password: string): Promise<StoredSession> {
  const { authBase } = getServiceBaseUrls();
  return requestJson<StoredSession>(`${authBase}/api/auth/login`, {
    method: 'POST',
    body: JSON.stringify({ identifier: identifier.trim(), password }),
  });
}

export async function apiRegister(input: {
  email: string;
  username: string;
  password: string;
  inviteToken?: string;
}): Promise<StoredSession> {
  const { authBase } = getServiceBaseUrls();
  return requestJson<StoredSession>(`${authBase}/api/auth/register`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function apiFetchPublicConfig(): Promise<PublicLoginConfig> {
  const { authBase } = getServiceBaseUrls();
  return requestJson<PublicLoginConfig>(`${authBase}/api/auth/public-config`, {
    cache: 'no-store',
  });
}

export async function apiCreateRegistrationRequest(input: {
  email: string;
  username: string;
  password: string;
  inviteToken?: string;
}): Promise<{ request: RegistrationRequestItem }> {
  const { authBase } = getServiceBaseUrls();
  return requestJson<{ request: RegistrationRequestItem }>(
    `${authBase}/api/auth/registration-requests`,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export async function apiFetchRegistrationRequestStatus(
  requestId?: string,
): Promise<{ request: RegistrationRequestItem | null }> {
  const { authBase } = getServiceBaseUrls();
  const qs = requestId ? `?id=${encodeURIComponent(requestId)}` : '';
  return requestJson<{ request: RegistrationRequestItem | null }>(
    `${authBase}/api/auth/registration-requests/status${qs}`,
    { cache: 'no-store' },
  );
}

export async function apiFetchLoginAppearance(
  accessToken: string,
): Promise<{ loginBackgroundUrl: string | null }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ loginBackgroundUrl: string | null }>(
    `${authBase}/api/admin/login-appearance`,
    accessToken,
  );
}

export async function apiUpdateLoginAppearance(
  accessToken: string,
  loginBackgroundUrl: string | null,
): Promise<{ loginBackgroundUrl: string | null }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ loginBackgroundUrl: string | null }>(
    `${authBase}/api/admin/login-appearance`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify({ loginBackgroundUrl }),
    },
  );
}

export async function apiGetMe(accessToken: string): Promise<{ user: AuthUser }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ user: AuthUser }>(`${authBase}/api/auth/me`, accessToken);
}

export async function apiUpdateProfile(
  accessToken: string,
  input: {
    username?: string;
    email?: string;
    avatarUrl?: string | null;
    haloColor?: string | null;
    fuzzCircleColor?: string | null;
  },
): Promise<StoredSession> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<StoredSession>(`${authBase}/api/auth/me`, accessToken, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function apiChangePassword(
  accessToken: string,
  input: { currentPassword: string; newPassword: string },
): Promise<{ updated: boolean }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ updated: boolean }>(`${authBase}/api/auth/password`, accessToken, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function apiSendRecoveryCode(
  accessToken: string,
  recoveryEmail: string,
): Promise<{ sent: boolean; recoveryEmail: string; expiresInSeconds: number; user: AuthUser }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson(`${authBase}/api/auth/recovery-email/send-code`, accessToken, {
    method: 'POST',
    body: JSON.stringify({ recoveryEmail }),
  });
}

export async function apiVerifyRecoveryEmail(
  accessToken: string,
  input: { recoveryEmail: string; code: string },
): Promise<{ verified: boolean; user: AuthUser }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson(`${authBase}/api/auth/recovery-email/verify`, accessToken, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function apiClearRecoveryEmail(
  accessToken: string,
): Promise<{ cleared: boolean; user: AuthUser }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson(`${authBase}/api/auth/recovery-email`, accessToken, {
    method: 'DELETE',
  });
}

export async function apiFetchForgotPasswordStatus(): Promise<{
  emailRecoveryAvailable: boolean;
}> {
  const { authBase } = getServiceBaseUrls();
  return requestJson(`${authBase}/api/auth/forgot-password/status`);
}

export async function apiRequestPasswordReset(
  email: string,
): Promise<{ ok: boolean; message: string }> {
  const { authBase } = getServiceBaseUrls();
  return requestJson(`${authBase}/api/auth/forgot-password/request`, {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export async function apiResetPasswordWithCode(input: {
  email: string;
  code: string;
  newPassword: string;
}): Promise<{ reset: boolean }> {
  const { authBase } = getServiceBaseUrls();
  return requestJson(`${authBase}/api/auth/forgot-password/reset`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function apiFetchGroups(token: string): Promise<GroupItem[]> {
  const { authBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ groups: GroupItem[] }>(
    `${authBase}/api/auth/groups`,
    token,
  );
  return res.groups;
}

export async function apiCreateGroup(token: string, name: string): Promise<GroupItem> {
  const { authBase } = getServiceBaseUrls();
  const created = await requestAuthedJson<Omit<GroupItem, 'members'>>(
    `${authBase}/api/auth/groups`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({ name }),
    },
  );
  return { ...created, members: [] };
}

export async function apiUpdatePrivacy(
  token: string,
  groupId: string,
  privacy: PrivacyMode,
): Promise<{ groupId: string; privacy: PrivacyMode }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson(`${authBase}/api/auth/groups/${groupId}/privacy`, token, {
    method: 'PATCH',
    body: JSON.stringify({ privacy }),
  });
}

export async function apiPreviewInvite(token: string): Promise<InvitePreview> {
  const { authBase } = getServiceBaseUrls();
  return requestJson<InvitePreview>(`${authBase}/api/auth/invites/${encodeURIComponent(token)}`);
}

export async function apiJoinInvite(
  accessToken: string,
  inviteToken: string,
): Promise<{ groupId: string; groupName: string; role: GroupRole; privacy: PrivacyMode }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson(`${authBase}/api/auth/join`, accessToken, {
    method: 'POST',
    body: JSON.stringify({ inviteToken }),
  });
}

export async function apiCreateInvite(
  accessToken: string,
  input: { groupId: string; assignedRole: GroupRole; maxUses: number; expiresInHours: number },
): Promise<CreatedInviteResponse> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<CreatedInviteResponse>(`${authBase}/api/admin/invites`, accessToken, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function apiListInvites(accessToken: string): Promise<
  Array<{
    token: string;
    groupId: string;
    groupName: string;
    assignedRole: GroupRole;
    maxUses: number;
    uses: number;
    expiresAt: string;
  }>
> {
  const { authBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{
    invites: Array<{
      token: string;
      groupId: string;
      groupName: string;
      assignedRole: GroupRole;
      maxUses: number;
      uses: number;
      expiresAt: string;
    }>;
  }>(`${authBase}/api/admin/invites`, accessToken);
  return res.invites;
}

export async function apiDeleteInvite(
  accessToken: string,
  token: string,
): Promise<{ deleted: boolean; token: string }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ deleted: boolean; token: string }>(
    `${authBase}/api/admin/invites/${encodeURIComponent(token)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export async function apiFetchTelemetry(accessToken: string): Promise<SystemTelemetry> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<SystemTelemetry>(`${authBase}/api/admin/telemetry`, accessToken);
}

export async function apiFetchRegistrationRequests(
  accessToken: string,
): Promise<RegistrationRequestItem[]> {
  const { authBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ requests: RegistrationRequestItem[] }>(
    `${authBase}/api/admin/registration-requests`,
    accessToken,
  );
  return res.requests;
}

export async function apiApproveRegistrationRequest(
  accessToken: string,
  requestId: string,
): Promise<{ request: RegistrationRequestItem }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ request: RegistrationRequestItem }>(
    `${authBase}/api/admin/registration-requests/${encodeURIComponent(requestId)}/approve`,
    accessToken,
    { method: 'POST' },
  );
}

export async function apiDenyRegistrationRequest(
  accessToken: string,
  requestId: string,
): Promise<{ request: RegistrationRequestItem }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ request: RegistrationRequestItem }>(
    `${authBase}/api/admin/registration-requests/${encodeURIComponent(requestId)}/deny`,
    accessToken,
    { method: 'POST' },
  );
}

export async function apiDeleteUserAccount(
  accessToken: string,
  userId: string,
): Promise<{ ok: true; removedUserId: string }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ ok: true; removedUserId: string }>(
    `${authBase}/api/admin/users/${encodeURIComponent(userId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export async function apiFetchRecentLogs(accessToken: string): Promise<string[]> {
  const { authBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ logs: string[] }>(
    `${authBase}/api/admin/logs/recent`,
    accessToken,
  );
  return res.logs;
}

export async function apiFetchLogRetention(accessToken: string): Promise<LogRetentionSettings> {
  const { authBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ settings: LogRetentionSettings }>(
    `${authBase}/api/admin/logs/retention`,
    accessToken,
  );
  return res.settings;
}

export async function apiUpdateLogRetention(
  accessToken: string,
  patch: UpdateLogRetentionInput,
): Promise<LogPruneResult> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<LogPruneResult>(`${authBase}/api/admin/logs/retention`, accessToken, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function apiPruneLogs(accessToken: string): Promise<LogPruneResult> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<LogPruneResult>(`${authBase}/api/admin/logs/prune`, accessToken, {
    method: 'POST',
  });
}

export async function apiFetchGroupLocations(
  accessToken: string,
  groupId: string,
): Promise<LocationBroadcast[]> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ locations: LocationBroadcast[] }>(
    `${realtimeBase}/api/realtime/groups/${groupId}/locations`,
    accessToken,
  );
  return res.locations;
}

export async function apiFetchGroupMessages(
  accessToken: string,
  groupId: string,
): Promise<ChatMessage[]> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ messages: ChatMessage[] }>(
    `${realtimeBase}/api/realtime/groups/${groupId}/messages`,
    accessToken,
  );
  return res.messages;
}

export async function apiFetchGroupChatWithReceipts(
  accessToken: string,
  groupId: string,
): Promise<{ messages: ChatMessage[]; readCursors: GroupChatReadCursor[] }> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{
    messages: ChatMessage[];
    readCursors?: GroupChatReadCursor[];
  }>(`${realtimeBase}/api/realtime/groups/${groupId}/messages`, accessToken);
  return {
    messages: res.messages ?? [],
    readCursors: res.readCursors ?? [],
  };
}

export async function apiMarkGroupChatRead(
  accessToken: string,
  groupId: string,
  lastReadMessageId: string,
): Promise<GroupChatReadCursor> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ cursor: GroupChatReadCursor }>(
    `${realtimeBase}/api/realtime/groups/${groupId}/messages/read`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ lastReadMessageId }),
    },
  );
  return res.cursor;
}

export async function apiSendLocationBatch(
  accessToken: string,
  points: LocationPoint[],
): Promise<{ inserted: number }> {
  const { realtimeBase } = getServiceBaseUrls();
  return requestAuthedJson<{ inserted: number }>(
    `${realtimeBase}/api/realtime/locations`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ points }),
    },
  );
}

export async function apiGetTrackerTokenStatus(
  accessToken: string,
): Promise<TrackerTokenStatusResponse> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<TrackerTokenStatusResponse>(
    `${authBase}/api/auth/tracker-token`,
    accessToken,
  );
}

export async function apiCreateTrackerToken(
  accessToken: string,
  expiresInDays: number,
): Promise<TrackerTokenResponse> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<TrackerTokenResponse>(`${authBase}/api/auth/tracker-token`, accessToken, {
    method: 'POST',
    body: JSON.stringify({ expiresInDays }),
  });
}

export async function apiRevokeTrackerToken(
  accessToken: string,
): Promise<{ revoked: boolean }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ revoked: boolean }>(
    `${authBase}/api/auth/tracker-token`,
    accessToken,
    { method: 'DELETE' },
  );
}

export async function apiUpdateOverlandSettings(
  accessToken: string,
  payload: UpdateOverlandSettingsInput,
): Promise<{ active: boolean; ttlSeconds: number; overland: OverlandStatusView }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ active: boolean; ttlSeconds: number; overland: OverlandStatusView }>(
    `${authBase}/api/auth/tracker-token/overland-settings`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    },
  );
}

export async function apiAdminListTrackerTokens(
  accessToken: string,
): Promise<AdminTrackerTokenItem[]> {
  const { authBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ tokens: AdminTrackerTokenItem[] }>(
    `${authBase}/api/admin/tracker-tokens`,
    accessToken,
  );
  return res.tokens ?? [];
}

export async function apiAdminRevokeTrackerToken(
  accessToken: string,
  userId: string,
): Promise<{ revoked: boolean; userId: string }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ revoked: boolean; userId: string }>(
    `${authBase}/api/admin/tracker-tokens/${encodeURIComponent(userId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export async function apiAdminPushOverlandPreset(
  accessToken: string,
  userId: string,
  payload: AdminPushOverlandPresetInput,
): Promise<{ queued: boolean; userId: string; overland: OverlandStatusView }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ queued: boolean; userId: string; overland: OverlandStatusView }>(
    `${authBase}/api/admin/tracker-tokens/${encodeURIComponent(userId)}/overland-preset`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
}

export async function apiFetchLocationRequests(
  accessToken: string,
  groupId: string,
): Promise<{ requests: LocationRequestItem[]; myPrivacyOverrideUntil: string | null }> {
  const { realtimeBase } = getServiceBaseUrls();
  return requestAuthedJson<{ requests: LocationRequestItem[]; myPrivacyOverrideUntil: string | null }>(
    `${realtimeBase}/api/realtime/groups/${groupId}/location-requests`,
    accessToken,
  );
}

export async function apiCreateLocationRequest(
  accessToken: string,
  groupId: string,
  payload: { targetUserId: string; suggestedDurationMinutes?: number; message?: string },
): Promise<LocationRequestItem> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ request: LocationRequestItem }>(
    `${realtimeBase}/api/realtime/groups/${groupId}/location-requests`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  return res.request;
}

export async function apiRespondLocationRequest(
  accessToken: string,
  groupId: string,
  requestId: string,
  action: 'accept' | 'decline',
  durationMinutes?: number,
): Promise<{ request: LocationRequestItem; privacyOverrideUntil: string | null }> {
  const { realtimeBase } = getServiceBaseUrls();
  return requestAuthedJson<{ request: LocationRequestItem; privacyOverrideUntil: string | null }>(
    `${realtimeBase}/api/realtime/groups/${groupId}/location-requests/${requestId}/respond`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ action, durationMinutes }),
    },
  );
}

export async function apiFetchGroupPlaces(
  accessToken: string,
  groupId: string,
): Promise<{ places: GroupPlace[]; recentTransitions: PlaceTransitionEvent[] }> {
  const { realtimeBase } = getServiceBaseUrls();
  return requestAuthedJson<{ places: GroupPlace[]; recentTransitions: PlaceTransitionEvent[] }>(
    `${realtimeBase}/api/realtime/groups/${groupId}/places`,
    accessToken,
  );
}

export async function apiFetchAccessiblePlaces(
  accessToken: string,
  groupId?: string,
): Promise<{ places: GroupPlace[]; recentTransitions: PlaceTransitionEvent[] }> {
  const { realtimeBase } = getServiceBaseUrls();
  const qs = groupId ? `?groupId=${encodeURIComponent(groupId)}` : '';
  return requestAuthedJson<{ places: GroupPlace[]; recentTransitions: PlaceTransitionEvent[] }>(
    `${realtimeBase}/api/realtime/places${qs}`,
    accessToken,
  );
}

export async function apiCreateGroupPlace(
  accessToken: string,
  groupId: string,
  payload: { name: string; latitude: number; longitude: number; radiusMeters: number },
): Promise<GroupPlace> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ place: GroupPlace }>(
    `${realtimeBase}/api/realtime/groups/${groupId}/places`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  return res.place;
}

export async function apiCreatePlace(
  accessToken: string,
  payload: {
    name: string;
    latitude: number;
    longitude: number;
    radiusMeters: number;
    isPrivate: boolean;
    groupId?: string | null;
  },
): Promise<GroupPlace> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ place: GroupPlace }>(
    `${realtimeBase}/api/realtime/places`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  return res.place;
}

export async function apiDeleteGroupPlace(
  accessToken: string,
  groupId: string,
  placeId: string,
): Promise<void> {
  const { realtimeBase } = getServiceBaseUrls();
  await requestAuthedJson<{ ok: boolean }>(
    `${realtimeBase}/api/realtime/groups/${groupId}/places/${placeId}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export async function apiDeletePlace(
  accessToken: string,
  placeId: string,
): Promise<void> {
  const { realtimeBase } = getServiceBaseUrls();
  await requestAuthedJson<{ ok: boolean }>(
    `${realtimeBase}/api/realtime/places/${placeId}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export async function apiFetchGroupTrails(
  accessToken: string,
  groupId: string,
  options: {
    from?: string;
    to?: string;
    userId?: string;
    bbox?: string;
    limit?: number;
    zoom?: number;
  } = {},
): Promise<{
  trails: LocationBroadcast[];
  matchedTrails: MatchedUserTrail[];
  meta?: {
    truncated: boolean;
    totalCount: number;
    returnedCount: number;
    simplifiedCount?: number;
  };
}> {
  const { realtimeBase } = getServiceBaseUrls();
  const params = new URLSearchParams();
  if (options.from) params.set('from', options.from);
  if (options.to) params.set('to', options.to);
  if (options.userId) params.set('userId', options.userId);
  if (options.bbox) params.set('bbox', options.bbox);
  if (options.limit) params.set('limit', String(options.limit));
  if (typeof options.zoom === 'number' && Number.isFinite(options.zoom)) {
    params.set('zoom', String(options.zoom));
  }
  const qs = params.toString();
  const res = await requestAuthedJson<{
    trails: LocationBroadcast[];
    matchedTrails?: MatchedUserTrail[];
    meta?: {
      truncated: boolean;
      totalCount: number;
      returnedCount: number;
      simplifiedCount?: number;
    };
  }>(
    `${realtimeBase}/api/realtime/groups/${groupId}/trails${qs ? `?${qs}` : ''}`,
    accessToken,
  );
  return {
    trails: res.trails ?? [],
    matchedTrails: res.matchedTrails ?? [],
    meta: res.meta,
  };
}

export async function apiFetchMapRegions(): Promise<{
  regions: MapRegion[];
  jobs: MapDownloadJob[];
  allowMemberDownloads: boolean;
  tileDownloadPolicy?: TileDownloadPolicy;
  featurePolicies?: FeaturePolicies;
}> {
  const { authBase } = getServiceBaseUrls();
  const res = await fetch(`${authBase}/api/maps/regions`);
  if (!res.ok) {
    throw new Error(`Failed to fetch map regions (${res.status})`);
  }
  return (await res.json()) as {
    regions: MapRegion[];
    jobs: MapDownloadJob[];
    allowMemberDownloads: boolean;
    tileDownloadPolicy?: TileDownloadPolicy;
    featurePolicies?: FeaturePolicies;
  };
}

export async function apiRequestMapDownload(
  accessToken: string,
  payload: { latitude: number; longitude: number; cityName?: string; radiusKm?: number },
): Promise<{
  alreadyCovered: boolean;
  pendingApproval?: boolean;
  request?: TileDownloadRequestItem;
  region?: MapRegion;
  regions?: MapRegion[];
  job?: MapDownloadJob;
}> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{
    alreadyCovered: boolean;
    pendingApproval?: boolean;
    request?: TileDownloadRequestItem;
    region?: MapRegion;
    regions?: MapRegion[];
    job?: MapDownloadJob;
  }>(`${authBase}/api/maps/download`, accessToken, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function apiFetchFeaturePolicies(accessToken: string): Promise<{
  policies: FeaturePolicies;
  soundLibrary?: SoundLibraryStatus;
  scheduledUpdateFor: string | null;
}> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{
    policies: FeaturePolicies;
    soundLibrary?: SoundLibraryStatus;
    scheduledUpdateFor: string | null;
  }>(`${authBase}/api/auth/feature-policies`, accessToken);
}

export async function apiFetchSoundLibraryStatus(
  accessToken: string,
): Promise<SoundLibraryStatus> {
  const { authBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ status: SoundLibraryStatus }>(
    `${authBase}/api/auth/sound-library/status`,
    accessToken,
  );
  return res.status;
}

export function getSoundAssetUrl(pack: string, fileName: string): string {
  const { authBase } = getServiceBaseUrls();
  return `${authBase}/api/auth/sound-library/sounds/${encodeURIComponent(pack)}/${encodeURIComponent(fileName)}`;
}

export async function apiFetchAdminSoundLibrary(
  accessToken: string,
): Promise<SoundLibraryStatus> {
  const { authBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ status: SoundLibraryStatus }>(
    `${authBase}/api/admin/sound-library`,
    accessToken,
  );
  return res.status;
}

export async function apiDownloadAdminSoundLibrary(
  accessToken: string,
): Promise<SoundLibraryStatus> {
  const { authBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ status: SoundLibraryStatus }>(
    `${authBase}/api/admin/sound-library/download`,
    accessToken,
    {
      method: 'POST',
    },
  );
  return res.status;
}

export async function apiDeleteAdminSoundLibrary(
  accessToken: string,
): Promise<{ status: SoundLibraryStatus; policies: FeaturePolicies }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ status: SoundLibraryStatus; policies: FeaturePolicies }>(
    `${authBase}/api/admin/sound-library`,
    accessToken,
    {
      method: 'DELETE',
    },
  );
}

export async function apiFetchAdminFeaturePolicies(
  accessToken: string,
): Promise<FeaturePolicies> {
  const { authBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ policies: FeaturePolicies }>(
    `${authBase}/api/admin/feature-policies`,
    accessToken,
  );
  return res.policies;
}

export async function apiUpdateAdminFeaturePolicies(
  accessToken: string,
  input: UpdateFeaturePoliciesInput,
): Promise<FeaturePolicies> {
  const { authBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ policies: FeaturePolicies }>(
    `${authBase}/api/admin/feature-policies`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
  return res.policies;
}

export async function apiFetchMyMapDownloadRequest(accessToken: string): Promise<{
  hasRequested: boolean;
  request: TileDownloadRequestItem | null;
}> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{
    hasRequested: boolean;
    request: TileDownloadRequestItem | null;
  }>(`${authBase}/api/maps/requests/me`, accessToken);
}

export async function apiFetchAdminMapRequests(
  accessToken: string,
): Promise<TileDownloadRequestItem[]> {
  const { authBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ requests: TileDownloadRequestItem[] }>(
    `${authBase}/api/admin/maps/requests`,
    accessToken,
  );
  return res.requests;
}

export async function apiApproveAdminMapRequest(
  accessToken: string,
  requestId: string,
): Promise<{
  request: TileDownloadRequestItem;
  alreadyCovered: boolean;
  job?: MapDownloadJob;
}> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{
    request: TileDownloadRequestItem;
    alreadyCovered: boolean;
    job?: MapDownloadJob;
  }>(`${authBase}/api/admin/maps/requests/${encodeURIComponent(requestId)}/approve`, accessToken, {
    method: 'POST',
  });
}

export async function apiDenyAdminMapRequest(
  accessToken: string,
  requestId: string,
): Promise<{ request: TileDownloadRequestItem }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ request: TileDownloadRequestItem }>(
    `${authBase}/api/admin/maps/requests/${encodeURIComponent(requestId)}/deny`,
    accessToken,
    { method: 'POST' },
  );
}

export async function apiRequestWorldOverviewDownload(
  accessToken: string,
): Promise<{
  alreadyCovered: boolean;
  region?: MapRegion;
  regions?: MapRegion[];
  job?: MapDownloadJob;
}> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{
    alreadyCovered: boolean;
    region?: MapRegion;
    regions?: MapRegion[];
    job?: MapDownloadJob;
  }>(`${authBase}/api/maps/download-world-overview`, accessToken, {
    method: 'POST',
  });
}

export async function apiFetchMapJobs(accessToken: string): Promise<MapDownloadJob[]> {
  const { authBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ jobs: MapDownloadJob[] }>(
    `${authBase}/api/maps/jobs`,
    accessToken,
  );
  return res.jobs;
}

export async function apiDeleteMapRegion(accessToken: string, regionId: string): Promise<void> {
  const { authBase } = getServiceBaseUrls();
  await requestAuthedJson<{ deleted: boolean; id: string }>(
    `${authBase}/api/maps/regions/${encodeURIComponent(regionId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export async function apiFetchSystemUpdateStatus(
  accessToken: string,
  refresh = false,
): Promise<SystemUpdateStatus> {
  const { authBase } = getServiceBaseUrls();
  const qs = refresh ? '?refresh=1' : '';
  return requestAuthedJson<SystemUpdateStatus>(
    `${authBase}/api/admin/system/update${qs}`,
    accessToken,
  );
}

export async function apiTriggerSystemUpdate(
  accessToken: string,
  options: { rebuildEvenIfCurrent?: boolean } = {},
): Promise<SystemUpdateStatus> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<SystemUpdateStatus>(`${authBase}/api/admin/system/update`, accessToken, {
    method: 'POST',
    body: JSON.stringify({ rebuildEvenIfCurrent: Boolean(options.rebuildEvenIfCurrent) }),
  });
}

export async function apiDismissSystemUpdateError(
  accessToken: string,
): Promise<SystemUpdateStatus> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<SystemUpdateStatus>(
    `${authBase}/api/admin/system/update/dismiss`,
    accessToken,
    { method: 'POST' },
  );
}

export async function apiScheduleSystemUpdate(
  accessToken: string,
  input: ScheduleSystemUpdateInput,
): Promise<SystemUpdateStatus> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<SystemUpdateStatus>(
    `${authBase}/api/admin/system/update/schedule`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
  );
}

export async function apiCancelScheduledSystemUpdate(
  accessToken: string,
): Promise<SystemUpdateStatus> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<SystemUpdateStatus>(
    `${authBase}/api/admin/system/update/schedule`,
    accessToken,
    { method: 'DELETE' },
  );
}

export async function apiFetchAppVersion(
  clientVersion: string,
  platform: 'web' | 'android' | 'ios' = 'web',
): Promise<AppVersionInfo> {
  const { authBase } = getServiceBaseUrls();
  const qs = `platform=${encodeURIComponent(platform)}&version=${encodeURIComponent(clientVersion)}`;
  const res = await fetch(`${authBase}/api/auth/app-version?${qs}`);
  if (!res.ok) {
    throw new Error(`Version check failed (${res.status})`);
  }
  return (await res.json()) as AppVersionInfo;
}

export async function apiFetchVapidPublicKey(accessToken: string): Promise<string> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ publicKey: string }>(
    `${realtimeBase}/api/realtime/push/vapid-public-key`,
    accessToken,
  );
  return res.publicKey;
}

export async function apiSubscribeWebPush(
  accessToken: string,
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
): Promise<{ subscribed: boolean }> {
  const { realtimeBase } = getServiceBaseUrls();
  return requestAuthedJson<{ subscribed: boolean }>(
    `${realtimeBase}/api/realtime/push/subscribe`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(subscription),
    },
  );
}

export async function apiUnsubscribeWebPush(
  accessToken: string,
  endpoint: string,
): Promise<{ unsubscribed: boolean }> {
  const { realtimeBase } = getServiceBaseUrls();
  return requestAuthedJson<{ unsubscribed: boolean }>(
    `${realtimeBase}/api/realtime/push/subscribe`,
    accessToken,
    {
      method: 'DELETE',
      body: JSON.stringify({ endpoint }),
    },
  );
}

export async function apiTestWebPush(
  accessToken: string,
): Promise<{ sent: number; failed: number }> {
  const { realtimeBase } = getServiceBaseUrls();
  return requestAuthedJson<{ sent: number; failed: number }>(
    `${realtimeBase}/api/realtime/push/test`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({}),
    },
  );
}

export async function apiListShareLinks(accessToken: string): Promise<LocationShareLinkItem[]> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ links: LocationShareLinkItem[] }>(
    `${realtimeBase}/api/realtime/share-links`,
    accessToken,
  );
  return res.links;
}

export async function apiCreateShareLink(
  accessToken: string,
  payload: {
    groupId: string;
    durationMinutes: number;
    label?: string;
    allowGuestSharing: boolean;
  },
): Promise<LocationShareLinkItem> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ link: LocationShareLinkItem }>(
    `${realtimeBase}/api/realtime/share-links`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  return res.link;
}

export async function apiRevokeShareLink(
  accessToken: string,
  token: string,
): Promise<{ revoked: boolean }> {
  const { realtimeBase } = getServiceBaseUrls();
  return requestAuthedJson<{ revoked: boolean }>(
    `${realtimeBase}/api/realtime/share-links/${encodeURIComponent(token)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export async function apiFetchPublicShareSnapshot(
  token: string,
): Promise<PublicLocationShareSnapshot> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await fetch(
    `${realtimeBase}/api/realtime/public/share/${encodeURIComponent(token)}`,
    { cache: 'no-store' },
  );
  if (!res.ok) {
    let message = `Share link unavailable (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // ignore invalid json
    }
    throw new Error(message);
  }
  return (await res.json()) as PublicLocationShareSnapshot;
}

export async function apiSendPublicSharePing(
  token: string,
  payload: {
    displayName: string;
    latitude: number;
    longitude: number;
    accuracy?: number | null;
    guestId?: string;
    guestSecret?: string;
  },
): Promise<{ guestId: string; guestSecret: string; snapshot: PublicLocationShareSnapshot }> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await fetch(
    `${realtimeBase}/api/realtime/public/share/${encodeURIComponent(token)}/ping`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
  if (!res.ok) {
    let message = `Failed to share location (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // ignore invalid json
    }
    throw new Error(message);
  }
  return (await res.json()) as {
    guestId: string;
    guestSecret: string;
    snapshot: PublicLocationShareSnapshot;
  };
}

export async function apiStopPublicSharePing(
  token: string,
  payload: { guestId: string; guestSecret: string },
): Promise<{ stopped: boolean; snapshot: PublicLocationShareSnapshot }> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await fetch(
    `${realtimeBase}/api/realtime/public/share/${encodeURIComponent(token)}/ping`,
    {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to stop sharing (${res.status})`);
  }
  return (await res.json()) as { stopped: boolean; snapshot: PublicLocationShareSnapshot };
}

export async function apiUpdateResourceLimits(
  accessToken: string,
  input: UpdateResourceLimitsInput,
): Promise<{ settings: ResourceLimitsSettings }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ settings: ResourceLimitsSettings }>(
    `${authBase}/api/admin/resource-limits`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
}

export async function apiPruneResourceTables(
  accessToken: string,
  options: { vacuum?: boolean } = {},
): Promise<ResourcePruneResult> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<ResourcePruneResult>(
    `${authBase}/api/admin/resource-limits/prune`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ vacuum: Boolean(options.vacuum) }),
    },
  );
}

export async function apiDismissAdminNotice(
  accessToken: string,
  noticeId: string,
): Promise<{ ok: boolean; noticeId: string }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ ok: boolean; noticeId: string }>(
    `${authBase}/api/admin/notices/${encodeURIComponent(noticeId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export async function apiDismissAllAdminNotices(
  accessToken: string,
): Promise<{ ok: boolean; cleared: number }> {
  const { authBase } = getServiceBaseUrls();
  return requestAuthedJson<{ ok: boolean; cleared: number }>(
    `${authBase}/api/admin/notices`,
    accessToken,
    { method: 'DELETE' },
  );
}

// ---- Media Session, Chat Attachments (#27), & Location Video Snippets (#36, #43) ----

const VIDEO_SHARE_GROUPS_STORAGE_KEY = 'lovedones_video_share_groups_v1';
let lastMediaSessionToken: string | null = null;

async function requestAuthedFormData<T>(
  url: string,
  accessToken: string,
  formData: FormData,
): Promise<T> {
  const sendWithToken = async (token: string): Promise<Response> => {
    try {
      return await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
        credentials: 'include',
      });
    } catch (firstErr) {
      // Retry once after brief delay in case a local keep-alive socket or server restarted.
      await new Promise((resolve) => setTimeout(resolve, 350));
      try {
        return await fetch(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: formData,
          credentials: 'include',
        });
      } catch {
        const msg = firstErr instanceof Error ? firstErr.message : '';
        if (!msg || /networkerror|failed to fetch|load failed/i.test(msg)) {
          throw new Error(
            'Could not reach the server to upload your file. Check your connection and try again.',
          );
        }
        throw firstErr;
      }
    }
  };

  const latestStoredToken = loadSession()?.accessToken;
  let res = await sendWithToken(latestStoredToken || accessToken);

  if (res.status === 401) {
    const body = (await res.clone().json().catch(() => null)) as {
      code?: string;
      error?: string;
    } | null;
    if (body?.code === 'ACCOUNT_REMOVED') {
      triggerAccountRemovedNotification(body.error);
      throw new Error(body.error ?? ACCOUNT_REMOVED_DEFAULT_MESSAGE);
    }
    const refreshed = await refreshStoredSession();
    if (refreshed?.accessToken) {
      res = await sendWithToken(refreshed.accessToken);
    } else {
      throw new Error('Session expired — please sign in again.');
    }
  }

  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

export async function apiEnsureMediaSession(accessToken: string): Promise<void> {
  if (!accessToken || lastMediaSessionToken === accessToken) return;
  const { realtimeBase } = getServiceBaseUrls();
  try {
    const res = await fetch(`${realtimeBase}/api/realtime/media-session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      credentials: 'include',
    });
    if (res.ok) {
      lastMediaSessionToken = accessToken;
    }
  } catch {
    // Non-fatal; browser can retry on next navigation/token refresh
  }
}

export async function apiClearMediaSession(): Promise<void> {
  lastMediaSessionToken = null;
  const { realtimeBase } = getServiceBaseUrls();
  try {
    await fetch(`${realtimeBase}/api/realtime/media-session`, {
      method: 'DELETE',
      credentials: 'include',
    });
  } catch {
    // Ignore network errors during sign-out cleanup
  }
}

export function getChatAttachmentUrl(groupId: string, attachmentId: string): string {
  const { realtimeBase } = getServiceBaseUrls();
  return `${realtimeBase}/api/realtime/groups/${encodeURIComponent(groupId)}/attachments/${encodeURIComponent(attachmentId)}`;
}

export function getLocationVideoStreamUrl(groupId: string, snippetId: string): string {
  const { realtimeBase } = getServiceBaseUrls();
  return `${realtimeBase}/api/realtime/groups/${encodeURIComponent(groupId)}/location-videos/${encodeURIComponent(snippetId)}/stream`;
}

export function filterGroupLocationVideos<T extends Pick<LocationVideoSnippet, 'groupIds'>>(
  snippets: readonly T[],
  activeGroupId?: string | null,
): T[] {
  if (!activeGroupId) return [...snippets];
  return snippets.filter(
    (snippet) => snippet.groupIds.length === 0 || snippet.groupIds.includes(activeGroupId),
  );
}

export function resolveLocationVideoStreamGroupId(
  snippet: Pick<LocationVideoSnippet, 'groupIds'>,
  activeGroupId?: string | null,
): string | null {
  if (activeGroupId && snippet.groupIds.includes(activeGroupId)) {
    return activeGroupId;
  }
  return snippet.groupIds[0] ?? null;
}

export async function apiFetchMediaLimits(accessToken: string): Promise<{
  maxAttachmentMb: number;
  maxVideoSnippetMb: number;
  maxMediaStorageMb: number;
}> {
  const { realtimeBase } = getServiceBaseUrls();
  return requestAuthedJson<{
    maxAttachmentMb: number;
    maxVideoSnippetMb: number;
    maxMediaStorageMb: number;
  }>(`${realtimeBase}/api/realtime/media-limits`, accessToken);
}

export async function apiUploadChatAttachment(
  accessToken: string,
  groupId: string,
  file: File | Blob,
  meta?: { filename?: string; width?: number; height?: number; durationMs?: number },
): Promise<MessageAttachment> {
  const { realtimeBase } = getServiceBaseUrls();
  const fd = new FormData();
  const filename = meta?.filename || (file instanceof File ? file.name : 'attachment');
  const cleanMime = (file.type || '').split(';')[0]?.trim();
  const uploadPart =
    file instanceof File && file.type === cleanMime
      ? file
      : new File([file], filename, { type: cleanMime || 'application/octet-stream' });
  fd.append('file', uploadPart, filename);
  if (typeof meta?.width === 'number' && meta.width > 0) {
    fd.append('width', String(Math.round(meta.width)));
  }
  if (typeof meta?.height === 'number' && meta.height > 0) {
    fd.append('height', String(Math.round(meta.height)));
  }
  if (typeof meta?.durationMs === 'number' && meta.durationMs >= 0) {
    fd.append('durationMs', String(Math.round(meta.durationMs)));
  }
  const res = await requestAuthedFormData<{ attachment: MessageAttachment }>(
    `${realtimeBase}/api/realtime/groups/${encodeURIComponent(groupId)}/attachments`,
    accessToken,
    fd,
  );
  return res.attachment;
}

export async function apiSendChatMessage(
  accessToken: string,
  groupId: string,
  payload: { content: string; attachmentIds?: string[] },
): Promise<ChatMessage> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ message: ChatMessage }>(
    `${realtimeBase}/api/realtime/groups/${encodeURIComponent(groupId)}/messages`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  return res.message;
}

export async function apiUploadLocationVideoSnippet(
  accessToken: string,
  input: {
    file: File | Blob;
    filename?: string;
    latitude: number;
    longitude: number;
    placeId?: string | null;
    locationLabel?: string | null;
    caption?: string | null;
    durationMs: number;
    recordedAt?: string;
    groupIds: string[];
  },
): Promise<LocationVideoSnippet> {
  const { realtimeBase } = getServiceBaseUrls();
  const fd = new FormData();
  const filename = input.filename || (input.file instanceof File ? input.file.name : 'moment.mp4');
  fd.append('video', input.file, filename);
  fd.append('latitude', String(input.latitude));
  fd.append('longitude', String(input.longitude));
  fd.append(
    'durationMs',
    String(input.durationMs <= 0 ? 0 : Math.max(1, Math.round(input.durationMs))),
  );
  fd.append('groupIds', JSON.stringify(input.groupIds));
  if (input.placeId) fd.append('placeId', input.placeId);
  if (input.locationLabel) fd.append('locationLabel', input.locationLabel);
  if (input.caption) fd.append('caption', input.caption);
  if (input.recordedAt) fd.append('recordedAt', input.recordedAt);

  const res = await requestAuthedFormData<{ snippet: LocationVideoSnippet }>(
    `${realtimeBase}/api/realtime/location-videos`,
    accessToken,
    fd,
  );
  return res.snippet;
}

export async function apiFetchGroupLocationVideos(
  accessToken: string,
  groupId: string,
  options: { userId?: string; from?: string; to?: string } = {},
): Promise<LocationVideoSnippet[]> {
  const { realtimeBase } = getServiceBaseUrls();
  const params = new URLSearchParams();
  if (options.userId) params.set('userId', options.userId);
  if (options.from) params.set('from', options.from);
  if (options.to) params.set('to', options.to);
  const qs = params.toString();
  const res = await requestAuthedJson<{ snippets: LocationVideoSnippet[] }>(
    `${realtimeBase}/api/realtime/groups/${encodeURIComponent(groupId)}/location-videos${qs ? `?${qs}` : ''}`,
    accessToken,
  );
  return res.snippets ?? [];
}

export async function apiDeleteLocationVideoSnippet(
  accessToken: string,
  snippetId: string,
): Promise<{ ok: boolean; snippetId: string }> {
  const { realtimeBase } = getServiceBaseUrls();
  return requestAuthedJson<{ ok: boolean; snippetId: string }>(
    `${realtimeBase}/api/realtime/location-videos/${encodeURIComponent(snippetId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export function loadWebCachedVideoShareGroups(
  availableGroupIds: readonly string[],
  fallbackGroupId?: string | null,
): CachedVideoShareGroupsPreference {
  let rawCached: CachedVideoShareGroupsPreference | null = null;
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(VIDEO_SHARE_GROUPS_STORAGE_KEY);
      if (raw) {
        rawCached = JSON.parse(raw) as CachedVideoShareGroupsPreference;
      }
    } catch {
      rawCached = null;
    }
  }
  return resolveCachedVideoShareGroups(rawCached, availableGroupIds, fallbackGroupId);
}

export function saveWebCachedVideoShareGroups(pref: CachedVideoShareGroupsPreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VIDEO_SHARE_GROUPS_STORAGE_KEY, JSON.stringify(pref));
  } catch {
    // Ignore storage quota issues
  }
}

export const DEV_PREVIEW_MODE_STORAGE_KEY = 'lovedones_dev_preview_mode_v1';

export function isDevToolsEnabled(
  envVal: string | undefined = process.env.NEXT_PUBLIC_DEV_TOOLS,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): boolean {
  return nodeEnv !== 'production' && envVal === 'true';
}

export async function apiFetchDevAccounts(): Promise<DevAccountsResponse> {
  const { authBase } = getServiceBaseUrls();
  return requestJson<DevAccountsResponse>(`${authBase}/api/auth/dev/accounts`);
}

export async function apiDevImpersonate(userId: string): Promise<StoredSession> {
  const { authBase } = getServiceBaseUrls();
  return requestJson<StoredSession>(`${authBase}/api/auth/dev/impersonate`, {
    method: 'POST',
    body: JSON.stringify({ userId }),
  });
}
