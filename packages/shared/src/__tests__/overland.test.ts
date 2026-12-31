import { describe, expect, it } from 'vitest';
import {
  armOverlandPendingSet,
  assertSafeOverlandSetPayload,
  buildOverlandPresetSet,
  buildOverlandProfileDocument,
  buildOverlandSetupUrl,
  clearOverlandPendingSet,
  consumeOverlandPendingSet,
  createDefaultOverlandUserState,
  evaluateOverlandAutoBatterySaver,
  extractOverlandBatteryTelemetry,
  getOverlandStatusView,
  loadOverlandUserState,
  OVERLAND_PRESETS,
  saveOverlandUserState,
  type OverlandRedisLike,
} from '../index.js';

function createMemoryRedis(): OverlandRedisLike {
  const store = new Map<string, string>();
  return {
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(key, value) {
      store.set(key, value);
      return 'OK';
    },
    async del(...keys) {
      let count = 0;
      for (const k of keys) {
        if (store.delete(k)) count += 1;
      }
      return count;
    },
    async getdel(key) {
      const val = store.get(key) ?? null;
      store.delete(key);
      return val;
    },
  };
}

describe('Overland 1.4 onboarding, presets, guardrails & opt-in Auto Battery Saver (#76)', () => {
  it('builds one-tap overland://setup deep link with clean Bearer endpoint, device_id, and unique_id=yes', () => {
    const setupUrl = buildOverlandSetupUrl({
      serverUrl: 'https://track.example.com/',
      token: 'jwt_secret_token_123',
      deviceId: 'alice',
    });
    expect(setupUrl.startsWith('overland://setup?')).toBe(true);
    const parsed = new URL(setupUrl);
    expect(parsed.searchParams.get('url')).toBe('https://track.example.com/api/realtime/overland');
    expect(parsed.searchParams.get('token')).toBe('jwt_secret_token_123');
    expect(parsed.searchParams.get('device_id')).toBe('alice');
    expect(parsed.searchParams.get('unique_id')).toBe('yes');
  });

  it('builds verified .overlandprofile documents and enforces hard guardrails', () => {
    const balanced = buildOverlandProfileDocument('balanced');
    expect(balanced.name).toBe('LovedOnes Balanced');
    expect(balanced.version).toBe(1);
    expect(balanced.send_interval).toBe('5m');
    expect(balanced.send_wifi_only).toBe(false);
    expect(balanced.main.tracking_mode).toBe('significant');
    expect(balanced.main.visit_tracking).toBe(true);
    expect(balanced.main.desired_accuracy).toBe('100m');
    expect(balanced.main.batch_size).toBe(200);
    expect(balanced.trip).toEqual({
      desired_accuracy: 'best',
      activity_type: 'fitness',
      min_distance: '10m',
      batch_size: 100,
    });

    for (const id of Object.keys(OVERLAND_PRESETS) as Array<keyof typeof OVERLAND_PRESETS>) {
      expect(() => buildOverlandPresetSet(id)).not.toThrow();
    }

    // Rejects lockout configs
    expect(() =>
      assertSafeOverlandSetPayload({ ...buildOverlandPresetSet('balanced'), send_interval: 'off' }),
    ).toThrow();
    expect(() =>
      assertSafeOverlandSetPayload({ ...buildOverlandPresetSet('balanced'), send_interval: '30m' }),
    ).toThrow();
    expect(() =>
      assertSafeOverlandSetPayload({ ...buildOverlandPresetSet('balanced'), send_wifi_only: true }),
    ).toThrow();
    expect(() =>
      assertSafeOverlandSetPayload({
        ...buildOverlandPresetSet('balanced'),
        main: { ...buildOverlandPresetSet('balanced').main, tracking_mode: 'off' },
      }),
    ).toThrow();
  });

  it('handles one-shot pending set lifecycle cleanly and clears on consume or revoke', async () => {
    const redis = createMemoryRedis();
    const jti = 'jti-abc-123';
    const userId = '11111111-1111-4111-8111-111111111111';

    await armOverlandPendingSet(redis, {
      jti,
      preset: 'balanced',
      reason: 'initial_default',
      ttlSeconds: 3600,
    });

    const beforeView = await getOverlandStatusView(redis, userId, jti);
    expect(beforeView.pendingPreset).toBe('balanced');
    expect(beforeView.pendingReason).toBe('initial_default');

    // First upload consumes the one-shot set
    const first = await consumeOverlandPendingSet(redis, jti);
    expect(first?.preset).toBe('balanced');
    expect(first?.set.send_interval).toBe('5m');

    // Second upload gets null (never overwrites user changes)
    const second = await consumeOverlandPendingSet(redis, jti);
    expect(second).toBeNull();

    // Clearing on revoke removes queued admin/user preset
    await armOverlandPendingSet(redis, {
      jti,
      preset: 'battery_saver',
      reason: 'admin_push',
    });
    await clearOverlandPendingSet(redis, jti);
    expect(await consumeOverlandPendingSet(redis, jti)).toBeNull();

    // User state round-trips cleanly
    const state = createDefaultOverlandUserState();
    await saveOverlandUserState(redis, userId, { ...state, autoBatterySaver: true, savedPreset: 'high_detail' });
    const loaded = await loadOverlandUserState(redis, userId);
    expect(loaded.autoBatterySaver).toBe(true);
    expect(loaded.savedPreset).toBe('high_detail');
  });

  it('parses battery_state and enforces exact opt-in Auto Battery Saver thresholds (<=30% trigger, >30% charging OR >=50% restore)', () => {
    expect(
      extractOverlandBatteryTelemetry({
        current: {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [13.4, 52.5] },
          properties: { battery_level: 0.28, battery_state: 'unplugged' },
        },
        locations: [],
      }),
    ).toEqual({ batteryLevel: 28, batteryState: 'unplugged' });

    const baseState = createDefaultOverlandUserState();

    // Off by default: never mutates silently
    expect(
      evaluateOverlandAutoBatterySaver({
        state: { ...baseState, autoBatterySaver: false, savedPreset: 'high_detail' },
        batteryLevel: 15,
        batteryState: 'unplugged',
      }).action,
    ).toBe('none');

    // Opt-in enabled: <= 30% unplugged triggers Battery Saver
    const triggered = evaluateOverlandAutoBatterySaver({
      state: { ...baseState, autoBatterySaver: true, savedPreset: 'high_detail' },
      batteryLevel: 30,
      batteryState: 'unplugged',
    });
    expect(triggered.action).toBe('trigger_battery_saver');
    expect(triggered.preset).toBe('battery_saver');
    expect(triggered.nextBatterySaverActive).toBe(true);
    expect(triggered.set?.send_interval).toBe('10m');

    // Charging at <= 30% does NOT trigger and does NOT restore yet
    expect(
      evaluateOverlandAutoBatterySaver({
        state: { ...baseState, autoBatterySaver: true, batterySaverActive: false },
        batteryLevel: 25,
        batteryState: 'charging',
      }).action,
    ).toBe('none');
    expect(
      evaluateOverlandAutoBatterySaver({
        state: { ...baseState, autoBatterySaver: true, batterySaverActive: true, savedPreset: 'high_detail' },
        batteryLevel: 30,
        batteryState: 'charging',
      }).action,
    ).toBe('none');

    // Unplugged at 45% stays in Battery Saver until >= 50%
    expect(
      evaluateOverlandAutoBatterySaver({
        state: { ...baseState, autoBatterySaver: true, batterySaverActive: true, savedPreset: 'high_detail' },
        batteryLevel: 45,
        batteryState: 'unplugged',
      }).action,
    ).toBe('none');

    // Charging and > 30% restores saved preset
    const restoredCharging = evaluateOverlandAutoBatterySaver({
      state: { ...baseState, autoBatterySaver: true, batterySaverActive: true, savedPreset: 'high_detail' },
      batteryLevel: 31,
      batteryState: 'charging',
    });
    expect(restoredCharging.action).toBe('restore_saved_preset');
    expect(restoredCharging.preset).toBe('high_detail');
    expect(restoredCharging.nextBatterySaverActive).toBe(false);

    // >= 50% unplugged ALSO restores saved preset
    const restoredUnplugged = evaluateOverlandAutoBatterySaver({
      state: { ...baseState, autoBatterySaver: true, batterySaverActive: true, savedPreset: 'balanced' },
      batteryLevel: 50,
      batteryState: 'unplugged',
    });
    expect(restoredUnplugged.action).toBe('restore_saved_preset');
    expect(restoredUnplugged.preset).toBe('balanced');
    expect(restoredUnplugged.nextBatterySaverActive).toBe(false);
  });
});
