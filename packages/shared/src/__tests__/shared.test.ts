import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_PALETTE_GROUPS,
  applyPrivacyFuzzing,
  averageNearbyTrailPings,
  buildExternalMapsUrls,
  buildGeodesicCircleRing,
  buildSolarTerminatorGeoJson,
  buildTrailGeoJsonFeatures,
  ChangePasswordSchema,
  compareSemver,
  computeCityFallbackBbox,
  computeSubsolarPoint,
  CreateGroupPlaceSchema,
  CreateLocationRequestSchema,
  CreateRegistrationRequestSchema,
  DEFAULT_FEATURE_POLICIES,
  DEFAULT_USER_CUSTOMIZATION,
  DEFAULT_SOUND_PREFERENCES,
  createCueCooldownTracker,
  resolveSoundSlotEffectiveSource,
  SOUND_CUSTOM_MAX_BYTES,
  SoundPreferencesSchema,
  UISFX_PACKS,
  validateCustomSoundUpload,
  detectExternalMapPlatform,
  evaluateClientVersion,
  FeaturePoliciesSchema,
  findCoveringRegions,
  formatCountdownRemaining,
  getUserCustomizationStorageKey,
  GroupSnapshotCache,
  haversineMeters,
  HeartbeatInputSchema,
  hexToRgba,
  hslToHex,
  INTERFACE_THEME_PRESETS,
  isPointCoveredByRegions,
  isRegionOperational,
  isSafeAvatarUrl,
  isSafeHexColor,
  isSafeLoginBackgroundUrl,
  isWorldOverviewRegion,
  LocationBatchSchema,
  LocationSnapshotQuerySchema,
  LoginSchema,
  type MapRegion,
  normalizeCityBbox,
  computeOverlandBatteryConfig,
  extractOverlandBatteryState,
  normalizeOverlandToPoints,
  normalizeOwnTracksToPoints,
  normalizePrivacyMode,
  ScheduleSystemUpdateSchema,
  UpdateFeaturePoliciesSchema,
  normalizeViewportBearing,
  parseBoundingBox,
  parseInviteInput,
  parseSavedMapViewport,
  parseUserCustomization,
  pickContrastForeground,
  PublicLoginConfigSchema,
  QrInvitePayloadSchema,
  resolveActivityColors,
  resolveFallbackTrailColor,
  resolveInterfaceThemeTokens,
  resolveMemberPresenceStatus,
  resolveMessageDeliveryStatus,
  resolveSegmentActivityMode,
  resolveTrailPointDetails,
  mergeChatReadCursor,
  TRAIL_ACTIVITY_META,
  RespondLocationRequestSchema,
  serializeSavedMapViewport,
  slugifyCityName,
  TrailQuerySchema,
  UpdateLoginAppearanceSchema,
  UpdateProfileSchema,
  UsernameSchema,
  withMinDelay,
  WORLD_LAND_GEOJSON,
  WORLD_OVERVIEW_MAX_ZOOM,
  WORLD_OVERVIEW_REGION_ID,
} from '../index.js';
import { createServiceLogger, LOGS_RING_KEY, pruneLogArtifacts } from '../logger.js';
import {
  createEventThrottle,
  createRateLimiter,
  createTokenService,
  extractBearerToken,
  extractIngestionToken,
  isOriginAllowed,
  resolveClientIp,
} from '../auth.js';
import {
  collectServiceNodeTelemetry,
  dismissAdminNotice,
  dismissAllAdminNotices,
  listAdminNotices,
  loadResourceLimitsSettings,
  recordAdminNotice,
  saveResourceLimitsSettings,
} from '../telemetry.js';

describe('@loved-ones/shared', () => {
  it('validates QR invite payloads', () => {
    const parsed = QrInvitePayloadSchema.parse({
      v: 1,
      serverUrl: 'https://track.example.com',
      inviteToken: 'inv_9f8a7d6c5b4a3f2e1d',
      groupName: 'Family Group',
    });
    expect(parsed.v).toBe(1);
    expect(parsed.inviteToken).toBe('inv_9f8a7d6c5b4a3f2e1d');
  });

  it('normalizes legacy and spec privacy modes', () => {
    expect(normalizePrivacyMode('ACTIVE')).toBe('EXACT');
    expect(normalizePrivacyMode('FUZZED_1KM')).toBe('FUZZED');
    expect(normalizePrivacyMode('GHOST')).toBe('GHOST');
  });

  it('applies privacy fuzzing accurately', () => {
    const exact = applyPrivacyFuzzing(37.7749, -122.4194, 'EXACT', 'u1');
    expect(exact).toEqual({
      visible: true,
      latitude: 37.7749,
      longitude: -122.4194,
      isFuzzed: false,
    });

    const fuzzed1 = applyPrivacyFuzzing(37.7749, -122.4194, 'FUZZED', 'u1', 1_700_000_000_000);
    const fuzzed2 = applyPrivacyFuzzing(37.7749, -122.4194, 'FUZZED', 'u1', 1_700_000_000_000);
    expect(fuzzed1.visible).toBe(true);
    expect(fuzzed1.isFuzzed).toBe(true);
    expect(fuzzed1.latitude).toBe(fuzzed2.latitude);
    expect(fuzzed1.longitude).toBe(fuzzed2.longitude);
    expect(Math.abs(fuzzed1.latitude - 37.7749)).toBeLessThan(0.02);

    const ghost = applyPrivacyFuzzing(37.7749, -122.4194, 'GHOST', 'u1');
    expect(ghost.visible).toBe(false);
  });

  it('validates location batches', () => {
    const batch = LocationBatchSchema.parse({
      points: [
        {
          latitude: 52.52,
          longitude: 13.405,
          batteryLevel: 88,
          recordedAt: new Date().toISOString(),
        },
      ],
    });
    expect(batch.points).toHaveLength(1);
  });

  it('writes NDJSON logs to rotating file transport', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lovedones-logs-'));
    const handle = await createServiceLogger('test-service', {
      logDir: tmpDir,
      disableRedis: true,
    });
    handle.logger.info({ testKey: 'hello-world' }, 'logger test event');
    await handle.close();

    const files = fs.readdirSync(tmpDir);
    expect(files.length).toBeGreaterThan(0);
    const contents = fs.readFileSync(path.join(tmpDir, files[0]), 'utf8');
    expect(contents).toContain('"service":"test-service"');
    expect(contents).toContain('"msg":"logger test event"');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('issues and strictly verifies access vs refresh JWTs via jose', async () => {
    const tokens = createTokenService({
      jwtSecret: 'shared-test-secret-minimum-32-chars!!',
      jwtRefreshSecret: 'shared-test-secret-minimum-32-chars!!',
    });
    const pair = await tokens.issueTokenPair({
      id: '11111111-1111-4111-8111-111111111111',
      email: 'alice@example.com',
      username: 'Alice',
      role: 'HOST_ADMIN',
    });

    const verifiedAccess = await tokens.verifyAccessToken(pair.accessToken);
    expect(verifiedAccess.type).toBe('access');
    expect(verifiedAccess.role).toBe('HOST_ADMIN');

    await expect(tokens.verifyAccessToken(pair.refreshToken)).rejects.toThrow();
    await expect(tokens.verifyRefreshToken(pair.accessToken)).rejects.toThrow();
    expect(extractBearerToken(`Bearer ${pair.accessToken}`)).toBe(pair.accessToken);
    expect(extractBearerToken('Basic abc')).toBeNull();
  });

  it('issues scoped tracker JWTs and extracts Basic/Bearer/query tokens', async () => {
    const tokens = createTokenService({
      jwtSecret: 'shared-test-secret-minimum-32-chars!!',
      jwtRefreshSecret: 'shared-test-secret-minimum-32-chars!!',
    });
    const issued = await tokens.issueTrackerToken(
      {
        id: '11111111-1111-4111-8111-111111111111',
        email: 'alice@example.com',
        username: 'Alice',
        role: 'USER',
      },
      { jti: 'jti-123', expiresInDays: 30 },
    );

    // Tracker token is rejected by verifyAccessToken and verifyRefreshToken
    await expect(tokens.verifyAccessToken(issued.token)).rejects.toThrow();
    await expect(tokens.verifyRefreshToken(issued.token)).rejects.toThrow();

    // Tracker token is accepted by verifyIngestionToken
    const verified = await tokens.verifyIngestionToken(issued.token);
    expect(verified.type).toBe('tracker');
    expect(verified.jti).toBe('jti-123');

    const basicHeader = `Basic ${Buffer.from(`alice:${issued.token}`, 'utf8').toString('base64')}`;
    expect(extractIngestionToken(basicHeader)).toBe(issued.token);
    expect(extractIngestionToken(undefined, issued.token)).toBe(issued.token);
  });

  it('normalizes OwnTracks and Overland payloads into LocationPoints', () => {
    // OwnTracks location + non-location lwt event
    const otPoints = normalizeOwnTracksToPoints([
      {
        _type: 'location',
        lat: 52.52,
        lon: 13.405,
        tst: 1_700_000_000,
        vel: 36, // 36 km/h -> 10 m/s
        batt: 82,
        alt: 44,
        acc: 12.5,
      },
      {
        _type: 'lwt',
        tst: 1_700_000_005,
      },
    ]);
    expect(otPoints).toEqual([
      {
        latitude: 52.52,
        longitude: 13.405,
        altitude: 44,
        accuracy: 12.5,
        speed: 10,
        batteryLevel: 82,
        recordedAt: new Date(1_700_000_000 * 1000).toISOString(),
      },
    ]);

    // Overland GeoJSON [lon, lat] + 0..1 float battery_level
    const overlandPoints = normalizeOverlandToPoints({
      locations: [
        {
          type: 'Feature',
          geometry: {
            type: 'Point',
            coordinates: [13.405, 52.52, 48],
          },
          properties: {
            timestamp: '2026-11-18T20:00:00Z',
            battery_level: 0.76,
            horizontal_accuracy: 18,
            speed: 4.5,
          },
        },
        {
          type: 'Feature',
          geometry: {
            type: 'Point',
            coordinates: [13.406, 52.521],
          },
          properties: {
            timestamp: '2026-11-18T20:00:05Z',
            horizontal_accuracy: -1,
          },
        },
      ],
    });
    expect(overlandPoints).toEqual([
      {
        latitude: 52.52,
        longitude: 13.405,
        altitude: 48,
        accuracy: 18,
        speed: 4.5,
        batteryLevel: 76,
        recordedAt: '2026-11-18T20:00:00.000Z',
      },
      {
        latitude: 52.521,
        longitude: 13.406,
        altitude: null,
        accuracy: null,
        speed: null,
        batteryLevel: null,
        recordedAt: '2026-11-18T20:00:05.000Z',
      },
    ]);
  });

  it('validates snapshot since queries and PostGIS bounding-box trail queries', () => {
    expect(LocationSnapshotQuerySchema.parse({ since: '2026-11-19T12:00:00.000Z' }).since).toBe(
      '2026-11-19T12:00:00.000Z',
    );
    expect(LocationSnapshotQuerySchema.safeParse({ since: 'not-a-date' }).success).toBe(false);

    expect(parseBoundingBox('13.08,52.33,13.76,52.67')).toEqual({
      minLon: 13.08,
      minLat: 52.33,
      maxLon: 13.76,
      maxLat: 52.67,
    });
    expect(parseBoundingBox('13.8,52.3,13.0,52.6')).toBeNull(); // minLon >= maxLon
    expect(parseBoundingBox('13.0,52.3,190,52.6')).toBeNull(); // out of range
    expect(parseBoundingBox('13.0,52.3,13.8')).toBeNull();

    const parsedTrail = TrailQuerySchema.parse({
      from: '2026-11-19T10:00:00Z',
      to: '2026-11-19T12:00:00Z',
      bbox: '13.08,52.33,13.76,52.67',
      limit: '250',
    });
    expect(parsedTrail.limit).toBe(250);

    expect(
      TrailQuerySchema.safeParse({
        from: '2026-11-19T14:00:00Z',
        to: '2026-11-19T12:00:00Z',
      }).success,
    ).toBe(false);
    expect(TrailQuerySchema.safeParse({ bbox: 'invalid' }).success).toBe(false);
  });

  it('validates check-in request and geofenced group place payloads', () => {
    const req = CreateLocationRequestSchema.parse({
      targetUserId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      message: 'On your way?',
    });
    expect(req.suggestedDurationMinutes).toBe(15);
    expect(req.expiresInMinutes).toBe(15);

    expect(
      RespondLocationRequestSchema.parse({ action: 'accept', durationMinutes: 30 }),
    ).toEqual({ action: 'accept', durationMinutes: 30 });
    expect(RespondLocationRequestSchema.safeParse({ action: 'ignore' }).success).toBe(false);

    const place = CreateGroupPlaceSchema.parse({
      name: 'Home',
      latitude: 52.52,
      longitude: 13.405,
    });
    expect(place.radiusMeters).toBe(150);
    expect(
      CreateGroupPlaceSchema.safeParse({
        name: 'TooSmall',
        latitude: 52.52,
        longitude: 13.405,
        radiusMeters: 5,
      }).success,
    ).toBe(false);
  });

  it('validates account profile updates, password changes, and safe avatar URL allowlists', () => {
    expect(isSafeAvatarUrl('https://cdn.example.com/avatar.png')).toBe(true);
    expect(isSafeAvatarUrl('data:image/webp;base64,UklGRh4AAABXRUJQ')).toBe(true);
    expect(isSafeAvatarUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(isSafeAvatarUrl('javascript:alert(1)')).toBe(false);

    expect(
      UpdateProfileSchema.parse({
        username: 'Alex',
        email: 'alex@example.com',
        avatarUrl: 'https://cdn.example.com/alex.jpg',
      }).username,
    ).toBe('Alex');
    expect(UpdateProfileSchema.parse({ avatarUrl: null }).avatarUrl).toBeNull();
    expect(UpdateProfileSchema.safeParse({}).success).toBe(false);
    expect(
      UpdateProfileSchema.safeParse({ avatarUrl: 'data:image/svg+xml;base64,PHN2Zz4=' }).success,
    ).toBe(false);

    expect(
      ChangePasswordSchema.safeParse({ currentPassword: 'old', newPassword: 'newpassword123' })
        .success,
    ).toBe(true);
    expect(
      ChangePasswordSchema.safeParse({ currentPassword: 'samepassword', newPassword: 'samepassword' })
        .success,
    ).toBe(false);

    expect(
      parseInviteInput(
        JSON.stringify({
          v: 1,
          serverUrl: 'https://lovedones.doiw.dev/',
          inviteToken: 'inv_abc12345',
          groupName: 'Doiwki',
        }),
      ),
    ).toEqual({
      inviteToken: 'inv_abc12345',
      serverUrl: 'https://lovedones.doiw.dev',
      groupName: 'Doiwki',
    });
    expect(parseInviteInput('https://lovedones.doiw.dev/join?token=inv_abc12345')).toEqual({
      inviteToken: 'inv_abc12345',
      serverUrl: 'https://lovedones.doiw.dev',
      groupName: undefined,
    });
    expect(parseInviteInput('inv_abc12345')).toEqual({ inviteToken: 'inv_abc12345' });
    expect(() => parseInviteInput('   ')).toThrow();
    expect(() => parseInviteInput('https://lovedones.doiw.dev/join')).toThrow();
  });

  it('evaluates regional PMTiles coverage and normalizes city bounding boxes', () => {
    const regions: MapRegion[] = [
      {
        id: 'stub-only',
        name: 'Stub',
        url: '/tiles/region.pmtiles',
        minLon: -180,
        minLat: -85,
        maxLon: 180,
        maxLat: 85,
        minZoom: 0,
        maxZoom: 0,
        sizeBytes: 264,
        isStub: true,
        isPrimary: true,
      },
      {
        id: 'berlin',
        name: 'Berlin',
        url: '/tiles/regions/berlin.pmtiles',
        minLon: 13.2,
        minLat: 52.4,
        maxLon: 13.65,
        maxLat: 52.6,
        minZoom: 0,
        maxZoom: 15,
        sizeBytes: 50_000_000,
        isStub: false,
        isPrimary: false,
      },
    ];

    expect(isPointCoveredByRegions(52.52, 13.405, regions)).toBe(true);
    expect(isPointCoveredByRegions(48.8566, 2.3522, regions)).toBe(false);
    expect(findCoveringRegions(52.52, 13.405, regions).map((r) => r.id)).toEqual(['berlin']);

    const fallback = computeCityFallbackBbox(48.8566, 2.3522, 15);
    expect(fallback[0]).toBeLessThan(2.3522);
    expect(fallback[2]).toBeGreaterThan(2.3522);
    expect(fallback[1]).toBeLessThan(48.8566);
    expect(fallback[3]).toBeGreaterThan(48.8566);

    // Oversized administrative bbox should clamp sensibly around the requested coordinate
    const clamped = normalizeCityBbox(48.8566, 2.3522, [-5, 41, 10, 52]);
    expect(clamped[2] - clamped[0]).toBeLessThanOrEqual(2.5);
    expect(clamped[3] - clamped[1]).toBeLessThanOrEqual(1.7);
    expect(slugifyCityName('München', 48.1351, 11.582)).toContain('munchen-48_14n-11_58e');

    expect(isSafeHexColor('#0EA5E9')).toBe(true);
    expect(isSafeHexColor('red')).toBe(false);
    expect(hexToRgba('#0ea5e9', 0.25)).toBe('rgba(14, 165, 233, 0.25)');
    const ring = buildGeodesicCircleRing(13.405, 52.52, 1420, 32);
    expect(ring).toHaveLength(33);
    expect(ring[0]).toEqual(ring[32]);
    expect(
      UpdateProfileSchema.parse({ haloColor: '#0EA5E9', fuzzCircleColor: '#8B5CF6' }),
    ).toEqual({
      haloColor: '#0ea5e9',
      fuzzCircleColor: '#8b5cf6',
    });
  });

  it('enforces minimum UI feedback duration on fast promises and rejections', async () => {
    const t0 = Date.now();
    const value = await withMinDelay(Promise.resolve('saved'), 45);
    expect(value).toBe('saved');
    expect(Date.now() - t0).toBeGreaterThanOrEqual(40);

    const t1 = Date.now();
    await expect(withMinDelay(Promise.reject(new Error('boom')), 45)).rejects.toThrow('boom');
    expect(Date.now() - t1).toBeGreaterThanOrEqual(40);
  });

  it('averages nearby trail pings per user while preserving trips and fuzzed isolation', () => {
    const jitterHome = [
      { lat: 52.5200, lon: 13.5100, ts: '2026-11-20T08:00:00.000Z' },
      { lat: 52.5202, lon: 13.5103, ts: '2026-11-20T08:05:00.000Z' },
      { lat: 52.5198, lon: 13.5097, ts: '2026-11-20T08:10:00.000Z' },
      { lat: 52.5203, lon: 13.5101, ts: '2026-11-20T08:15:00.000Z' },
      { lat: 52.5199, lon: 13.5104, ts: '2026-11-20T08:20:00.000Z' },
    ];
    const workStop = [
      { lat: 52.5250, lon: 13.5250, ts: '2026-11-20T09:00:00.000Z' },
      { lat: 52.5252, lon: 13.5252, ts: '2026-11-20T09:10:00.000Z' },
    ];
    const returnHome = [
      { lat: 52.5201, lon: 13.5098, ts: '2026-11-20T18:00:00.000Z' },
      { lat: 52.5201, lon: 13.5102, ts: '2026-11-20T18:05:00.000Z' },
    ];

    const allHome = [...jitterHome, ...returnHome];
    const expectedHomeLat = Number(
      (allHome.reduce((s, p) => s + p.lat, 0) / allHome.length).toFixed(6),
    );
    const expectedHomeLon = Number(
      (allHome.reduce((s, p) => s + p.lon, 0) / allHome.length).toFixed(6),
    );

    const compacted = averageNearbyTrailPings([
      // Intentionally shuffled order + second user + fuzzed point near Home
      {
        userId: 'user-a',
        username: 'KB',
        latitude: returnHome[1].lat,
        longitude: returnHome[1].lon,
        recordedAt: returnHome[1].ts,
        isFuzzed: false,
      },
      ...jitterHome.map((p) => ({
        userId: 'user-a',
        username: 'KB',
        latitude: p.lat,
        longitude: p.lon,
        recordedAt: p.ts,
        isFuzzed: false,
      })),
      ...workStop.map((p) => ({
        userId: 'user-a',
        username: 'KB',
        latitude: p.lat,
        longitude: p.lon,
        recordedAt: p.ts,
        isFuzzed: false,
      })),
      {
        userId: 'user-a',
        username: 'KB',
        latitude: returnHome[0].lat,
        longitude: returnHome[0].lon,
        recordedAt: returnHome[0].ts,
        isFuzzed: false,
      },
      // Fuzzed ping at same coordinate should NOT merge with EXACT cluster
      {
        userId: 'user-a',
        username: 'KB',
        latitude: expectedHomeLat,
        longitude: expectedHomeLon,
        recordedAt: '2026-11-20T19:00:00.000Z',
        isFuzzed: true,
      },
      // Another user's nearby ping stays separate by userId
      {
        userId: 'user-b',
        username: 'Sam',
        latitude: 52.52005,
        longitude: 13.51005,
        recordedAt: '2026-11-20T08:02:00.000Z',
        isFuzzed: false,
      },
    ]);

    expect(compacted).toHaveLength(2);
    const userA = compacted.find((u) => u.userId === 'user-a')!;
    const userB = compacted.find((u) => u.userId === 'user-b')!;

    expect(userB.stops).toHaveLength(1);
    expect(userB.pathCoordinates).toHaveLength(1);

    // Stops: merged Home (7 pings), Work (2 pings), and separated Fuzzed stop (1 ping)
    expect(userA.stops).toHaveLength(3);
    const homeStop = userA.stops[0];
    expect(homeStop.pingCount).toBe(allHome.length);
    expect(homeStop.latitude).toBeCloseTo(expectedHomeLat, 6);
    expect(homeStop.longitude).toBeCloseTo(expectedHomeLon, 6);
    expect(homeStop.firstRecordedAt).toBe('2026-11-20T08:00:00.000Z');
    expect(homeStop.lastRecordedAt).toBe('2026-11-20T18:05:00.000Z');
    expect(homeStop.isFuzzed).toBe(false);

    const workAvgStop = userA.stops[1];
    expect(workAvgStop.pingCount).toBe(2);
    expect(workAvgStop.latitude).toBeCloseTo(52.5251, 6);
    expect(workAvgStop.longitude).toBeCloseTo(13.5251, 6);

    expect(userA.stops[2].isFuzzed).toBe(true);
    expect(userA.stops[2].pingCount).toBe(1);

    // Path preserves Home -> Work -> Home -> Fuzzed without intra-cluster zig-zags
    expect(userA.pathCoordinates).toEqual([
      [homeStop.longitude, homeStop.latitude],
      [workAvgStop.longitude, workAvgStop.latitude],
      [homeStop.longitude, homeStop.latitude],
      [userA.stops[2].longitude, userA.stops[2].latitude],
    ]);

    // Continuous walk with 110m steps should NOT chain into one giant cluster
    const walkPings = Array.from({ length: 10 }, (_, idx) => ({
      userId: 'walker',
      username: 'Walker',
      latitude: 52.5 + idx * 0.001, // ~111m per step
      longitude: 13.4,
      recordedAt: new Date(Date.UTC(2026, 10, 20, 10, idx, 0)).toISOString(),
    }));
    const [walkTrail] = averageNearbyTrailPings(walkPings);
    expect(walkTrail.stops).toHaveLength(10);
    expect(haversineMeters(52.5, 13.4, 52.501, 13.4)).toBeGreaterThan(100);
  });

  it('compares semantic versions and detects outdated APK/IPA installs', () => {
    expect(compareSemver('0.1.0', '0.2.0')).toBe(-1);
    expect(compareSemver('v0.1.9', '0.1.10')).toBe(-1);
    expect(compareSemver('0.2.0-rc.1', '0.2.0')).toBe(-1);
    expect(compareSemver('0.2.0', '0.2.0')).toBe(0);
    expect(compareSemver('0.3.0', '0.2.5')).toBe(1);

    const outdated = evaluateClientVersion({
      clientVersion: '0.1.0',
      platform: 'android',
      serverVersion: '0.2.0',
      latestMobileVersion: '0.2.0',
      minSupportedVersion: '0.1.5',
      downloadUrl: 'https://github.com/Dowiw/LovedOnes/releases/latest',
    });
    expect(outdated.updateAvailable).toBe(true);
    expect(outdated.updateRequired).toBe(true);

    const softOutdated = evaluateClientVersion({
      clientVersion: '0.1.5',
      platform: 'ios',
      serverVersion: '0.2.0',
      latestMobileVersion: '0.2.0',
      minSupportedVersion: '0.1.5',
    });
    expect(softOutdated.updateAvailable).toBe(true);
    expect(softOutdated.updateRequired).toBe(false);

    const current = evaluateClientVersion({
      clientVersion: '0.2.0',
      platform: 'android',
      serverVersion: '0.2.0',
      latestMobileVersion: '0.2.0',
      minSupportedVersion: '0.1.5',
    });
    expect(current.updateAvailable).toBe(false);
    expect(current.updateRequired).toBe(false);
  });

  it('prunes rotated log files by retention age and file count while preserving non-log files', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lovedones-prune-'));
    try {
      const nowMs = Date.UTC(2026, 10, 21, 9, 0, 0);
      const tenDaysAgo = new Date(nowMs - 10 * 24 * 60 * 60 * 1000);
      const twoDaysAgo = new Date(nowMs - 2 * 24 * 60 * 60 * 1000);
      const oneHourAgo = new Date(nowMs - 60 * 60 * 1000);

      const oldFile = path.join(tmpDir, 'auth-admin-service.log.1');
      const midFile = path.join(tmpDir, 'auth-admin-service.log.2');
      const freshFile = path.join(tmpDir, 'auth-admin-service.log.3');
      const keepGitkeep = path.join(tmpDir, '.gitkeep');
      const keepState = path.join(tmpDir, 'system-update.json');

      fs.writeFileSync(oldFile, 'old-log-entry\n', 'utf8');
      fs.writeFileSync(midFile, 'mid-log-entry\n', 'utf8');
      fs.writeFileSync(freshFile, 'fresh-log-entry\n', 'utf8');
      fs.writeFileSync(keepGitkeep, '', 'utf8');
      fs.writeFileSync(keepState, '{}', 'utf8');

      fs.utimesSync(oldFile, tenDaysAgo, tenDaysAgo);
      fs.utimesSync(midFile, twoDaysAgo, twoDaysAgo);
      fs.utimesSync(freshFile, oneHourAgo, oneHourAgo);
      fs.utimesSync(keepGitkeep, tenDaysAgo, tenDaysAgo);
      fs.utimesSync(keepState, tenDaysAgo, tenDaysAgo);

      // Retain 7 days, max 2 files -> oldFile (10d) deleted; midFile (2d) + freshFile (1h) kept
      const res = await pruneLogArtifacts({
        logDir: tmpDir,
        settings: {
          retentionDays: 7,
          maxFilesPerService: 2,
          maxRecentEntries: 500,
          maxStorageMb: 500,
          autoPruneDiskLogs: true,
        },
        nowMs,
      });

      expect(res.deletedFiles).toBe(1);
      expect(res.freedBytes).toBeGreaterThan(0);
      expect(fs.existsSync(oldFile)).toBe(false);
      expect(fs.existsSync(midFile)).toBe(true);
      expect(fs.existsSync(freshFile)).toBe(true);
      expect(fs.existsSync(keepGitkeep)).toBe(true);
      expect(fs.existsSync(keepState)).toBe(true);

      // Dropping maxFilesPerService to 1 removes midFile while preserving freshFile
      const resCount = await pruneLogArtifacts({
        logDir: tmpDir,
        settings: {
          retentionDays: 7,
          maxFilesPerService: 1,
          maxRecentEntries: 500,
          maxStorageMb: 500,
          autoPruneDiskLogs: true,
        },
        nowMs,
      });
      expect(resCount.deletedFiles).toBe(1);
      expect(fs.existsSync(midFile)).toBe(false);
      expect(fs.existsSync(freshFile)).toBe(true);
      expect(LOGS_RING_KEY).toBe('logs:ring');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates registration request payloads and formats 24h countdown timers', () => {
    const parsed = CreateRegistrationRequestSchema.parse({
      username: 'Jordan',
      email: 'jordan@example.com',
      password: 'Password123!',
      haloColor: '#0EA5E9',
      avatarUrl: 'https://cdn.example.com/j.png',
    });
    expect(parsed.haloColor).toBe('#0ea5e9');
    expect(
      CreateRegistrationRequestSchema.safeParse({
        username: 'Jordan',
        email: 'jordan@example.com',
        password: 'short',
      }).success,
    ).toBe(false);

    const now = Date.UTC(2026, 10, 21, 12, 0, 0);
    expect(
      formatCountdownRemaining(new Date(now + (23 * 3600 + 5 * 60 + 9) * 1000).toISOString(), now),
    ).toBe('23h 05m 09s');
    expect(formatCountdownRemaining(new Date(now + 125 * 1000).toISOString(), now)).toBe('2m 05s');
    expect(formatCountdownRemaining(new Date(now - 1000).toISOString(), now)).toBe('Expired');
  });

  it('builds default Maps deep links and fallbacks across Android, iOS, macOS, Windows, and Linux', () => {
    expect(detectExternalMapPlatform({ platformOs: 'android' })).toBe('android');
    expect(
      detectExternalMapPlatform({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0',
      }),
    ).toBe('windows');
    expect(
      detectExternalMapPlatform({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15',
      }),
    ).toBe('macos');

    const androidUrls = buildExternalMapsUrls({
      latitude: 52.520008,
      longitude: 13.404954,
      label: 'Alice (Home)',
      platformOs: 'android',
      isNativeApp: true,
    });
    expect(androidUrls.primaryUrl).toBe('geo:52.520008,13.404954?q=52.520008,13.404954(Alice%20Home)');
    expect(androidUrls.fallbackUrl).toBe('https://www.google.com/maps/search/?api=1&query=52.520008,13.404954');

    const iosNative = buildExternalMapsUrls({
      latitude: 52.52,
      longitude: 13.405,
      label: 'Bob',
      platformOs: 'ios',
      isNativeApp: true,
    });
    expect(iosNative.primaryUrl).toBe('maps://?ll=52.52,13.405&q=Bob');
    expect(iosNative.fallbackUrl).toBe('https://maps.apple.com/?ll=52.52,13.405&q=Bob');

    const windowsWeb = buildExternalMapsUrls({
      latitude: 52.52,
      longitude: 13.405,
      label: 'Home',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    });
    expect(windowsWeb.primaryUrl).toBe('bingmaps:?cp=52.52~13.405&lvl=16&sp=point.52.52_13.405_Home');
    expect(windowsWeb.fallbackUrl).toBe('https://www.google.com/maps/search/?api=1&query=52.52,13.405');
  });

  it('resolves proxy client IPs, production CORS origins, and rate limits', async () => {
    // By default (non-Cloudflare), CF-Connecting-IP is ignored to prevent header spoofing
    expect(
      resolveClientIp(
        {
          'cf-connecting-ip': '198.51.100.42',
          'x-forwarded-for': '172.18.0.5, 10.0.0.1',
        },
        '::ffff:127.0.0.1',
      ),
    ).toBe('172.18.0.5');
    // When TRUST_CLOUDFLARE_HEADERS is enabled, CF-Connecting-IP takes precedence
    expect(
      resolveClientIp(
        {
          'cf-connecting-ip': '198.51.100.42',
          'x-forwarded-for': '172.18.0.5, 10.0.0.1',
        },
        '::ffff:127.0.0.1',
        { trustCloudflareHeaders: true },
      ),
    ).toBe('198.51.100.42');
    expect(
      resolveClientIp({ 'x-forwarded-for': '::ffff:203.0.113.9, 10.0.0.2' }, '127.0.0.1'),
    ).toBe('203.0.113.9');

    expect(
      isOriginAllowed('https://lovedones.example.com', 'api.internal', {
        nodeEnv: 'production',
        publicServerUrl: 'https://lovedones.example.com',
      }),
    ).toBe(true);
    expect(
      isOriginAllowed('http://192.168.1.50:8080', '192.168.1.50:8080', {
        nodeEnv: 'production',
        publicServerUrl: 'https://lovedones.example.com',
      }),
    ).toBe(true);
    expect(
      isOriginAllowed('https://evil.example.net', 'lovedones.example.com', {
        nodeEnv: 'production',
        publicServerUrl: 'https://lovedones.example.com',
      }),
    ).toBe(false);

    const limiter = createRateLimiter({ prefix: 'test', max: 2, windowMs: 60_000 });
    const statuses: number[] = [];
    const headers: Record<string, string> = {};
    for (let i = 0; i < 3; i += 1) {
      let statusCode = 200;
      await limiter(
        { headers: { 'cf-connecting-ip': '198.51.100.77' }, ip: '127.0.0.1' } as never,
        {
          header(k: string, v: string) {
            headers[k] = v;
            return this;
          },
          code(c: number) {
            statusCode = c;
            return this;
          },
          send() {
            return Promise.resolve();
          },
        } as never,
      );
      statuses.push(statusCode);
    }
    expect(statuses).toEqual([200, 200, 429]);
    expect(headers['X-RateLimit-Limit']).toBe('2');
    expect(headers['Retry-After']).toBeTruthy();
  });

  it('throttles per-socket events within a window and resets after expiry or clearKey', () => {
    let fakeNow = 10_000;
    const throttle = createEventThrottle({
      max: 2,
      windowMs: 5_000,
      now: () => fakeNow,
    });

    expect(throttle.consume('sock-1').allowed).toBe(true);
    expect(throttle.consume('sock-1').allowed).toBe(true);
    const blocked = throttle.consume('sock-1');
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBeGreaterThanOrEqual(1000);

    // Independent socket key is unaffected
    expect(throttle.consume('sock-2').allowed).toBe(true);

    // Advancing past window resets budget
    fakeNow += 5_001;
    expect(throttle.consume('sock-1').allowed).toBe(true);

    // clearKey removes state cleanly
    throttle.clearKey('sock-1');
    expect(throttle.consume('sock-1').remaining).toBe(1);

    const disabledThrottle = createEventThrottle({ max: 1, windowMs: 1000, disabled: true });
    expect(disabledThrottle.consume('sock-1').allowed).toBe(true);
    expect(disabledThrottle.consume('sock-1').allowed).toBe(true);
  });

  it('splits trail visits on time/distance/privacy breaks and builds road vs raw GeoJSON features', async () => {
    const {
      averageNearbyTrailPings,
      splitVisitsIntoTrips,
      buildTrailGeoJsonFeatures,
    } = await import('../index.js');

    const compacted = averageNearbyTrailPings([
      {
        userId: 'u1',
        username: 'Alice',
        latitude: 52.52,
        longitude: 13.4,
        recordedAt: '2026-11-20T08:00:00.000Z',
        speed: 1.4,
      },
      {
        userId: 'u1',
        username: 'Alice',
        latitude: 52.523,
        longitude: 13.405,
        recordedAt: '2026-11-20T08:08:00.000Z',
        speed: 1.5,
      },
      {
        userId: 'u1',
        username: 'Alice',
        latitude: 52.526,
        longitude: 13.41,
        recordedAt: '2026-11-20T09:15:00.000Z', // > 30 min gap -> trip break
        speed: 12,
      },
    ]);

    expect(compacted).toHaveLength(1);
    const trips = splitVisitsIntoTrips(compacted[0].visits ?? []);
    expect(trips).toHaveLength(2);
    expect(trips[0]).toHaveLength(2);
    expect(trips[1]).toHaveLength(1);

    const matched = [
      {
        userId: 'u1',
        username: 'Alice',
        stops: compacted[0].stops,
        hasRoadMatches: true,
        segments: [
          {
            kind: 'road' as const,
            coordinates: [
              [13.4, 52.52],
              [13.405, 52.52],
              [13.405, 52.523],
            ] as [number, number][],
            roadKind: 'minor_road',
          },
        ],
      },
    ];

    const roadMode = buildTrailGeoJsonFeatures({
      trails: [],
      matchedTrails: matched,
      mode: 'roads',
    });
    expect(roadMode.hasRoadMatches).toBe(true);
    expect(roadMode.stopsCount).toBe(3);
    expect(roadMode.features.filter((f) => f.properties.kind === 'road')).toHaveLength(1);

    const rawMode = buildTrailGeoJsonFeatures({
      trails: [
        {
          userId: 'u1',
          username: 'Alice',
          latitude: 52.52,
          longitude: 13.4,
          recordedAt: '2026-11-20T08:00:00.000Z',
        },
        {
          userId: 'u1',
          username: 'Alice',
          latitude: 52.523,
          longitude: 13.405,
          recordedAt: '2026-11-20T08:08:00.000Z',
        },
      ],
      matchedTrails: matched,
      mode: 'raw',
    });
    expect(rawMode.hasRoadMatches).toBe(false);
    expect(rawMode.features.filter((f) => f.properties.kind === 'direct')).toHaveLength(1);
  });

  it('resolves idle-at-place, stationary, offline, paused, and FUZZED member presence states', () => {
    const parsedHb = HeartbeatInputSchema.parse({ trackingState: 'idle', batteryLevel: 16 });
    expect(parsedHb.trackingState).toBe('idle');
    expect(parsedHb.batteryLevel).toBe(16);

    const nowMs = Date.parse('2026-11-22T15:43:00.000Z');
    const recorded37mAgo = '2026-11-22T15:06:00.000Z';
    const heartbeat2mAgo = '2026-11-22T15:41:00.000Z';
    const heartbeat20mAgo = '2026-11-22T15:23:00.000Z';

    // 1. Recent movement (< 3 min)
    const moving = resolveMemberPresenceStatus({
      recordedAt: '2026-11-22T15:42:30.000Z',
      lastHeartbeatAt: '2026-11-22T15:42:30.000Z',
      trackingState: 'active',
      insidePlaceName: 'Dowi Home',
      nowMs,
    });
    expect(moving.kind).toBe('moving');
    expect(moving.isOnline).toBe(true);

    // 2. Stationary inside Place + fresh heartbeat -> Idle at Place
    const idleAtHome = resolveMemberPresenceStatus({
      recordedAt: recorded37mAgo,
      lastHeartbeatAt: heartbeat2mAgo,
      trackingState: 'idle',
      insidePlaceName: 'Dowi Home',
      nowMs,
    });
    expect(idleAtHome.kind).toBe('idle_at_place');
    expect(idleAtHome.isOnline).toBe(true);
    expect(idleAtHome.detailText).toContain('Idle at Dowi Home');
    expect(idleAtHome.detailText).toContain('online 2m ago');

    // 3. Stationary outside Place + fresh heartbeat -> Stationary
    const stationaryOutside = resolveMemberPresenceStatus({
      recordedAt: recorded37mAgo,
      lastHeartbeatAt: heartbeat2mAgo,
      trackingState: 'idle',
      insidePlaceName: null,
      nowMs,
    });
    expect(stationaryOutside.kind).toBe('stationary');
    expect(stationaryOutside.isOnline).toBe(true);
    expect(stationaryOutside.detailText).toContain('Stationary');

    // 4. FUZZED privacy never reveals exact Place name even if passed
    const fuzzedIdle = resolveMemberPresenceStatus({
      recordedAt: recorded37mAgo,
      lastHeartbeatAt: heartbeat2mAgo,
      trackingState: 'idle',
      isFuzzed: true,
      insidePlaceName: 'Secret Home',
      nowMs,
    });
    expect(fuzzedIdle.kind).toBe('stationary');
    expect(fuzzedIdle.detailText).toContain('Stationary (~1 km)');
    expect(fuzzedIdle.detailText).not.toContain('Secret Home');

    // 5. Expired heartbeat (> 15 min) -> No signal
    const offline = resolveMemberPresenceStatus({
      recordedAt: recorded37mAgo,
      lastHeartbeatAt: heartbeat20mAgo,
      trackingState: 'idle',
      insidePlaceName: 'Dowi Home',
      nowMs,
    });
    expect(offline.kind).toBe('offline');
    expect(offline.isOnline).toBe(false);
    expect(offline.detailText).toContain('No signal');

    // 6. Explicit paused / permission_denied / gps_off states
    expect(
      resolveMemberPresenceStatus({
        recordedAt: recorded37mAgo,
        lastHeartbeatAt: heartbeat2mAgo,
        trackingState: 'paused',
        nowMs,
      }).kind,
    ).toBe('paused');
    expect(
      resolveMemberPresenceStatus({
        recordedAt: recorded37mAgo,
        lastHeartbeatAt: heartbeat2mAgo,
        trackingState: 'permission_denied',
        nowMs,
      }).kind,
    ).toBe('permission_denied');
    expect(
      resolveMemberPresenceStatus({
        recordedAt: recorded37mAgo,
        lastHeartbeatAt: heartbeat2mAgo,
        trackingState: 'gps_off',
        nowMs,
      }).kind,
    ).toBe('gps_off');
  });

  it('persists, coalesces, and dismisses admin quota notices and resource limits', async () => {
    const kv = new Map<string, string>();
    const fakeRedis = {
      async get(key: string) {
        return kv.get(key) ?? null;
      },
      async set(key: string, val: string) {
        kv.set(key, val);
        return 'OK';
      },
      async del(key: string) {
        return kv.delete(key) ? 1 : 0;
      },
    } as never;

    const defaults = await loadResourceLimitsSettings(fakeRedis);
    expect(defaults.autoTrimOnQuota).toBe(true);
    expect(defaults.maxDatabaseMb).toBe(0);
    expect(defaults.maxAttachmentMb).toBe(25);
    expect(defaults.maxVideoSnippetMb).toBe(35);
    expect(defaults.maxMediaStorageMb).toBe(0);

    const saved = await saveResourceLimitsSettings(fakeRedis, {
      maxDatabaseMb: 512,
      perUserMaxPoints: 5000,
      maxMapStorageMb: 1024,
      maxAttachmentMb: 10,
      maxVideoSnippetMb: 60,
      maxMediaStorageMb: 2048,
    });
    expect(saved.maxDatabaseMb).toBe(512);
    expect(saved.perUserMaxPoints).toBe(5000);
    expect(saved.maxMapStorageMb).toBe(1024);
    expect(saved.maxAttachmentMb).toBe(10);
    expect(saved.maxVideoSnippetMb).toBe(60);
    expect(saved.maxMediaStorageMb).toBe(2048);

    const userId = '11111111-1111-4111-8111-111111111111';
    const first = await recordAdminNotice(fakeRedis, {
      kind: 'quota_trim',
      userId,
      username: 'Alice',
      deletedPoints: 40,
      rangeStart: '2026-11-01T10:00:00.000Z',
      rangeEnd: '2026-11-02T12:00:00.000Z',
      scope: 'user_points',
    });
    // Coalesces consecutive trims for the same user & scope
    const coalesced = await recordAdminNotice(fakeRedis, {
      kind: 'quota_trim',
      userId,
      username: 'Alice',
      deletedPoints: 15,
      rangeStart: '2026-11-02T12:01:00.000Z',
      rangeEnd: '2026-11-03T08:30:00.000Z',
      scope: 'user_points',
    });
    expect(coalesced.id).toBe(first.id);
    expect(coalesced.deletedPoints).toBe(55);
    expect(coalesced.rangeStart).toBe('2026-11-01T10:00:00.000Z');
    expect(coalesced.rangeEnd).toBe('2026-11-03T08:30:00.000Z');
    expect(coalesced.message).toContain('55 location point(s) for Alice');

    const listed = await listAdminNotices(fakeRedis);
    expect(listed).toHaveLength(1);

    expect(await dismissAdminNotice(fakeRedis, first.id)).toBe(true);
    expect(await listAdminNotices(fakeRedis)).toHaveLength(0);

    await recordAdminNotice(fakeRedis, {
      kind: 'system',
      title: 'Test notice',
      message: 'Cleared test',
    });
    expect(await dismissAllAdminNotices(fakeRedis)).toBe(1);
    expect(await listAdminNotices(fakeRedis)).toHaveLength(0);

    const nodeSnap = await collectServiceNodeTelemetry({
      service: 'test-service',
      mounts: [{ mountLabel: 'logs', path: os.tmpdir() }],
    });
    expect(nodeSnap.snapshot.service).toBe('test-service');
    expect(nodeSnap.snapshot.rssBytes).toBeGreaterThan(0);
    expect(nodeSnap.snapshot.disks.length).toBeGreaterThanOrEqual(1);
  });

  it('preserves per-visit stay durations, distinguishes dwells from waypoints, and matches saved places safely', async () => {
    const {
      averageNearbyTrailPings,
      buildTrailGeoJsonFeatures,
      formatStayDuration,
      resolveTrailPointDetails,
    } = await import('../index.js');

    expect(formatStayDuration(0)).toBe('Passing through');
    expect(formatStayDuration(45_000)).toBe('< 1m');
    expect(formatStayDuration(12 * 60_000)).toBe('12m');
    expect(formatStayDuration(85 * 60_000)).toBe('1h 25m');

    const [trail] = averageNearbyTrailPings([
      // Morning home dwell: 08:00 -> 08:45 (45m)
      {
        userId: 'u1',
        username: 'Alice',
        latitude: 52.52,
        longitude: 13.4,
        recordedAt: '2026-11-22T08:00:00.000Z',
        accuracy: 10,
      },
      {
        userId: 'u1',
        username: 'Alice',
        latitude: 52.52005,
        longitude: 13.40005,
        recordedAt: '2026-11-22T08:45:00.000Z',
        accuracy: 12,
      },
      // Moving waypoint along corridor (single ping, not a dwell)
      {
        userId: 'u1',
        username: 'Alice',
        latitude: 52.523,
        longitude: 13.405,
        recordedAt: '2026-11-22T08:52:00.000Z',
        speed: 11,
        accuracy: 15,
      },
      // Evening return home dwell: 18:00 -> 18:20 (20m)
      {
        userId: 'u1',
        username: 'Alice',
        latitude: 52.52002,
        longitude: 13.40002,
        recordedAt: '2026-11-22T18:00:00.000Z',
        accuracy: 10,
      },
      {
        userId: 'u1',
        username: 'Alice',
        latitude: 52.52001,
        longitude: 13.40001,
        recordedAt: '2026-11-22T18:20:00.000Z',
        accuracy: 10,
      },
    ]);

    expect(trail.visits).toHaveLength(3);
    expect(trail.visits?.[0]?.isDwell).toBe(true);
    expect(trail.visits?.[0]?.dwellDurationMs).toBe(45 * 60_000);
    expect(trail.visits?.[1]?.isDwell).toBe(false);
    expect(trail.visits?.[1]?.dwellDurationMs).toBe(0);
    expect(trail.visits?.[2]?.isDwell).toBe(true);
    expect(trail.visits?.[2]?.dwellDurationMs).toBe(20 * 60_000);

    const geo = buildTrailGeoJsonFeatures({
      trails: [],
      matchedTrails: [
        {
          userId: 'u1',
          username: 'Alice',
          stops: trail.stops,
          visits: trail.visits,
          segments: [],
          hasRoadMatches: false,
        },
      ],
      mode: 'roads',
      places: [
        {
          name: 'Home',
          latitude: 52.52,
          longitude: 13.4,
          radiusMeters: 150,
          isPrivate: true,
        },
      ],
    });
    const ptFeatures = geo.features.filter(
      (f) => f.geometry.type === 'Point' && f.properties.kind === 'stop',
    );
    expect(ptFeatures).toHaveLength(3);
    expect(ptFeatures[0]?.properties.stayDurationMs).toBe(45 * 60_000);
    expect(ptFeatures[0]?.properties.durationLabel).toBe('45m');
    expect(ptFeatures[0]?.properties.matchedPlaceName).toBe('Home');
    expect(ptFeatures[0]?.properties.matchedPlaceIsPrivate).toBe(true);
    expect(ptFeatures[2]?.properties.stayDurationMs).toBe(20 * 60_000);
    expect(ptFeatures[2]?.properties.durationLabel).toBe('20m');

    // Fast-path O(1) lookup uses pre-computed properties without re-scanning places
    const fastDetails = resolveTrailPointDetails({
      latitude: 52.52002,
      longitude: 13.40002,
      username: 'Alice',
      firstRecordedAt: ptFeatures[0]?.properties.firstRecordedAt,
      lastRecordedAt: ptFeatures[0]?.properties.lastRecordedAt,
      stayDurationMs: ptFeatures[0]?.properties.stayDurationMs,
      durationLabel: ptFeatures[0]?.properties.durationLabel,
      isDwell: ptFeatures[0]?.properties.isDwell,
      matchedPlaceName: ptFeatures[0]?.properties.matchedPlaceName,
      matchedPlaceIsPrivate: ptFeatures[0]?.properties.matchedPlaceIsPrivate,
    });
    expect(fastDetails.matchedPlaceName).toBe('Home');
    expect(fastDetails.matchedPlaceIsPrivate).toBe(true);
    expect(fastDetails.durationLabel).toBe('45m');

    const details = resolveTrailPointDetails({
      latitude: 52.52002,
      longitude: 13.40002,
      username: 'Alice',
      firstRecordedAt: ptFeatures[0]?.properties.firstRecordedAt,
      lastRecordedAt: ptFeatures[0]?.properties.lastRecordedAt,
      stayDurationMs: ptFeatures[0]?.properties.stayDurationMs,
      isDwell: ptFeatures[0]?.properties.isDwell,
      places: [
        {
          name: 'Home',
          latitude: 52.52,
          longitude: 13.4,
          radiusMeters: 150,
          isPrivate: true,
        },
      ],
    });
    expect(details.matchedPlaceName).toBe('Home');
    expect(details.matchedPlaceIsPrivate).toBe(true);
    expect(details.durationLabel).toBe('45m');

    // FUZZED points must never leak a saved Place name
    const fuzzedDetails = resolveTrailPointDetails({
      latitude: 52.52002,
      longitude: 13.40002,
      isFuzzed: true,
      places: [{ name: 'Home', latitude: 52.52, longitude: 13.4, radiusMeters: 150 }],
    });
    expect(fuzzedDetails.matchedPlaceName).toBeNull();

    // Inverse-variance (1 / accuracy^2) weighting keeps a stationary stop pinned to crisp 8m GPS fixes
    // (<1.2m drift) even when two 75m indoor Wi-Fi drift fixes pull 60m away inside the cluster radius.
    const [weightedTrail] = averageNearbyTrailPings([
      {
        userId: 'u-weight',
        username: 'Weighted',
        latitude: 52.516,
        longitude: 13.36,
        accuracy: 8,
        recordedAt: '2026-11-22T12:00:00.000Z',
      },
      {
        userId: 'u-weight',
        username: 'Weighted',
        latitude: 52.516,
        longitude: 13.36,
        accuracy: 8,
        recordedAt: '2026-11-22T12:05:00.000Z',
      },
      {
        // 60m north indoor Wi-Fi drift with 75m accuracy (still within 85m cluster radius)
        userId: 'u-weight',
        username: 'Weighted',
        latitude: 52.51654,
        longitude: 13.36,
        accuracy: 75,
        recordedAt: '2026-11-22T12:10:00.000Z',
      },
    ]);
    expect(weightedTrail.stops).toHaveLength(1);
    const driftFromTrueMeters = haversineMeters(
      52.516,
      13.36,
      weightedTrail.stops[0]!.latitude,
      weightedTrail.stops[0]!.longitude,
    );
    // Unweighted mean would drift 20.0m north; inverse-variance drifts <0.4m!
    expect(driftFromTrueMeters).toBeLessThan(1.0);

    // Chronological node-to-node chevrons show outbound travel direction (~90° East)
    // and mark overlapping return-pass chevrons (~270° West) with isReturnPass + right-hand offset.
    const roundTripGeo = buildTrailGeoJsonFeatures({
      trails: [],
      matchedTrails: [
        {
          userId: 'rt-user',
          username: 'RoundTrip',
          stops: [
            {
              userId: 'rt-user',
              username: 'RoundTrip',
              latitude: 52.52,
              longitude: 13.4,
              pingCount: 1,
              firstRecordedAt: '2026-11-23T09:00:00.000Z',
              lastRecordedAt: '2026-11-23T09:00:00.000Z',
              isFuzzed: false,
            },
            {
              userId: 'rt-user',
              username: 'RoundTrip',
              latitude: 52.52,
              longitude: 13.404,
              pingCount: 1,
              firstRecordedAt: '2026-11-23T09:05:00.000Z',
              lastRecordedAt: '2026-11-23T09:10:00.000Z',
              isFuzzed: false,
            },
          ],
          hasRoadMatches: true,
          segments: [
            {
              // Outbound ~270m east then return ~270m west along the exact same street
              kind: 'road',
              coordinates: [
                [13.4, 52.52],
                [13.404, 52.52],
                [13.4, 52.52],
              ],
            },
          ],
        },
      ],
      mode: 'roads',
    });
    const chevrons = roundTripGeo.features.filter((f) => f.properties.kind === 'chevron');
    expect(chevrons.length).toBeGreaterThanOrEqual(4);
    const eastChevrons = chevrons.filter(
      (c) => Math.abs((c.properties.bearingDeg ?? 0) - 90) < 5,
    );
    const westChevrons = chevrons.filter(
      (c) => Math.abs((c.properties.bearingDeg ?? 0) - 270) < 5,
    );
    expect(eastChevrons.length).toBeGreaterThanOrEqual(2);
    expect(westChevrons.length).toBeGreaterThanOrEqual(2);
    // Outbound progress precedes return progress chronologically, and return arrows stay centered without colliding
    expect(eastChevrons[0]!.properties.progress!).toBeLessThan(westChevrons[0]!.properties.progress!);
    expect(westChevrons.some((c) => c.properties.isReturnPass === true)).toBe(true);
    for (const w of westChevrons) {
      for (const e of eastChevrons) {
        const dist = haversineMeters(
          w.geometry.coordinates[1] as number,
          w.geometry.coordinates[0] as number,
          e.geometry.coordinates[1] as number,
          e.geometry.coordinates[0] as number,
        );
        expect(dist).toBeGreaterThanOrEqual(30);
      }
    }
  });

  it('validates login background URLs safely and rejects SVG or non-HTTP schemes', () => {
    const validPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';
    expect(isSafeLoginBackgroundUrl(validPng)).toBe(true);
    expect(isSafeLoginBackgroundUrl('https://cdn.example.com/backdrop.webp')).toBe(true);
    expect(isSafeLoginBackgroundUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBe(false);
    expect(isSafeLoginBackgroundUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeLoginBackgroundUrl('')).toBe(false);

    expect(
      UpdateLoginAppearanceSchema.safeParse({ loginBackgroundUrl: validPng }).success,
    ).toBe(true);
    expect(UpdateLoginAppearanceSchema.safeParse({ loginBackgroundUrl: null }).success).toBe(true);
    expect(
      UpdateLoginAppearanceSchema.safeParse({
        loginBackgroundUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      }).success,
    ).toBe(false);

    expect(
      PublicLoginConfigSchema.parse({
        bootstrapRequired: false,
        requireAdminApproval: true,
        loginBackgroundUrl: null,
      }),
    ).toEqual({
      bootstrapRequired: false,
      requireAdminApproval: true,
      loginBackgroundUrl: null,
    });
  });

  it('validates usernames without @ and supports login by identifier or legacy email payload', () => {
    expect(UsernameSchema.parse('  Alex_99  ')).toBe('Alex_99');
    expect(UsernameSchema.safeParse('a').success).toBe(false);
    expect(UsernameSchema.safeParse('alex@example.com').success).toBe(false);

    expect(LoginSchema.parse({ identifier: '  Alex_99 ', password: 'secret' })).toEqual({
      identifier: 'Alex_99',
      password: 'secret',
    });
    expect(LoginSchema.parse({ email: 'alex@example.com', password: 'secret' })).toEqual({
      identifier: 'alex@example.com',
      password: 'secret',
    });
    expect(LoginSchema.safeParse({ password: 'secret' }).success).toBe(false);
  });

  it('parses and serializes persisted map viewports safely', () => {
    expect(normalizeViewportBearing(370)).toBe(10);
    expect(normalizeViewportBearing(-190)).toBe(170);

    const raw = serializeSavedMapViewport({
      center: [13.4050123, 52.5200456],
      zoom: 14.25,
      bearing: -22.5,
      focusedUserId: 'user-42',
      activeGroupId: 'group-7',
      updatedAt: '2026-11-24T10:00:00.000Z',
    });
    expect(raw).toBeTypeOf('string');
    const parsed = parseSavedMapViewport(raw);
    expect(parsed).toEqual({
      center: [13.405012, 52.520046],
      zoom: 14.25,
      bearing: -22.5,
      focusedUserId: 'user-42',
      activeGroupId: 'group-7',
      updatedAt: '2026-11-24T10:00:00.000Z',
    });

    expect(parseSavedMapViewport('not json')).toBeNull();
    expect(parseSavedMapViewport({ center: [200, 52], zoom: 12 })).toBeNull();
    expect(parseSavedMapViewport({ center: [13, 52], zoom: 35 })).toBeNull();
  });

  it('computes accurate subsolar points, solar terminator twilight bands, and world land geometry', () => {
    const juneSolstice = computeSubsolarPoint(new Date('2026-06-21T12:00:00Z'));
    expect(juneSolstice.latitude).toBeGreaterThan(22.5);
    expect(juneSolstice.latitude).toBeLessThan(24.0);
    expect(Math.abs(juneSolstice.longitude)).toBeLessThan(5);

    const decSolstice = computeSubsolarPoint(new Date('2026-12-21T12:00:00Z'));
    expect(decSolstice.latitude).toBeLessThan(-22.5);
    expect(decSolstice.latitude).toBeGreaterThan(-24.0);

    const equinox = computeSubsolarPoint(new Date('2026-03-20T12:00:00Z'));
    expect(Math.abs(equinox.latitude)).toBeLessThan(1.5);

    const terminator = buildSolarTerminatorGeoJson(new Date('2026-06-21T18:00:00Z'));
    const bands = terminator.features.map((f) => f.properties.band);
    expect(bands).toEqual(['night', 'astronomical', 'nautical', 'civil', 'horizon']);

    const nightPoly = terminator.features[0];
    expect(nightPoly.geometry.type).toBe('Polygon');
    if (nightPoly.geometry.type === 'Polygon') {
      const ring = nightPoly.geometry.coordinates[0];
      expect(ring.length).toBeGreaterThan(60);
      expect(ring[0]).toEqual(ring[ring.length - 1]);
      for (const [lon, lat] of ring) {
        expect(lon).toBeGreaterThanOrEqual(-180);
        expect(lon).toBeLessThanOrEqual(180);
        expect(lat).toBeGreaterThanOrEqual(-89.999);
        expect(lat).toBeLessThanOrEqual(89.999);
      }
      expect(ring.some(([, lat]) => Math.abs(lat) > 89.9)).toBe(true);
    }

    expect(WORLD_LAND_GEOJSON.type).toBe('FeatureCollection');
    expect(WORLD_LAND_GEOJSON.features.length).toBeGreaterThan(100);

    const worldOverviewRegion: MapRegion = {
      id: WORLD_OVERVIEW_REGION_ID,
      name: 'World Overview (z0–z5)',
      url: '/tiles/world-overview.pmtiles',
      minLon: -180,
      minLat: -85.0511,
      maxLon: 180,
      maxLat: 85.0511,
      minZoom: 0,
      maxZoom: WORLD_OVERVIEW_MAX_ZOOM,
      sizeBytes: 25_000_000,
      isStub: false,
      isPrimary: false,
    };
    expect(isWorldOverviewRegion(worldOverviewRegion)).toBe(true);
    expect(isRegionOperational(worldOverviewRegion)).toBe(false);
    expect(isPointCoveredByRegions(35.6762, 139.6503, [worldOverviewRegion])).toBe(false);
  });

  it('parses OwnTracks and Overland motion activity + course headings with kinematic & privacy guards', () => {
    const ownTracksPoints = normalizeOwnTracksToPoints([
      {
        _type: 'location',
        lat: 52.52,
        lon: 13.405,
        tst: 1_732_000_000,
        vel: 18, // 5.0 m/s
        cog: 360,
        m: 2,
        motionactivities: ['stationary', 'cycling'],
      },
      {
        // Android OwnTracks often omits motionactivities and cog
        _type: 'location',
        lat: 52.521,
        lon: 13.406,
        tst: 1_732_000_060,
        vel: 4.5,
      },
    ]);
    expect(ownTracksPoints).toHaveLength(2);
    expect(ownTracksPoints[0].activity).toBe('cycling');
    expect(ownTracksPoints[0].heading).toBe(0);
    expect(ownTracksPoints[0].speed).toBe(5);
    expect(ownTracksPoints[1].activity).toBeUndefined();
    expect(ownTracksPoints[1].heading).toBeUndefined();

    const overlandPoints = normalizeOverlandToPoints({
      locations: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [13.405, 52.52] },
          properties: {
            timestamp: '2026-11-24T12:00:00.000Z',
            speed: 14,
            course: 270,
            motion: ['driving'],
            battery_level: 0.72,
          },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [13.41, 52.525] },
          properties: {
            timestamp: '2026-11-24T12:01:00.000Z',
            motion: ['stationary', 'running'],
            course: 360,
          },
        },
      ],
    });
    expect(overlandPoints).toHaveLength(2);
    expect(overlandPoints[0].activity).toBe('automotive');
    expect(overlandPoints[0].heading).toBe(270);
    expect(overlandPoints[1].activity).toBe('running');
    expect(overlandPoints[1].heading).toBe(0);

    // Overland iOS v1.4 compatibility: completed trip records, null/LineString geometries,
    // top-level `current` live location, `trip_mode` fallback, ms timestamps, and loose numbers
    const overlandV14 = normalizeOverlandToPoints({
      locations: [
        {
          type: 'Feature',
          geometry: null,
          properties: {
            type: 'trip',
            mode: 'car',
            icon: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
            sf_symbol: 'car.fill',
            steps: 0,
            timestamp: '2026-12-28T10:00:00.000Z',
          },
        },
        {
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: [[13.4, 52.5], [13.41, 52.51]] },
          properties: { timestamp: '2026-12-28T10:01:00.000Z' },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [13.405, 52.52] },
          properties: {
            type: 'trip',
            mode: 'walk',
            duration: 900,
            timestamp: '2026-12-28T10:02:00.000Z',
          },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [13.42, 52.53] },
          properties: {
            timestamp: 1798452000000,
            motion: [],
            trip_mode: 'bike',
            battery_level: '0.55',
            horizontal_accuracy: '8.5',
            altitude: 42,
          },
        },
      ],
      current: {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [13.43, 52.54] },
        properties: {
          timestamp: '2026-12-28T10:15:00.000Z',
          trip_mode: 'walk',
          motion: ['unknown'],
          battery_level: 0.54,
        },
      },
      trip: {
        mode: 'walk',
        start: '2026-12-28T10:00:00.000Z',
      },
    });
    expect(overlandV14).toHaveLength(2);
    expect(overlandV14[0]).toMatchObject({
      latitude: 52.53,
      longitude: 13.42,
      activity: 'cycling',
      batteryLevel: 55,
      accuracy: 8.5,
      altitude: 42,
      recordedAt: new Date(1798452000000).toISOString(),
    });
    expect(overlandV14[1]).toMatchObject({
      latitude: 52.54,
      longitude: 13.43,
      activity: 'walking',
      batteryLevel: 54,
      recordedAt: '2026-12-28T10:15:00.000Z',
    });

    // Overland v1.4 server-response battery guard (hysteresis, safe keys, no lockouts)
    expect(
      extractOverlandBatteryState({
        current: {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [13.4, 52.5] },
          properties: { battery_level: 0.12, battery_state: 'unplugged' },
        },
        locations: [],
      }),
    ).toEqual({ batteryLevel: 12, batteryState: 'unplugged' });

    // Healthy battery on first connect emits no config override
    expect(
      computeOverlandBatteryConfig({
        batteryLevel: 80,
        batteryState: 'unplugged',
        previousTier: 'normal',
      }),
    ).toEqual({ nextTier: 'normal' });

    // Dropping below 25% transitions to low-battery config
    const toLow = computeOverlandBatteryConfig({
      batteryLevel: 22,
      batteryState: 'unplugged',
      previousTier: 'normal',
    });
    expect(toLow.nextTier).toBe('low');
    expect(toLow.set).toEqual({
      send_interval: '5m',
      main: { desired_accuracy: '100m', tracking_mode: 'standard', pause_automatically: true },
    });

    // Hysteresis keeps low until >= 30%
    expect(
      computeOverlandBatteryConfig({
        batteryLevel: 27,
        batteryState: 'unplugged',
        previousTier: 'low',
      }),
    ).toEqual({ nextTier: 'low' });

    // Dropping below 15% switches to significant location changes (never "off")
    const toCritical = computeOverlandBatteryConfig({
      batteryLevel: 10,
      batteryState: 'unplugged',
      previousTier: 'low',
    });
    expect(toCritical.nextTier).toBe('critical');
    expect(toCritical.set).toEqual({
      send_interval: '10m',
      main: { desired_accuracy: '1km', tracking_mode: 'significant', pause_automatically: true },
    });

    // Plugging in recovers back to standard normal tracking
    const toCharging = computeOverlandBatteryConfig({
      batteryLevel: 12,
      batteryState: 'charging',
      previousTier: 'critical',
    });
    expect(toCharging.nextTier).toBe('normal');
    expect(toCharging.set).toEqual({
      send_interval: '1m',
      main: { desired_accuracy: '10m', tracking_mode: 'standard', pause_automatically: true },
    });

    expect(
      resolveSegmentActivityMode({ activity: 'automotive', maxSpeedMps: 15, roadKind: 'highway' }),
    ).toBe('driving');
    expect(
      resolveSegmentActivityMode({ activity: 'walking', maxSpeedMps: 6, roadKind: 'rail' }),
    ).toBe('transit');
    expect(
      resolveSegmentActivityMode({ activity: null, maxSpeedMps: 5.1, roadKind: 'minor_road', isMovingLeg: true }),
    ).toBe('cycling');
    expect(
      resolveSegmentActivityMode({ activity: null, maxSpeedMps: 1.4, isMovingLeg: true }),
    ).toBe('walking');
    expect(
      resolveSegmentActivityMode({ activity: 'cycling', maxSpeedMps: 5.5, isFuzzed: true }),
    ).toBeUndefined();

    expect(Object.keys(TRAIL_ACTIVITY_META)).toEqual([
      'stationary',
      'walking',
      'running',
      'cycling',
      'transit',
      'driving',
    ]);

    const rawGeo = buildTrailGeoJsonFeatures({
      trails: [
        {
          userId: 'u1',
          username: 'Alice',
          latitude: 52.52,
          longitude: 13.405,
          recordedAt: '2026-11-24T12:00:00.000Z',
          speed: 3.1,
          activity: 'running',
          privacyMode: 'EXACT',
          isFuzzed: false,
          groupId: 'g1',
        },
      ],
      matchedTrails: [
        {
          userId: 'u1',
          username: 'Alice',
          stops: [
            {
              userId: 'u1',
              username: 'Alice',
              latitude: 52.52,
              longitude: 13.405,
              pingCount: 1,
              firstRecordedAt: '2026-11-24T12:00:00.000Z',
              lastRecordedAt: '2026-11-24T12:00:00.000Z',
              isFuzzed: false,
            },
          ],
          visits: [
            {
              stopIndex: 0,
              latitude: 52.52,
              longitude: 13.405,
              firstRecordedAt: '2026-11-24T12:00:00.000Z',
              lastRecordedAt: '2026-11-24T12:00:00.000Z',
              isFuzzed: false,
              maxSpeedMps: 3.1,
              activity: 'running',
              activityMode: 'running',
            },
          ],
          segments: [
            {
              kind: 'road',
              coordinates: [
                [13.405, 52.52],
                [13.408, 52.522],
              ],
              roadKind: 'path',
              activityMode: 'running',
            },
          ],
          hasRoadMatches: true,
        },
      ],
    });
    const lineFeat = rawGeo.features.find((f) => f.geometry.type === 'LineString');
    expect(lineFeat?.properties.activityMode).toBe('running');
    const stopFeat = rawGeo.features.find((f) => f.properties.kind === 'stop');
    expect(stopFeat?.properties.activityMode).toBe('running');
    expect(
      resolveTrailPointDetails({
        latitude: 52.52,
        longitude: 13.405,
        isFuzzed: true,
        activityMode: 'running',
      }).activityMode,
    ).toBeUndefined();
  });

  it('splits trips on 5-min dwells, simplifies collinear nodes, and summarizes/sorts trips safely', async () => {
    const {
      averageNearbyTrailPings,
      splitVisitsIntoTrips,
      simplifyTrailPings,
      zoomToSimplifyToleranceMeters,
      buildTrailTrips,
      sortTrailTrips,
    } = await import('../index.js');

    expect(zoomToSimplifyToleranceMeters(15)).toBe(0);
    expect(zoomToSimplifyToleranceMeters(12)).toBeGreaterThan(0);
    expect(zoomToSimplifyToleranceMeters(null, 30 * 86_400_000)).toBeGreaterThan(0);

    // Collinear moving points collapse while keeping endpoints, bend, and stationary anchor
    const linearRun = [
      { userId: 'u1', username: 'Alice', latitude: 52.5, longitude: 13.4, recordedAt: '2026-11-20T08:00:00.000Z', speed: 10 },
      { userId: 'u1', username: 'Alice', latitude: 52.502, longitude: 13.4, recordedAt: '2026-11-20T08:01:00.000Z', speed: 10 },
      { userId: 'u1', username: 'Alice', latitude: 52.504, longitude: 13.4, recordedAt: '2026-11-20T08:02:00.000Z', speed: 10 },
      { userId: 'u1', username: 'Alice', latitude: 52.506, longitude: 13.404, recordedAt: '2026-11-20T08:03:00.000Z', speed: 10 }, // sharp corner
      { userId: 'u1', username: 'Alice', latitude: 52.506, longitude: 13.408, recordedAt: '2026-11-20T08:04:00.000Z', speed: 10 },
    ];
    const simplified = simplifyTrailPings(linearRun, 20);
    expect(simplified.length).toBeLessThan(linearRun.length);
    expect(simplified[0].recordedAt).toBe('2026-11-20T08:00:00.000Z');
    expect(simplified.some((p) => p.recordedAt === '2026-11-20T08:03:00.000Z')).toBe(true);
    expect(simplified[simplified.length - 1].recordedAt).toBe('2026-11-20T08:04:00.000Z');

    // Dwell >= 5m splits Trip 1 (Home -> Park) and Trip 2 (Park -> Store) reusing Park
    const multiTripPings = [
      { userId: 'u1', username: 'Alice', latitude: 52.52, longitude: 13.4, recordedAt: '2026-11-20T08:00:00.000Z', isFuzzed: false },
      { userId: 'u1', username: 'Alice', latitude: 52.524, longitude: 13.406, recordedAt: '2026-11-20T08:10:00.000Z', isFuzzed: false },
      { userId: 'u1', username: 'Alice', latitude: 52.524, longitude: 13.406, recordedAt: '2026-11-20T08:22:00.000Z', isFuzzed: false }, // 12m dwell at Park
      { userId: 'u1', username: 'Alice', latitude: 52.528, longitude: 13.412, recordedAt: '2026-11-20T08:30:00.000Z', isFuzzed: false },
      // Second user Bob who is FUZZED near a real Place (Place name must never leak)
      { userId: 'u2', username: 'Bob', latitude: 52.52, longitude: 13.4, recordedAt: '2026-11-20T07:00:00.000Z', isFuzzed: true },
      { userId: 'u2', username: 'Bob', latitude: 52.53, longitude: 13.42, recordedAt: '2026-11-20T07:15:00.000Z', isFuzzed: true },
    ];
    const compactedAlice = averageNearbyTrailPings(multiTripPings.filter((p) => p.userId === 'u1'))[0];
    const split = splitVisitsIntoTrips(compactedAlice.visits ?? []);
    expect(split).toHaveLength(2);
    expect(split[0][split[0].length - 1].stopIndex).toBe(split[1][0].stopIndex);

    const trips = buildTrailTrips({
      trails: multiTripPings,
      mode: 'raw',
      places: [
        { name: 'Home', latitude: 52.52, longitude: 13.4, radiusMeters: 150 },
        { name: 'Central Park', latitude: 52.524, longitude: 13.406, radiusMeters: 150 },
      ],
    });
    expect(trips).toHaveLength(3);
    const aliceTrip1 = trips.find((t) => t.userId === 'u1' && t.originLabel === 'Home')!;
    expect(aliceTrip1.destinationLabel).toBe('Central Park');
    const bobTrip = trips.find((t) => t.userId === 'u2')!;
    expect(bobTrip.isApproximateDistance).toBe(true);
    expect(bobTrip.originLabel).toBe('Approximate area');
    expect(bobTrip.originLabel).not.toBe('Home');

    expect(sortTrailTrips(trips, 'oldest')[0].userId).toBe('u2');
    expect(sortTrailTrips(trips, 'member')[0].username).toBe('Alice');
    expect(sortTrailTrips(trips, 'distance_desc')[0].distanceMeters).toBeGreaterThanOrEqual(
      sortTrailTrips(trips, 'distance_desc')[1].distanceMeters,
    );
  });

  it('builds synchronized Timelapse timelines with shared idle compression, road sync, and FUZZED wander', async () => {
    const {
      buildTimelapseTimeline,
      virtualToRealMs,
      realToVirtualMs,
      sampleTimelapseFrame,
    } = await import('../index.js');

    const t0 = '2026-11-20T08:00:00.000Z';
    const t1 = '2026-11-20T08:10:00.000Z';
    const t2 = '2026-11-20T10:10:00.000Z'; // 2h idle stay at stop
    const t3 = '2026-11-20T10:20:00.000Z';

    const timeline = buildTimelapseTimeline({
      trails: [],
      mode: 'roads',
      compactIdle: true,
      matchedTrails: [
        {
          userId: 'u1',
          username: 'Alice',
          hasRoadMatches: true,
          stops: [
            { userId: 'u1', username: 'Alice', latitude: 52.52, longitude: 13.4, pingCount: 1, firstRecordedAt: t0, lastRecordedAt: t0, isFuzzed: false },
            { userId: 'u1', username: 'Alice', latitude: 52.524, longitude: 13.406, pingCount: 2, firstRecordedAt: t1, lastRecordedAt: t2, isFuzzed: false },
            { userId: 'u1', username: 'Alice', latitude: 52.528, longitude: 13.412, pingCount: 1, firstRecordedAt: t3, lastRecordedAt: t3, isFuzzed: false },
          ],
          visits: [
            { stopIndex: 0, latitude: 52.52, longitude: 13.4, firstRecordedAt: t0, lastRecordedAt: t0, isFuzzed: false, maxSpeedMps: 5, activityMode: 'driving' },
            { stopIndex: 1, latitude: 52.524, longitude: 13.406, firstRecordedAt: t1, lastRecordedAt: t2, isFuzzed: false, maxSpeedMps: 0, isDwell: true, dwellDurationMs: 7_200_000, activityMode: 'stationary' },
            { stopIndex: 2, latitude: 52.528, longitude: 13.412, firstRecordedAt: t3, lastRecordedAt: t3, isFuzzed: false, maxSpeedMps: 5, activityMode: 'walking' },
          ],
          segments: [
            {
              kind: 'road',
              coordinates: [[13.4, 52.52], [13.403, 52.522], [13.406, 52.524]],
              roadKind: 'minor_road',
              activityMode: 'driving',
              startedAt: t0,
              endedAt: t1,
            },
            {
              kind: 'road',
              coordinates: [[13.406, 52.524], [13.409, 52.526], [13.412, 52.528]],
              roadKind: 'path',
              activityMode: 'walking',
              startedAt: t2,
              endedAt: t3,
            },
          ],
        },
      ],
    });

    expect(timeline.isEmpty).toBe(false);
    expect(timeline.segments.some((s) => s.compressed)).toBe(true);
    expect(timeline.virtualDurationMs).toBeLessThan(timeline.realDurationMs);

    const midReal = Date.parse('2026-11-20T08:05:00.000Z');
    const vMid = realToVirtualMs(timeline, midReal);
    expect(Math.abs(virtualToRealMs(timeline, vMid) - midReal)).toBeLessThan(100);

    const frameMid = sampleTimelapseFrame(timeline, midReal);
    expect(frameMid.markers).toHaveLength(1);
    expect(frameMid.markers[0].longitude).toBeCloseTo(13.403, 2);
    expect(frameMid.markers[0].latitude).toBeCloseTo(52.522, 2);
    expect(frameMid.markers[0].isFuzzed).toBe(false);

    // FUZZED -> EXACT transition renders fuzz-zone + wander then converges on EXACT
    const fuzzTimeline = buildTimelapseTimeline({
      mode: 'raw',
      trails: [
        { userId: 'u2', username: 'Bob', latitude: 52.52, longitude: 13.4, recordedAt: '2026-11-20T08:00:00.000Z', isFuzzed: true },
        { userId: 'u2', username: 'Bob', latitude: 52.52, longitude: 13.4, recordedAt: '2026-11-20T08:05:00.000Z', isFuzzed: true },
        { userId: 'u2', username: 'Bob', latitude: 52.53, longitude: 13.42, recordedAt: '2026-11-20T08:10:00.000Z', isFuzzed: false },
      ],
    });
    const fuzzFrame = sampleTimelapseFrame(fuzzTimeline, Date.parse('2026-11-20T08:02:00.000Z'));
    expect(fuzzFrame.markers[0].isFuzzed).toBe(true);
    expect(fuzzFrame.features.some((f) => f.properties.kind === 'fuzz-zone')).toBe(true);
    const exactResumeFrame = sampleTimelapseFrame(fuzzTimeline, Date.parse('2026-11-20T08:10:00.000Z'));
    expect(exactResumeFrame.markers[0].isFuzzed).toBe(false);
    expect(exactResumeFrame.markers[0].longitude).toBeCloseTo(13.42, 5);
    expect(exactResumeFrame.markers[0].latitude).toBeCloseTo(52.53, 5);
  });

  it('resolves interface presets, custom HSL hues, contrast foregrounds, and activity palette groups', () => {
    expect(INTERFACE_THEME_PRESETS.map((p) => p.id)).toContain('pink');
    expect(INTERFACE_THEME_PRESETS.map((p) => p.id)).toContain('navy');
    expect(INTERFACE_THEME_PRESETS.map((p) => p.id)).toContain('sky');
    expect(ACTIVITY_PALETTE_GROUPS.length).toBeGreaterThanOrEqual(5);

    expect(hslToHex(0, 100, 50)).toBe('#ff0000');
    expect(pickContrastForeground('#1e3a8a')).toBe('#ffffff');
    expect(pickContrastForeground('#7dd3fc')).toBe('#09090b');

    const pinkPrefs = parseUserCustomization(
      JSON.stringify({ themeMode: 'preset', interfacePreset: 'pink', surfaceWash: 'subtle' }),
    );
    const pinkLight = resolveInterfaceThemeTokens(pinkPrefs, 'light');
    expect(pinkLight.isDefaultMonochrome).toBe(false);
    expect(pinkLight.accentBg).toBe('#ec4899');
    expect(pinkLight.surfaceBg).not.toBe('rgba(255, 255, 255, 0.95)');

    const customPrefs = parseUserCustomization(
      JSON.stringify({
        themeMode: 'custom',
        customInterface: { hue: 210, saturation: 80, lightness: 45 },
        surfaceWash: 'off',
        activityPaletteId: 'colorblind',
      }),
    );
    const customTokens = resolveInterfaceThemeTokens(customPrefs, 'light');
    expect(customTokens.isDefaultMonochrome).toBe(false);
    expect(customTokens.accentBg).toBe(hslToHex(210, 80, 45));
    expect(customTokens.canvasBg).toBe('#f4f4f5');
    expect(resolveActivityColors(customPrefs).walking).toBe('#009e73');
    expect(resolveFallbackTrailColor(customPrefs, customTokens, 'light')).toBe(
      customTokens.accentBg,
    );

    expect(parseUserCustomization('bad-json')).toEqual(DEFAULT_USER_CUSTOMIZATION);
    expect(getUserCustomizationStorageKey('user-42')).toBe('lovedones:custom-prefs:v1:user-42');
  });

  it('tracks per-group cached vs uncached sections cleanly in GroupSnapshotCache', () => {
    const cache = new GroupSnapshotCache<{
      locations?: { userId: string }[];
      messages?: { id: string }[];
      places?: { id: string }[];
    }>();

    expect(cache.get('group-a')).toBeUndefined();
    expect(cache.hasSection('group-a', 'locations')).toBe(false);

    cache.patch('group-a', { locations: [{ userId: 'u1' }] });
    expect(cache.hasSection('group-a', 'locations')).toBe(true);
    expect(cache.hasSection('group-a', 'messages')).toBe(false);

    // Patching messages preserves already cached locations without clobbering
    cache.patch('group-a', { messages: [] });
    expect(cache.hasSection('group-a', 'messages')).toBe(true);
    expect(cache.get('group-a')?.locations).toEqual([{ userId: 'u1' }]);
    expect(cache.get('group-a')?.messages).toEqual([]);

    // Separate uncached group remains isolated
    expect(cache.get('group-b')).toBeUndefined();

    cache.delete('group-a');
    expect(cache.get('group-a')).toBeUndefined();

    cache.patch('group-b', { places: [{ id: 'p1' }] });
    cache.clear();
    expect(cache.get('group-b')).toBeUndefined();
  });

  it('validates Host Admin feature policies (#55/#56) and scheduled system updates (#49)', () => {
    expect(DEFAULT_FEATURE_POLICIES).toEqual({
      shareLinksEnabled: true,
      trackerTokensEnabled: true,
      tileDownloadPolicy: 'auto',
      soundLibraryEnabled: false,
      updatedAt: null,
    });
    expect(FeaturePoliciesSchema.parse({})).toEqual({
      shareLinksEnabled: true,
      trackerTokensEnabled: true,
      tileDownloadPolicy: 'auto',
      soundLibraryEnabled: false,
    });
    expect(UpdateFeaturePoliciesSchema.safeParse({}).success).toBe(false);
    expect(
      UpdateFeaturePoliciesSchema.parse({
        shareLinksEnabled: false,
        tileDownloadPolicy: 'manual',
        soundLibraryEnabled: true,
      }),
    ).toEqual({
      shareLinksEnabled: false,
      tileDownloadPolicy: 'manual',
      soundLibraryEnabled: true,
    });
    expect(
      UpdateFeaturePoliciesSchema.safeParse({ tileDownloadPolicy: 'invalid' }).success,
    ).toBe(false);

    expect(ScheduleSystemUpdateSchema.safeParse({}).success).toBe(false);
    expect(ScheduleSystemUpdateSchema.parse({ delayMinutes: 15 })).toEqual({
      delayMinutes: 15,
      rebuildEvenIfCurrent: false,
    });
    expect(
      ScheduleSystemUpdateSchema.parse({
        runAt: '2026-11-28T03:00:00.000Z',
        rebuildEvenIfCurrent: true,
      }),
    ).toEqual({
      runAt: '2026-11-28T03:00:00.000Z',
      rebuildEvenIfCurrent: true,
    });
  });

  it('resolves chat delivery statuses (sending -> sent -> read) and merges read cursors (#50)', () => {
    const m1 = {
      id: '11111111-1111-4111-8111-111111111111',
      senderId: 'user-a',
      createdAt: '2026-12-02T10:00:00.000Z',
    };
    const m2 = {
      id: '22222222-2222-4222-8222-222222222222',
      senderId: 'user-a',
      createdAt: '2026-12-02T10:05:00.000Z',
    };
    const byId = new Map([
      [m1.id, m1],
      [m2.id, m2],
    ]);

    expect(
      resolveMessageDeliveryStatus({ ...m1, deliveryState: 'sending' }, [], 'user-a', byId).status,
    ).toBe('sending');
    expect(
      resolveMessageDeliveryStatus({ ...m1, deliveryState: 'failed' }, [], 'user-a', byId).status,
    ).toBe('failed');
    expect(resolveMessageDeliveryStatus(m1, [], 'user-a', byId)).toEqual({
      status: 'sent',
      readers: [],
    });

    const cursors = mergeChatReadCursor([], {
      groupId: 'g1',
      userId: 'user-b',
      username: 'Bob',
      avatarUrl: null,
      lastReadMessageId: m1.id,
      lastReadAt: m1.createdAt,
    });
    expect(resolveMessageDeliveryStatus(m1, cursors, 'user-a', byId).status).toBe('read');
    expect(resolveMessageDeliveryStatus(m2, cursors, 'user-a', byId).status).toBe('sent');
  });

  it('validates UI SFX packs, sound preferences, slot resolution, uploads, and cooldowns (#56)', () => {
    expect(UISFX_PACKS).toHaveLength(12);
    expect(SoundPreferencesSchema.parse({})).toEqual(DEFAULT_SOUND_PREFERENCES);

    expect(resolveSoundSlotEffectiveSource('pack', false, false)).toBe('builtin');
    expect(resolveSoundSlotEffectiveSource('pack', true, false)).toBe('pack');
    expect(resolveSoundSlotEffectiveSource('custom', false, false)).toBe('builtin');
    expect(resolveSoundSlotEffectiveSource('custom', false, true)).toBe('custom');
    expect(resolveSoundSlotEffectiveSource('mute', true, true)).toBe('mute');

    expect(
      validateCustomSoundUpload({
        fileName: 'chime.mp3',
        mimeType: 'audio/mpeg',
        sizeBytes: SOUND_CUSTOM_MAX_BYTES,
        durationSeconds: 3,
      }).ok,
    ).toBe(true);
    expect(
      validateCustomSoundUpload({
        fileName: 'big.wav',
        mimeType: 'audio/wav',
        sizeBytes: SOUND_CUSTOM_MAX_BYTES + 1,
        durationSeconds: 1,
      }).ok,
    ).toBe(false);
    expect(
      validateCustomSoundUpload({
        fileName: 'long.ogg',
        mimeType: 'audio/ogg',
        sizeBytes: 1024,
        durationSeconds: 5.5,
      }).ok,
    ).toBe(false);

    const tracker = createCueCooldownTracker();
    expect(tracker.canPlay('media_seek', 100, 1000)).toBe(true);
    expect(tracker.canPlay('media_seek', 100, 1050)).toBe(false);
    expect(tracker.canPlay('media_seek', 100, 1105)).toBe(true);
  });

  it('verifies JWT access and refresh tokens with single-label local emails like test@local', async () => {
    const tokensSvc = createTokenService({
      jwtSecret: 'test-jwt-secret-key-minimum-32-chars!!',
      jwtRefreshSecret: 'test-jwt-refresh-key-minimum-32-chars!!',
    });
    const pair = await tokensSvc.issueTokenPair({
      id: '11111111-1111-4111-8111-111111111111',
      email: 'test@local',
      username: 'test',
      role: 'HOST_ADMIN',
    });
    const access = await tokensSvc.verifyAccessToken(pair.accessToken);
    const refresh = await tokensSvc.verifyRefreshToken(pair.refreshToken);
    expect(access.email).toBe('test@local');
    expect(refresh.email).toBe('test@local');
  });
});
