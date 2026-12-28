import { z } from 'zod';
import { OverlandPayloadSchema } from './schemas.js';

export const OVERLAND_PENDING_SET_PREFIX = 'overland:pending_set:';
export const OVERLAND_STATE_USER_PREFIX = 'overland:state:user:';

export const OverlandPresetIdSchema = z.enum(['battery_saver', 'balanced', 'high_detail']);
export type OverlandPresetId = z.infer<typeof OverlandPresetIdSchema>;

export const OverlandPresetReasonSchema = z.enum([
  'initial_default',
  'user_preset',
  'admin_push',
  'auto_battery_saver',
  'auto_battery_restore',
]);
export type OverlandPresetReason = z.infer<typeof OverlandPresetReasonSchema>;

export const OverlandSendIntervalSchema = z.enum([
  '1s',
  '5s',
  '10s',
  '15s',
  '30s',
  '1m',
  '2m',
  '5m',
  '10m',
]);
export type OverlandSendInterval = z.infer<typeof OverlandSendIntervalSchema>;

export const OverlandTrackingModeSchema = z.enum(['standard', 'significant', 'both']);
export type OverlandTrackingMode = z.infer<typeof OverlandTrackingModeSchema>;

export const OverlandDesiredAccuracySchema = z.enum(['nav', 'best', '10m', '100m', '1km', '3km']);
export type OverlandDesiredAccuracy = z.infer<typeof OverlandDesiredAccuracySchema>;

export const OverlandMinDistanceSchema = z.enum(['off', '1m', '10m', '50m', '100m', '500m']);
export type OverlandMinDistance = z.infer<typeof OverlandMinDistanceSchema>;

export const OverlandMinTimeSchema = z.enum(['1s', '5s', '10s', '30s', '1m', '5m']);
export type OverlandMinTime = z.infer<typeof OverlandMinTimeSchema>;

export interface OverlandRemoteSetPayload {
  send_interval: OverlandSendInterval;
  send_wifi_only: false;
  main: {
    tracking_mode: OverlandTrackingMode;
    visit_tracking: boolean;
    desired_accuracy: OverlandDesiredAccuracy;
    min_distance: OverlandMinDistance;
    min_time: OverlandMinTime;
    batch_size: number;
    pause_automatically: boolean;
    discard_stationary: boolean;
    discard_without_gps: boolean;
  };
  trip: {
    desired_accuracy: 'best';
    activity_type: 'fitness';
    min_distance: '10m';
    batch_size: 100;
  };
}

export interface OverlandPresetDefinition {
  id: OverlandPresetId;
  label: string;
  summary: string;
  set: OverlandRemoteSetPayload;
}

const SHARED_TRIP_PROFILE: OverlandRemoteSetPayload['trip'] = {
  desired_accuracy: 'best',
  activity_type: 'fitness',
  min_distance: '10m',
  batch_size: 100,
};

export const OVERLAND_PRESETS: Record<OverlandPresetId, OverlandPresetDefinition> = {
  battery_saver: {
    id: 'battery_saver',
    label: 'Battery Saver',
    summary: 'Cell/Wi-Fi + visits (10m interval, 1km accuracy). Best for older phones or ~1 km fuzzed privacy.',
    set: {
      send_interval: '10m',
      send_wifi_only: false,
      main: {
        tracking_mode: 'significant',
        visit_tracking: true,
        desired_accuracy: '1km',
        min_distance: '100m',
        min_time: '1m',
        batch_size: 200,
        pause_automatically: true,
        discard_stationary: true,
        discard_without_gps: true,
      },
      trip: SHARED_TRIP_PROFILE,
    },
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    summary: 'All-day safe default (5m interval, 100m accuracy, significant + visits).',
    set: {
      send_interval: '5m',
      send_wifi_only: false,
      main: {
        tracking_mode: 'significant',
        visit_tracking: true,
        desired_accuracy: '100m',
        min_distance: '100m',
        min_time: '30s',
        batch_size: 200,
        pause_automatically: true,
        discard_stationary: true,
        discard_without_gps: true,
      },
      trip: SHARED_TRIP_PROFILE,
    },
  },
  high_detail: {
    id: 'high_detail',
    label: 'High Detail',
    summary: 'Frequent high-precision GPS (1m interval, 10m accuracy). Best for road trips or meetups.',
    set: {
      send_interval: '1m',
      send_wifi_only: false,
      main: {
        tracking_mode: 'both',
        visit_tracking: true,
        desired_accuracy: '10m',
        min_distance: '50m',
        min_time: '10s',
        batch_size: 200,
        pause_automatically: true,
        discard_stationary: false,
        discard_without_gps: true,
      },
      trip: SHARED_TRIP_PROFILE,
    },
  },
};

export interface OverlandPendingSetRecord {
  preset: OverlandPresetId;
  reason: OverlandPresetReason;
  queuedAt: string;
  queuedByUserId?: string;
  set: OverlandRemoteSetPayload;
}

export interface OverlandUserState {
  savedPreset: OverlandPresetId;
  autoBatterySaver: boolean;
  batterySaverActive: boolean;
  lastAppliedPreset: OverlandPresetId | null;
  lastAppliedReason: OverlandPresetReason | null;
  lastAppliedAt: string | null;
  lastBatteryLevel: number | null;
  lastBatteryState: 'charging' | 'full' | 'unplugged' | 'unknown';
  lastUploadAt: string | null;
}

export interface OverlandStatusView extends OverlandUserState {
  pendingPreset: OverlandPresetId | null;
  pendingReason: OverlandPresetReason | null;
  pendingQueuedAt: string | null;
}

export interface AdminTrackerTokenItem {
  userId: string;
  username: string;
  email: string;
  ttlSeconds: number;
  expiresAt: string;
  overland: OverlandStatusView;
}

export const UpdateOverlandSettingsSchema = z
  .object({
    preset: OverlandPresetIdSchema.optional(),
    autoBatterySaver: z.boolean().optional(),
  })
  .refine((v) => v.preset !== undefined || v.autoBatterySaver !== undefined, {
    message: 'Provide at least preset or autoBatterySaver.',
  });
export type UpdateOverlandSettingsInput = z.infer<typeof UpdateOverlandSettingsSchema>;

export const AdminPushOverlandPresetSchema = z.object({
  preset: OverlandPresetIdSchema,
  autoBatterySaver: z.boolean().optional(),
});
export type AdminPushOverlandPresetInput = z.infer<typeof AdminPushOverlandPresetSchema>;

export function createDefaultOverlandUserState(): OverlandUserState {
  return {
    savedPreset: 'balanced',
    autoBatterySaver: false,
    batterySaverActive: false,
    lastAppliedPreset: null,
    lastAppliedReason: null,
    lastAppliedAt: null,
    lastBatteryLevel: null,
    lastBatteryState: 'unknown',
    lastUploadAt: null,
  };
}

/**
 * Enforces Overland remote-config guardrails (#76):
 * - Never sends `send_interval: "off"` or values slower than `"10m"`.
 * - Never sends `tracking_mode: "off"`.
 * - Never enables `send_wifi_only: true`.
 */
export function assertSafeOverlandSetPayload(payload: unknown): OverlandRemoteSetPayload {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Overland set payload must be an object.');
  }
  const obj = payload as Record<string, unknown>;
  const intervalParsed = OverlandSendIntervalSchema.safeParse(obj.send_interval);
  if (!intervalParsed.success) {
    throw new Error(`Unsafe or unsupported Overland send_interval: ${String(obj.send_interval)}`);
  }
  if (obj.send_wifi_only !== false) {
    throw new Error('Overland set payload must keep send_wifi_only set to false.');
  }
  const main = obj.main as Record<string, unknown> | undefined;
  if (!main || typeof main !== 'object') {
    throw new Error('Overland set payload missing main configuration block.');
  }
  const modeParsed = OverlandTrackingModeSchema.safeParse(main.tracking_mode);
  if (!modeParsed.success) {
    throw new Error(`Unsafe or unsupported Overland tracking_mode: ${String(main.tracking_mode)}`);
  }
  const accParsed = OverlandDesiredAccuracySchema.safeParse(main.desired_accuracy);
  if (!accParsed.success) {
    throw new Error(`Unsupported Overland desired_accuracy: ${String(main.desired_accuracy)}`);
  }
  const distParsed = OverlandMinDistanceSchema.safeParse(main.min_distance);
  if (!distParsed.success) {
    throw new Error(`Unsupported Overland min_distance: ${String(main.min_distance)}`);
  }
  const timeParsed = OverlandMinTimeSchema.safeParse(main.min_time);
  if (!timeParsed.success) {
    throw new Error(`Unsupported Overland min_time: ${String(main.min_time)}`);
  }
  return payload as OverlandRemoteSetPayload;
}

export function buildOverlandPresetSet(preset: OverlandPresetId): OverlandRemoteSetPayload {
  const def = OVERLAND_PRESETS[preset];
  return assertSafeOverlandSetPayload({
    ...def.set,
    main: { ...def.set.main },
    trip: { ...def.set.trip },
  });
}

/**
 * Builds the one-tap `overland://setup` deep link so Overland 1.4 sends
 * `Authorization: Bearer <token>` against the clean `/api/realtime/overland`
 * URL instead of putting secrets into query-string logs.
 */
export function buildOverlandSetupUrl(params: {
  serverUrl: string;
  token: string;
  deviceId: string;
}): string {
  const cleanBase = params.serverUrl.replace(/\/+$/, '');
  const endpointUrl = `${cleanBase}/api/realtime/overland`;
  const qs = new URLSearchParams({
    url: endpointUrl,
    token: params.token,
    device_id: params.deviceId,
    unique_id: 'yes',
  });
  return `overland://setup?${qs.toString()}`;
}

export interface OverlandProfileDocument {
  name: string;
  version: 1;
  preset: OverlandPresetId;
  send_interval: OverlandSendInterval;
  send_wifi_only: false;
  main: OverlandRemoteSetPayload['main'];
  trip: OverlandRemoteSetPayload['trip'];
}

/**
 * Builds a downloadable `.overlandprofile` JSON document for Overland 1.4 import.
 */
export function buildOverlandProfileDocument(
  preset: OverlandPresetId = 'balanced',
): OverlandProfileDocument {
  const def = OVERLAND_PRESETS[preset];
  const safeSet = buildOverlandPresetSet(preset);
  return {
    name: `LovedOnes ${def.label}`,
    version: 1,
    preset,
    send_interval: safeSet.send_interval,
    send_wifi_only: safeSet.send_wifi_only,
    main: safeSet.main,
    trip: safeSet.trip,
  };
}

export interface OverlandBatteryTelemetry {
  batteryLevel: number | null;
  batteryState: 'charging' | 'full' | 'unplugged' | 'unknown';
}

function parseFiniteNum(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/**
 * Extracts the latest battery level (0..100) and charging state from an Overland
 * payload (`current` preferred, falling back to the last entry in `locations[]`).
 */
export function extractOverlandBatteryTelemetry(rawInput: unknown): OverlandBatteryTelemetry {
  const parsed = OverlandPayloadSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { batteryLevel: null, batteryState: 'unknown' };
  }
  const candidates = [
    ...(parsed.data.current ? [parsed.data.current] : []),
    ...parsed.data.locations.slice().reverse(),
  ];
  for (const feat of candidates) {
    const props =
      feat.properties && typeof feat.properties === 'object'
        ? (feat.properties as Record<string, unknown>)
        : null;
    if (!props) continue;
    const rawBatt = parseFiniteNum(props.battery_level);
    const rawState =
      typeof props.battery_state === 'string' ? props.battery_state.trim().toLowerCase() : '';
    const batteryState: OverlandBatteryTelemetry['batteryState'] =
      rawState === 'charging' || rawState === 'full' || rawState === 'unplugged'
        ? rawState
        : 'unknown';
    if (rawBatt !== null && rawBatt >= 0) {
      const scaled = rawBatt <= 1 ? rawBatt * 100 : rawBatt;
      return {
        batteryLevel: Math.min(100, Math.max(0, Math.round(scaled))),
        batteryState,
      };
    }
    if (batteryState !== 'unknown') {
      return { batteryLevel: null, batteryState };
    }
  }
  return { batteryLevel: null, batteryState: 'unknown' };
}

/**
 * Opt-in Auto Battery Saver state machine (#76):
 * - Trigger Battery Saver: `autoBatterySaver && !batterySaverActive && batteryLevel <= 30 && !isCharging`.
 * - Restore saved preset: `batterySaverActive && ((batteryLevel > 30 && isCharging) || batteryLevel >= 50)`.
 * Never silently mutates settings when `autoBatterySaver` is false.
 */
export function evaluateOverlandAutoBatterySaver(params: {
  state: OverlandUserState;
  batteryLevel: number | null;
  batteryState: OverlandBatteryTelemetry['batteryState'];
}): {
  action: 'none' | 'trigger_battery_saver' | 'restore_saved_preset';
  preset?: OverlandPresetId;
  reason?: OverlandPresetReason;
  set?: OverlandRemoteSetPayload;
  nextBatterySaverActive: boolean;
} {
  const { state, batteryLevel, batteryState } = params;
  const isCharging = batteryState === 'charging' || batteryState === 'full';

  if (
    state.batterySaverActive &&
    ((batteryLevel !== null && batteryLevel > 30 && isCharging) ||
      (batteryLevel !== null && batteryLevel >= 50))
  ) {
    const restorePreset = state.savedPreset ?? 'balanced';
    return {
      action: 'restore_saved_preset',
      preset: restorePreset,
      reason: 'auto_battery_restore',
      set: buildOverlandPresetSet(restorePreset),
      nextBatterySaverActive: false,
    };
  }

  if (
    state.autoBatterySaver &&
    !state.batterySaverActive &&
    batteryLevel !== null &&
    batteryLevel <= 30 &&
    !isCharging
  ) {
    return {
      action: 'trigger_battery_saver',
      preset: 'battery_saver',
      reason: 'auto_battery_saver',
      set: buildOverlandPresetSet('battery_saver'),
      nextBatterySaverActive: true,
    };
  }

  return {
    action: 'none',
    nextBatterySaverActive: state.batterySaverActive,
  };
}

export interface OverlandRedisLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, exMode: 'EX', seconds: number): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
  getdel?(key: string): Promise<string | null>;
}

const OVERLAND_STATE_TTL_SECONDS = 30 * 24 * 60 * 60;
const OVERLAND_PENDING_DEFAULT_TTL_SECONDS = 30 * 24 * 60 * 60;

export async function loadOverlandUserState(
  redis: OverlandRedisLike,
  userId: string,
): Promise<OverlandUserState> {
  const defaults = createDefaultOverlandUserState();
  try {
    const raw = await redis.get(`${OVERLAND_STATE_USER_PREFIX}${userId}`);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<OverlandUserState>;
    const savedPreset = OverlandPresetIdSchema.safeParse(parsed.savedPreset).success
      ? (parsed.savedPreset as OverlandPresetId)
      : defaults.savedPreset;
    const lastAppliedPreset = OverlandPresetIdSchema.safeParse(parsed.lastAppliedPreset).success
      ? (parsed.lastAppliedPreset as OverlandPresetId)
      : null;
    const lastAppliedReason = OverlandPresetReasonSchema.safeParse(parsed.lastAppliedReason).success
      ? (parsed.lastAppliedReason as OverlandPresetReason)
      : null;
    const lastBatteryState =
      parsed.lastBatteryState === 'charging' ||
      parsed.lastBatteryState === 'full' ||
      parsed.lastBatteryState === 'unplugged'
        ? parsed.lastBatteryState
        : 'unknown';
    return {
      savedPreset,
      autoBatterySaver: parsed.autoBatterySaver === true,
      batterySaverActive: parsed.batterySaverActive === true,
      lastAppliedPreset,
      lastAppliedReason,
      lastAppliedAt: typeof parsed.lastAppliedAt === 'string' ? parsed.lastAppliedAt : null,
      lastBatteryLevel:
        typeof parsed.lastBatteryLevel === 'number' && Number.isFinite(parsed.lastBatteryLevel)
          ? parsed.lastBatteryLevel
          : null,
      lastBatteryState,
      lastUploadAt: typeof parsed.lastUploadAt === 'string' ? parsed.lastUploadAt : null,
    };
  } catch {
    return defaults;
  }
}

export async function saveOverlandUserState(
  redis: OverlandRedisLike,
  userId: string,
  state: OverlandUserState,
): Promise<void> {
  await redis.set(
    `${OVERLAND_STATE_USER_PREFIX}${userId}`,
    JSON.stringify(state),
    'EX',
    OVERLAND_STATE_TTL_SECONDS,
  );
}

export async function armOverlandPendingSet(
  redis: OverlandRedisLike,
  params: {
    jti: string;
    preset: OverlandPresetId;
    reason: OverlandPresetReason;
    ttlSeconds?: number;
    queuedByUserId?: string;
    nowMs?: number;
  },
): Promise<OverlandPendingSetRecord> {
  const setPayload = buildOverlandPresetSet(params.preset);
  const record: OverlandPendingSetRecord = {
    preset: params.preset,
    reason: params.reason,
    queuedAt: new Date(params.nowMs ?? Date.now()).toISOString(),
    ...(params.queuedByUserId ? { queuedByUserId: params.queuedByUserId } : {}),
    set: setPayload,
  };
  const ttl = Math.max(60, Math.round(params.ttlSeconds ?? OVERLAND_PENDING_DEFAULT_TTL_SECONDS));
  await redis.set(`${OVERLAND_PENDING_SET_PREFIX}${params.jti}`, JSON.stringify(record), 'EX', ttl);
  return record;
}

export async function getOverlandPendingSet(
  redis: OverlandRedisLike,
  jti: string | null | undefined,
): Promise<OverlandPendingSetRecord | null> {
  if (!jti) return null;
  try {
    const raw = await redis.get(`${OVERLAND_PENDING_SET_PREFIX}${jti}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OverlandPendingSetRecord>;
    if (!OverlandPresetIdSchema.safeParse(parsed.preset).success) return null;
    if (!OverlandPresetReasonSchema.safeParse(parsed.reason).success) return null;
    const safeSet = assertSafeOverlandSetPayload(parsed.set);
    return {
      preset: parsed.preset as OverlandPresetId,
      reason: parsed.reason as OverlandPresetReason,
      queuedAt: typeof parsed.queuedAt === 'string' ? parsed.queuedAt : new Date().toISOString(),
      ...(typeof parsed.queuedByUserId === 'string'
        ? { queuedByUserId: parsed.queuedByUserId }
        : {}),
      set: safeSet,
    };
  } catch {
    return null;
  }
}

export async function consumeOverlandPendingSet(
  redis: OverlandRedisLike,
  jti: string | null | undefined,
): Promise<OverlandPendingSetRecord | null> {
  if (!jti) return null;
  const key = `${OVERLAND_PENDING_SET_PREFIX}${jti}`;
  try {
    let raw: string | null = null;
    if (typeof redis.getdel === 'function') {
      raw = await redis.getdel(key);
    } else {
      raw = await redis.get(key);
      if (raw !== null) {
        await redis.del(key);
      }
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OverlandPendingSetRecord>;
    if (!OverlandPresetIdSchema.safeParse(parsed.preset).success) return null;
    if (!OverlandPresetReasonSchema.safeParse(parsed.reason).success) return null;
    const safeSet = assertSafeOverlandSetPayload(parsed.set);
    return {
      preset: parsed.preset as OverlandPresetId,
      reason: parsed.reason as OverlandPresetReason,
      queuedAt: typeof parsed.queuedAt === 'string' ? parsed.queuedAt : new Date().toISOString(),
      ...(typeof parsed.queuedByUserId === 'string'
        ? { queuedByUserId: parsed.queuedByUserId }
        : {}),
      set: safeSet,
    };
  } catch {
    return null;
  }
}

export async function clearOverlandPendingSet(
  redis: OverlandRedisLike,
  jti: string | null | undefined,
): Promise<void> {
  if (!jti) return;
  await redis.del(`${OVERLAND_PENDING_SET_PREFIX}${jti}`).catch(() => {});
}

export async function getOverlandStatusView(
  redis: OverlandRedisLike,
  userId: string,
  activeJti: string | null | undefined,
): Promise<OverlandStatusView> {
  const [state, pending] = await Promise.all([
    loadOverlandUserState(redis, userId),
    getOverlandPendingSet(redis, activeJti),
  ]);
  return {
    ...state,
    pendingPreset: pending?.preset ?? null,
    pendingReason: pending?.reason ?? null,
    pendingQueuedAt: pending?.queuedAt ?? null,
  };
}

