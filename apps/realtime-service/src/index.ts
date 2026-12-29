import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { createAdapter } from '@socket.io/redis-adapter';
import Fastify, { FastifyInstance, FastifyReply } from 'fastify';
import { Redis } from 'ioredis';
import pg from 'pg';
import { Server as SocketIOServer, Socket } from 'socket.io';
import {
  autoLinkMediaToActiveTrips,
  createPool,
  createTrip,
  deleteTrip,
  enforceLocationQuotas,
  getAttachmentByIdRecord,
  getFeaturePolicies,
  getLocationVideoSnippetById,
  getMediaDatabaseSummary,
  getTripDetail,
  insertMessageAttachmentRecord,
  listAndDeleteOrphanAttachments,
  listGroupTrips,
  pinTripAssetWithQuota,
  resolveAuditContext,
  runMigrations,
  snapshotTripTrailWithQuota,
  stripAttachmentStorageKey,
  tombstoneTripAssetsForLocationVideo,
  TripQuotaExceededError,
  unpinTripAsset,
  updateTrip,
  upsertTripRsvp,
} from '@loved-ones/db';
import {
  AccountRemovedEventSchema,
  consumeOverlandPendingSet,
  CreateTripSchema,
  DEFAULT_MAX_ATTACHMENT_BYTES,
  DEFAULT_MAX_VIDEO_SNIPPET_BYTES,
  evaluateOverlandAutoBatterySaver,
  extractOverlandBatteryTelemetry,
  JwtUserPayload,
  loadOverlandUserState,
  MemberPrivacyUpdatedSchema,
  MemberProfileUpdatedSchema,
  type OverlandRemoteSetPayload,
  parseHttpByteRange,
  PinTripAssetSchema,
  ResourceLimitsSettings,
  saveOverlandUserState,
  stripImageExifMetadata,
  TRIP_QUOTA_EXCEEDED_MESSAGE,
  UpdateTripSchema,
  UpsertTripRsvpSchema,
  validateMediaUpload,
} from '@loved-ones/shared';
import {
  attachAuthAndTelemetry,
  AuthenticatedRequest,
  createEventThrottle,
  createFastifyCorsDelegator,
  createRateLimiter,
  createTokenService,
  DomainError,
  extractBearerToken,
  isOriginAllowed,
  registerGracefulShutdown,
} from '@loved-ones/shared/auth';
import {
  createServiceLogger,
  LOGS_RING_KEY,
  LOGS_STREAM_CHANNEL,
  ServiceLoggerHandle,
} from '@loved-ones/shared/logger';
import {
  loadResourceLimitsSettings,
  MEDIA_CLEANUP_CHANNEL,
  recordAdminNotice,
  recordUserTelemetry,
  REMOVED_USER_PREFIX,
  startServiceHeartbeat,
  TRACKER_JTI_USER_PREFIX,
  trackUserSocket,
  USER_ACCOUNT_REMOVED_CHANNEL,
  USER_PRIVACY_UPDATED_CHANNEL,
  USER_PROFILE_UPDATED_CHANNEL,
} from '@loved-ones/shared/telemetry';
import {
  createMediaBlobStorage,
  MediaBlobStorage,
} from './adapters/attachment-storage.js';
import {
  PostgresRealtimeStore,
  SocketIoBroadcaster,
} from './adapters/postgres-socketio-adapters.js';
import { PostgresShareLinkStore } from './adapters/postgres-share-links-adapter.js';
import {
  PostgresPushSubscriptionStore,
  WebPushTransport,
} from './adapters/web-push-adapter.js';
import { PushNotificationsModule } from './domain/push-notifications-module.js';
import { RoadTrailMatcher } from './domain/road-trail-matcher.js';
import { ShareLinksModule } from './domain/share-links-module.js';
import { matchesIfNoneMatch, RealtimeModule } from './domain/realtime-module.js';

export interface RealtimeServiceOptions {
  databaseUrl?: string;
  redisUrl?: string;
  jwtSecret?: string;
  logDir?: string;
  tilesDir?: string;
  attachmentsDir?: string;
  mediaStorage?: MediaBlobStorage;
  disableFileLog?: boolean;
  disableRedisLog?: boolean;
  trustCloudflareHeaders?: boolean;
  rateLimit?: {
    disabled?: boolean;
    windowMs?: number;
    publicShareReadMax?: number;
    publicSharePingMax?: number;
  };
}

export async function createRealtimeServer(options: RealtimeServiceOptions = {}): Promise<{
  app: FastifyInstance;
  io: SocketIOServer;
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
  const logDir = options.logDir ?? process.env.LOG_DIR ?? path.resolve(process.cwd(), 'logs');

  const pool = createPool(databaseUrl);
  await runMigrations(pool);

  const loggerHandle = await createServiceLogger('realtime-service', {
    logDir,
    redisUrl,
    disableFile: options.disableFileLog,
    disableRedis: options.disableRedisLog,
  });

  const redis = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
  const pubClient = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
  const subClient = pubClient.duplicate({ enableReadyCheck: false });
  const logSubClient = new Redis(redisUrl, {
    maxRetriesPerRequest: 3,
    enableReadyCheck: false,
  });

  for (const [name, client] of [
    ['redis', redis],
    ['pubClient', pubClient],
    ['subClient', subClient],
    ['logSubClient', logSubClient],
  ] as const) {
    client.on('error', (err) => {
      loggerHandle.logger.error({ err, client: name }, 'redis client error');
    });
  }

  const app = Fastify({ logger: false, trustProxy: true });
  await app.register(cors, () =>
    createFastifyCorsDelegator({
      publicServerUrl: process.env.PUBLIC_SERVER_URL,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type', 'If-None-Match', 'If-Modified-Since', 'Range'],
      exposedHeaders: ['ETag', 'Last-Modified', 'Accept-Ranges', 'Content-Range', 'Content-Length'],
    }),
  );

  const mediaStorage =
    options.mediaStorage ??
    createMediaBlobStorage(options.attachmentsDir ?? process.env.ATTACHMENTS_DIR);
  const parsedMaxAttachmentMb = Number.parseFloat(process.env.MAX_ATTACHMENT_MB ?? '');
  const defaultMaxAttachmentMb =
    Number.isFinite(parsedMaxAttachmentMb) && parsedMaxAttachmentMb > 0
      ? Math.min(500, Math.max(1, parsedMaxAttachmentMb))
      : DEFAULT_MAX_ATTACHMENT_BYTES / (1024 * 1024);
  const parsedMaxVideoSnippetMb = Number.parseFloat(process.env.MAX_VIDEO_SNIPPET_MB ?? '');
  const defaultMaxVideoSnippetMb =
    Number.isFinite(parsedMaxVideoSnippetMb) && parsedMaxVideoSnippetMb > 0
      ? Math.min(500, Math.max(1, parsedMaxVideoSnippetMb))
      : DEFAULT_MAX_VIDEO_SNIPPET_BYTES / (1024 * 1024);
  const parsedMaxMediaStorageMb = Number.parseFloat(process.env.MAX_MEDIA_STORAGE_MB ?? '');
  const defaultMaxMediaStorageMb =
    Number.isFinite(parsedMaxMediaStorageMb) && parsedMaxMediaStorageMb >= 0
      ? Math.min(1_000_000, parsedMaxMediaStorageMb)
      : 0;
  const mediaLimitsDefaults: Partial<ResourceLimitsSettings> = {
    maxAttachmentMb: defaultMaxAttachmentMb,
    maxVideoSnippetMb: defaultMaxVideoSnippetMb,
    maxMediaStorageMb: defaultMaxMediaStorageMb,
  };
  const resolveLiveMediaLimits = async () =>
    loadResourceLimitsSettings(redis, mediaLimitsDefaults);
  const assertMediaStorageQuota = async (
    incomingBytes: number,
    limits: ResourceLimitsSettings,
  ): Promise<void> => {
    if (limits.maxMediaStorageMb <= 0) return;
    const quotaBytes = Math.round(limits.maxMediaStorageMb * 1024 * 1024);
    const [diskUsage, dbSummary] = await Promise.all([
      mediaStorage.computeUsageBytes().catch(() => 0),
      getMediaDatabaseSummary(pool).catch(() => null),
    ]);
    const usedBytes = Math.max(diskUsage, dbSummary?.totalBytes ?? 0);
    if (usedBytes + incomingBytes > quotaBytes) {
      throw new DomainError(
        413,
        `Server media storage quota reached (${limits.maxMediaStorageMb} MB limit). Contact your Host Admin or remove existing media.`,
      );
    }
  };

  // Accept application/geo+json (used by some GeoJSON tracker clients / proxies)
  app.addContentTypeParser(
    'application/geo+json',
    { parseAs: 'string' },
    (_req, body, done) => {
      try {
        done(null, body ? JSON.parse(String(body)) : {});
      } catch (err) {
        done(err as Error, undefined);
      }
    },
  );

  await app.register(multipart, {
    limits: {
      fileSize: 500 * 1024 * 1024,
      files: 1,
      fields: 24,
      fieldSize: 64 * 1024,
    },
  });

  app.setErrorHandler((err, request, reply) => {
    const errCode = (err as { code?: string } | undefined)?.code;
    if (errCode === 'FST_REQ_FILE_TOO_LARGE') {
      return reply.code(413).send({ error: 'Uploaded file exceeds maximum allowed size' });
    }
    if (
      errCode === 'FST_INVALID_MULTIPART_CONTENT_TYPE' ||
      errCode === 'FST_PARTS_LIMIT' ||
      errCode === 'FST_FILES_LIMIT' ||
      errCode === 'FST_FIELDS_LIMIT'
    ) {
      return reply
        .code(400)
        .send({ error: err instanceof Error ? err.message : 'Invalid multipart upload' });
    }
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
      return reply
        .code(err.statusCode)
        .send(err.details ? { error: err.message, details: err.details } : { error: err.message });
    }
    loggerHandle.logger.error({ err, method: request.method, url: request.url }, 'unhandled realtime error');
    return reply.code(500).send({ error: 'Internal server error' });
  });

  const groupNameCache = new Map<string, string>();
  const resolveGroupName = async (groupId: string): Promise<string> => {
    const cached = groupNameCache.get(groupId);
    if (cached) return cached;
    const ctx = await resolveAuditContext(pool, { groupId });
    if (ctx.groupName) {
      groupNameCache.set(groupId, ctx.groupName);
      return ctx.groupName;
    }
    return groupId;
  };
  const truncatePreview = (text: string, max = 140): string =>
    text.length > max ? `${text.slice(0, max - 1)}…` : text;

  const tokenService = createTokenService({ jwtSecret });
  const { requireAuth, requireIngestionAuth } = attachAuthAndTelemetry(app, {
    verifyAccessToken: (token) => tokenService.verifyAccessToken(token),
    verifyIngestionToken: (token) => tokenService.verifyIngestionToken(token),
    verifyTrackerJti: async (userId, jti) => {
      const activeJti = await redis.get(`${TRACKER_JTI_USER_PREFIX}${userId}`);
      return activeJti === jti;
    },
    verifyUserActive: async (userId) => !(await redis.get(`${REMOVED_USER_PREFIX}${userId}`)),
    recordTelemetry: (userId, elapsedMs, weight) =>
      recordUserTelemetry(redis, userId, elapsedMs, weight),
  });

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const assertUuid = (value: string, label: string): void => {
    if (!UUID_RE.test(value)) {
      throw new DomainError(400, `Invalid ${label}`);
    }
  };

  const parseMediaCookieToken = (cookieHeader: string | string[] | undefined): string | null => {
    const raw = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader;
    if (!raw) return null;
    for (const part of raw.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const name = part.slice(0, idx).trim();
      if (name !== 'lo_media') continue;
      const val = part.slice(idx + 1).trim();
      if (!val) return null;
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
    return null;
  };

  const requireMediaAuth = async (
    request: AuthenticatedRequest,
    reply: FastifyReply,
  ): Promise<void> => {
    const token =
      extractBearerToken(request.headers.authorization) ??
      parseMediaCookieToken(request.headers.cookie);
    if (!token) {
      await reply.code(401).send({ error: 'Unauthorized' });
      return;
    }
    try {
      const decoded = await tokenService.verifyAccessToken(token);
      if (await redis.get(`${REMOVED_USER_PREFIX}${decoded.id}`)) {
        await reply.code(401).send({
          error: 'Your account was removed from this server.',
          code: 'ACCOUNT_REMOVED',
        });
        return;
      }
      request.authUser = decoded;
    } catch {
      await reply.code(401).send({ error: 'Unauthorized' });
    }
  };

  const sendMediaStreamReply = async (
    request: AuthenticatedRequest,
    reply: FastifyReply,
    params: {
      storageKey: string;
      mimeType: string;
      filename: string;
      disposition: 'inline' | 'attachment';
    },
  ) => {
    const meta = mediaStorage.statMeta
      ? await mediaStorage.statMeta(params.storageKey)
      : null;
    const totalBytes = meta ? meta.size : await mediaStorage.statSize(params.storageKey);
    if (totalBytes === null) {
      throw new DomainError(404, 'Media file not found');
    }
    const mtimeMs = meta?.mtimeMs ?? 0;
    const etag = mtimeMs > 0 ? `"${totalBytes}-${Math.trunc(mtimeMs)}"` : `"${totalBytes}"`;
    const lastModified = mtimeMs > 0 ? new Date(mtimeMs).toUTCString() : undefined;

    const safeName = params.filename.replace(/["\\\r\n]/g, '_');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Cache-Control', 'private, max-age=3600, no-transform');
    reply.header('Accept-Ranges', 'bytes');
    reply.header('ETag', etag);
    if (lastModified) {
      reply.header('Last-Modified', lastModified);
    }
    reply.header('Content-Type', params.mimeType);
    reply.header('Content-Disposition', `${params.disposition}; filename="${safeName}"`);

    const ifRange =
      typeof request.headers['if-range'] === 'string' ? request.headers['if-range'].trim() : undefined;
    const rangeAllowed =
      !ifRange ||
      ifRange === etag ||
      ifRange === `W/${etag}` ||
      (lastModified !== undefined && ifRange === lastModified);

    const rangeHeader =
      rangeAllowed && typeof request.headers.range === 'string' ? request.headers.range : undefined;
    const parsedRange = parseHttpByteRange(rangeHeader, totalBytes);
    if (parsedRange?.status === 'unsatisfiable') {
      reply.header('Content-Range', `bytes */${totalBytes}`);
      return reply.code(416).send({ error: 'Requested range not satisfiable' });
    }
    if (parsedRange?.status === 'ok') {
      const res = await mediaStorage.read(params.storageKey, parsedRange.start, parsedRange.end);
      if (!res) {
        throw new DomainError(404, 'Media file not found');
      }
      const chunkLength = parsedRange.end - parsedRange.start + 1;
      reply.header('Content-Range', `bytes ${parsedRange.start}-${parsedRange.end}/${totalBytes}`);
      reply.header('Content-Length', chunkLength);
      return reply.code(206).send(res.stream);
    }

    const res = await mediaStorage.read(params.storageKey);
    if (!res) {
      throw new DomainError(404, 'Media file not found');
    }
    reply.header('Content-Length', totalBytes);
    return reply.code(200).send(res.stream);
  };

  const io = new SocketIOServer(app.server, {
    cors: {
      origin: true,
      credentials: true,
    },
    allowRequest: (req, callback) => {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
      const rawHost = req.headers['x-forwarded-host'] ?? req.headers.host;
      const reqHost = (Array.isArray(rawHost) ? rawHost[0] : rawHost)?.split(',')[0]?.trim();
      const allowed = isOriginAllowed(origin, reqHost, {
        publicServerUrl: process.env.PUBLIC_SERVER_URL,
      });
      callback(null, allowed);
    },
    adapter: createAdapter(pubClient, subClient),
  });

  const pushNotifications = new PushNotificationsModule({
    store: new PostgresPushSubscriptionStore(pool),
    transport: new WebPushTransport(),
  });

  const shareLinks = new ShareLinksModule({
    store: new PostgresShareLinkStore(pool),
    publicServerUrl: process.env.PUBLIC_SERVER_URL ?? '',
    isShareLinksEnabled: async () => {
      const policies = await getFeaturePolicies(pool);
      return policies.shareLinksEnabled;
    },
  });

  const resolveRequestOrigin = (request: {
    headers: Record<string, string | string[] | undefined>;
  }): string | undefined => {
    const originHeader = request.headers.origin;
    if (typeof originHeader === 'string' && originHeader && originHeader !== 'null') {
      return originHeader;
    }
    const host = request.headers['x-forwarded-host'] ?? request.headers.host;
    if (typeof host === 'string' && host.trim()) {
      const proto = request.headers['x-forwarded-proto'];
      const scheme = typeof proto === 'string' && proto.trim() ? proto.split(',')[0].trim() : 'http';
      return `${scheme}://${host.split(',')[0].trim()}`;
    }
    return undefined;
  };

  const roadMatcher = new RoadTrailMatcher({
    tilesDir: options.tilesDir ?? process.env.TILES_DIR,
  });
  let lastGlobalTrimAt = 0;

  const realtime = new RealtimeModule({
    store: new PostgresRealtimeStore(pool, redis),
    broadcaster: new SocketIoBroadcaster(io),
    roadMatcher,
    onLocationIngested: async (userId) => {
      const limits = await loadResourceLimitsSettings(redis);
      if (!limits.autoTrimOnQuota) return;
      const perUserMaxPoints = limits.perUserMaxPoints;
      const perUserMaxLocationBytes = Math.round(limits.perUserMaxLocationMb * 1024 * 1024);
      const maxDatabaseBytes = Math.round(limits.maxDatabaseMb * 1024 * 1024);
      if (perUserMaxPoints <= 0 && perUserMaxLocationBytes <= 0 && maxDatabaseBytes <= 0) {
        return;
      }

      const nowMs = Date.now();
      const allowGlobalTrim = nowMs - lastGlobalTrimAt >= 60_000;
      const { trims, globalTrimmed } = await enforceLocationQuotas(pool, {
        userId,
        perUserMaxPoints,
        perUserMaxLocationBytes,
        maxDatabaseBytes,
        allowGlobalTrim,
      });
      if (globalTrimmed) {
        lastGlobalTrimAt = nowMs;
      }

      for (const trim of trims) {
        const notice = await recordAdminNotice(redis, {
          kind: 'quota_trim',
          userId: trim.userId,
          username: trim.username,
          deletedPoints: trim.deletedPoints,
          rangeStart: trim.rangeStart,
          rangeEnd: trim.rangeEnd,
          scope: trim.scope,
        }).catch(() => null);
        loggerHandle.logger.warn(
          {
            action: 'location.quota_trimmed',
            userId: trim.userId,
            username: trim.username,
            deletedPoints: trim.deletedPoints,
            rangeStart: trim.rangeStart,
            rangeEnd: trim.rangeEnd,
            scope: trim.scope,
            noticeId: notice?.id ?? null,
          },
          notice?.message ??
            `Auto-trimmed ${trim.deletedPoints} location point(s) for ${trim.username ?? trim.userId} (${trim.rangeStart}..${trim.rangeEnd})`,
        );
      }
    },
    onPlaceTransition: (evt) => {
      void resolveGroupName(evt.groupId)
        .then((groupName) => {
          loggerHandle.logger.info(
            {
              action: 'place.transition',
              userId: evt.userId,
              username: evt.username,
              groupId: evt.groupId,
              groupName,
              placeId: evt.placeId,
              placeName: evt.placeName,
              transition: evt.transition,
              recordedAt: evt.recordedAt,
            },
            `${evt.username} ${evt.transition === 'enter' ? 'entered' : 'exited'} place "${evt.placeName}" in group "${groupName}"`,
          );
          void pushNotifications.notifyPlaceTransition(evt, groupName).catch(() => {});
        })
        .catch(() => {});
    },
  });

  let isClosing = false;
  const pendingDisconnectTimers = new Set<ReturnType<typeof setTimeout>>();

  logSubClient.on('message', (channel, message) => {
    if (channel === LOGS_STREAM_CHANNEL) {
      io.to('admin:logs').emit('logs:line', message);
      return;
    }
    if (channel === USER_ACCOUNT_REMOVED_CHANNEL) {
      try {
        const parsed = AccountRemovedEventSchema.parse(JSON.parse(message));
        const room = `user:${parsed.userId}`;
        io.to(room).emit('account:removed', parsed);
        if (parsed.storageKeys && parsed.storageKeys.length > 0) {
          for (const key of parsed.storageKeys) {
            void mediaStorage.delete(key).catch(() => {});
          }
        }
        const timer = setTimeout(() => {
          pendingDisconnectTimers.delete(timer);
          if (isClosing) return;
          io.in(room).local.disconnectSockets(true);
        }, 180);
        pendingDisconnectTimers.add(timer);
      } catch {
        // Ignore malformed account removal pub/sub payloads
      }
      return;
    }
    if (channel === MEDIA_CLEANUP_CHANNEL) {
      try {
        const parsed = JSON.parse(message) as { storageKeys?: unknown };
        if (Array.isArray(parsed?.storageKeys)) {
          for (const key of parsed.storageKeys) {
            if (typeof key === 'string' && key.trim()) {
              void mediaStorage.delete(key).catch(() => {});
            }
          }
        }
      } catch {
        // Ignore malformed media cleanup pub/sub payloads
      }
      return;
    }
    if (channel === USER_PROFILE_UPDATED_CHANNEL) {
      try {
        const parsed = MemberProfileUpdatedSchema.parse(JSON.parse(message));
        for (const gid of parsed.groupIds) {
          io.to(`group:${gid}`).emit('member:profile:updated', {
            userId: parsed.userId,
            username: parsed.username,
            avatarUrl: parsed.avatarUrl,
            haloColor: parsed.haloColor ?? null,
            fuzzCircleColor: parsed.fuzzCircleColor ?? null,
          });
        }
      } catch {
        // Ignore malformed profile update pub/sub payloads
      }
      return;
    }
    if (channel === USER_PRIVACY_UPDATED_CHANNEL) {
      try {
        const parsed = MemberPrivacyUpdatedSchema.parse(JSON.parse(message));
        io.to([`user:${parsed.userId}`, `group:${parsed.groupId}`]).emit('member:privacy:updated', parsed);
        void realtime.handleMemberPrivacyUpdated(parsed.userId, parsed.groupId).catch(() => {});
      } catch {
        // Ignore malformed privacy update pub/sub payloads
      }
    }
  });
  await logSubClient.subscribe(
    LOGS_STREAM_CHANNEL,
    USER_PROFILE_UPDATED_CHANNEL,
    USER_PRIVACY_UPDATED_CHANNEL,
    USER_ACCOUNT_REMOVED_CHANNEL,
    MEDIA_CLEANUP_CHANNEL,
  );

  const runOrphanAttachmentCleanup = () => {
    void listAndDeleteOrphanAttachments(pool, 24)
      .then(async (keys) => {
        if (keys.length === 0) return;
        await Promise.all(keys.map((key) => mediaStorage.delete(key).catch(() => {})));
        loggerHandle.logger.info(
          { action: 'media.orphans_cleaned', count: keys.length },
          `Cleaned up ${keys.length} orphaned chat attachment(s)`,
        );
      })
      .catch(() => {});
  };
  runOrphanAttachmentCleanup();
  const orphanCleanupTimer = setInterval(runOrphanAttachmentCleanup, 60 * 60 * 1000);
  orphanCleanupTimer.unref?.();

  // ---- REST Routes ----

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
      service: 'realtime-service',
      postgres: pgOk ? 'ok' : 'error',
      redis: redisOk ? 'ok' : 'error',
    });
  });

  app.get(
    '/api/realtime/push/vapid-public-key',
    { preHandler: [requireAuth] },
    async () => {
      const publicKey = await pushNotifications.getPublicKey();
      return { publicKey };
    },
  );

  app.post(
    '/api/realtime/push/subscribe',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const userAgent =
        typeof request.headers['user-agent'] === 'string' ? request.headers['user-agent'] : null;
      const result = await pushNotifications.subscribe(user.id, request.body, userAgent);
      const endpointRaw = (request.body as { endpoint?: unknown } | undefined)?.endpoint;
      let endpointHost: string | undefined;
      if (typeof endpointRaw === 'string') {
        try {
          endpointHost = new URL(endpointRaw).host;
        } catch {
          endpointHost = undefined;
        }
      }
      loggerHandle.logger.info(
        {
          action: 'push.subscribed',
          userId: user.id,
          username: user.username,
          email: user.email,
          endpointHost,
        },
        `${user.username} enabled Web Push notifications${endpointHost ? ` (${endpointHost})` : ''}`,
      );
      return result;
    },
  );

  app.delete(
    '/api/realtime/push/subscribe',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const result = await pushNotifications.unsubscribe(user.id, request.body);
      loggerHandle.logger.info(
        {
          action: 'push.unsubscribed',
          userId: user.id,
          username: user.username,
          email: user.email,
          unsubscribed: result.unsubscribed,
        },
        `${user.username} disabled Web Push notifications`,
      );
      return result;
    },
  );

  app.post(
    '/api/realtime/push/test',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const result = await pushNotifications.sendTestNotification(user.id, user.username);
      loggerHandle.logger.info(
        {
          action: 'push.test_sent',
          userId: user.id,
          username: user.username,
          email: user.email,
          sent: result.sent,
          failed: result.failed,
        },
        `${user.username} triggered a test Web Push alert (sent=${result.sent}, failed=${result.failed})`,
      );
      return result;
    },
  );

  app.get(
    '/api/realtime/share-links',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const links = await shareLinks.listShareLinks(
        request.authUser!,
        resolveRequestOrigin(request),
      );
      return { links };
    },
  );

  app.post(
    '/api/realtime/share-links',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const user = request.authUser!;
      const link = await shareLinks.createShareLink(
        user,
        request.body,
        resolveRequestOrigin(request),
      );
      loggerHandle.logger.info(
        {
          action: 'share_link.created',
          userId: user.id,
          username: user.username,
          groupId: link.groupId,
          allowGuestSharing: link.allowGuestSharing,
          expiresAt: link.expiresAt,
        },
        `${user.username} created temporary guest share link (${link.allowGuestSharing ? 'mutual' : 'view-only'})`,
      );
      return reply.code(201).send({ link });
    },
  );

  app.delete(
    '/api/realtime/share-links/:token',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const { token } = request.params as { token: string };
      const res = await shareLinks.revokeShareLink(user, token);
      loggerHandle.logger.info(
        { action: 'share_link.revoked', userId: user.id, username: user.username },
        `${user.username} revoked temporary guest share link`,
      );
      return res;
    },
  );

  const rateLimitDisabled =
    options.rateLimit?.disabled ?? process.env.RATE_LIMIT_ENABLED === 'false';
  const publicShareWindowMs =
    options.rateLimit?.windowMs ??
    (Number.parseInt(process.env.RATE_LIMIT_SHARE_WINDOW_MS ?? '', 10) || 60 * 1000);
  const publicShareReadMax =
    options.rateLimit?.publicShareReadMax ??
    (Number.parseInt(process.env.RATE_LIMIT_SHARE_READ_MAX ?? '', 10) || 60);
  const publicSharePingMax =
    options.rateLimit?.publicSharePingMax ??
    (Number.parseInt(process.env.RATE_LIMIT_SHARE_PING_MAX ?? '', 10) || 30);
  const trustCloudflareHeaders =
    options.trustCloudflareHeaders ??
    process.env.TRUST_CLOUDFLARE_HEADERS?.trim().toLowerCase() === 'true';

  const publicShareReadRateLimit = createRateLimiter({
    prefix: 'share-read',
    max: publicShareReadMax,
    windowMs: publicShareWindowMs,
    redis,
    disabled: rateLimitDisabled,
    trustCloudflareHeaders,
  });
  const publicSharePingRateLimit = createRateLimiter({
    prefix: 'share-ping',
    max: publicSharePingMax,
    windowMs: publicShareWindowMs,
    redis,
    disabled: rateLimitDisabled,
    trustCloudflareHeaders,
  });

  app.get(
    '/api/realtime/public/share/:token',
    { preHandler: [publicShareReadRateLimit] },
    async (request, reply) => {
      const { token } = request.params as { token: string };
      reply.header('Cache-Control', 'no-store');
      return shareLinks.getPublicShareSnapshot(token);
    },
  );

  app.post(
    '/api/realtime/public/share/:token/ping',
    { preHandler: [publicSharePingRateLimit] },
    async (request, reply) => {
      const { token } = request.params as { token: string };
      reply.header('Cache-Control', 'no-store');
      const result = await shareLinks.upsertGuestPing(token, request.body);
      const guestName =
        typeof (request.body as { displayName?: unknown } | undefined)?.displayName === 'string'
          ? (request.body as { displayName: string }).displayName.trim()
          : 'Guest';
      loggerHandle.logger.info(
        {
          action: 'share_link.guest_ping',
          guestId: result.guestId,
          guestName,
          creatorUserId: result.snapshot.creator.userId,
          creatorUsername: result.snapshot.creator.username,
          activeGuests: result.snapshot.guests.length,
        },
        `Guest "${guestName}" updated live location on ${result.snapshot.creator.username}'s share link (${result.snapshot.guests.length} active guest(s))`,
      );
      return result;
    },
  );

  app.delete(
    '/api/realtime/public/share/:token/ping',
    { preHandler: [publicSharePingRateLimit] },
    async (request, reply) => {
      const { token } = request.params as { token: string };
      reply.header('Cache-Control', 'no-store');
      const result = await shareLinks.stopGuestPing(token, request.body);
      const guestId =
        typeof (request.body as { guestId?: unknown } | undefined)?.guestId === 'string'
          ? (request.body as { guestId: string }).guestId
          : undefined;
      loggerHandle.logger.info(
        {
          action: 'share_link.guest_stopped',
          guestId,
          stopped: result.stopped,
          creatorUserId: result.snapshot.creator.userId,
          creatorUsername: result.snapshot.creator.username,
          activeGuests: result.snapshot.guests.length,
        },
        `Guest stopped sharing location on ${result.snapshot.creator.username}'s share link (${result.snapshot.guests.length} active guest(s) remaining)`,
      );
      return result;
    },
  );

  app.post(
    '/api/realtime/locations',
    { preHandler: [requireIngestionAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const body = request.body as { points?: unknown[] } | undefined;
      const inserted = await realtime.ingestLocationBatch(user, body);
      request.telemetryEventWeight = Math.max(1, inserted);
      loggerHandle.logger.info(
        {
          action: 'location.ingested_rest',
          userId: user.id,
          username: user.username,
          email: user.email,
          points: inserted,
        },
        `${user.username} (${user.email}) shared ${inserted} location point(s) via REST`,
      );
      return { inserted };
    },
  );

  app.post(
    '/api/realtime/owntracks',
    { preHandler: [requireIngestionAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const { inserted, response } = await realtime.ingestOwnTracks(user, request.body);
      request.telemetryEventWeight = Math.max(1, inserted);
      loggerHandle.logger.info(
        {
          action: 'location.ingested_owntracks',
          userId: user.id,
          username: user.username,
          email: user.email,
          points: inserted,
        },
        `${user.username} (${user.email}) shared ${inserted} location point(s) via OwnTracks`,
      );
      return response;
    },
  );

  app.post(
    '/api/realtime/overland',
    { preHandler: [requireIngestionAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const { inserted, result } = await realtime.ingestOverland(user, request.body);
      request.telemetryEventWeight = Math.max(1, inserted);

      let configSet: OverlandRemoteSetPayload | undefined;
      try {
        const nowIso = new Date().toISOString();
        const { batteryLevel, batteryState } = extractOverlandBatteryTelemetry(request.body);
        const activeJti =
          user.jti ??
          (await redis.get(`${TRACKER_JTI_USER_PREFIX}${user.id}`).catch(() => null));
        const currentState = await loadOverlandUserState(redis, user.id);

        const pending = await consumeOverlandPendingSet(redis, activeJti);
        if (pending) {
          configSet = pending.set;
          await saveOverlandUserState(redis, user.id, {
            ...currentState,
            savedPreset:
              pending.reason === 'auto_battery_saver'
                ? currentState.savedPreset
                : pending.preset,
            batterySaverActive: pending.reason === 'auto_battery_saver',
            lastAppliedPreset: pending.preset,
            lastAppliedReason: pending.reason,
            lastAppliedAt: nowIso,
            ...(batteryLevel !== null ? { lastBatteryLevel: batteryLevel } : {}),
            ...(batteryState !== 'unknown' ? { lastBatteryState: batteryState } : {}),
            lastUploadAt: nowIso,
          });
          loggerHandle.logger.info(
            {
              action: 'tracker.overland_preset_applied',
              userId: user.id,
              username: user.username,
              preset: pending.preset,
              reason: pending.reason,
              sendInterval: pending.set.send_interval,
              trackingMode: pending.set.main.tracking_mode,
              desiredAccuracy: pending.set.main.desired_accuracy,
            },
            `Applied one-shot Overland preset "${pending.preset}" (${pending.reason}) for ${user.username}`,
          );
        } else {
          const batteryDecision = evaluateOverlandAutoBatterySaver({
            state: currentState,
            batteryLevel,
            batteryState,
          });
          if (batteryDecision.action !== 'none' && batteryDecision.set && batteryDecision.preset && batteryDecision.reason) {
            configSet = batteryDecision.set;
            await saveOverlandUserState(redis, user.id, {
              ...currentState,
              batterySaverActive: batteryDecision.nextBatterySaverActive,
              lastAppliedPreset: batteryDecision.preset,
              lastAppliedReason: batteryDecision.reason,
              lastAppliedAt: nowIso,
              ...(batteryLevel !== null ? { lastBatteryLevel: batteryLevel } : {}),
              ...(batteryState !== 'unknown' ? { lastBatteryState: batteryState } : {}),
              lastUploadAt: nowIso,
            });
            loggerHandle.logger.info(
              {
                action: 'tracker.overland_auto_battery_saver',
                userId: user.id,
                username: user.username,
                transition: batteryDecision.action,
                preset: batteryDecision.preset,
                batteryLevel,
                batteryState,
                batterySaverActive: batteryDecision.nextBatterySaverActive,
              },
              `${batteryDecision.action === 'trigger_battery_saver' ? 'Triggered' : 'Restored from'} Overland Auto Battery Saver (${batteryDecision.preset}) for ${user.username}`,
            );
          } else {
            await saveOverlandUserState(redis, user.id, {
              ...currentState,
              ...(batteryLevel !== null ? { lastBatteryLevel: batteryLevel } : {}),
              ...(batteryState !== 'unknown' ? { lastBatteryState: batteryState } : {}),
              lastUploadAt: nowIso,
            });
          }
        }
      } catch {
        // Never fail Overland GPS ingestion if Redis preset state is transiently unavailable
      }

      loggerHandle.logger.info(
        {
          action: 'location.ingested_overland',
          userId: user.id,
          username: user.username,
          email: user.email,
          points: inserted,
        },
        `${user.username} (${user.email}) shared ${inserted} location point(s) via Overland`,
      );
      return configSet ? { result, inserted, set: configSet } : { result, inserted };
    },
  );

  app.post(
    '/api/realtime/heartbeat',
    { preHandler: [requireIngestionAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const result = await realtime.recordHeartbeat(user, request.body);
      loggerHandle.logger.info(
        {
          action: 'location.heartbeat',
          userId: user.id,
          username: user.username,
          email: user.email,
          trackingState: result.trackingState,
        },
        `${user.username} (${user.email}) reported tracking status "${result.trackingState}"`,
      );
      return result;
    },
  );

  app.get(
    '/api/realtime/groups/:groupId/locations',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const { groupId } = request.params as { groupId: string };
      const snapshot = await realtime.getGroupLocationsSnapshot(
        request.authUser!,
        groupId,
        request.query,
      );
      reply.header('ETag', snapshot.etag);
      reply.header('Cache-Control', 'private, no-cache');
      if (snapshot.lastModified) {
        reply.header('Last-Modified', snapshot.lastModified);
      }
      if (matchesIfNoneMatch(request.headers['if-none-match'], snapshot.etag)) {
        return reply.code(304).send();
      }
      return { locations: snapshot.locations };
    },
  );

  app.get(
    '/api/realtime/groups/:groupId/trails',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const { groupId } = request.params as { groupId: string };
      return realtime.getGroupTrailsWithMatches(
        request.authUser!,
        groupId,
        request.query,
      );
    },
  );

  app.post(
    '/api/realtime/media-session',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const token = extractBearerToken(request.headers.authorization);
      if (!token) {
        throw new DomainError(401, 'Unauthorized');
      }
      const forwardedProto = request.headers['x-forwarded-proto'];
      const isHttps =
        request.protocol === 'https' ||
        (typeof forwardedProto === 'string' && forwardedProto.split(',')[0]?.trim() === 'https');
      reply.header(
        'Set-Cookie',
        `lo_media=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/api/realtime; Max-Age=86400${isHttps ? '; Secure' : ''}`,
      );
      return { ok: true };
    },
  );

  app.delete('/api/realtime/media-session', async (request, reply) => {
    const forwardedProto = request.headers['x-forwarded-proto'];
    const isHttps =
      request.protocol === 'https' ||
      (typeof forwardedProto === 'string' && forwardedProto.split(',')[0]?.trim() === 'https');
    reply.header(
      'Set-Cookie',
      `lo_media=; HttpOnly; SameSite=Lax; Path=/api/realtime; Max-Age=0${isHttps ? '; Secure' : ''}`,
    );
    return { ok: true };
  });

  app.get(
    '/api/realtime/media-limits',
    { preHandler: [requireAuth] },
    async () => {
      const limits = await resolveLiveMediaLimits();
      return {
        maxAttachmentMb: limits.maxAttachmentMb,
        maxVideoSnippetMb: limits.maxVideoSnippetMb,
        maxMediaStorageMb: limits.maxMediaStorageMb,
      };
    },
  );

  app.post(
    '/api/realtime/groups/:groupId/attachments',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const user = request.authUser!;
      const { groupId } = request.params as { groupId: string };
      assertUuid(groupId, 'groupId');
      if (!(await realtime.canJoinGroupRoom(user.id, groupId))) {
        throw new DomainError(403, 'Not a member of this group');
      }
      if (!request.isMultipart()) {
        throw new DomainError(400, 'Expected multipart/form-data upload');
      }

      const limits = await resolveLiveMediaLimits();
      const maxAttachmentBytes = Math.round(limits.maxAttachmentMb * 1024 * 1024);

      let fileBuffer: Buffer | null = null;
      let filename = 'attachment';
      let declaredMime: string | null = null;
      const fields: Record<string, string> = {};

      for await (const part of request.parts({ limits: { fileSize: maxAttachmentBytes } })) {
        if (part.type === 'file') {
          const buf = await part.toBuffer();
          if (part.file.truncated || buf.byteLength > maxAttachmentBytes) {
            return reply
              .code(413)
              .send({ error: `Attachment exceeds maximum size (${limits.maxAttachmentMb} MB)` });
          }
          fileBuffer = buf;
          filename = part.filename || 'attachment';
          declaredMime = part.mimetype || null;
        } else {
          fields[part.fieldname] = String(part.value ?? '');
        }
      }

      if (!fileBuffer) {
        throw new DomainError(400, 'No file field included in upload');
      }

      let validated;
      try {
        validated = validateMediaUpload({
          filename,
          declaredMime,
          bytes: new Uint8Array(fileBuffer),
          maxBytes: maxAttachmentBytes,
        });
      } catch (err) {
        throw new DomainError(400, err instanceof Error ? err.message : 'Unsupported attachment');
      }

      const rawBytes = new Uint8Array(fileBuffer);
      const cleanBytes =
        validated.kind === 'image'
          ? stripImageExifMetadata(rawBytes, validated.mimeType)
          : rawBytes;
      await assertMediaStorageQuota(cleanBytes.byteLength, limits);
      const sha256 = crypto.createHash('sha256').update(cleanBytes).digest('hex');
      const attachmentId = crypto.randomUUID();
      const storageKey = `attachments/${groupId}/${attachmentId}.${validated.extension}`;

      const parseOptionalInt = (raw: string | undefined, min: number): number | null => {
        if (!raw) return null;
        const n = Number.parseInt(raw, 10);
        return Number.isFinite(n) && n >= min ? n : null;
      };

      await mediaStorage.put(storageKey, cleanBytes, validated.mimeType);
      let row;
      try {
        row = await insertMessageAttachmentRecord(pool, {
          id: attachmentId,
          groupId,
          uploaderId: user.id,
          kind: validated.kind,
          storageKey,
          originalFilename: validated.sanitizedFilename,
          mimeType: validated.mimeType,
          byteSize: cleanBytes.byteLength,
          width: parseOptionalInt(fields.width, 1),
          height: parseOptionalInt(fields.height, 1),
          durationMs: parseOptionalInt(fields.durationMs, 0),
          sha256,
        });
      } catch (err) {
        await mediaStorage.delete(storageKey).catch(() => {});
        throw err;
      }

      const attachment = stripAttachmentStorageKey(row);
      const groupName = await resolveGroupName(groupId);
      loggerHandle.logger.info(
        {
          action: 'chat.attachment_uploaded',
          userId: user.id,
          username: user.username,
          email: user.email,
          groupId,
          groupName,
          attachmentId: attachment.id,
          kind: attachment.kind,
          mimeType: attachment.mimeType,
          byteSize: attachment.byteSize,
        },
        `${user.username} uploaded ${attachment.kind} attachment "${attachment.originalFilename}" (${attachment.byteSize} bytes) to group "${groupName}"`,
      );
      return reply.code(201).send({ attachment });
    },
  );

  app.get(
    '/api/realtime/groups/:groupId/attachments/:attachmentId',
    { preHandler: [requireMediaAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const user = request.authUser!;
      const { groupId, attachmentId } = request.params as { groupId: string; attachmentId: string };
      assertUuid(groupId, 'groupId');
      assertUuid(attachmentId, 'attachmentId');
      if (!(await realtime.canJoinGroupRoom(user.id, groupId))) {
        throw new DomainError(403, 'Not a member of this group');
      }
      const record = await getAttachmentByIdRecord(pool, attachmentId);
      if (!record || record.groupId !== groupId) {
        throw new DomainError(404, 'Attachment not found');
      }
      const disposition = record.kind === 'file' ? 'attachment' : 'inline';
      return sendMediaStreamReply(request, reply, {
        storageKey: record.storageKey,
        mimeType: record.mimeType,
        filename: record.originalFilename,
        disposition,
      });
    },
  );

  app.post(
    '/api/realtime/location-videos',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const user = request.authUser!;
      if (!request.isMultipart()) {
        throw new DomainError(400, 'Expected multipart/form-data upload');
      }

      const limits = await resolveLiveMediaLimits();
      const maxVideoSnippetBytes = Math.round(limits.maxVideoSnippetMb * 1024 * 1024);

      let fileBuffer: Buffer | null = null;
      let filename = 'moment.mp4';
      let declaredMime: string | null = null;
      const fields: Record<string, string> = {};
      const repeatedGroupIds: string[] = [];

      for await (const part of request.parts({ limits: { fileSize: maxVideoSnippetBytes } })) {
        if (part.type === 'file') {
          const buf = await part.toBuffer();
          if (part.file.truncated || buf.byteLength > maxVideoSnippetBytes) {
            return reply.code(413).send({
              error: `Video snippet exceeds maximum size (${limits.maxVideoSnippetMb} MB)`,
            });
          }
          fileBuffer = buf;
          filename = part.filename || 'moment.mp4';
          declaredMime = part.mimetype || null;
        } else {
          const val = String(part.value ?? '');
          if (part.fieldname === 'groupIds[]' || part.fieldname === 'groupId') {
            if (val.trim()) repeatedGroupIds.push(val.trim());
          } else {
            fields[part.fieldname] = val;
          }
        }
      }

      if (!fileBuffer) {
        throw new DomainError(400, 'No photo or video file included in upload');
      }

      let validated;
      try {
        validated = validateMediaUpload({
          filename,
          declaredMime,
          bytes: new Uint8Array(fileBuffer),
          maxBytes: maxVideoSnippetBytes,
          allowImageAndVideo: true,
        });
      } catch (err) {
        throw new DomainError(400, err instanceof Error ? err.message : 'Unsupported moment media file');
      }

      let parsedGroupIds: string[] = repeatedGroupIds;
      if (fields.groupIds) {
        const rawGids = fields.groupIds.trim();
        if (rawGids.startsWith('[')) {
          try {
            const arr = JSON.parse(rawGids) as unknown;
            if (Array.isArray(arr)) {
              parsedGroupIds = arr.filter((v): v is string => typeof v === 'string');
            }
          } catch {
            throw new DomainError(400, 'Invalid groupIds JSON array');
          }
        } else {
          parsedGroupIds = rawGids
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        }
      }

      const isImageMoment = validated.kind === 'image';
      const rawDuration = fields.durationMs ? Number(fields.durationMs) : isImageMoment ? 0 : 1000;
      const rawMeta = {
        latitude: Number(fields.latitude),
        longitude: Number(fields.longitude),
        placeId: fields.placeId?.trim() ? fields.placeId.trim() : null,
        locationLabel: fields.locationLabel?.trim() ? fields.locationLabel.trim() : null,
        caption: fields.caption?.trim() ? fields.caption.trim() : null,
        durationMs: isImageMoment
          ? 0
          : Number.isFinite(rawDuration)
            ? Math.max(1, Math.round(rawDuration))
            : 1000,
        recordedAt: fields.recordedAt?.trim() ? fields.recordedAt.trim() : undefined,
        groupIds: parsedGroupIds,
      };

      const rawBytes = new Uint8Array(fileBuffer);
      // Strip EXIF/GPS/XMP metadata from photo Moments so FUZZED users never leak coordinates.
      const bytes = isImageMoment ? stripImageExifMetadata(rawBytes, validated.mimeType) : rawBytes;
      await assertMediaStorageQuota(bytes.byteLength, limits);
      const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
      const snippetId = crypto.randomUUID();
      const storageKey = `videos/${user.id}/${snippetId}.${validated.extension}`;

      await mediaStorage.put(storageKey, bytes, validated.mimeType);
      let snippet;
      try {
        snippet = await realtime.createLocationVideoSnippet(user, rawMeta, {
          id: snippetId,
          storageKey,
          mimeType: validated.mimeType,
          byteSize: bytes.byteLength,
          sha256,
        });
      } catch (err) {
        await mediaStorage.delete(storageKey).catch(() => {});
        throw err;
      }

      loggerHandle.logger.info(
        {
          action: 'location_video.created',
          userId: user.id,
          username: user.username,
          email: user.email,
          snippetId: snippet.id,
          mediaKind: validated.kind,
          mimeType: snippet.mimeType,
          groupIds: snippet.groupIds,
          durationMs: snippet.durationMs,
          byteSize: snippet.byteSize,
          placeId: snippet.placeId,
        },
        isImageMoment
          ? `${user.username} shared a location photo moment to ${snippet.groupIds.length} group(s)`
          : `${user.username} shared a ${Math.max(1, Math.round(snippet.durationMs / 1000))}s location video snippet to ${snippet.groupIds.length} group(s)`,
      );

      void loadResourceLimitsSettings(redis, { maxMediaStorageMb: defaultMaxMediaStorageMb })
        .then((limits) =>
          autoLinkMediaToActiveTrips(pool, {
            groupIds: snippet.groupIds,
            uploaderId: user.id,
            recordedAtIso: snippet.recordedAt,
            assetType: 'location_video',
            assetIds: [snippet.id],
            limits: {
              perTripMaxStorageMb: limits.perTripMaxStorageMb,
              maxTripArchiveStorageMb: limits.maxTripArchiveStorageMb,
            },
          }),
        )
        .then((res) => {
          if (res.skippedForQuota > 0) {
            loggerHandle.logger.warn(
              { action: 'trip.auto_link_quota_skipped', userId: user.id, snippetId: snippet.id, skipped: res.skippedForQuota },
              `${user.username}'s moment was not auto-linked to ${res.skippedForQuota} trip(s) due to trip storage quota`,
            );
          }
        })
        .catch(() => {});

      return reply.code(201).send({ snippet });
    },
  );

  app.get(
    '/api/realtime/groups/:groupId/location-videos',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const { groupId } = request.params as { groupId: string };
      assertUuid(groupId, 'groupId');
      const snippets = await realtime.listGroupLocationVideoSnippets(
        request.authUser!,
        groupId,
        request.query,
      );
      return { snippets };
    },
  );

  app.get(
    '/api/realtime/groups/:groupId/location-videos/:snippetId/stream',
    { preHandler: [requireMediaAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const user = request.authUser!;
      const { groupId, snippetId } = request.params as { groupId: string; snippetId: string };
      assertUuid(groupId, 'groupId');
      assertUuid(snippetId, 'snippetId');
      const snippet = await getLocationVideoSnippetById(pool, snippetId);
      if (!snippet || !snippet.groupIds.includes(groupId)) {
        throw new DomainError(404, 'Video snippet not found');
      }
      const allowed = await realtime.canStreamSnippetInGroup(user, groupId, snippet.userId);
      if (!allowed) {
        throw new DomainError(403, 'Not authorized to view this video snippet');
      }
      const ext =
        snippet.mimeType === 'image/jpeg'
          ? 'jpg'
          : snippet.mimeType === 'image/png'
            ? 'png'
            : snippet.mimeType === 'image/webp'
              ? 'webp'
              : snippet.mimeType === 'image/gif'
                ? 'gif'
                : snippet.mimeType === 'video/quicktime'
                  ? 'mov'
                  : snippet.mimeType === 'video/webm'
                    ? 'webm'
                    : 'mp4';
      return sendMediaStreamReply(request, reply, {
        storageKey: snippet.storageKey,
        mimeType: snippet.mimeType,
        filename: `moment-${snippet.id}.${ext}`,
        disposition: 'inline',
      });
    },
  );

  app.delete(
    '/api/realtime/location-videos/:snippetId',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const { snippetId } = request.params as { snippetId: string };
      assertUuid(snippetId, 'snippetId');
      const existing = await getLocationVideoSnippetById(pool, snippetId);
      if (!existing) {
        throw new DomainError(404, 'Video snippet not found');
      }
      await tombstoneTripAssetsForLocationVideo(pool, snippetId).catch(() => {});
      const deleted = await realtime.deleteLocationVideoSnippet(user, snippetId, existing.userId);
      await mediaStorage.delete(deleted.storageKey).catch(() => {});
      loggerHandle.logger.info(
        {
          action: 'location_video.deleted',
          userId: user.id,
          username: user.username,
          email: user.email,
          snippetId,
          groupIds: deleted.groupIds,
        },
        `${user.username} deleted location video snippet ${snippetId}`,
      );
      return { ok: true, snippetId };
    },
  );

  app.get(
    '/api/realtime/groups/:groupId/messages',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const { groupId } = request.params as { groupId: string };
      return realtime.getGroupChatWithReceipts(request.authUser!, groupId);
    },
  );

  app.post(
    '/api/realtime/groups/:groupId/messages/read',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const { groupId } = request.params as { groupId: string };
      const cursor = await realtime.markMessagesRead(user, groupId, request.body);
      const groupName = await resolveGroupName(groupId);
      loggerHandle.logger.info(
        {
          action: 'chat.read_updated',
          channel: 'rest',
          userId: user.id,
          username: cursor.username,
          email: user.email,
          groupId,
          groupName,
          lastReadMessageId: cursor.lastReadMessageId,
        },
        `${cursor.username} marked chat read in group "${groupName}"`,
      );
      return { cursor };
    },
  );

  app.post(
    '/api/realtime/groups/:groupId/messages',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const user = request.authUser!;
      const { groupId } = request.params as { groupId: string };
      const body = (request.body ?? {}) as { content?: string; attachmentIds?: string[] };
      const message = await realtime.sendChatMessage(user, {
        groupId,
        content: body.content,
        attachmentIds: body.attachmentIds,
      });
      const groupName = await resolveGroupName(groupId);
      const preview = truncatePreview(message.content);
      const attachmentCount = message.attachments?.length ?? 0;
      void pushNotifications.notifyChatMessage(message, groupName).catch(() => {});
      if (attachmentCount > 0 && message.attachments) {
        void loadResourceLimitsSettings(redis, { maxMediaStorageMb: defaultMaxMediaStorageMb })
          .then((limits) =>
            autoLinkMediaToActiveTrips(pool, {
              groupIds: [groupId],
              uploaderId: user.id,
              recordedAtIso: message.createdAt,
              assetType: 'chat_attachment',
              assetIds: message.attachments!.map((a) => a.id),
              limits: {
                perTripMaxStorageMb: limits.perTripMaxStorageMb,
                maxTripArchiveStorageMb: limits.maxTripArchiveStorageMb,
              },
            }),
          )
          .catch(() => {});
      }
      loggerHandle.logger.info(
        {
          action: 'chat.message_sent',
          channel: 'rest',
          userId: user.id,
          username: message.senderUsername,
          email: user.email,
          groupId,
          groupName,
          messageId: message.id,
          attachmentCount,
          messagePreview: preview,
        },
        `${message.senderUsername} sent message to group "${groupName}"${attachmentCount > 0 ? ` (${attachmentCount} attachment(s))` : ''}: "${preview || '[attachment]'}"`,
      );
      return reply.code(201).send({ message });
    },
  );

  app.get(
    '/api/realtime/groups/:groupId/location-requests',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const { groupId } = request.params as { groupId: string };
      return realtime.listCheckInRequests(request.authUser!, groupId);
    },
  );

  app.post(
    '/api/realtime/groups/:groupId/location-requests',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const user = request.authUser!;
      const { groupId } = request.params as { groupId: string };
      const created = await realtime.createCheckInRequest(
        user,
        groupId,
        request.body,
      );
      const groupName = await resolveGroupName(groupId);
      void pushNotifications.notifyCheckInRequest(created, groupName).catch(() => {});
      loggerHandle.logger.info(
        {
          action: 'checkin.requested',
          channel: 'rest',
          requestId: created.id,
          userId: user.id,
          username: created.requesterUsername,
          targetUserId: created.targetUserId,
          targetUsername: created.targetUsername,
          groupId,
          groupName,
          durationMinutes: created.suggestedDurationMinutes,
          note: created.message,
        },
        `${created.requesterUsername} requested check-in from ${created.targetUsername} in group "${groupName}" (${created.suggestedDurationMinutes} min${
          created.message ? `, note: "${truncatePreview(created.message, 80)}"` : ''
        })`,
      );
      return reply.code(201).send({ request: created });
    },
  );

  app.post(
    '/api/realtime/groups/:groupId/location-requests/:requestId/respond',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const { groupId, requestId } = request.params as { groupId: string; requestId: string };
      const res = await realtime.respondToCheckInRequest(
        user,
        groupId,
        requestId,
        request.body,
      );
      const groupName = await resolveGroupName(groupId);
      void pushNotifications.notifyCheckInResponse(res.request, groupName).catch(() => {});
      loggerHandle.logger.info(
        {
          action: 'checkin.responded',
          channel: 'rest',
          requestId: res.request.id,
          status: res.request.status,
          userId: user.id,
          username: res.request.targetUsername,
          requesterId: res.request.requesterId,
          requesterUsername: res.request.requesterUsername,
          groupId,
          groupName,
          privacyOverrideUntil: res.privacyOverrideUntil,
        },
        `${res.request.targetUsername} ${res.request.status} check-in request from ${res.request.requesterUsername} in group "${groupName}"${
          res.privacyOverrideUntil ? ` (EXACT override until ${res.privacyOverrideUntil})` : ''
        }`,
      );
      return res;
    },
  );

  app.get(
    '/api/realtime/groups/:groupId/places',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const { groupId } = request.params as { groupId: string };
      return realtime.listGroupPlaces(request.authUser!, groupId);
    },
  );

  app.post(
    '/api/realtime/groups/:groupId/places',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const user = request.authUser!;
      const { groupId } = request.params as { groupId: string };
      const place = await realtime.createGroupPlace(user, groupId, request.body);
      const groupName = await resolveGroupName(groupId);
      loggerHandle.logger.info(
        {
          action: 'place.created',
          userId: user.id,
          username: user.username,
          email: user.email,
          groupId,
          groupName,
          placeId: place.id,
          placeName: place.name,
          latitude: place.latitude,
          longitude: place.longitude,
          radiusMeters: place.radiusMeters,
        },
        `${user.username} created place "${place.name}" in group "${groupName}" (${place.latitude.toFixed(5)}, ${place.longitude.toFixed(5)}, radius ${place.radiusMeters}m)`,
      );
      return reply.code(201).send({ place });
    },
  );

  app.delete(
    '/api/realtime/groups/:groupId/places/:placeId',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const { groupId, placeId } = request.params as { groupId: string; placeId: string };
      const before = await resolveAuditContext(pool, { userId: user.id, groupId, placeId });
      await realtime.deleteGroupPlace(user, groupId, placeId);
      const actorName = before.actorUsername ?? user.username;
      const groupName = before.groupName ?? groupId;
      const placeName = before.placeName ?? placeId;
      loggerHandle.logger.info(
        {
          action: 'place.deleted',
          userId: user.id,
          username: actorName,
          email: user.email,
          groupId,
          groupName,
          placeId,
          placeName,
        },
        `${actorName} deleted place "${placeName}" from group "${groupName}"`,
      );
      return { ok: true };
    },
  );

  const requireGroupAccess = async (
    user: JwtUserPayload,
    groupId: string,
    opts?: { allowSpectator?: boolean },
  ): Promise<{ role: 'ADMIN' | 'MEMBER' | 'SPECTATOR' }> => {
    assertUuid(groupId, 'groupId');
    const res = await pool.query<{ role: 'ADMIN' | 'MEMBER' | 'SPECTATOR' }>(
      `SELECT role FROM group_memberships WHERE group_id = $1 AND user_id = $2`,
      [groupId, user.id],
    );
    const membership = res.rows[0];
    if (!membership) {
      if (user.role === 'HOST_ADMIN') return { role: 'ADMIN' };
      throw new DomainError(403, 'Not a member of this group.');
    }
    if (opts?.allowSpectator === false && membership.role === 'SPECTATOR') {
      throw new DomainError(403, 'Spectators can view and RSVP to trips, but cannot edit them.');
    }
    return membership;
  };

  const getTripQuotaLimits = async () => {
    const limits = await loadResourceLimitsSettings(redis, {
      maxMediaStorageMb: defaultMaxMediaStorageMb,
    });
    return {
      perTripMaxStorageMb: limits.perTripMaxStorageMb,
      maxTripArchiveStorageMb: limits.maxTripArchiveStorageMb,
    };
  };

  app.get(
    '/api/realtime/groups/:groupId/attachments-list',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const { groupId } = request.params as { groupId: string };
      await requireGroupAccess(user, groupId, { allowSpectator: true });
      const res = await pool.query<{
        id: string;
        kind: string;
        original_filename: string;
        mime_type: string;
        byte_size: string | number;
        duration_ms: number | null;
        created_at: Date | string;
      }>(
        `SELECT id, kind, original_filename, mime_type, byte_size, duration_ms, created_at
         FROM message_attachments
         WHERE group_id = $1 AND message_id IS NOT NULL
         ORDER BY created_at DESC
         LIMIT 100`,
        [groupId],
      );
      return {
        attachments: res.rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          originalFilename: r.original_filename,
          mimeType: r.mime_type,
          byteSize: Number(r.byte_size ?? 0),
          durationMs: r.duration_ms !== null ? Number(r.duration_ms) : null,
          createdAt: new Date(r.created_at).toISOString(),
        })),
      };
    },
  );

  app.get(
    '/api/realtime/trips',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const { groupId } = (request.query ?? {}) as { groupId?: string };
      if (!groupId) throw new DomainError(400, 'groupId query parameter is required.');
      await requireGroupAccess(user, groupId, { allowSpectator: true });
      const trips = await listGroupTrips(pool, groupId, user.id);
      return { trips };
    },
  );

  app.post(
    '/api/realtime/trips',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const user = request.authUser!;
      const parsed = CreateTripSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new DomainError(400, parsed.error.issues[0]?.message ?? 'Invalid trip payload.');
      }
      await requireGroupAccess(user, parsed.data.groupId, { allowSpectator: false });
      const trip = await createTrip(pool, user.id, parsed.data);
      const groupName = await resolveGroupName(parsed.data.groupId);
      loggerHandle.logger.info(
        {
          action: 'trip.created',
          userId: user.id,
          username: user.username,
          email: user.email,
          groupId: parsed.data.groupId,
          groupName,
          tripId: trip.id,
          title: trip.title,
          stopCount: trip.stopCount,
        },
        `${user.username} created trip "${trip.title}" in group "${groupName}"`,
      );
      return reply.code(201).send({ trip });
    },
  );

  app.get(
    '/api/realtime/trips/:tripId',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const { tripId } = request.params as { tripId: string };
      const { groupId } = (request.query ?? {}) as { groupId?: string };
      assertUuid(tripId, 'tripId');
      if (!groupId) throw new DomainError(400, 'groupId query parameter is required.');
      await requireGroupAccess(user, groupId, { allowSpectator: true });
      const trip = await getTripDetail(pool, tripId, groupId, user.id);
      if (!trip) throw new DomainError(404, 'Trip not found.');
      return { trip };
    },
  );

  app.patch(
    '/api/realtime/trips/:tripId',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const { tripId } = request.params as { tripId: string };
      assertUuid(tripId, 'tripId');
      const parsed = UpdateTripSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new DomainError(400, parsed.error.issues[0]?.message ?? 'Invalid trip update.');
      }
      await requireGroupAccess(user, parsed.data.groupId, { allowSpectator: false });
      const trip = await updateTrip(pool, tripId, parsed.data.groupId, user.id, parsed.data);
      if (!trip) throw new DomainError(404, 'Trip not found.');
      loggerHandle.logger.info(
        {
          action: 'trip.updated',
          userId: user.id,
          username: user.username,
          email: user.email,
          groupId: parsed.data.groupId,
          tripId: trip.id,
          title: trip.title,
          status: trip.status,
        },
        `${user.username} updated trip "${trip.title}"`,
      );
      return { trip };
    },
  );

  app.delete(
    '/api/realtime/trips/:tripId',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const { tripId } = request.params as { tripId: string };
      const { groupId } = (request.query ?? {}) as { groupId?: string };
      assertUuid(tripId, 'tripId');
      if (!groupId) throw new DomainError(400, 'groupId query parameter is required.');
      const membership = await requireGroupAccess(user, groupId, { allowSpectator: false });
      const existing = await getTripDetail(pool, tripId, groupId, user.id);
      if (!existing) throw new DomainError(404, 'Trip not found.');
      if (
        existing.createdBy !== user.id &&
        membership.role !== 'ADMIN' &&
        user.role !== 'HOST_ADMIN'
      ) {
        throw new DomainError(403, 'Only the trip creator or a group admin can delete this trip.');
      }
      await deleteTrip(pool, tripId, groupId);
      loggerHandle.logger.info(
        {
          action: 'trip.deleted',
          userId: user.id,
          username: user.username,
          email: user.email,
          groupId,
          tripId,
          title: existing.title,
        },
        `${user.username} deleted trip "${existing.title}" (underlying chat/moments preserved)`,
      );
      return { ok: true, tripId };
    },
  );

  app.put(
    '/api/realtime/trips/:tripId/rsvp',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const { tripId } = request.params as { tripId: string };
      assertUuid(tripId, 'tripId');
      const parsed = UpsertTripRsvpSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new DomainError(400, parsed.error.issues[0]?.message ?? 'Invalid RSVP payload.');
      }
      await requireGroupAccess(user, parsed.data.groupId, { allowSpectator: true });
      const trip = await upsertTripRsvp(
        pool,
        tripId,
        parsed.data.groupId,
        user.id,
        parsed.data.rsvpStatus,
        parsed.data.autoSaveEnabled,
      );
      if (!trip) throw new DomainError(404, 'Trip not found.');
      loggerHandle.logger.info(
        {
          action: 'trip.rsvp_updated',
          userId: user.id,
          username: user.username,
          email: user.email,
          groupId: parsed.data.groupId,
          tripId,
          rsvpStatus: parsed.data.rsvpStatus,
          autoSaveEnabled: trip.myAutoSaveEnabled,
        },
        `${user.username} set RSVP to ${parsed.data.rsvpStatus} for trip "${trip.title}"`,
      );
      return { trip };
    },
  );

  app.post(
    '/api/realtime/trips/:tripId/assets',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const user = request.authUser!;
      const { tripId } = request.params as { tripId: string };
      assertUuid(tripId, 'tripId');
      const parsed = PinTripAssetSchema.safeParse(request.body);
      if (!parsed.success) {
        throw new DomainError(400, parsed.error.issues[0]?.message ?? 'Invalid trip asset payload.');
      }
      await requireGroupAccess(user, parsed.data.groupId, { allowSpectator: false });
      const limits = await getTripQuotaLimits();
      try {
        const res = await pinTripAssetWithQuota(pool, {
          tripId,
          groupId: parsed.data.groupId,
          addedBy: user.id,
          assetType: parsed.data.assetType,
          chatAttachmentId: parsed.data.chatAttachmentId,
          locationVideoId: parsed.data.locationVideoId,
          limits,
        });
        if (!res) throw new DomainError(404, 'Trip not found.');
        const trip = await getTripDetail(pool, tripId, parsed.data.groupId, user.id);
        loggerHandle.logger.info(
          {
            action: 'trip.asset_pinned',
            userId: user.id,
            username: user.username,
            email: user.email,
            groupId: parsed.data.groupId,
            tripId,
            assetId: res.assetId,
            assetType: parsed.data.assetType,
            alreadyPinned: res.alreadyPinned,
          },
          `${user.username} pinned a ${parsed.data.assetType} to trip "${trip?.title ?? tripId}"`,
        );
        return reply.code(res.alreadyPinned ? 200 : 201).send({ assetId: res.assetId, trip });
      } catch (err) {
        if (err instanceof TripQuotaExceededError) {
          return reply.code(413).send({
            error: TRIP_QUOTA_EXCEEDED_MESSAGE,
            code: err.code,
          });
        }
        throw err;
      }
    },
  );

  app.delete(
    '/api/realtime/trips/:tripId/assets/:assetId',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const { tripId, assetId } = request.params as { tripId: string; assetId: string };
      const { groupId } = (request.query ?? {}) as { groupId?: string };
      assertUuid(tripId, 'tripId');
      assertUuid(assetId, 'assetId');
      if (!groupId) throw new DomainError(400, 'groupId query parameter is required.');
      await requireGroupAccess(user, groupId, { allowSpectator: false });
      const removed = await unpinTripAsset(pool, tripId, groupId, assetId);
      if (!removed) throw new DomainError(404, 'Trip asset not found.');
      const trip = await getTripDetail(pool, tripId, groupId, user.id);
      loggerHandle.logger.info(
        {
          action: 'trip.asset_unpinned',
          userId: user.id,
          username: user.username,
          email: user.email,
          groupId,
          tripId,
          assetId,
        },
        `${user.username} removed an item from trip "${trip?.title ?? tripId}"`,
      );
      return { ok: true, trip };
    },
  );

  app.post(
    '/api/realtime/trips/:tripId/snapshot',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const user = request.authUser!;
      const { tripId } = request.params as { tripId: string };
      const body = (request.body ?? {}) as { groupId?: string };
      assertUuid(tripId, 'tripId');
      if (!body.groupId) throw new DomainError(400, 'groupId is required.');
      await requireGroupAccess(user, body.groupId, { allowSpectator: false });
      const limits = await getTripQuotaLimits();
      try {
        const snap = await snapshotTripTrailWithQuota(pool, tripId, body.groupId, limits);
        if (!snap) throw new DomainError(404, 'Trip not found.');
        const trip = await getTripDetail(pool, tripId, body.groupId, user.id);
        loggerHandle.logger.info(
          {
            action: 'trip.trail_snapshot_saved',
            userId: user.id,
            username: user.username,
            email: user.email,
            groupId: body.groupId,
            tripId,
            pointCount: snap.pointCount,
            snapshotBytes: snap.snapshotBytes,
          },
          `${user.username} saved a ${snap.pointCount}-point trail snapshot for trip "${trip?.title ?? tripId}"`,
        );
        return { ...snap, trip };
      } catch (err) {
        if (err instanceof TripQuotaExceededError) {
          return reply.code(413).send({
            error: TRIP_QUOTA_EXCEEDED_MESSAGE,
            code: err.code,
          });
        }
        throw err;
      }
    },
  );

  app.get(
    '/api/realtime/places',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const q = (request.query ?? {}) as { groupId?: string };
      return realtime.listAccessiblePlaces(
        request.authUser!,
        typeof q.groupId === 'string' && q.groupId ? q.groupId : undefined,
      );
    },
  );

  app.post(
    '/api/realtime/places',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest, reply) => {
      const user = request.authUser!;
      const place = await realtime.createPlace(user, request.body);
      const groupName = place.groupId ? await resolveGroupName(place.groupId) : 'Private';
      loggerHandle.logger.info(
        {
          action: place.isPrivate ? 'place.private_created' : 'place.created',
          userId: user.id,
          username: user.username,
          email: user.email,
          groupId: place.groupId,
          groupName,
          isPrivate: place.isPrivate,
          placeId: place.id,
          placeName: place.name,
          latitude: place.latitude,
          longitude: place.longitude,
          radiusMeters: place.radiusMeters,
        },
        `${user.username} created ${place.isPrivate ? 'private ' : ''}place "${place.name}"`,
      );
      return reply.code(201).send({ place });
    },
  );

  app.delete(
    '/api/realtime/places/:placeId',
    { preHandler: [requireAuth] },
    async (request: AuthenticatedRequest) => {
      const user = request.authUser!;
      const { placeId } = request.params as { placeId: string };
      const before = await resolveAuditContext(pool, { userId: user.id, placeId });
      await realtime.deletePlace(user, placeId);
      const actorName = before.actorUsername ?? user.username;
      const placeName = before.placeName ?? placeId;
      loggerHandle.logger.info(
        {
          action: 'place.deleted',
          userId: user.id,
          username: actorName,
          email: user.email,
          placeId,
          placeName,
        },
        `${actorName} deleted place "${placeName}"`,
      );
      return { ok: true };
    },
  );

  // ---- Socket.io Auth & Handlers ----

  io.use(async (socket: Socket, next) => {
    try {
      const authToken =
        (socket.handshake.auth?.token as string | undefined) ??
        extractBearerToken(socket.handshake.headers.authorization);
      if (!authToken) {
        next(new Error('Unauthorized'));
        return;
      }
      const user = await tokenService.verifyAccessToken(authToken);
      const removedFlag = await redis.get(`${REMOVED_USER_PREFIX}${user.id}`);
      if (removedFlag) {
        next(new Error('ACCOUNT_REMOVED'));
        return;
      }
      socket.data.user = user;
      socket.data.groupIds = await realtime.resolveAuthorizedGroupIds(user.id);
      await trackUserSocket(redis, user.id, socket.id, 'connect');
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  const socketJoinThrottle = createEventThrottle({
    max: 30,
    windowMs: 60_000,
    disabled: rateLimitDisabled,
  });
  const socketLocationThrottle = createEventThrottle({
    max: 60,
    windowMs: 60_000,
    disabled: rateLimitDisabled,
  });
  const socketChatThrottle = createEventThrottle({
    max: 30,
    windowMs: 60_000,
    disabled: rateLimitDisabled,
  });
  const socketCheckInThrottle = createEventThrottle({
    max: 20,
    windowMs: 60_000,
    disabled: rateLimitDisabled,
  });

  io.on('connection', (socket: Socket) => {
    const user = socket.data.user as JwtUserPayload;
    const groupIds = (socket.data.groupIds as string[] | undefined) ?? [];

    const checkSocketRate = (
      eventName: string,
      throttle: ReturnType<typeof createEventThrottle>,
      ack?: (res: { ok: boolean; error?: string }) => void,
    ): boolean => {
      const result = throttle.consume(socket.id);
      if (result.allowed) return true;
      loggerHandle.logger.warn(
        {
          action: 'socket.rate_limited',
          event: eventName,
          userId: user.id,
          username: user.username,
          socketId: socket.id,
          retryAfterMs: result.retryAfterMs,
        },
        `${user.username} hit Socket.io rate limit on ${eventName}`,
      );
      ack?.({ ok: false, error: 'Too many requests. Please slow down.' });
      return false;
    };

    void socket.join(`user:${user.id}`);
    for (const gid of groupIds) {
      void socket.join(`group:${gid}`);
    }

    if (user.role === 'HOST_ADMIN') {
      void socket.join('admin:logs');
      void redis.lrange(LOGS_RING_KEY, 0, 99).then((recent) => {
        socket.emit('logs:init', recent.reverse());
      });
    }

    loggerHandle.logger.info(
      {
        action: 'socket.connected',
        userId: user.id,
        username: user.username,
        email: user.email,
        socketId: socket.id,
        groupCount: groupIds.length,
      },
      `${user.username} (${user.email}) connected live socket`,
    );

    socket.on('group:join', async (groupId: string, ack?: (res: { ok: boolean; error?: string }) => void) => {
      if (!checkSocketRate('group:join', socketJoinThrottle, ack)) return;
      try {
        if (typeof groupId === 'string' && (await realtime.canJoinGroupRoom(user.id, groupId))) {
          await socket.join(`group:${groupId}`);
          const groupName = await resolveGroupName(groupId);
          loggerHandle.logger.info(
            {
              action: 'socket.group_joined',
              userId: user.id,
              username: user.username,
              groupId,
              groupName,
              socketId: socket.id,
            },
            `${user.username} joined live room for group "${groupName}"`,
          );
          ack?.({ ok: true });
        } else {
          ack?.({ ok: false });
        }
      } catch {
        ack?.({ ok: false });
      }
    });

    socket.on(
      'location:batch',
      async (
        payload: unknown,
        ack?: (res: { ok: boolean; inserted?: number; error?: string }) => void,
      ) => {
        if (!checkSocketRate('location:batch', socketLocationThrottle, ack)) return;
        const startMs = performance.now();
        try {
          const inserted = await realtime.ingestLocationBatch(user, payload);
          const elapsedMs = Math.max(0, performance.now() - startMs);
          if (inserted > 0) {
            await recordUserTelemetry(redis, user.id, elapsedMs, inserted);
          }
          loggerHandle.logger.info(
            {
              action: 'location.ingested_socket',
              userId: user.id,
              username: user.username,
              email: user.email,
              points: inserted,
            },
            `${user.username} (${user.email}) shared ${inserted} location point(s) via Socket`,
          );
          ack?.({ ok: true, inserted });
        } catch (err) {
          ack?.({ ok: false, error: err instanceof Error ? err.message : 'Failed to ingest' });
        }
      },
    );

    socket.on(
      'chat:send',
      async (
        payload: unknown,
        ack?: (res: { ok: boolean; message?: unknown; error?: string }) => void,
      ) => {
        if (!checkSocketRate('chat:send', socketChatThrottle, ack)) return;
        const startMs = performance.now();
        try {
          const message = await realtime.sendChatMessage(user, payload);
          const elapsedMs = Math.max(0, performance.now() - startMs);
          await recordUserTelemetry(redis, user.id, elapsedMs, 1);
          const groupName = await resolveGroupName(message.groupId);
          const preview = truncatePreview(message.content);
          const attachmentCount = message.attachments?.length ?? 0;
          void pushNotifications.notifyChatMessage(message, groupName).catch(() => {});
          if (attachmentCount > 0 && message.attachments) {
            void loadResourceLimitsSettings(redis, { maxMediaStorageMb: defaultMaxMediaStorageMb })
              .then((limits) =>
                autoLinkMediaToActiveTrips(pool, {
                  groupIds: [message.groupId],
                  uploaderId: user.id,
                  recordedAtIso: message.createdAt,
                  assetType: 'chat_attachment',
                  assetIds: message.attachments!.map((a) => a.id),
                  limits: {
                    perTripMaxStorageMb: limits.perTripMaxStorageMb,
                    maxTripArchiveStorageMb: limits.maxTripArchiveStorageMb,
                  },
                }),
              )
              .catch(() => {});
          }
          loggerHandle.logger.info(
            {
              action: 'chat.message_sent',
              channel: 'socket',
              userId: user.id,
              username: message.senderUsername,
              email: user.email,
              groupId: message.groupId,
              groupName,
              messageId: message.id,
              attachmentCount,
              messagePreview: preview,
            },
            `${message.senderUsername} sent message to group "${groupName}"${attachmentCount > 0 ? ` (${attachmentCount} attachment(s))` : ''}: "${preview || '[attachment]'}"`,
          );
          ack?.({ ok: true, message });
        } catch (err) {
          ack?.({ ok: false, error: err instanceof Error ? err.message : 'Failed to send' });
        }
      },
    );

    socket.on(
      'chat:read',
      async (
        payload: { groupId?: string; lastReadMessageId?: string } | undefined,
        ack?: (res: { ok: boolean; cursor?: unknown; error?: string }) => void,
      ) => {
        try {
          const groupId = typeof payload?.groupId === 'string' ? payload.groupId : '';
          const cursor = await realtime.markMessagesRead(user, groupId, {
            lastReadMessageId: payload?.lastReadMessageId,
          });
          const groupName = await resolveGroupName(groupId);
          loggerHandle.logger.info(
            {
              action: 'chat.read_updated',
              channel: 'socket',
              userId: user.id,
              username: cursor.username,
              email: user.email,
              groupId,
              groupName,
              lastReadMessageId: cursor.lastReadMessageId,
            },
            `${cursor.username} marked chat read in group "${groupName}"`,
          );
          ack?.({ ok: true, cursor });
        } catch (err) {
          ack?.({ ok: false, error: err instanceof Error ? err.message : 'Failed to update read receipt' });
        }
      },
    );

    socket.on(
      'checkin:request',
      async (
        payload: { groupId?: string } & Record<string, unknown>,
        ack?: (res: { ok: boolean; request?: unknown; error?: string }) => void,
      ) => {
        if (!checkSocketRate('checkin:request', socketCheckInThrottle, ack)) return;
        try {
          const groupId = typeof payload?.groupId === 'string' ? payload.groupId : '';
          const created = await realtime.createCheckInRequest(user, groupId, payload);
          const groupName = await resolveGroupName(groupId);
          void pushNotifications.notifyCheckInRequest(created, groupName).catch(() => {});
          loggerHandle.logger.info(
            {
              action: 'checkin.requested',
              channel: 'socket',
              requestId: created.id,
              userId: user.id,
              username: created.requesterUsername,
              targetUserId: created.targetUserId,
              targetUsername: created.targetUsername,
              groupId,
              groupName,
              durationMinutes: created.suggestedDurationMinutes,
              note: created.message,
            },
            `${created.requesterUsername} requested check-in from ${created.targetUsername} in group "${groupName}" (${created.suggestedDurationMinutes} min${
              created.message ? `, note: "${truncatePreview(created.message, 80)}"` : ''
            })`,
          );
          ack?.({ ok: true, request: created });
        } catch (err) {
          ack?.({ ok: false, error: err instanceof Error ? err.message : 'Failed to request check-in' });
        }
      },
    );

    socket.on(
      'checkin:respond',
      async (
        payload: { groupId?: string; requestId?: string } & Record<string, unknown>,
        ack?: (res: { ok: boolean; request?: unknown; privacyOverrideUntil?: string | null; error?: string }) => void,
      ) => {
        if (!checkSocketRate('checkin:respond', socketCheckInThrottle, ack)) return;
        try {
          const groupId = typeof payload?.groupId === 'string' ? payload.groupId : '';
          const requestId = typeof payload?.requestId === 'string' ? payload.requestId : '';
          const res = await realtime.respondToCheckInRequest(user, groupId, requestId, payload);
          const groupName = await resolveGroupName(groupId);
          void pushNotifications.notifyCheckInResponse(res.request, groupName).catch(() => {});
          loggerHandle.logger.info(
            {
              action: 'checkin.responded',
              channel: 'socket',
              requestId: res.request.id,
              status: res.request.status,
              userId: user.id,
              username: res.request.targetUsername,
              requesterId: res.request.requesterId,
              requesterUsername: res.request.requesterUsername,
              groupId,
              groupName,
              privacyOverrideUntil: res.privacyOverrideUntil,
            },
            `${res.request.targetUsername} ${res.request.status} check-in request from ${res.request.requesterUsername} in group "${groupName}"${
              res.privacyOverrideUntil ? ` (EXACT override until ${res.privacyOverrideUntil})` : ''
            }`,
          );
          ack?.({ ok: true, ...res });
        } catch (err) {
          ack?.({ ok: false, error: err instanceof Error ? err.message : 'Failed to respond' });
        }
      },
    );

    socket.on('disconnect', () => {
      socketJoinThrottle.clearKey(socket.id);
      socketLocationThrottle.clearKey(socket.id);
      socketChatThrottle.clearKey(socket.id);
      socketCheckInThrottle.clearKey(socket.id);
      void trackUserSocket(redis, user.id, socket.id, 'disconnect').catch(() => {});
      loggerHandle.logger.info(
        {
          action: 'socket.disconnected',
          userId: user.id,
          username: user.username,
          email: user.email,
          socketId: socket.id,
        },
        `${user.username} (${user.email}) disconnected live socket`,
      );
    });
  });

  const heartbeat = startServiceHeartbeat({
    service: 'realtime-service',
    redis,
    mounts: [{ mountLabel: 'logs', path: logDir }],
  });

  app.addHook('onClose', async () => {
    isClosing = true;
    clearInterval(orphanCleanupTimer);
    for (const timer of pendingDisconnectTimers) {
      clearTimeout(timer);
    }
    pendingDisconnectTimers.clear();
    io.local.disconnectSockets(true);
    await roadMatcher.close().catch(() => {});
    await heartbeat.stop();
    await loggerHandle.close();
    await logSubClient.unsubscribe().catch(() => {});
    logSubClient.disconnect();
    pubClient.disconnect();
    subClient.disconnect();
    await redis.quit().catch(() => redis.disconnect());
    await pool.end();
  });

  return { app, io, pool, redis, loggerHandle };
}

async function main() {
  const port = Number.parseInt(process.env.PORT ?? process.env.REALTIME_PORT ?? '4002', 10);
  const { app, loggerHandle } = await createRealtimeServer();
  registerGracefulShutdown(app, loggerHandle.logger, 'realtime-service');
  await app.listen({ port, host: '0.0.0.0' });
  loggerHandle.logger.info({ port }, 'realtime-service listening');
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main().catch((err) => {
    console.error('realtime-service fatal error:', err);
    process.exit(1);
  });
}
