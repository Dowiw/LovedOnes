import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import cors from '@fastify/cors';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { FastifyInstance, FastifyReply } from 'fastify';
import { Redis } from 'ioredis';
import pg from 'pg';
import {
  countUsers,
  createMapDownloadRequest,
  createPool,
  getFeaturePolicies,
  getMapDownloadRequestById,
  getMediaDatabaseSummary,
  getScheduledSystemUpdate,
  getServerSetting,
  getTripStorageSummary,
  getUserMapDownloadRequests,
  listMapDownloadRequests,
  listMediaStorageKeysForUser,
  pruneExpiredShareLinks,
  pruneResourceTables,
  resolveAuditContext,
  resolveMapDownloadRequest,
  runMigrations,
  setFeaturePolicies,
  setScheduledSystemUpdate,
  setServerSetting,
} from '@loved-ones/db';
import {
  type AdminTrackerTokenItem,
  AdminPushOverlandPresetSchema,
  armOverlandPendingSet,
  DEFAULT_APP_VERSION,
  evaluateClientVersion,
  getOverlandStatusView,
  isSafeLoginBackgroundUrl,
  loadOverlandUserState,
  MOBILE_DEFAULT_DOWNLOAD_URL,
  saveOverlandUserState,
  type DevAccountSummary,
  type DevShareLinkSummary,
  UpdateFeaturePoliciesSchema,
  UpdateLoginAppearanceSchema,
  UpdateLogRetentionSchema,
  UpdateOverlandSettingsSchema,
  UpdateResourceLimitsSchema,
} from '@loved-ones/shared';
import {
  attachAuthAndTelemetry,
  AuthenticatedRequest,
  createFastifyCorsDelegator,
  createRateLimiter,
  createTokenService,
  DomainError,
  extractBearerToken,
  registerGracefulShutdown,
  resolveClientIp,
} from '@loved-ones/shared/auth';
import {
  createServiceLogger,
  loadLogRetentionSettings,
  LOGS_RING_KEY,
  LOGS_STREAM_CHANNEL,
  pruneLogArtifacts,
  saveLogRetentionSettings,
  ServiceLoggerHandle,
} from '@loved-ones/shared/logger';
import {
  dismissAdminNotice,
  dismissAllAdminNotices,
  loadResourceLimitsSettings,
  MEDIA_CLEANUP_CHANNEL,
  recordAdminNotice,
  recordUserTelemetry,
  REMOVED_USER_PREFIX,
  saveResourceLimitsSettings,
  startServiceHeartbeat,
  TRACKER_JTI_USER_PREFIX,
} from '@loved-ones/shared/telemetry';
import {
  PostgresAuthGroupStore,
  PostgresRedisTelemetryStore,
  RedisSessionStore,
} from './adapters/postgres-redis-adapters.js';
import { SmtpEmailSender } from './adapters/smtp-mailer.js';
import { AuthGroupModule, EmailSender } from './domain/auth-group-module.js';
import {
  MapRegionsModule,
  MapRegionsModuleOptions,
} from './domain/map-regions-module.js';
import {
  SoundLibraryModule,
  SoundLibraryModuleOptions,
} from './domain/sound-library-module.js';
import { RegistrationRequestModule } from './domain/registration-request-module.js';
import {
  SystemUpdateDriver,
  SystemUpdateModule,
} from './domain/system-update-module.js';
import { TelemetryQueryModule } from './domain/telemetry-query-module.js';

export interface AuthAdminOptions {
  databaseUrl?: string;
  redisUrl?: string;
  jwtSecret?: string;
  jwtRefreshSecret?: string;
  logDir?: string;
  maxLogStorageMb?: number;
  publicServerUrl?: string;
  emailSender?: EmailSender;
  mapRegions?: MapRegionsModuleOptions;
  soundLibrary?: SoundLibraryModuleOptions;
  systemUpdater?: {
    driver?: SystemUpdateDriver;
    updaterUrl?: string;
    allowRemoteUpdate?: boolean;
  };
  appVersion?: {
    serverVersion?: string;
    latestMobileVersion?: string;
    minSupportedVersion?: string;
    downloadUrl?: string;
    releaseNotes?: string | null;
  };
  rateLimit?: {
    disabled?: boolean;
    authMax?: number;
    windowMs?: number;
  };
  trustCloudflareHeaders?: boolean;
  locationRetentionDays?: number;
  disableFileLog?: boolean;
  disableRedisLog?: boolean;
  allowDevImpersonation?: boolean;
  nodeEnv?: string;
}

export function isDevImpersonationActive(params: {
  allowDevImpersonation?: boolean;
  nodeEnv?: string;
}): boolean {
  return params.allowDevImpersonation === true && params.nodeEnv !== 'production';
}

function readJsonVersionFile(candidates: string[], extractor: (parsed: unknown) => unknown): string | null {
  for (const candidate of candidates) {
    try {
      const raw = fs.readFileSync(candidate, 'utf8');
      const val = extractor(JSON.parse(raw));
      if (typeof val === 'string' && val.trim().length > 0) {
        return val.trim();
      }
    } catch {
      // ignore missing path
    }
  }
  return null;
}

export async function createAuthAdminServer(options: AuthAdminOptions = {}): Promise<{
  app: FastifyInstance;
  pool: pg.Pool;
  redis: Redis;
  loggerHandle: ServiceLoggerHandle;
}> {
  const databaseUrl =
    options.databaseUrl ??
    process.env.DATABASE_URL ??
    'postgresql://postgres:postgres@localhost:5432/lovedones';
  const redisUrl = options.redisUrl ?? process.env.REDIS_URL ?? 'redis://localhost:6379';
  const jwtSecret =
    options.jwtSecret ?? process.env.JWT_SECRET ?? 'dev-jwt-secret-key-minimum-32-characters-long';
  const jwtRefreshSecret =
    options.jwtRefreshSecret ??
    process.env.JWT_REFRESH_SECRET ??
    'dev-jwt-refresh-secret-key-min-32-chars';
  const logDir = options.logDir ?? process.env.LOG_DIR ?? path.resolve(process.cwd(), 'logs');
  const maxLogStorageMb =
    options.maxLogStorageMb ??
    (Number.parseFloat(process.env.MAX_LOG_STORAGE_MB ?? '500') || 500);
  const publicServerUrl =
    options.publicServerUrl ?? process.env.PUBLIC_SERVER_URL ?? 'http://localhost:8080';

  const pool = createPool(databaseUrl);
  await runMigrations(pool);

  const loggerHandle = await createServiceLogger('auth-admin-service', {
    logDir,
    redisUrl,
    disableFile: options.disableFileLog,
    disableRedis: options.disableRedisLog,
  });

  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
  redis.on('error', (err) => {
    loggerHandle.logger.error({ err }, 'auth-admin redis client error');
  });

  const emailSender = options.emailSender ?? new SmtpEmailSender();
  const tokenService = createTokenService({ jwtSecret, jwtRefreshSecret });
  const authGroupStore = new PostgresAuthGroupStore(pool);
  const sessionStore = new RedisSessionStore(redis);
  const authGroup = new AuthGroupModule({
    store: authGroupStore,
    sessionStore,
    tokenService,
    emailSender,
    publicServerUrl,
  });
  const registrationRequests = new RegistrationRequestModule(pool);
  const locationRetentionDays =
    options.locationRetentionDays ??
    (Number.parseInt(process.env.LOCATION_RETENTION_DAYS ?? '0', 10) || 0);
  const requestedDevImpersonation =
    options.allowDevImpersonation ?? process.env.ALLOW_DEV_IMPERSONATION === 'true';
  const effectiveNodeEnv = options.nodeEnv ?? process.env.NODE_ENV;
  const devImpersonationEnabled = isDevImpersonationActive({
    allowDevImpersonation: requestedDevImpersonation,
    nodeEnv: effectiveNodeEnv,
  });
  if (requestedDevImpersonation && effectiveNodeEnv === 'production') {
    loggerHandle.logger.warn(
      { action: 'dev.impersonation_blocked' },
      'Refusing ALLOW_DEV_IMPERSONATION while NODE_ENV=production',
    );
  }
  const resourceLimitsDefaults =
    locationRetentionDays > 0 ? { locationRetentionDays } : {};

  const mapRegions = new MapRegionsModule({
    ...(options.mapRegions ?? {}),
    getTileDownloadPolicy:
      options.mapRegions?.getTileDownloadPolicy ??
      (async () => {
        if (options.mapRegions?.allowMemberDownloads === false) {
          return 'disabled';
        }
        const policies = await getFeaturePolicies(pool);
        return policies.tileDownloadPolicy;
      }),
    requestStore: options.mapRegions?.requestStore ?? {
      create: (input) => createMapDownloadRequest(pool, input),
      list: () => listMapDownloadRequests(pool),
      listForUser: (userId) => getUserMapDownloadRequests(pool, userId),
      getById: (id) => getMapDownloadRequestById(pool, id),
      resolve: (input) => resolveMapDownloadRequest(pool, input),
    },
    getMaxMapStorageMb: async () => {
      const limits = await loadResourceLimitsSettings(redis, resourceLimitsDefaults);
      return limits.maxMapStorageMb;
    },
    onLog: (level, msg, meta) => {
      loggerHandle.logger[level](meta ?? {}, msg);
    },
  });

  const telemetryQuery = new TelemetryQueryModule({
    store: new PostgresRedisTelemetryStore(pool, redis, logDir),
    logDir,
    maxLogStorageMb,
    getLogRetention: () => loadLogRetentionSettings(redis, { maxStorageMb: maxLogStorageMb }),
    getResourceLimits: () => loadResourceLimitsSettings(redis, resourceLimitsDefaults),
    getMapStorageSummary: () => mapRegions.getMapStorageSummary(),
    getMediaStorageSummary: () =>
      getMediaDatabaseSummary(pool, process.env.ATTACHMENTS_DIR ?? null),
    getTripStorageSummary: (limits) => getTripStorageSummary(pool, limits),
  });

  // Periodic automatic cleanup of expired log files, Redis buffers, expired share links, and retention policies
  const runShareLinkCleanup = () => {
    void pruneExpiredShareLinks(pool)
      .then((res) => {
        if (res.deletedLinks > 0 || res.deletedGuests > 0) {
          loggerHandle.logger.info(
            {
              action: 'share_link.pruned',
              deletedLinks: res.deletedLinks,
              deletedGuests: res.deletedGuests,
            },
            `Pruned ${res.deletedLinks} expired share link(s) and ${res.deletedGuests} stale guest ping(s)`,
          );
        }
      })
      .catch(() => {});
  };
  const runScheduledResourceCleanup = () => {
    void loadResourceLimitsSettings(redis, resourceLimitsDefaults)
      .then((limits) =>
        pruneResourceTables(pool, {
          locationRetentionDays: limits.locationRetentionDays,
          messageRetentionDays: limits.messageRetentionDays,
          placeEventRetentionDays: limits.placeEventRetentionDays,
          resolvedRequestRetentionDays: limits.resolvedRequestRetentionDays,
        }),
      )
      .then(async (res) => {
        if (res.deletedAttachmentStorageKeys.length > 0) {
          await redis
            .publish(
              MEDIA_CLEANUP_CHANNEL,
              JSON.stringify({ storageKeys: res.deletedAttachmentStorageKeys }),
            )
            .catch(() => {});
        }
        for (const trim of res.locationTrims) {
          await recordAdminNotice(redis, {
            kind: 'quota_trim',
            userId: trim.userId,
            username: trim.username,
            deletedPoints: trim.deletedPoints,
            rangeStart: trim.rangeStart,
            rangeEnd: trim.rangeEnd,
            scope: 'retention',
          }).catch(() => {});
        }
        if (
          res.deletedLocations > 0 ||
          res.deletedMessages > 0 ||
          res.deletedPlaceEvents > 0 ||
          res.deletedLocationRequests > 0 ||
          res.deletedRegistrationRequests > 0
        ) {
          loggerHandle.logger.info(
            {
              action: 'resource.retention_pruned',
              deletedLocations: res.deletedLocations,
              deletedMessages: res.deletedMessages,
              deletedPlaceEvents: res.deletedPlaceEvents,
              deletedLocationRequests: res.deletedLocationRequests,
              deletedRegistrationRequests: res.deletedRegistrationRequests,
            },
            `Scheduled retention pruned ${res.deletedLocations} ping(s), ${res.deletedMessages} message(s), ${res.deletedPlaceEvents} geofence event(s), and ${res.deletedLocationRequests + res.deletedRegistrationRequests} old request(s)`,
          );
        }
      })
      .catch(() => {});
  };

  runShareLinkCleanup();
  runScheduledResourceCleanup();
  const pruneInterval = setInterval(() => {
    void loadLogRetentionSettings(redis, { maxStorageMb: maxLogStorageMb })
      .then((settings) => {
        if (!settings.autoPruneDiskLogs) return;
        return pruneLogArtifacts({
          logDir: options.disableFileLog ? undefined : logDir,
          redis,
          settings,
        });
      })
      .catch(() => {});
    runShareLinkCleanup();
    runScheduledResourceCleanup();
  }, 60 * 60 * 1000);
  pruneInterval.unref();
  const systemUpdater = new SystemUpdateModule({
    driver: options.systemUpdater?.driver,
    updaterUrl: options.systemUpdater?.updaterUrl ?? process.env.SYSTEM_UPDATER_URL,
    jwtSecret,
    stateFilePath: path.join(logDir, 'system-update.json'),
    allowRemoteUpdate:
      options.systemUpdater?.allowRemoteUpdate ??
      process.env.ALLOW_REMOTE_SYSTEM_UPDATE !== 'false',
    scheduleStore: {
      get: () => getScheduledSystemUpdate(pool),
      set: async (schedule, updatedBy) => {
        await setScheduledSystemUpdate(pool, schedule, updatedBy);
      },
    },
    onLog: (level, msg, meta) => {
      loggerHandle.logger[level](meta ?? {}, msg);
    },
  });
  await systemUpdater.initScheduleTimer();

  const soundLibrary = new SoundLibraryModule({
    soundDir:
      options.soundLibrary?.soundDir ??
      process.env.SOUND_LIBRARY_DIR ??
      path.join(mapRegions.tilesDir, 'sound-library'),
    tarballUrl: options.soundLibrary?.tarballUrl,
    downloader: options.soundLibrary?.downloader,
    onLog: (level, msg, meta) => {
      loggerHandle.logger[level](meta ?? {}, msg);
    },
  });

  const app = Fastify({ logger: false, bodyLimit: 3 * 1024 * 1024, trustProxy: true });
  await app.register(cors, () =>
    createFastifyCorsDelegator({
      publicServerUrl,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );
  await app.register(fastifyWebsocket);

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof DomainError) {
      const authReq = request as AuthenticatedRequest;
      loggerHandle.logger.warn(
        {
          action: 'request.rejected',
          statusCode: err.statusCode,
          method: request.method,
          url: request.url,
          userId: authReq.authUser?.id,
          username: authReq.authUser?.username,
          email: authReq.authUser?.email,
          error: err.message,
        },
        `${authReq.authUser?.username ?? request.ip} ${request.method} ${request.url} rejected (${err.statusCode}): ${err.message}`,
      );
      const detailCode =
        err.details && typeof err.details === 'object' && 'code' in err.details
          ? (err.details as { code?: string }).code
          : undefined;
      return reply
        .code(err.statusCode)
        .send(
          err.details
            ? { error: err.message, ...(detailCode ? { code: detailCode } : {}), details: err.details }
            : { error: err.message },
        );
    }
    loggerHandle.logger.error({ err, method: request.method, url: request.url }, 'unhandled auth-admin error');
    return reply.code(500).send({ error: 'Internal server error' });
  });

  const { requireAuth, requireHostAdmin } = attachAuthAndTelemetry(app, {
    verifyAccessToken: (token) => tokenService.verifyAccessToken(token),
    verifyUserActive: async (userId) => !(await redis.get(`${REMOVED_USER_PREFIX}${userId}`)),
    recordTelemetry: (userId, elapsedMs, weight) =>
      recordUserTelemetry(redis, userId, elapsedMs, weight),
  });

  async function requireAdmin(request: AuthenticatedRequest, reply: FastifyReply): Promise<void> {
    await requireAuth(request, reply);
    if (reply.sent) return;
    await authGroup.assertAdmin(request.authUser!);
  }

  app.get('/health', async (_request, reply) => {
    let pgOk = false;
    let redisOk = false;
    try {
      await pool.query('SELECT 1');
      pgOk = true;
    } catch {
      pgOk = false;
    }
    try {
      redisOk = (await redis.ping()) === 'PONG';
    } catch {
      redisOk = false;
    }
    const status = pgOk && redisOk ? 'ok' : 'degraded';
    return reply.code(pgOk && redisOk ? 200 : 503).send({
      status,
      service: 'auth-admin-service',
      postgres: pgOk ? 'ok' : 'error',
      redis: redisOk ? 'ok' : 'error',
    });
  });

  const rateLimitDisabled =
    options.rateLimit?.disabled ?? process.env.RATE_LIMIT_ENABLED === 'false';
  const authWindowMs =
    options.rateLimit?.windowMs ??
    (Number.parseInt(process.env.RATE_LIMIT_AUTH_WINDOW_MS ?? '', 10) || 15 * 60 * 1000);
  const authMax =
    options.rateLimit?.authMax ??
    (Number.parseInt(process.env.RATE_LIMIT_AUTH_MAX ?? '', 10) || 30);

  const trustCloudflareHeaders =
    options.trustCloudflareHeaders ??
    process.env.TRUST_CLOUDFLARE_HEADERS?.trim().toLowerCase() === 'true';

  const authRateLimit = createRateLimiter({
    prefix: 'auth',
    max: authMax,
    windowMs: authWindowMs,
    redis,
    disabled: rateLimitDisabled,
    trustCloudflareHeaders,
  });
  const onboardingRateLimit = createRateLimiter({
    prefix: 'onboarding',
    max: Math.max(authMax, 40),
    windowMs: 5 * 60 * 1000,
    redis,
    disabled: rateLimitDisabled,
    trustCloudflareHeaders,
  });
  const refreshRateLimit = createRateLimiter({
    prefix: 'refresh',
    max: Math.max(authMax * 2, 60),
    windowMs: 5 * 60 * 1000,
    redis,
    disabled: rateLimitDisabled,
    trustCloudflareHeaders,
  });

  const resolvedServerVersion =
    options.appVersion?.serverVersion ??
    (process.env.APP_VERSION || undefined) ??
    readJsonVersionFile(
      [
        path.resolve(process.cwd(), 'package.json'),
        path.resolve(process.cwd(), '../../package.json'),
      ],
      (p) => (p as { version?: string })?.version,
    ) ??
    DEFAULT_APP_VERSION;

  const resolvedLatestMobileVersion =
    options.appVersion?.latestMobileVersion ??
    (process.env.LATEST_MOBILE_VERSION || undefined) ??
    readJsonVersionFile(
      [
        path.resolve(process.cwd(), 'apps/mobile-app/app.json'),
        path.resolve(process.cwd(), '../../apps/mobile-app/app.json'),
      ],
      (p) => (p as { expo?: { version?: string } })?.expo?.version,
    ) ??
    resolvedServerVersion;

  const resolvedMinSupportedVersion =
    options.appVersion?.minSupportedVersion ??
    (process.env.MIN_SUPPORTED_APP_VERSION || undefined) ??
    DEFAULT_APP_VERSION;

  const resolvedDownloadUrl =
    options.appVersion?.downloadUrl ??
    (process.env.MOBILE_DOWNLOAD_URL || undefined) ??
    MOBILE_DEFAULT_DOWNLOAD_URL;

  const resolvedReleaseNotes =
    options.appVersion?.releaseNotes ??
    (process.env.MOBILE_RELEASE_NOTES || null);

  app.get('/api/auth/app-version', async (request) => {
    const query = (request.query ?? {}) as { version?: string; platform?: string };
    const headerVersion =
      typeof request.headers['x-app-version'] === 'string'
        ? request.headers['x-app-version']
        : undefined;
    return evaluateClientVersion({
      clientVersion: query.version ?? headerVersion ?? null,
      platform: query.platform ?? null,
      serverVersion: resolvedServerVersion,
      latestMobileVersion: resolvedLatestMobileVersion,
      minSupportedVersion: resolvedMinSupportedVersion,
      downloadUrl: resolvedDownloadUrl,
      releaseNotes: resolvedReleaseNotes,
    });
  });

  // ---- Auth & Onboarding Endpoints ----

  const LOGIN_BACKGROUND_SETTING_KEY = 'login_background_url';

  app.get('/api/auth/public-config', async (request: AuthenticatedRequest) => {
    request.skipTelemetry = true;
    const [userCount, rawBackground] = await Promise.all([
      countUsers(pool),
      getServerSetting(pool, LOGIN_BACKGROUND_SETTING_KEY),
    ]);
    const loginBackgroundUrl = isSafeLoginBackgroundUrl(rawBackground) ? rawBackground : null;
    return {
      bootstrapRequired: userCount === 0,
      requireAdminApproval: userCount > 0,
      loginBackgroundUrl,
    };
  });

  app.post(
    '/api/auth/onboarding/handshake',
    { preHandler: [onboardingRateLimit] },
    async (request: AuthenticatedRequest) => {
      request.skipTelemetry = true;
      const requesterIp = resolveClientIp(request.headers, request.ip, { trustCloudflareHeaders });
      const result = await registrationRequests.handshake(request.body, requesterIp);
      loggerHandle.logger.info(
        {
          action: 'onboarding.handshake',
          requesterIp,
          alreadyPinged: result.alreadyPinged,
          groupName: result.invite?.groupName ?? null,
        },
        `Onboarding handshake from ${requesterIp}${
          result.invite ? ` (group "${result.invite.groupName}")` : ''
        }${result.alreadyPinged ? ' [active request pending]' : ''}`,
      );
      return result;
    },
  );

  app.post(
    '/api/auth/registration-requests',
    { preHandler: [authRateLimit] },
    async (request: AuthenticatedRequest, reply) => {
      request.skipTelemetry = true;
      const requesterIp = resolveClientIp(request.headers, request.ip, { trustCloudflareHeaders });
      const result = await registrationRequests.createRequest(request.body, requesterIp);
      loggerHandle.logger.info(
        {
          action: 'registration_request.created',
          requestId: result.request.id,
          requesterIp,
          email: result.request.email,
          username: result.request.username,
          groupName: result.request.groupName,
          expiresAt: result.request.expiresAt,
        },
        `New account request from ${result.request.username} (${result.request.email}) via ${requesterIp}${
          result.request.groupName ? ` for group "${result.request.groupName}"` : ''
        }`,
      );
      return reply.code(201).send(result);
    },
  );

  app.get('/api/auth/registration-requests/status', async (request: AuthenticatedRequest) => {
    request.skipTelemetry = true;
    const requesterIp = resolveClientIp(request.headers, request.ip, { trustCloudflareHeaders });
    const query = (request.query ?? {}) as { id?: string };
    return registrationRequests.getStatus({
      requestId: typeof query.id === 'string' && query.id.trim() ? query.id.trim() : undefined,
      requesterIp,
    });
  });

  app.post(
    '/api/auth/register',
    { preHandler: [authRateLimit] },
    async (request: AuthenticatedRequest, reply) => {
      request.skipTelemetry = true;
      const result = await authGroup.register(request.body);
      loggerHandle.logger.info(
        {
          action: 'auth.register',
          userId: result.user.id,
          username: result.user.username,
          email: result.user.email,
          role: result.user.role,
          groupId: result.joinedGroup?.groupId,
          groupName: result.joinedGroup?.groupName,
          assignedRole: result.joinedGroup?.role,
        },
        `${result.user.username} (${result.user.email}) registered as ${result.user.role}${
          result.joinedGroup
            ? ` and joined group "${result.joinedGroup.groupName}" as ${result.joinedGroup.role}`
            : ''
        }`,
      );
      return reply.code(201).send(result);
    },
  );

  app.post(
    '/api/auth/login',
    { preHandler: [authRateLimit] },
    async (request: AuthenticatedRequest) => {
      request.skipTelemetry = true;
      const result = await authGroup.login(request.body);
      loggerHandle.logger.info(
        {
          action: 'auth.login',
          userId: result.user.id,
          username: result.user.username,
          email: result.user.email,
          role: result.user.role,
        },
        `${result.user.username} (${result.user.email}) signed in`,
      );
      return result;
    },
  );

  app.post(
    '/api/auth/refresh',
    { preHandler: [refreshRateLimit] },
    async (request: AuthenticatedRequest) => {
      request.skipTelemetry = true;
      const { tokens, userId } = await authGroup.refresh(request.body);
      const ctx = await resolveAuditContext(pool, { userId });
      loggerHandle.logger.info(
        {
          action: 'auth.refresh',
          userId,
          username: ctx.actorUsername,
          email: ctx.actorEmail,
        },
        `${ctx.actorUsername ?? userId} refreshed access session`,
      );
      return tokens;
    },
  );

  if (devImpersonationEnabled) {
    app.get('/api/auth/dev/accounts', async (request: AuthenticatedRequest) => {
      request.skipTelemetry = true;
      const [usersRes, membershipsRes, shareLinksRes] = await Promise.all([
        pool.query<{
          id: string;
          username: string;
          email: string;
          role: 'HOST_ADMIN' | 'USER';
          avatar_url: string | null;
          halo_color: string | null;
          fuzz_circle_color: string | null;
        }>(
          `SELECT id, username, email, role, avatar_url, halo_color, fuzz_circle_color
           FROM users
           ORDER BY CASE WHEN role = 'HOST_ADMIN' THEN 0 ELSE 1 END, LOWER(username) ASC`,
        ),
        pool.query<{
          user_id: string;
          group_id: string;
          group_name: string;
          role: 'ADMIN' | 'MEMBER' | 'SPECTATOR';
          privacy: 'EXACT' | 'FUZZED' | 'GHOST';
        }>(
          `SELECT gm.user_id, gm.group_id, g.name AS group_name, gm.role, gm.privacy
           FROM group_memberships gm
           JOIN groups g ON g.id = gm.group_id
           ORDER BY g.created_at ASC`,
        ),
        pool.query<{
          token: string;
          label: string | null;
          group_id: string;
          owner_username: string;
        }>(
          `SELECT s.token, s.label, s.group_id, u.username AS owner_username
           FROM location_share_links s
           JOIN users u ON u.id = s.user_id
           WHERE s.revoked_at IS NULL AND s.expires_at > NOW()
           ORDER BY s.created_at DESC
           LIMIT 10`,
        ),
      ]);

      const groupsByUser = new Map<string, DevAccountSummary['groups']>();
      for (const row of membershipsRes.rows) {
        const arr = groupsByUser.get(row.user_id) ?? [];
        arr.push({
          groupId: row.group_id,
          groupName: row.group_name,
          role: row.role,
          privacy: row.privacy,
        });
        groupsByUser.set(row.user_id, arr);
      }

      const accounts: DevAccountSummary[] = usersRes.rows.map((u) => ({
        id: u.id,
        username: u.username,
        email: u.email,
        role: u.role,
        avatarUrl: u.avatar_url,
        haloColor: u.halo_color,
        fuzzCircleColor: u.fuzz_circle_color,
        groups: groupsByUser.get(u.id) ?? [],
      }));

      const shareLinks: DevShareLinkSummary[] = shareLinksRes.rows.map((s) => ({
        token: s.token,
        label: s.label,
        groupId: s.group_id,
        ownerUsername: s.owner_username,
      }));

      return { accounts, shareLinks };
    });

    app.post('/api/auth/dev/impersonate', async (request: AuthenticatedRequest) => {
      request.skipTelemetry = true;
      const result = await authGroup.impersonateByUserId(request.body);
      loggerHandle.logger.info(
        {
          action: 'dev.impersonate',
          userId: result.user.id,
          username: result.user.username,
          email: result.user.email,
          role: result.user.role,
        },
        `Dev perspective switched to ${result.user.username} (${result.user.role})`,
      );
      return result;
    });
  }

  app.get('/api/auth/me', { preHandler: [requireAuth] }, async (request: AuthenticatedRequest) => {
    return authGroup.getMe(request.authUser!.id);
  });

  app.patch('/api/auth/me', { preHandler: [requireAuth] }, async (request: AuthenticatedRequest) => {
    const actor = request.authUser!;
    const rawBody = (request.body ?? {}) as Record<string, unknown>;
    const changedFields = ['username', 'email', 'avatarUrl', 'haloColor', 'fuzzCircleColor'].filter(
      (k) => rawBody[k] !== undefined,
    );
    const result = await authGroup.updateProfile(actor.id, request.body);
    loggerHandle.logger.info(
      {
        action: 'account.profile_update',
        userId: actor.id,
        previousUsername: actor.username,
        username: result.user.username,
        previousEmail: actor.email,
        email: result.user.email,
        changedFields,
      },
      `${result.user.username} (${result.user.email}) updated profile (${changedFields.join(', ') || 'details'})`,
    );
    return result;
  });

  app.post('/api/auth/password', { preHandler: [requireAuth] }, async (request: AuthenticatedRequest) => {
    const actor = request.authUser!;
    const result = await authGroup.changePassword(actor.id, request.body);
    loggerHandle.logger.info(
      {
        action: 'account.password_change',
        userId: actor.id,
        username: actor.username,
        email: actor.email,
      },
      `${actor.username} (${actor.email}) changed account password`,
    );
    return result;
  });

  app.post(
    '/api/auth/recovery-email/send-code',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const recoveryEmail =
        typeof (request.body as { recoveryEmail?: unknown } | undefined)?.recoveryEmail === 'string'
          ? (request.body as { recoveryEmail: string }).recoveryEmail.trim().toLowerCase()
          : undefined;
      const result = await authGroup.sendRecoveryVerificationCode(actor.id, request.body);
      loggerHandle.logger.info(
        {
          action: 'account.recovery_email_code_sent',
          userId: actor.id,
          username: actor.username,
          recoveryEmail,
        },
        `${actor.username} sent recovery verification code to ${recoveryEmail ?? 'recovery email'}`,
      );
      return result;
    },
  );

  app.post(
    '/api/auth/recovery-email/verify',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const result = await authGroup.verifyRecoveryEmail(actor.id, request.body);
      loggerHandle.logger.info(
        {
          action: 'account.recovery_email_verified',
          userId: actor.id,
          username: actor.username,
          recoveryEmail: result.user.recoveryEmail,
        },
        `${actor.username} verified backup recovery email ${result.user.recoveryEmail ?? ''}`.trim(),
      );
      return result;
    },
  );

  app.delete(
    '/api/auth/recovery-email',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const result = await authGroup.clearRecoveryEmail(actor.id);
      loggerHandle.logger.info(
        {
          action: 'account.recovery_email_cleared',
          userId: actor.id,
          username: actor.username,
          email: actor.email,
        },
        `${actor.username} removed their backup recovery email`,
      );
      return result;
    },
  );

  app.get(
    '/api/auth/forgot-password/status',
    { preHandler: [authRateLimit] },
    async (request: AuthenticatedRequest) => {
      request.skipTelemetry = true;
      return { emailRecoveryAvailable: authGroup.isEmailRecoveryConfigured() };
    },
  );

  app.post(
    '/api/auth/forgot-password/request',
    { preHandler: [authRateLimit] },
    async (request: AuthenticatedRequest) => {
      request.skipTelemetry = true;
      const email =
        typeof (request.body as { email?: unknown } | undefined)?.email === 'string'
          ? (request.body as { email: string }).email.trim().toLowerCase()
          : undefined;
      const result = await authGroup.requestPasswordReset(request.body);
      loggerHandle.logger.info(
        { action: 'auth.forgot_password_requested', email },
        `Password reset code requested for ${email ?? 'account'}`,
      );
      return result;
    },
  );

  app.post(
    '/api/auth/forgot-password/reset',
    { preHandler: [authRateLimit] },
    async (request: AuthenticatedRequest) => {
      request.skipTelemetry = true;
      const email =
        typeof (request.body as { email?: unknown } | undefined)?.email === 'string'
          ? (request.body as { email: string }).email.trim().toLowerCase()
          : undefined;
      const result = await authGroup.resetPasswordWithCode(request.body);
      loggerHandle.logger.info(
        { action: 'auth.forgot_password_completed', email },
        `Password reset completed via verified recovery email (${email ?? 'unknown'})`,
      );
      return result;
    },
  );

  app.get(
    '/api/auth/tracker-token',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const userId = request.authUser!.id;
      const [status, policies] = await Promise.all([
        authGroup.getTrackerTokenStatus(userId),
        getFeaturePolicies(pool),
      ]);
      const overland = await getOverlandStatusView(redis, userId, status.jti);
      return {
        active: status.active,
        ttlSeconds: status.ttlSeconds,
        enabled: policies.trackerTokensEnabled,
        overland,
      };
    },
  );

  app.post(
    '/api/auth/tracker-token',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const actor = request.authUser!;
      const policies = await getFeaturePolicies(pool);
      if (!policies.trackerTokensEnabled) {
        throw new DomainError(403, 'HTTP tracker tokens are disabled by the Host Admin');
      }
      const created = await authGroup.createTrackerToken(
        actor,
        request.body,
        request.headers.origin,
      );
      const status = await authGroup.getTrackerTokenStatus(actor.id);
      const existingState = await loadOverlandUserState(redis, actor.id);
      const nextState = {
        ...existingState,
        savedPreset: 'balanced' as const,
        batterySaverActive: false,
      };
      await saveOverlandUserState(redis, actor.id, nextState);
      if (status.jti) {
        await armOverlandPendingSet(redis, {
          jti: status.jti,
          preset: 'balanced',
          reason: 'initial_default',
          ttlSeconds: status.ttlSeconds || created.expiresInDays * 86_400,
          queuedByUserId: actor.id,
        });
      }
      const overland = await getOverlandStatusView(redis, actor.id, status.jti);
      loggerHandle.logger.info(
        {
          action: 'tracker.token_created',
          userId: actor.id,
          username: actor.username,
          email: actor.email,
          expiresInDays: created.expiresInDays,
          armedPreset: 'balanced',
        },
        `${actor.username} generated an HTTP tracker token (${created.expiresInDays}d TTL, Balanced Overland preset armed)`,
      );
      return reply.code(201).send({ ...created, overland });
    },
  );

  app.put(
    '/api/auth/tracker-token/overland-settings',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const parsed = UpdateOverlandSettingsSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new DomainError(400, 'Invalid Overland settings payload', parsed.error.flatten());
      }
      const status = await authGroup.getTrackerTokenStatus(actor.id);
      const currentState = await loadOverlandUserState(redis, actor.id);
      const nextPreset = parsed.data.preset ?? currentState.savedPreset;
      const nextAuto = parsed.data.autoBatterySaver ?? currentState.autoBatterySaver;
      const presetChanged = parsed.data.preset !== undefined;

      await saveOverlandUserState(redis, actor.id, {
        ...currentState,
        savedPreset: nextPreset,
        autoBatterySaver: nextAuto,
        ...(presetChanged ? { batterySaverActive: false } : {}),
      });

      if (presetChanged && status.active && status.jti) {
        await armOverlandPendingSet(redis, {
          jti: status.jti,
          preset: nextPreset,
          reason: 'user_preset',
          ttlSeconds: status.ttlSeconds,
          queuedByUserId: actor.id,
        });
        loggerHandle.logger.info(
          {
            action: 'tracker.overland_preset_queued',
            userId: actor.id,
            username: actor.username,
            preset: nextPreset,
            reason: 'user_preset',
            autoBatterySaver: nextAuto,
          },
          `${actor.username} queued Overland preset "${nextPreset}" for next check-in`,
        );
      } else {
        loggerHandle.logger.info(
          {
            action: 'tracker.overland_settings_updated',
            userId: actor.id,
            username: actor.username,
            preset: nextPreset,
            autoBatterySaver: nextAuto,
          },
          `${actor.username} updated Overland auto battery saver (${nextAuto ? 'on' : 'off'})`,
        );
      }

      const overland = await getOverlandStatusView(redis, actor.id, status.jti);
      return {
        active: status.active,
        ttlSeconds: status.ttlSeconds,
        overland,
      };
    },
  );

  app.delete(
    '/api/auth/tracker-token',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const res = await authGroup.revokeTrackerToken(actor.id);
      const currentState = await loadOverlandUserState(redis, actor.id);
      await saveOverlandUserState(redis, actor.id, {
        ...currentState,
        batterySaverActive: false,
      });
      loggerHandle.logger.info(
        {
          action: 'tracker.token_revoked',
          userId: actor.id,
          username: actor.username,
          email: actor.email,
        },
        `${actor.username} revoked their HTTP tracker token`,
      );
      return res;
    },
  );

  app.get('/api/auth/invites/:token', async (request) => {
    const { token } = request.params as { token: string };
    return authGroup.previewInvite(token);
  });

  app.post('/api/auth/join', { preHandler: [requireAuth] }, async (request: AuthenticatedRequest) => {
    const actor = request.authUser!;
    const result = await authGroup.joinByInvite(actor.id, request.body);
    loggerHandle.logger.info(
      {
        action: 'group.joined_via_invite',
        userId: actor.id,
        username: actor.username,
        email: actor.email,
        groupId: result.groupId,
        groupName: result.groupName,
        role: result.role,
        alreadyMember: result.alreadyMember,
      },
      `${actor.username} joined group "${result.groupName}" as ${result.role}${
        result.alreadyMember ? ' (already a member)' : ''
      }`,
    );
    return result;
  });

  // ---- Group & RBAC Endpoints ----

  app.get('/api/auth/groups', { preHandler: [requireAuth] }, async (request: AuthenticatedRequest) => {
    return authGroup.listGroups(request.authUser!.id);
  });

  app.post(
    '/api/auth/groups',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const actor = request.authUser!;
      const created = await authGroup.createGroup(actor.id, request.body);
      loggerHandle.logger.info(
        {
          action: 'group.created',
          userId: actor.id,
          username: actor.username,
          email: actor.email,
          groupId: created.id,
          groupName: created.name,
        },
        `${actor.username} created group "${created.name}"`,
      );
      return reply.code(201).send(created);
    },
  );

  app.patch(
    '/api/auth/groups/:groupId/privacy',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const { groupId } = request.params as { groupId: string };
      const before = await resolveAuditContext(pool, { userId: actor.id, groupId });
      const updated = await authGroup.updatePrivacy(actor.id, groupId, request.body);
      const actorName = before.actorUsername ?? actor.username;
      const groupName = before.groupName ?? groupId;
      const prevPrivacy = before.membershipPrivacy;
      loggerHandle.logger.info(
        {
          action: 'group.privacy_updated',
          userId: actor.id,
          username: actorName,
          email: before.actorEmail ?? actor.email,
          groupId,
          groupName,
          previousPrivacy: prevPrivacy,
          privacy: updated.privacy,
        },
        `${actorName} switched privacy in group "${groupName}"${
          prevPrivacy ? ` from ${prevPrivacy}` : ''
        } to ${updated.privacy}`,
      );
      return updated;
    },
  );

  app.patch(
    '/api/auth/groups/:groupId/members/:userId',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const { groupId, userId } = request.params as { groupId: string; userId: string };
      const before = await resolveAuditContext(pool, {
        userId: actor.id,
        targetUserId: userId,
        groupId,
      });
      const updated = await authGroup.updateMemberRole(actor, groupId, userId, request.body);
      const actorName = before.actorUsername ?? actor.username;
      const targetName = before.targetUsername ?? userId;
      const groupName = before.groupName ?? groupId;
      loggerHandle.logger.info(
        {
          action: 'group.member_role_updated',
          userId: actor.id,
          username: actorName,
          targetUserId: userId,
          targetUsername: targetName,
          groupId,
          groupName,
          previousRole: before.membershipRole,
          role: updated.role,
        },
        `${actorName} updated ${targetName}'s role in group "${groupName}"${
          before.membershipRole ? ` from ${before.membershipRole}` : ''
        } to ${updated.role}`,
      );
      return updated;
    },
  );

  // ---- Admin & Telemetry Endpoints ----

  app.post(
    '/api/admin/invites',
    { preHandler: [requireAdmin] },
    async (request: AuthenticatedRequest, reply) => {
      const actor = request.authUser!;
      const invite = await authGroup.createInvite(
        actor,
        request.body,
        request.headers.origin,
      );
      loggerHandle.logger.info(
        {
          action: 'invite.created',
          userId: actor.id,
          username: actor.username,
          groupName: invite.groupName,
          assignedRole: invite.assignedRole,
          maxUses: invite.maxUses,
          expiresAt: invite.expiresAt,
        },
        `${actor.username} created QR invite for group "${invite.groupName}" (role ${invite.assignedRole}, maxUses ${invite.maxUses})`,
      );
      return reply.code(201).send(invite);
    },
  );

  app.get('/api/admin/invites', { preHandler: [requireAdmin] }, async (request: AuthenticatedRequest) => {
    return authGroup.listInvites(request.authUser!);
  });

  app.delete(
    '/api/admin/invites/:token',
    { preHandler: [requireAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const { token } = request.params as { token: string };
      const res = await authGroup.deleteInvite(actor, token);
      loggerHandle.logger.info(
        {
          action: 'invite.deleted',
          userId: actor.id,
          username: actor.username,
          token,
        },
        `${actor.username} deleted invite token ${token}`,
      );
      return res;
    },
  );

  app.get('/api/admin/telemetry', { preHandler: [requireHostAdmin] }, async () => {
    return telemetryQuery.getSystemTelemetry();
  });

  app.get('/api/admin/registration-requests', { preHandler: [requireHostAdmin] }, async () => {
    return registrationRequests.listForAdmin();
  });

  app.delete(
    '/api/admin/users/:userId',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const { userId } = request.params as { userId: string };
      const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidPattern.test(userId)) {
        throw new DomainError(400, 'Invalid userId');
      }
      if (userId === actor.id) {
        throw new DomainError(400, 'You cannot remove your own active host admin profile');
      }
      const mediaStorageKeys = await listMediaStorageKeysForUser(pool, userId).catch(() => []);
      const removed = await authGroupStore.deleteAccountById(userId);
      if (!removed) {
        throw new DomainError(404, 'Account not found');
      }
      await sessionStore.markAccountRemoved(removed.id, removed.email, mediaStorageKeys);
      loggerHandle.logger.info(
        {
          action: 'account.deleted_by_admin',
          userId: actor.id,
          username: actor.username,
          removedUserId: removed.id,
          removedUsername: removed.username,
          removedEmail: removed.email,
        },
        `${actor.username} removed profile ${removed.username} (${removed.email}) from server`,
      );
      return { ok: true, removedUserId: removed.id, email: removed.email, username: removed.username };
    },
  );

  app.post(
    '/api/admin/registration-requests/:id/approve',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const { id } = request.params as { id: string };
      const result = await registrationRequests.approveRequest(id, actor.id);
      loggerHandle.logger.info(
        {
          action: 'registration_request.approved',
          userId: actor.id,
          username: actor.username,
          requestId: result.request.id,
          approvedUserId: result.user.id,
          approvedEmail: result.user.email,
          approvedUsername: result.user.username,
          requesterIp: result.request.requesterIp,
          groupName: result.joinedGroup?.groupName ?? null,
        },
        `${actor.username} approved account request for ${result.user.username} (${result.user.email})`,
      );
      return result;
    },
  );

  app.post(
    '/api/admin/registration-requests/:id/deny',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const { id } = request.params as { id: string };
      const result = await registrationRequests.denyRequest(id, actor.id);
      loggerHandle.logger.info(
        {
          action: 'registration_request.denied',
          userId: actor.id,
          username: actor.username,
          requestId: result.request.id,
          deniedEmail: result.request.email,
          requesterIp: result.request.requesterIp,
        },
        `${actor.username} denied account request for ${result.request.username} (${result.request.email})`,
      );
      return result;
    },
  );

  app.get('/api/admin/logs/recent', { preHandler: [requireHostAdmin] }, async () => {
    const retention = await loadLogRetentionSettings(redis, { maxStorageMb: maxLogStorageMb });
    const fetchLimit = Math.min(1000, Math.max(50, retention.maxRecentEntries));
    return telemetryQuery.getRecentLogs(fetchLimit);
  });

  app.get('/api/admin/logs/retention', { preHandler: [requireHostAdmin] }, async () => {
    const settings = await loadLogRetentionSettings(redis, { maxStorageMb: maxLogStorageMb });
    return { settings };
  });

  app.patch(
    '/api/admin/logs/retention',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const parsed = UpdateLogRetentionSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new DomainError(400, 'Invalid log retention settings', parsed.error.flatten());
      }
      const settings = await saveLogRetentionSettings(redis, parsed.data, {
        maxStorageMb: maxLogStorageMb,
      });
      const pruned = await pruneLogArtifacts({
        logDir: !options.disableFileLog && settings.autoPruneDiskLogs ? logDir : undefined,
        redis,
        settings,
      });
      loggerHandle.logger.info(
        {
          action: 'logs.retention_updated',
          userId: actor.id,
          username: actor.username,
          retentionDays: settings.retentionDays,
          maxFilesPerService: settings.maxFilesPerService,
          maxRecentEntries: settings.maxRecentEntries,
          maxStorageMb: settings.maxStorageMb,
          autoPruneDiskLogs: settings.autoPruneDiskLogs,
        },
        `${actor.username} updated log retention (${settings.retentionDays}d, ${settings.maxFilesPerService} files/service, ${settings.maxRecentEntries} live entries, ${settings.maxStorageMb} MB alert limit)`,
      );
      return { settings, ...pruned };
    },
  );

  app.post(
    '/api/admin/logs/prune',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const settings = await loadLogRetentionSettings(redis, { maxStorageMb: maxLogStorageMb });
      const result = await pruneLogArtifacts({
        logDir: options.disableFileLog ? undefined : logDir,
        redis,
        settings,
      });
      loggerHandle.logger.info(
        {
          action: 'logs.pruned',
          userId: actor.id,
          username: actor.username,
          deletedFiles: result.deletedFiles,
          freedBytes: result.freedBytes,
          trimmedRedisEntries: result.trimmedRedisEntries,
        },
        `${actor.username} pruned expired logs (deleted ${result.deletedFiles} files, trimmed ${result.trimmedRedisEntries} buffer entries)`,
      );
      return { settings, ...result };
    },
  );

  app.get(
    '/api/admin/resource-limits',
    { preHandler: [requireHostAdmin] },
    async () => {
      const settings = await loadResourceLimitsSettings(redis, resourceLimitsDefaults);
      return { settings };
    },
  );

  app.patch(
    '/api/admin/resource-limits',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const parsed = UpdateResourceLimitsSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new DomainError(400, 'Invalid resource limits settings', parsed.error.flatten());
      }
      const settings = await saveResourceLimitsSettings(
        redis,
        parsed.data,
        resourceLimitsDefaults,
      );
      loggerHandle.logger.info(
        {
          action: 'resource.limits_updated',
          userId: actor.id,
          username: actor.username,
          maxDatabaseMb: settings.maxDatabaseMb,
          perUserMaxLocationMb: settings.perUserMaxLocationMb,
          perUserMaxPoints: settings.perUserMaxPoints,
          locationRetentionDays: settings.locationRetentionDays,
          messageRetentionDays: settings.messageRetentionDays,
          placeEventRetentionDays: settings.placeEventRetentionDays,
          resolvedRequestRetentionDays: settings.resolvedRequestRetentionDays,
          maxMapStorageMb: settings.maxMapStorageMb,
          maxAttachmentMb: settings.maxAttachmentMb,
          maxVideoSnippetMb: settings.maxVideoSnippetMb,
          maxMediaStorageMb: settings.maxMediaStorageMb,
          autoTrimOnQuota: settings.autoTrimOnQuota,
        },
        `${actor.username} updated resource allocation limits (DB cap ${settings.maxDatabaseMb || 'unlimited'} MB, per-user ${settings.perUserMaxPoints || 'unlimited'} pts / ${settings.perUserMaxLocationMb || 'unlimited'} MB, map cap ${settings.maxMapStorageMb || 'unlimited'} MB, media cap ${settings.maxMediaStorageMb || 'unlimited'} MB, max photo/file ${settings.maxAttachmentMb} MB, max video ${settings.maxVideoSnippetMb} MB)`,
      );
      return { settings };
    },
  );

  app.post(
    '/api/admin/resource-limits/prune',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const body = (request.body ?? {}) as { vacuum?: unknown };
      const vacuum = body?.vacuum === true;
      const settings = await loadResourceLimitsSettings(redis, resourceLimitsDefaults);
      const result = await pruneResourceTables(pool, {
        locationRetentionDays: settings.locationRetentionDays,
        messageRetentionDays: settings.messageRetentionDays,
        placeEventRetentionDays: settings.placeEventRetentionDays,
        resolvedRequestRetentionDays: settings.resolvedRequestRetentionDays,
        vacuum,
      });
      if (result.deletedAttachmentStorageKeys.length > 0) {
        await redis
          .publish(
            MEDIA_CLEANUP_CHANNEL,
            JSON.stringify({ storageKeys: result.deletedAttachmentStorageKeys }),
          )
          .catch(() => {});
      }
      for (const trim of result.locationTrims) {
        await recordAdminNotice(redis, {
          kind: 'quota_trim',
          userId: trim.userId,
          username: trim.username,
          deletedPoints: trim.deletedPoints,
          rangeStart: trim.rangeStart,
          rangeEnd: trim.rangeEnd,
          scope: 'retention',
        }).catch(() => {});
      }
      loggerHandle.logger.info(
        {
          action: 'resource.pruned',
          userId: actor.id,
          username: actor.username,
          deletedLocations: result.deletedLocations,
          deletedMessages: result.deletedMessages,
          deletedPlaceEvents: result.deletedPlaceEvents,
          deletedLocationRequests: result.deletedLocationRequests,
          deletedRegistrationRequests: result.deletedRegistrationRequests,
          vacuumed: result.vacuumed,
        },
        `${actor.username} ran database cleanup (deleted ${result.deletedLocations} pings, ${result.deletedMessages} messages, ${result.deletedPlaceEvents} geofence events${result.vacuumed ? ', vacuumed tables' : ''})`,
      );
      return {
        settings,
        deletedLocations: result.deletedLocations,
        deletedMessages: result.deletedMessages,
        deletedPlaceEvents: result.deletedPlaceEvents,
        deletedLocationRequests: result.deletedLocationRequests,
        deletedRegistrationRequests: result.deletedRegistrationRequests,
        vacuumed: result.vacuumed,
      };
    },
  );

  app.delete(
    '/api/admin/notices/:noticeId',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const { noticeId } = request.params as { noticeId: string };
      const dismissed = await dismissAdminNotice(redis, noticeId);
      if (!dismissed) {
        throw new DomainError(404, 'Admin notice not found');
      }
      loggerHandle.logger.info(
        {
          action: 'admin.notice_dismissed',
          userId: actor.id,
          username: actor.username,
          noticeId,
        },
        `${actor.username} dismissed admin notice ${noticeId}`,
      );
      return { ok: true, noticeId };
    },
  );

  app.delete(
    '/api/admin/notices',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const cleared = await dismissAllAdminNotices(redis);
      loggerHandle.logger.info(
        {
          action: 'admin.notices_cleared',
          userId: actor.id,
          username: actor.username,
          cleared,
        },
        `${actor.username} cleared ${cleared} admin notice(s)`,
      );
      return { ok: true, cleared };
    },
  );

  app.get(
    '/api/admin/login-appearance',
    { preHandler: [requireHostAdmin] },
    async () => {
      const rawBackground = await getServerSetting(pool, LOGIN_BACKGROUND_SETTING_KEY);
      return {
        loginBackgroundUrl: isSafeLoginBackgroundUrl(rawBackground) ? rawBackground : null,
      };
    },
  );

  app.patch(
    '/api/admin/login-appearance',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const parsed = UpdateLoginAppearanceSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new DomainError(400, 'Invalid login background image', parsed.error.flatten());
      }
      const nextUrl = parsed.data.loginBackgroundUrl;
      await setServerSetting(pool, LOGIN_BACKGROUND_SETTING_KEY, nextUrl, actor.id);
      loggerHandle.logger.info(
        {
          action: 'admin.login_background_updated',
          userId: actor.id,
          username: actor.username,
          hasBackground: Boolean(nextUrl),
          sourceType: !nextUrl ? 'cleared' : nextUrl.startsWith('data:') ? 'upload' : 'url',
        },
        nextUrl
          ? `${actor.username} updated the login screen background photo`
          : `${actor.username} reset the login screen background photo to default`,
      );
      return { loginBackgroundUrl: nextUrl };
    },
  );

  app.get(
    '/api/auth/feature-policies',
    { preHandler: [requireAuth] },
    async () => {
      const [policies, scheduled] = await Promise.all([
        getFeaturePolicies(pool),
        systemUpdater.getScheduledUpdate(),
      ]);
      const soundStatus = soundLibrary.getStatus(policies.soundLibraryEnabled);
      return {
        policies,
        soundLibrary: soundStatus,
        scheduledUpdateFor: scheduled?.scheduledFor ?? null,
      };
    },
  );

  app.get(
    '/api/auth/sound-library/status',
    { preHandler: [requireAuth] },
    async () => {
      const policies = await getFeaturePolicies(pool);
      return {
        status: soundLibrary.getStatus(policies.soundLibraryEnabled),
      };
    },
  );

  app.get(
    '/api/auth/sound-library/sounds/:pack/:fileName',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const policies = await getFeaturePolicies(pool);
      if (!policies.soundLibraryEnabled) {
        return reply.code(403).send({ error: 'UI SFX sound library is disabled by Host Admin' });
      }
      const { pack, fileName } = request.params as { pack: string; fileName: string };
      const asset = await soundLibrary.readSoundAsset(pack, fileName);
      if (!asset) {
        return reply.code(404).send({ error: 'Sound cue asset not found' });
      }
      reply.header('Content-Type', asset.contentType);
      reply.header('Cache-Control', 'private, max-age=86400');
      return reply.send(asset.buffer);
    },
  );

  app.get(
    '/api/admin/sound-library',
    { preHandler: [requireHostAdmin] },
    async () => {
      const policies = await getFeaturePolicies(pool);
      return {
        status: soundLibrary.getStatus(policies.soundLibraryEnabled),
      };
    },
  );

  app.post(
    '/api/admin/sound-library/download',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest, reply) => {
      const actor = request.authUser!;
      const policies = await getFeaturePolicies(pool);
      const status = await soundLibrary.startDownload(policies.soundLibraryEnabled);
      loggerHandle.logger.info(
        {
          action: 'admin.sound_library_download_started',
          userId: actor.id,
          username: actor.username,
          status: status.status,
        },
        `${actor.username} initiated UI SFX sound pack download`,
      );
      return reply.code(202).send({ status });
    },
  );

  app.delete(
    '/api/admin/sound-library',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      let policies = await getFeaturePolicies(pool);
      if (policies.soundLibraryEnabled) {
        policies = await setFeaturePolicies(
          pool,
          {
            ...policies,
            soundLibraryEnabled: false,
          },
          actor.id,
        );
      }
      const status = await soundLibrary.deletePacks(policies.soundLibraryEnabled);
      loggerHandle.logger.info(
        {
          action: 'admin.sound_library_deleted',
          userId: actor.id,
          username: actor.username,
        },
        `${actor.username} removed downloaded UI SFX sound packs`,
      );
      return { status, policies };
    },
  );

  app.get(
    '/api/admin/feature-policies',
    { preHandler: [requireHostAdmin] },
    async () => {
      const policies = await getFeaturePolicies(pool);
      return { policies };
    },
  );

  app.patch(
    '/api/admin/feature-policies',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const parsed = UpdateFeaturePoliciesSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new DomainError(400, 'Invalid feature policies update', parsed.error.flatten());
      }
      const current = await getFeaturePolicies(pool);
      const next = await setFeaturePolicies(
        pool,
        {
          shareLinksEnabled: parsed.data.shareLinksEnabled ?? current.shareLinksEnabled,
          trackerTokensEnabled: parsed.data.trackerTokensEnabled ?? current.trackerTokensEnabled,
          tileDownloadPolicy: parsed.data.tileDownloadPolicy ?? current.tileDownloadPolicy,
          soundLibraryEnabled: parsed.data.soundLibraryEnabled ?? current.soundLibraryEnabled,
        },
        actor.id,
      );
      loggerHandle.logger.info(
        {
          action: 'admin.feature_policies_updated',
          userId: actor.id,
          username: actor.username,
          shareLinksEnabled: next.shareLinksEnabled,
          trackerTokensEnabled: next.trackerTokensEnabled,
          tileDownloadPolicy: next.tileDownloadPolicy,
          soundLibraryEnabled: next.soundLibraryEnabled,
        },
        `${actor.username} updated Host Admin feature policies (shareLinks=${next.shareLinksEnabled ? 'on' : 'off'}, trackerTokens=${next.trackerTokensEnabled ? 'on' : 'off'}, tileDownload=${next.tileDownloadPolicy}, soundLibrary=${next.soundLibraryEnabled ? 'on' : 'off'})`,
      );
      return { policies: next };
    },
  );

  app.get(
    '/api/admin/tracker-tokens',
    { preHandler: [requireHostAdmin] },
    async () => {
      const keys: string[] = [];
      let cursor = '0';
      do {
        const [nextCursor, batch] = await redis.scan(
          cursor,
          'MATCH',
          `${TRACKER_JTI_USER_PREFIX}*`,
          'COUNT',
          200,
        );
        cursor = nextCursor;
        keys.push(...batch);
      } while (cursor !== '0');

      const entries: Array<{ userId: string; jti: string; ttlSeconds: number }> = [];
      for (const key of keys) {
        const userId = key.slice(TRACKER_JTI_USER_PREFIX.length);
        const [jti, ttl] = await Promise.all([redis.get(key), redis.ttl(key)]);
        if (jti && ttl > 0) {
          entries.push({ userId, jti, ttlSeconds: ttl });
        }
      }

      if (entries.length === 0) {
        return { tokens: [] as AdminTrackerTokenItem[] };
      }

      const userIds = entries.map((e) => e.userId);
      const usersRes = await pool.query<{ id: string; username: string; email: string }>(
        'SELECT id, username, email FROM users WHERE id = ANY($1::uuid[])',
        [userIds],
      );
      const userMap = new Map(usersRes.rows.map((u) => [u.id, u]));

      const nowMs = Date.now();
      const tokens: AdminTrackerTokenItem[] = [];
      for (const entry of entries) {
        const account = userMap.get(entry.userId);
        if (!account) continue;
        const overland = await getOverlandStatusView(redis, entry.userId, entry.jti);
        tokens.push({
          userId: account.id,
          username: account.username,
          email: account.email,
          ttlSeconds: entry.ttlSeconds,
          expiresAt: new Date(nowMs + entry.ttlSeconds * 1000).toISOString(),
          overland,
        });
      }
      tokens.sort((a, b) => a.username.localeCompare(b.username));
      return { tokens };
    },
  );

  app.delete(
    '/api/admin/tracker-tokens/:userId',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const { userId } = request.params as { userId: string };
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
        throw new DomainError(400, 'Invalid userId');
      }
      await authGroup.revokeTrackerToken(userId);
      const currentState = await loadOverlandUserState(redis, userId);
      await saveOverlandUserState(redis, userId, {
        ...currentState,
        batterySaverActive: false,
      });
      const targetRes = await pool.query<{ username: string; email: string }>(
        'SELECT username, email FROM users WHERE id = $1',
        [userId],
      );
      const target = targetRes.rows[0];
      loggerHandle.logger.info(
        {
          action: 'admin.tracker_token_revoked',
          userId: actor.id,
          username: actor.username,
          targetUserId: userId,
          targetUsername: target?.username ?? null,
        },
        `${actor.username} revoked tracker token for ${target?.username ?? userId}`,
      );
      return { revoked: true, userId };
    },
  );

  app.post(
    '/api/admin/tracker-tokens/:userId/overland-preset',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const { userId } = request.params as { userId: string };
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
        throw new DomainError(400, 'Invalid userId');
      }
      const parsed = AdminPushOverlandPresetSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new DomainError(400, 'Invalid Overland preset payload', parsed.error.flatten());
      }
      const status = await authGroup.getTrackerTokenStatus(userId);
      if (!status.active || !status.jti) {
        throw new DomainError(404, 'No active tracker token found for this user');
      }
      const currentState = await loadOverlandUserState(redis, userId);
      const nextAuto = parsed.data.autoBatterySaver ?? currentState.autoBatterySaver;
      await saveOverlandUserState(redis, userId, {
        ...currentState,
        savedPreset: parsed.data.preset,
        autoBatterySaver: nextAuto,
        batterySaverActive: false,
      });
      await armOverlandPendingSet(redis, {
        jti: status.jti,
        preset: parsed.data.preset,
        reason: 'admin_push',
        ttlSeconds: status.ttlSeconds,
        queuedByUserId: actor.id,
      });
      const overland = await getOverlandStatusView(redis, userId, status.jti);
      const targetRes = await pool.query<{ username: string }>(
        'SELECT username FROM users WHERE id = $1',
        [userId],
      );
      const targetUsername = targetRes.rows[0]?.username ?? userId;
      loggerHandle.logger.info(
        {
          action: 'admin.overland_preset_pushed',
          userId: actor.id,
          username: actor.username,
          targetUserId: userId,
          targetUsername,
          preset: parsed.data.preset,
          reason: 'admin_push',
          autoBatterySaver: nextAuto,
        },
        `${actor.username} queued Overland preset "${parsed.data.preset}" for ${targetUsername}`,
      );
      return { queued: true, userId, overland };
    },
  );

  app.post(
    '/api/admin/system/update/schedule',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const status = await systemUpdater.scheduleUpdate(
        { id: actor.id, username: actor.username },
        request.body,
      );
      loggerHandle.logger.info(
        {
          action: 'system.update_scheduled',
          userId: actor.id,
          username: actor.username,
          scheduledFor: status.scheduledUpdate?.scheduledFor ?? null,
          rebuildEvenIfCurrent: status.scheduledUpdate?.rebuildEvenIfCurrent ?? false,
        },
        `${actor.username} scheduled a system update & restart for ${status.scheduledUpdate?.scheduledFor ?? 'unknown'}`,
      );
      return status;
    },
  );

  app.delete(
    '/api/admin/system/update/schedule',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const status = await systemUpdater.cancelScheduledUpdate({
        id: actor.id,
        username: actor.username,
      });
      loggerHandle.logger.info(
        {
          action: 'system.update_schedule_cancelled',
          userId: actor.id,
          username: actor.username,
        },
        `${actor.username} cancelled the scheduled system update & restart`,
      );
      return status;
    },
  );

  app.post(
    '/api/admin/system/update/dismiss',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const status = await systemUpdater.dismissError();
      loggerHandle.logger.info(
        {
          action: 'system.update_error_dismissed',
          userId: actor.id,
          username: actor.username,
        },
        `${actor.username} dismissed the system update status banner`,
      );
      return status;
    },
  );

  app.get(
    '/api/admin/system/update',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const query = (request.query ?? {}) as { refresh?: string };
      const refresh = query.refresh === '1' || query.refresh === 'true';
      const status = await systemUpdater.getStatus(refresh);
      if (refresh) {
        loggerHandle.logger.info(
          {
            action: 'system.update_checked',
            userId: actor.id,
            username: actor.username,
            commitsBehind: status.commitsBehind,
            updateAvailable: status.updateAvailable,
          },
          `${actor.username} checked for system updates (${status.commitsBehind} commit(s) behind)`,
        );
      }
      return status;
    },
  );

  app.post(
    '/api/admin/system/update',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest, reply) => {
      const actor = request.authUser!;
      const result = await systemUpdater.triggerUpdate(request.body);
      loggerHandle.logger.info(
        {
          action: 'system.update_started',
          userId: actor.id,
          username: actor.username,
          phase: result.status.phase,
          targetCommit: result.status.targetCommit,
        },
        `${actor.username} triggered a remote system update (${result.status.phase})`,
      );
      return reply.code(result.statusCode).send(result.status);
    },
  );

  // ---- Dynamic Map Region Coverage & PMTiles Download Endpoints ----

  app.get('/api/maps/regions', async () => {
    const [regions, featurePolicies, tileDownloadPolicy] = await Promise.all([
      mapRegions.listRegions(),
      getFeaturePolicies(pool),
      mapRegions.resolveTileDownloadPolicy(),
    ]);
    return {
      regions,
      jobs: mapRegions.listJobs(),
      allowMemberDownloads: tileDownloadPolicy !== 'disabled',
      tileDownloadPolicy,
      featurePolicies,
    };
  });

  app.get('/api/maps/requests/me', { preHandler: [requireAuth] }, async (request: AuthenticatedRequest) => {
    return mapRegions.getManualRequestStatusForUser(request.authUser!.id);
  });

  app.get('/api/admin/maps/requests', { preHandler: [requireHostAdmin] }, async () => {
    const requests = await mapRegions.listManualRequests();
    return { requests };
  });

  app.post(
    '/api/admin/maps/requests/:requestId/approve',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const { requestId } = request.params as { requestId: string };
      const res = await mapRegions.approveManualRequest(
        { id: actor.id, username: actor.username, role: actor.role },
        requestId,
      );
      loggerHandle.logger.info(
        {
          action: 'map.download_request_approved',
          userId: actor.id,
          username: actor.username,
          requestId,
          requesterId: res.request.requesterId,
          requesterUsername: res.request.requesterUsername,
          jobId: res.job?.id ?? null,
          cityName: res.request.displayName ?? res.request.cityName,
        },
        `${actor.username} approved manual tile download request from ${res.request.requesterUsername} (${res.request.displayName ?? res.request.cityName ?? `${res.request.latitude.toFixed(2)}, ${res.request.longitude.toFixed(2)}`})`,
      );
      return res;
    },
  );

  app.post(
    '/api/admin/maps/requests/:requestId/deny',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const { requestId } = request.params as { requestId: string };
      const res = await mapRegions.denyManualRequest(
        { id: actor.id, username: actor.username, role: actor.role },
        requestId,
      );
      loggerHandle.logger.info(
        {
          action: 'map.download_request_denied',
          userId: actor.id,
          username: actor.username,
          requestId,
          requesterId: res.request.requesterId,
          requesterUsername: res.request.requesterUsername,
          cityName: res.request.displayName ?? res.request.cityName,
        },
        `${actor.username} denied manual tile download request from ${res.request.requesterUsername}`,
      );
      return res;
    },
  );

  app.get('/api/maps/jobs', { preHandler: [requireAuth] }, async () => {
    return { jobs: mapRegions.listJobs() };
  });

  app.get('/api/maps/jobs/:jobId', { preHandler: [requireAuth] }, async (request) => {
    const { jobId } = request.params as { jobId: string };
    return { job: mapRegions.getJob(jobId) };
  });

  const handleCityDownloadRequest = async (
    request: AuthenticatedRequest,
    reply: FastifyReply,
  ) => {
    const actor = request.authUser!;
    const body = (request.body ?? {}) as { latitude?: number; longitude?: number };
    const result = await mapRegions.requestCityDownload(
      { id: actor.id, role: actor.role, username: actor.username },
      request.body,
    );
    if (result.alreadyCovered) {
      loggerHandle.logger.info(
        {
          action: 'map.download_skipped_covered',
          userId: actor.id,
          username: actor.username,
          latitude: body.latitude,
          longitude: body.longitude,
          regionId: result.region?.id,
          regionName: result.region?.displayName ?? result.region?.name,
        },
        `${actor.username} checked map coverage at (${body.latitude}, ${body.longitude}) — already covered by ${result.region?.displayName ?? result.region?.name ?? 'region'}`,
      );
      return reply.code(200).send(result);
    }
    if (result.pendingApproval && result.request) {
      loggerHandle.logger.info(
        {
          action: 'map.download_request_submitted',
          userId: actor.id,
          username: actor.username,
          requestId: result.request.id,
          latitude: result.request.latitude,
          longitude: result.request.longitude,
          cityName: result.request.displayName ?? result.request.cityName,
        },
        `${actor.username} submitted a manual tile download request for "${result.request.displayName ?? result.request.cityName ?? `${result.request.latitude.toFixed(2)}, ${result.request.longitude.toFixed(2)}`}" awaiting Host Admin approval`,
      );
      return reply.code(202).send(result);
    }
    loggerHandle.logger.info(
      {
        action: 'map.download_requested',
        userId: actor.id,
        username: actor.username,
        jobId: result.job?.id,
        cityName: result.job?.displayName ?? result.job?.cityName,
        bbox: result.job?.bbox,
      },
      `${actor.username} requested server PMTiles download for "${result.job?.displayName ?? result.job?.cityName ?? 'city'}"`,
    );
    return reply.code(202).send(result);
  };

  app.post('/api/maps/download', { preHandler: [requireAuth] }, handleCityDownloadRequest);
  app.post(
    '/api/admin/maps/regions/request',
    { preHandler: [requireAuth] },
    handleCityDownloadRequest,
  );

  app.post(
    '/api/maps/download-world-overview',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest, reply) => {
      const actor = request.authUser!;
      const result = await mapRegions.requestWorldOverviewDownload({
        id: actor.id,
        role: actor.role,
      });
      if (result.alreadyCovered) {
        return reply.code(200).send(result);
      }
      loggerHandle.logger.info(
        {
          action: 'map.world_overview_download_requested',
          userId: actor.id,
          username: actor.username,
          jobId: result.job?.id,
        },
        `${actor.username} requested global z0-z5 World Overview PMTiles download`,
      );
      return reply.code(202).send(result);
    },
  );

  app.delete(
    '/api/maps/regions/:regionId',
    { preHandler: [requireHostAdmin] },
    async (request: AuthenticatedRequest) => {
      const actor = request.authUser!;
      const { regionId } = request.params as { regionId: string };
      const res = await mapRegions.deleteRegion(regionId);
      loggerHandle.logger.info(
        {
          action: 'map.region_deleted',
          userId: actor.id,
          username: actor.username,
          regionId,
        },
        `${actor.username} deleted downloaded map region "${regionId}"`,
      );
      return res;
    },
  );

  app.get('/api/maps/tiles/:z/:x/:y', async (request, reply) => {
    const params = request.params as { z: string; x: string; y: string };
    const z = Number.parseInt(params.z, 10);
    const x = Number.parseInt(params.x, 10);
    const y = Number.parseInt(params.y.replace(/\.(pbf|mvt)$/i, ''), 10);
    if (!Number.isFinite(z) || !Number.isFinite(x) || !Number.isFinite(y)) {
      return reply.code(400).send({ error: 'Invalid tile coordinates' });
    }
    const tile = await mapRegions.getCompositeTile(z, x, y);
    if (!tile) {
      reply.header('Cache-Control', 'public, max-age=300');
      return reply.code(204).send();
    }
    reply.header('Content-Type', 'application/x-protobuf');
    reply.header('Cache-Control', 'public, max-age=3600');
    return reply.send(Buffer.from(tile));
  });

  app.get('/api/admin/logs/stream', { websocket: true }, async (socket, request) => {
    const query = request.query as { token?: string };
    const rawToken = query.token ?? extractBearerToken(request.headers.authorization);

    if (!rawToken) {
      socket.close(1008, 'Missing token');
      return;
    }

    try {
      const decoded = await tokenService.verifyAccessToken(rawToken);
      if (decoded.role !== 'HOST_ADMIN') {
        socket.close(1008, 'Forbidden');
        return;
      }
    } catch {
      socket.close(1008, 'Unauthorized');
      return;
    }

    const recent = await redis.lrange(LOGS_RING_KEY, 0, 99);
    for (const entry of recent.reverse()) {
      socket.send(entry);
    }

    const subscriber = new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      enableReadyCheck: false,
    });
    subscriber.on('error', (err) => {
      loggerHandle.logger.error({ err }, 'log stream subscriber error');
    });
    subscriber.on('message', (_channel, message) => {
      if (socket.readyState === 1) {
        socket.send(message);
      }
    });
    await subscriber.subscribe(LOGS_STREAM_CHANNEL);

    socket.on('close', () => {
      void subscriber.quit().catch(() => subscriber.disconnect());
    });
  });

  const heartbeat = startServiceHeartbeat({
    service: 'auth-admin-service',
    redis,
    version: resolvedServerVersion,
    mounts: [
      { mountLabel: 'logs', path: logDir },
      { mountLabel: 'tiles', path: mapRegions.tilesDir },
    ],
  });

  app.addHook('onClose', async () => {
    clearInterval(pruneInterval);
    systemUpdater.dispose();
    await heartbeat.stop();
    await mapRegions.close();
    await loggerHandle.close();
    await redis.quit().catch(() => redis.disconnect());
    await pool.end();
  });

  return { app, pool, redis, loggerHandle };
}

/**
 * main for auth server for the admin
 */
async function main() {
  const port = Number.parseInt(process.env.PORT ?? process.env.AUTH_ADMIN_PORT ?? '4001', 10);
  const { app, loggerHandle } = await createAuthAdminServer();
  registerGracefulShutdown(app, loggerHandle.logger, 'auth-admin-service');
  await app.listen({ port, host: '0.0.0.0' }); // listen to local and port
  loggerHandle.logger.info({ port }, 'auth-admin-service listening');
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error('auth-admin-service fatal error:', err);
    process.exit(1);
  });
}
