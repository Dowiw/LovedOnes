import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import argon2 from 'argon2';
import { Redis } from 'ioredis';
import pg from 'pg';
import { PMTiles, RangeResponse, Source } from 'pmtiles';
import {
  DEFAULT_FEATURE_POLICIES,
  validateMediaUpload,
  type GroupRole,
  type MediaAttachmentKind,
  type PrivacyMode,
  type TrackingState,
} from '@loved-ones/shared';
import {
  getEnvLogRetentionDefaults,
  LOG_RETENTION_CONFIG_KEY,
} from '@loved-ones/shared/logger';
import {
  getEnvResourceLimitsDefaults,
  PRESENCE_USER_PREFIX,
  RESOURCE_LIMITS_CONFIG_KEY,
} from '@loved-ones/shared/telemetry';
import { FEATURE_POLICIES_SETTING_KEY, runMigrations } from './index.js';

export const DEFAULT_DEMO_PASSWORD = 'dev-password-123';
export const DEFAULT_FALLBACK_CENTER = { lat: 52.52, lon: 13.405, label: 'Berlin (fallback)' };
export const SEEDED_INVITE_TOKEN = 'DEV-FAMILY-INVITE-2026';
export const SEEDED_SHARE_LINK_TOKEN = 'DEV-WEEKEND-SHARE-2026';

export interface SeedCliOptions {
  help: boolean;
  reset: boolean;
  nonInteractive: boolean;
  allowReset: boolean;
  assetsDir?: string;
  tilesDir: string;
  attachmentsDir: string;
  databaseUrl: string;
  redisUrl: string;
  demoPassword: string;
  adminUsername?: string;
  adminEmail?: string;
  adminPassword?: string;
}

export interface HostAdminRecord {
  id: string;
  username: string;
  email: string;
}

export interface DatabaseInspection {
  userCount: number;
  groupCount: number;
  locationCount: number;
  placeCount: number;
  messageCount: number;
  attachmentCount: number;
  videoSnippetCount: number;
  hostAdmin: HostAdminRecord | null;
}

export interface DetectedMapCenter {
  lat: number;
  lon: number;
  spanLat: number;
  spanLon: number;
  sourceLabel: string;
  fromPmtiles: boolean;
}

export interface SeedAssetFile {
  slot: 'photoTrail' | 'photoMeetup' | 'voiceMemo' | 'itineraryPdf' | 'videoWalk' | 'videoBike';
  kind: MediaAttachmentKind;
  originalFilename: string;
  mimeType: string;
  extension: string;
  bytes: Uint8Array;
  byteSize: number;
  sha256: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  sourcePath: string;
}

export interface SeedSummaryAccount {
  id: string;
  username: string;
  email: string;
  systemRole: 'HOST_ADMIN' | 'USER';
  groupRoles: string;
  privacy: PrivacyMode;
  passwordNote: string;
}

export interface SeedSummary {
  existingDataDetected: boolean;
  wasReset: boolean;
  hostAdminCreated: boolean;
  hostAdmin: HostAdminRecord;
  mapCenter: DetectedMapCenter;
  accounts: SeedSummaryAccount[];
  demoPassword: string;
  groups: Array<{ id: string; name: string }>;
  inviteToken: string;
  shareLinkToken: string;
  counts: {
    locationPoints: number;
    places: number;
    placeEvents: number;
    messages: number;
    attachments: number;
    videoSnippets: number;
    checkInRequests: number;
    registrationRequests: number;
    mapDownloadRequests: number;
    mediaBytesWritten: number;
  };
  redisSeeded: boolean;
}

export const DEMO_ACCOUNT_IDS = {
  alice: seedUuid('user:alice'),
  ben: seedUuid('user:ben'),
  clara: seedUuid('user:clara'),
  david: seedUuid('user:david'),
  elena: seedUuid('user:elena'),
  hostAdminFallback: seedUuid('user:host-admin-seed'),
} as const;

export const DEMO_GROUP_IDS = {
  family: seedUuid('group:family-circle'),
  weekend: seedUuid('group:weekend-escape'),
} as const;

export const DEMO_PLACE_IDS = {
  home: seedUuid('place:home-base'),
  cafe: seedUuid('place:morning-cafe'),
  office: seedUuid('place:downtown-office'),
  lookout: seedUuid('place:trailhead-lookout'),
} as const;

export const DEMO_MESSAGE_IDS = {
  m1: seedUuid('msg:family-1'),
  m2: seedUuid('msg:family-2-place'),
  m3: seedUuid('msg:family-3-photo'),
  m4: seedUuid('msg:family-4-voice'),
  m5: seedUuid('msg:family-5-doc'),
  m6: seedUuid('msg:weekend-1-photo'),
  m7: seedUuid('msg:weekend-2-reply'),
} as const;

export const DEMO_ATTACHMENT_IDS = {
  photoTrail: seedUuid('att:photo-trail'),
  voiceMemo: seedUuid('att:voice-memo'),
  itineraryPdf: seedUuid('att:itinerary-pdf'),
  photoMeetup: seedUuid('att:photo-meetup'),
} as const;

export const DEMO_SNIPPET_IDS = {
  walk: seedUuid('snippet:walk-moment'),
  bike: seedUuid('snippet:bike-moment'),
} as const;

export const DEMO_REQUEST_IDS = {
  checkInPending: seedUuid('locreq:pending-ben'),
  checkInAccepted: seedUuid('locreq:accepted-clara'),
  regPending: seedUuid('regreq:pending-sam'),
  regApproved: seedUuid('regreq:approved-maya'),
  mapPending: seedUuid('mapreq:pending-clara'),
  mapApproved: seedUuid('mapreq:approved-alice'),
} as const;

export const DEMO_GUEST_IDS = {
  alex: seedUuid('guest:alex-share'),
} as const;

export const DEMO_PLACE_EVENT_IDS = {
  e1: seedUuid('pevt:alice-leave-home'),
  e2: seedUuid('pevt:alice-enter-cafe'),
  e3: seedUuid('pevt:ben-enter-office'),
  e4: seedUuid('pevt:clara-enter-lookout'),
} as const;

export const DEMO_STORAGE_KEYS = [
  `attachments/${DEMO_GROUP_IDS.family}/${DEMO_ATTACHMENT_IDS.photoTrail}.jpg`,
  `attachments/${DEMO_GROUP_IDS.family}/${DEMO_ATTACHMENT_IDS.voiceMemo}.mp3`,
  `attachments/${DEMO_GROUP_IDS.family}/${DEMO_ATTACHMENT_IDS.itineraryPdf}.pdf`,
  `attachments/${DEMO_GROUP_IDS.weekend}/${DEMO_ATTACHMENT_IDS.photoMeetup}.png`,
  `videos/${DEMO_ACCOUNT_IDS.alice}/${DEMO_SNIPPET_IDS.walk}.mp4`,
  `videos/${DEMO_ACCOUNT_IDS.ben}/${DEMO_SNIPPET_IDS.bike}.mp4`,
] as const;

/**
 * Generates a deterministic RFC-4122-shaped UUID from a fixed seed label so repeated
 * seed runs perform idempotent upserts and `--reset` deletes only demo entities.
 */
export function seedUuid(label: string): string {
  const hash = crypto.createHash('sha256').update(`lovedones-seed-v1:${label}`).digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function getBundledFixturesDir(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
}

export function getSeedHelpText(): string {
  return [
    'Usage: pnpm db:seed [options]',
    '   or: ./bin/seed [options]',
    '',
    'Options:',
    '  --reset                     Remove previously seeded demo records & media files before seeding.',
    '                              Preserves any existing HOST_ADMIN Account and non-demo records.',
    '  --yes, -y, --non-interactive  Skip interactive confirmations (requires admin creds if no HOST_ADMIN exists).',
    '  --assets-dir <path>         Optional folder of custom images/audio/pdf/mp4 fixtures.',
    '  --tiles-dir <path>          Directory containing .pmtiles archives (defaults to TILES_DIR or ./infra/tiles).',
    '  --attachments-dir <path>    Directory for uploaded media blobs (defaults to ATTACHMENTS_DIR or ./infra/attachments).',
    `  --demo-password <pwd>       Shared password for seeded demo Accounts (default: ${DEFAULT_DEMO_PASSWORD}).`,
    '  --admin-username <name>     HOST_ADMIN username when DB has no HOST_ADMIN yet.',
    '  --admin-email <email>       HOST_ADMIN email when DB has no HOST_ADMIN yet.',
    '  --admin-password <pwd>      HOST_ADMIN password (>= 8 chars) when DB has no HOST_ADMIN yet.',
    '  -h, --help                  Show this help text.',
  ].join('\n');
}

export function parseSeedCliArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  repoRoot: string = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..'),
): SeedCliOptions {
  const opts: SeedCliOptions = {
    help: false,
    reset: false,
    nonInteractive: false,
    allowReset: env.ALLOW_SEED_RESET === 'true',
    assetsDir: env.SEED_ASSETS_DIR || undefined,
    tilesDir: env.TILES_DIR ? path.resolve(env.TILES_DIR) : path.resolve(repoRoot, 'infra', 'tiles'),
    attachmentsDir: env.ATTACHMENTS_DIR
      ? path.resolve(env.ATTACHMENTS_DIR)
      : path.resolve(repoRoot, 'infra', 'attachments'),
    databaseUrl:
      env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/lovedones',
    redisUrl: env.REDIS_URL ?? 'redis://localhost:6379',
    demoPassword: env.SEED_DEMO_PASSWORD || DEFAULT_DEMO_PASSWORD,
    adminUsername: env.SEED_ADMIN_USERNAME || undefined,
    adminEmail: env.SEED_ADMIN_EMAIL || undefined,
    adminPassword: env.SEED_ADMIN_PASSWORD || undefined,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const nextVal = () => {
      const val = argv[i + 1];
      if (!val || val.startsWith('--')) {
        throw new Error(`Missing value for flag ${arg}`);
      }
      i += 1;
      return val;
    };

    if (arg === '--') {
      continue;
    } else if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--reset') {
      opts.reset = true;
    } else if (arg === '--yes' || arg === '-y' || arg === '--non-interactive') {
      opts.nonInteractive = true;
    } else if (arg === '--assets-dir') {
      opts.assetsDir = path.resolve(nextVal());
    } else if (arg.startsWith('--assets-dir=')) {
      opts.assetsDir = path.resolve(arg.slice('--assets-dir='.length));
    } else if (arg === '--tiles-dir') {
      opts.tilesDir = path.resolve(nextVal());
    } else if (arg.startsWith('--tiles-dir=')) {
      opts.tilesDir = path.resolve(arg.slice('--tiles-dir='.length));
    } else if (arg === '--attachments-dir') {
      opts.attachmentsDir = path.resolve(nextVal());
    } else if (arg.startsWith('--attachments-dir=')) {
      opts.attachmentsDir = path.resolve(arg.slice('--attachments-dir='.length));
    } else if (arg === '--demo-password') {
      opts.demoPassword = nextVal();
    } else if (arg.startsWith('--demo-password=')) {
      opts.demoPassword = arg.slice('--demo-password='.length);
    } else if (arg === '--admin-username') {
      opts.adminUsername = nextVal();
    } else if (arg.startsWith('--admin-username=')) {
      opts.adminUsername = arg.slice('--admin-username='.length);
    } else if (arg === '--admin-email') {
      opts.adminEmail = nextVal();
    } else if (arg.startsWith('--admin-email=')) {
      opts.adminEmail = arg.slice('--admin-email='.length);
    } else if (arg === '--admin-password') {
      opts.adminPassword = nextVal();
    } else if (arg.startsWith('--admin-password=')) {
      opts.adminPassword = arg.slice('--admin-password='.length);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return opts;
}

const LOCAL_DB_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  'postgres',
  'lovedones-postgres',
  'lovedones-postgres-dev',
]);

/**
 * Blocks accidental `--reset` runs in production environments or against non-local
 * Postgres hosts unless `ALLOW_SEED_RESET=true` is explicitly provided.
 */
export function assertResetAllowed(params: {
  databaseUrl: string;
  nodeEnv?: string;
  allowReset?: boolean;
}): void {
  if (params.allowReset) return;

  if (params.nodeEnv === 'production') {
    throw new Error(
      'Refusing --reset while NODE_ENV=production unless ALLOW_SEED_RESET=true is explicitly set.',
    );
  }

  try {
    const parsed = new URL(params.databaseUrl);
    const host = parsed.hostname.toLowerCase();
    if (host && !LOCAL_DB_HOSTS.has(host)) {
      throw new Error(
        `Refusing --reset against non-local database host "${host}" unless ALLOW_SEED_RESET=true is set.`,
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Refusing --reset')) {
      throw err;
    }
  }
}

class LocalPmtilesFileSource implements Source {
  private fd: fs.promises.FileHandle | null = null;

  constructor(private readonly filePath: string) {}

  getKey(): string {
    return this.filePath;
  }

  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    if (!this.fd) {
      this.fd = await fs.promises.open(this.filePath, 'r');
    }
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await this.fd.read(buffer, 0, length, offset);
    const slice = buffer.subarray(0, bytesRead);
    const data = slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
    return { data };
  }

  async close(): Promise<void> {
    if (this.fd) {
      await this.fd.close();
      this.fd = null;
    }
  }
}

/**
 * Inspects `TILES_DIR` for loaded `.pmtiles` archives and computes a center point +
 * trail spread inside their bounding box, falling back to Berlin when only stubs exist.
 */
export async function detectMapCenter(tilesDir: string): Promise<DetectedMapCenter> {
  const candidates: string[] = [];
  const primary = path.join(tilesDir, 'region.pmtiles');
  candidates.push(primary);

  const regionsDir = path.join(tilesDir, 'regions');
  try {
    const entries = await fs.promises.readdir(regionsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith('.pmtiles') && entry.name !== 'world-overview.pmtiles') {
        candidates.push(path.join(regionsDir, entry.name));
      }
    }
  } catch {
    // No regions subdirectory yet
  }

  for (const filePath of candidates) {
    const stat = await fs.promises.stat(filePath).catch(() => null);
    if (!stat || !stat.isFile()) continue;
    const source = new LocalPmtilesFileSource(filePath);
    try {
      const pmtiles = new PMTiles(source);
      const header = await pmtiles.getHeader();
      const lonSpan = header.maxLon - header.minLon;
      const latSpan = header.maxLat - header.minLat;
      const isValidRegional =
        header.numAddressedTiles > 0 &&
        header.maxZoom >= 10 &&
        Number.isFinite(lonSpan) &&
        Number.isFinite(latSpan) &&
        lonSpan > 0.005 &&
        latSpan > 0.005 &&
        lonSpan < 180;
      if (!isValidRegional) continue;

      const lat = (header.minLat + header.maxLat) / 2;
      const lon = (header.minLon + header.maxLon) / 2;
      return {
        lat,
        lon,
        spanLat: Math.max(0.012, Math.min(0.055, latSpan * 0.28)),
        spanLon: Math.max(0.016, Math.min(0.075, lonSpan * 0.28)),
        sourceLabel: path.relative(tilesDir, filePath) || path.basename(filePath),
        fromPmtiles: true,
      };
    } catch {
      // Ignore unreadable stubs and continue to next archive / fallback
    } finally {
      await source.close().catch(() => {});
    }
  }

  return {
    lat: DEFAULT_FALLBACK_CENTER.lat,
    lon: DEFAULT_FALLBACK_CENTER.lon,
    spanLat: 0.032,
    spanLon: 0.046,
    sourceLabel: DEFAULT_FALLBACK_CENTER.label,
    fromPmtiles: false,
  };
}

function parseImageDimensions(
  bytes: Uint8Array,
  mimeType: string,
): { width: number | null; height: number | null } {
  if (mimeType === 'image/png' && bytes.length >= 24) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
  }
  if (mimeType === 'image/jpeg') {
    let offset = 2;
    while (offset + 8 < bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1]!;
      const len = ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (offset + 9 <= bytes.length) {
          const height = ((bytes[offset + 5] ?? 0) << 8) | (bytes[offset + 6] ?? 0);
          const width = ((bytes[offset + 7] ?? 0) << 8) | (bytes[offset + 8] ?? 0);
          return { width, height };
        }
      }
      if (len < 2) break;
      offset += 2 + len;
    }
  }
  return { width: null, height: null };
}

async function readAndValidateAsset(params: {
  slot: SeedAssetFile['slot'];
  filePath: string;
  videoOnly?: boolean;
  durationMs?: number | null;
}): Promise<SeedAssetFile> {
  const bytes = new Uint8Array(await fs.promises.readFile(params.filePath));
  const filename = path.basename(params.filePath);
  const validated = validateMediaUpload({
    filename,
    bytes,
    videoOnly: params.videoOnly,
  });
  const dims =
    validated.kind === 'image'
      ? parseImageDimensions(bytes, validated.mimeType)
      : { width: null, height: null };
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');

  return {
    slot: params.slot,
    kind: validated.kind,
    originalFilename: validated.sanitizedFilename,
    mimeType: validated.mimeType,
    extension: validated.extension,
    bytes,
    byteSize: bytes.byteLength,
    sha256,
    width: dims.width,
    height: dims.height,
    durationMs: params.durationMs ?? null,
    sourcePath: params.filePath,
  };
}

/**
 * Loads bundled offline media fixtures and applies optional `--assets-dir` overrides
 * (matching image, audio, document, and video roles in directory order).
 */
export async function resolveSeedAssets(params: {
  bundledDir?: string;
  customDir?: string;
}): Promise<Record<SeedAssetFile['slot'], SeedAssetFile>> {
  const bundledDir = params.bundledDir ?? getBundledFixturesDir();
  const baseAssets: Record<SeedAssetFile['slot'], SeedAssetFile> = {
    photoTrail: await readAndValidateAsset({
      slot: 'photoTrail',
      filePath: path.join(bundledDir, 'photo-trail.jpg'),
    }),
    photoMeetup: await readAndValidateAsset({
      slot: 'photoMeetup',
      filePath: path.join(bundledDir, 'photo-meetup.png'),
    }),
    voiceMemo: await readAndValidateAsset({
      slot: 'voiceMemo',
      filePath: path.join(bundledDir, 'voice-memo.mp3'),
      durationMs: 2500,
    }),
    itineraryPdf: await readAndValidateAsset({
      slot: 'itineraryPdf',
      filePath: path.join(bundledDir, 'weekend-itinerary.pdf'),
    }),
    videoWalk: await readAndValidateAsset({
      slot: 'videoWalk',
      filePath: path.join(bundledDir, 'moment-walk.mp4'),
      videoOnly: true,
      durationMs: 3000,
    }),
    videoBike: await readAndValidateAsset({
      slot: 'videoBike',
      filePath: path.join(bundledDir, 'moment-bike.mp4'),
      videoOnly: true,
      durationMs: 3000,
    }),
  };

  if (!params.customDir) {
    return baseAssets;
  }

  const stat = await fs.promises.stat(params.customDir).catch(() => null);
  if (!stat || !stat.isDirectory()) {
    throw new Error(`--assets-dir does not exist or is not a directory: ${params.customDir}`);
  }

  const entries = (await fs.promises.readdir(params.customDir, { withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => path.join(params.customDir!, e.name))
    .sort();

  const images: string[] = [];
  const audios: string[] = [];
  const docs: string[] = [];
  const videos: string[] = [];

  for (const filePath of entries) {
    try {
      const bytes = new Uint8Array(await fs.promises.readFile(filePath));
      const validated = validateMediaUpload({
        filename: path.basename(filePath),
        bytes,
      });
      if (validated.kind === 'image') images.push(filePath);
      else if (validated.kind === 'audio') audios.push(filePath);
      else if (validated.kind === 'file') docs.push(filePath);
      else if (validated.kind === 'video') videos.push(filePath);
    } catch {
      // Skip unsupported files in custom asset folder
    }
  }

  if (images[0]) {
    baseAssets.photoTrail = await readAndValidateAsset({ slot: 'photoTrail', filePath: images[0] });
  }
  if (images[1]) {
    baseAssets.photoMeetup = await readAndValidateAsset({ slot: 'photoMeetup', filePath: images[1] });
  }
  if (audios[0]) {
    baseAssets.voiceMemo = await readAndValidateAsset({
      slot: 'voiceMemo',
      filePath: audios[0],
      durationMs: 3000,
    });
  }
  if (docs[0]) {
    baseAssets.itineraryPdf = await readAndValidateAsset({ slot: 'itineraryPdf', filePath: docs[0] });
  }
  if (videos[0]) {
    baseAssets.videoWalk = await readAndValidateAsset({
      slot: 'videoWalk',
      filePath: videos[0],
      videoOnly: true,
      durationMs: 3000,
    });
  }
  if (videos[1]) {
    baseAssets.videoBike = await readAndValidateAsset({
      slot: 'videoBike',
      filePath: videos[1],
      videoOnly: true,
      durationMs: 3000,
    });
  }

  return baseAssets;
}

export async function inspectExistingDatabase(pool: pg.Pool): Promise<DatabaseInspection> {
  const [countsRes, adminRes] = await Promise.all([
    pool.query<{
      user_count: string;
      group_count: string;
      location_count: string;
      place_count: string;
      message_count: string;
      attachment_count: string;
      snippet_count: string;
    }>(`
      SELECT
        (SELECT COUNT(*) FROM users)::text AS user_count,
        (SELECT COUNT(*) FROM groups)::text AS group_count,
        (SELECT COUNT(*) FROM location_history)::text AS location_count,
        (SELECT COUNT(*) FROM group_places)::text AS place_count,
        (SELECT COUNT(*) FROM messages)::text AS message_count,
        (SELECT COUNT(*) FROM message_attachments)::text AS attachment_count,
        (SELECT COUNT(*) FROM location_video_snippets)::text AS snippet_count
    `),
    pool.query<HostAdminRecord>(
      `SELECT id, username, email
       FROM users
       WHERE role = 'HOST_ADMIN'
       ORDER BY created_at ASC
       LIMIT 1`,
    ),
  ]);

  const row = countsRes.rows[0]!;
  return {
    userCount: Number(row.user_count) || 0,
    groupCount: Number(row.group_count) || 0,
    locationCount: Number(row.location_count) || 0,
    placeCount: Number(row.place_count) || 0,
    messageCount: Number(row.message_count) || 0,
    attachmentCount: Number(row.attachment_count) || 0,
    videoSnippetCount: Number(row.snippet_count) || 0,
    hostAdmin: adminRes.rows[0] ?? null,
  };
}

export async function promptForHostAdminInput(params: {
  cli: SeedCliOptions;
  stdin?: NodeJS.ReadableStream;
  stdout?: NodeJS.WritableStream;
}): Promise<{ username: string; email: string; password: string }> {
  const preUsername = params.cli.adminUsername?.trim();
  const preEmail = params.cli.adminEmail?.trim();
  const prePassword = params.cli.adminPassword;

  if (preUsername && preEmail && prePassword) {
    if (prePassword.length < 8) {
      throw new Error('HOST_ADMIN password must be at least 8 characters long.');
    }
    return { username: preUsername, email: preEmail.toLowerCase(), password: prePassword };
  }

  const canPrompt =
    !params.cli.nonInteractive &&
    (params.stdin !== undefined || (Boolean(process.stdin.isTTY) && Boolean(process.stdout.isTTY)));

  if (!canPrompt) {
    throw new Error(
      'Database has no HOST_ADMIN Account yet. Provide --admin-username, --admin-email, and --admin-password (or SEED_ADMIN_* env vars) in non-interactive mode.',
    );
  }

  const rl = readline.createInterface({
    input: params.stdin ?? process.stdin,
    output: params.stdout ?? process.stdout,
  });

  try {
    const out = params.stdout ?? process.stdout;
    out.write(
      '\nNo HOST_ADMIN Account found in database. Create the initial Host Admin account:\n',
    );
    const username =
      preUsername ||
      (await rl.question('  HOST_ADMIN username [hostadmin]: ')).trim() ||
      'hostadmin';
    const emailInput =
      preEmail ||
      (await rl.question('  HOST_ADMIN email [admin@lovedones.local]: ')).trim() ||
      'admin@lovedones.local';
    const email = emailInput.toLowerCase();

    let password = prePassword ?? '';
    while (password.length < 8) {
      password = await rl.question('  HOST_ADMIN password (min 8 chars): ');
      if (password.length < 8) {
        out.write('  Password must be at least 8 characters long.\n');
      }
    }

    return { username, email, password };
  } finally {
    rl.close();
  }
}

async function confirmResetIfNeeded(params: {
  cli: SeedCliOptions;
  inspection: DatabaseInspection;
  stdin?: NodeJS.ReadableStream;
  stdout?: NodeJS.WritableStream;
}): Promise<boolean> {
  if (!params.cli.reset) return false;

  assertResetAllowed({
    databaseUrl: params.cli.databaseUrl,
    nodeEnv: process.env.NODE_ENV,
    allowReset: params.cli.allowReset,
  });

  if (params.cli.nonInteractive || params.cli.allowReset) {
    return true;
  }

  const hasAnyDemoOrData = params.inspection.userCount > 0 || params.inspection.groupCount > 0;
  if (!hasAnyDemoOrData) return true;

  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(
      'Pass --yes (or ALLOW_SEED_RESET=true) to confirm --reset in non-interactive shells.',
    );
  }

  const rl = readline.createInterface({
    input: params.stdin ?? process.stdin,
    output: params.stdout ?? process.stdout,
  });
  try {
    const answer = await rl.question(
      '\nReset previously seeded demo data & demo attachments? (existing HOST_ADMIN stays untouched) [y/N]: ',
    );
    return answer.trim().toLowerCase() === 'y' || answer.trim().toLowerCase() === 'yes';
  } finally {
    rl.close();
  }
}

export async function resetSeededFixtures(
  pool: pg.Pool,
  attachmentsDir: string,
): Promise<void> {
  const demoUserIds = [
    DEMO_ACCOUNT_IDS.alice,
    DEMO_ACCOUNT_IDS.ben,
    DEMO_ACCOUNT_IDS.clara,
    DEMO_ACCOUNT_IDS.david,
    DEMO_ACCOUNT_IDS.elena,
  ];
  const demoGroupIds = [DEMO_GROUP_IDS.family, DEMO_GROUP_IDS.weekend];

  await pool.query('DELETE FROM location_share_links WHERE token = $1', [SEEDED_SHARE_LINK_TOKEN]);
  await pool.query('DELETE FROM group_invites WHERE token = $1', [SEEDED_INVITE_TOKEN]);
  await pool.query('DELETE FROM location_video_snippets WHERE id = ANY($1::uuid[])', [
    Object.values(DEMO_SNIPPET_IDS),
  ]);
  await pool.query('DELETE FROM message_attachments WHERE id = ANY($1::uuid[])', [
    Object.values(DEMO_ATTACHMENT_IDS),
  ]);
  await pool.query('DELETE FROM messages WHERE id = ANY($1::uuid[])', [
    Object.values(DEMO_MESSAGE_IDS),
  ]);
  await pool.query('DELETE FROM location_requests WHERE id = ANY($1::uuid[])', [
    [DEMO_REQUEST_IDS.checkInPending, DEMO_REQUEST_IDS.checkInAccepted],
  ]);
  await pool.query('DELETE FROM registration_requests WHERE id = ANY($1::uuid[])', [
    [DEMO_REQUEST_IDS.regPending, DEMO_REQUEST_IDS.regApproved],
  ]);
  await pool.query('DELETE FROM map_download_requests WHERE id = ANY($1::uuid[])', [
    [DEMO_REQUEST_IDS.mapPending, DEMO_REQUEST_IDS.mapApproved],
  ]);
  await pool.query('DELETE FROM group_place_events WHERE id = ANY($1::uuid[])', [
    Object.values(DEMO_PLACE_EVENT_IDS),
  ]);
  await pool.query('DELETE FROM group_places WHERE id = ANY($1::uuid[])', [
    Object.values(DEMO_PLACE_IDS),
  ]);
  await pool.query('DELETE FROM location_history WHERE user_id = ANY($1::uuid[])', [demoUserIds]);
  await pool.query('DELETE FROM groups WHERE id = ANY($1::uuid[])', [demoGroupIds]);
  await pool.query(`DELETE FROM users WHERE id = ANY($1::uuid[]) AND role <> 'HOST_ADMIN'`, [
    demoUserIds,
  ]);

  for (const key of DEMO_STORAGE_KEYS) {
    await fs.promises.rm(path.join(attachmentsDir, key), { force: true }).catch(() => {});
  }
}

interface TrailWaypointSpec {
  offsetMin: number;
  dLat: number;
  dLon: number;
  speed: number;
  heading: number;
  activity: string;
  battery: number;
}

function buildDemoTrailPoints(
  center: DetectedMapCenter,
  nowMs: number,
): Array<{ userId: string; waypoints: TrailWaypointSpec[] }> {
  // Multi-modal, multi-day points positioned relative to active map bounds
  const aliceWaypoints: TrailWaypointSpec[] = [
    // Yesterday evening walk + cafe dwell
    { offsetMin: 26 * 60, dLat: -0.32, dLon: -0.35, speed: 1.3, heading: 45, activity: 'walking', battery: 88 },
    { offsetMin: 25 * 60 + 50, dLat: -0.18, dLon: -0.18, speed: 1.4, heading: 48, activity: 'walking', battery: 86 },
    { offsetMin: 25 * 60 + 40, dLat: -0.04, dLon: -0.05, speed: 0.2, heading: 90, activity: 'still', battery: 85 },
    { offsetMin: 25 * 60 + 20, dLat: -0.04, dLon: -0.05, speed: 0.1, heading: 90, activity: 'still', battery: 84 },
    { offsetMin: 25 * 60 + 5, dLat: 0.08, dLon: 0.06, speed: 1.35, heading: 35, activity: 'walking', battery: 82 },
    // Today morning walk -> cafe moment -> park
    { offsetMin: 185, dLat: -0.28, dLon: -0.30, speed: 1.4, heading: 50, activity: 'walking', battery: 95 },
    { offsetMin: 170, dLat: -0.15, dLon: -0.16, speed: 1.45, heading: 42, activity: 'walking', battery: 93 },
    { offsetMin: 155, dLat: -0.04, dLon: -0.05, speed: 0.1, heading: 120, activity: 'still', battery: 91 },
    { offsetMin: 135, dLat: -0.04, dLon: -0.05, speed: 0.1, heading: 120, activity: 'still', battery: 90 },
    { offsetMin: 95, dLat: 0.06, dLon: 0.12, speed: 1.5, heading: 72, activity: 'walking', battery: 88 },
    { offsetMin: 35, dLat: 0.12, dLon: 0.20, speed: 1.3, heading: 64, activity: 'walking', battery: 86 },
    { offsetMin: 3, dLat: -0.04, dLon: -0.05, speed: 0.4, heading: 180, activity: 'walking', battery: 85 },
  ];

  const benWaypoints: TrailWaypointSpec[] = [
    // Cycling commute yesterday + today
    { offsetMin: 28 * 60, dLat: 0.34, dLon: -0.45, speed: 5.2, heading: 110, activity: 'on_bicycle', battery: 79 },
    { offsetMin: 27 * 60 + 48, dLat: 0.25, dLon: -0.20, speed: 5.8, heading: 115, activity: 'on_bicycle', battery: 77 },
    { offsetMin: 27 * 60 + 35, dLat: 0.18, dLon: 0.10, speed: 4.9, heading: 108, activity: 'on_bicycle', battery: 75 },
    { offsetMin: 220, dLat: 0.30, dLon: -0.42, speed: 5.5, heading: 105, activity: 'on_bicycle', battery: 92 },
    { offsetMin: 205, dLat: 0.22, dLon: -0.15, speed: 6.1, heading: 112, activity: 'on_bicycle', battery: 90 },
    { offsetMin: 190, dLat: 0.16, dLon: 0.22, speed: 5.3, heading: 98, activity: 'on_bicycle', battery: 88 },
    { offsetMin: 175, dLat: 0.18, dLon: 0.36, speed: 0.1, heading: 90, activity: 'still', battery: 87 },
    { offsetMin: 115, dLat: 0.18, dLon: 0.36, speed: 0.1, heading: 90, activity: 'still', battery: 84 },
    { offsetMin: 40, dLat: 0.26, dLon: 0.44, speed: 5.1, heading: 38, activity: 'on_bicycle', battery: 81 },
    { offsetMin: 5, dLat: 0.34, dLon: 0.48, speed: 4.7, heading: 25, activity: 'on_bicycle', battery: 79 },
  ];

  const claraWaypoints: TrailWaypointSpec[] = [
    // Driving + transit trip over last 2 days
    { offsetMin: 38 * 60, dLat: -0.48, dLon: 0.40, speed: 12.4, heading: 315, activity: 'in_vehicle', battery: 72 },
    { offsetMin: 37 * 60 + 45, dLat: -0.22, dLon: 0.28, speed: 14.1, heading: 330, activity: 'in_vehicle', battery: 70 },
    { offsetMin: 37 * 60 + 30, dLat: 0.05, dLon: 0.18, speed: 0.2, heading: 10, activity: 'still', battery: 69 },
    { offsetMin: 260, dLat: -0.42, dLon: 0.38, speed: 11.2, heading: 318, activity: 'in_vehicle', battery: 96 },
    { offsetMin: 245, dLat: -0.20, dLon: 0.26, speed: 13.5, heading: 325, activity: 'in_vehicle', battery: 95 },
    { offsetMin: 230, dLat: -0.02, dLon: 0.15, speed: 9.8, heading: 340, activity: 'in_vehicle', battery: 93 },
    { offsetMin: 210, dLat: 0.28, dLon: 0.40, speed: 0.1, heading: 15, activity: 'still', battery: 92 },
    { offsetMin: 60, dLat: 0.10, dLon: 0.16, speed: 10.6, heading: 205, activity: 'in_vehicle', battery: 89 },
    { offsetMin: 8, dLat: -0.10, dLon: 0.04, speed: 1.2, heading: 210, activity: 'walking', battery: 87 },
  ];

  const elenaWaypoints: TrailWaypointSpec[] = [
    { offsetMin: 150, dLat: 0.42, dLon: 0.35, speed: 1.3, heading: 150, activity: 'walking', battery: 91 },
    { offsetMin: 120, dLat: 0.36, dLon: 0.42, speed: 1.2, heading: 125, activity: 'walking', battery: 89 },
    { offsetMin: 12, dLat: 0.34, dLon: 0.48, speed: 0.3, heading: 110, activity: 'still', battery: 87 },
  ];

  void nowMs;
  void center;

  return [
    { userId: DEMO_ACCOUNT_IDS.alice, waypoints: aliceWaypoints },
    { userId: DEMO_ACCOUNT_IDS.ben, waypoints: benWaypoints },
    { userId: DEMO_ACCOUNT_IDS.clara, waypoints: claraWaypoints },
    { userId: DEMO_ACCOUNT_IDS.elena, waypoints: elenaWaypoints },
  ];
}

async function copyAssetToStorage(
  attachmentsDir: string,
  storageKey: string,
  bytes: Uint8Array,
): Promise<number> {
  const fullPath = path.join(attachmentsDir, storageKey);
  await fs.promises.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.promises.writeFile(fullPath, bytes);
  return bytes.byteLength;
}

/**
 * Runs migrations, inspects existing DB state, preserves any existing `HOST_ADMIN`
 * (or interactively prompts to create one), writes bundled/custom media assets, and
 * idempotently populates Postgres + Redis for full local development testing.
 */
export async function seedDatabase(options: {
  cli: SeedCliOptions;
  stdin?: NodeJS.ReadableStream;
  stdout?: NodeJS.WritableStream;
  pool?: pg.Pool;
  redis?: Redis;
}): Promise<SeedSummary> {
  const cli = options.cli;
  const ownsPool = !options.pool;
  const pool = options.pool ?? new pg.Pool({ connectionString: cli.databaseUrl });
  const out = options.stdout ?? process.stdout;

  try {
    await runMigrations(pool);

    const inspection = await inspectExistingDatabase(pool);
    const existingDataDetected =
      inspection.userCount > 0 ||
      inspection.groupCount > 0 ||
      inspection.locationCount > 0 ||
      inspection.messageCount > 0;

    if (existingDataDetected) {
      out.write(
        `\nExisting database detected: ${inspection.userCount} Account(s), ${inspection.groupCount} Group(s), ` +
          `${inspection.locationCount} LocationPing(s), ${inspection.placeCount} Place(s), ` +
          `${inspection.messageCount} Message(s).\n`,
      );
      if (inspection.hostAdmin) {
        out.write(
          `Existing HOST_ADMIN preserved: ${inspection.hostAdmin.username} (${inspection.hostAdmin.email}) — credentials and role untouched.\n`,
        );
      } else {
        out.write('No HOST_ADMIN Account found yet.\n');
      }
    } else {
      out.write('\nEmpty database detected after migrations.\n');
    }

    let wasReset = false;
    if (cli.reset) {
      const confirmed = await confirmResetIfNeeded({
        cli,
        inspection,
        stdin: options.stdin,
        stdout: out,
      });
      if (!confirmed) {
        throw new Error('Seed --reset aborted by user.');
      }
      await resetSeededFixtures(pool, cli.attachmentsDir);
      wasReset = true;
      out.write('Cleared previously seeded demo fixtures (HOST_ADMIN preserved).\n');
    }

    let hostAdmin: HostAdminRecord;
    let hostAdminCreated = false;
    if (inspection.hostAdmin) {
      hostAdmin = inspection.hostAdmin;
    } else {
      const creds = await promptForHostAdminInput({
        cli,
        stdin: options.stdin,
        stdout: out,
      });
      const hostHash = await argon2.hash(creds.password, { type: argon2.argon2id });
      const res = await pool.query<HostAdminRecord>(
        `INSERT INTO users (id, email, username, password_hash, role, halo_color, fuzz_circle_color)
         VALUES ($1, $2, $3, $4, 'HOST_ADMIN', '#0f172a', '#64748b')
         RETURNING id, username, email`,
        [DEMO_ACCOUNT_IDS.hostAdminFallback, creds.email, creds.username, hostHash],
      );
      hostAdmin = res.rows[0]!;
      hostAdminCreated = true;
      out.write(`Created HOST_ADMIN Account: ${hostAdmin.username} (${hostAdmin.email})\n`);
    }

    const [mapCenter, assets] = await Promise.all([
      detectMapCenter(cli.tilesDir),
      resolveSeedAssets({ customDir: cli.assetsDir }),
    ]);

    const demoPasswordHash = await argon2.hash(cli.demoPassword, { type: argon2.argon2id });

    const demoAccounts: Array<{
      id: string;
      email: string;
      username: string;
      haloColor: string;
      fuzzCircleColor: string;
      familyRole: GroupRole | null;
      familyPrivacy: PrivacyMode;
      weekendRole: GroupRole | null;
      weekendPrivacy: PrivacyMode;
      displayPrivacy: PrivacyMode;
      groupSummary: string;
    }> = [
      {
        id: DEMO_ACCOUNT_IDS.alice,
        email: 'alice@demo.lovedones.local',
        username: 'alice',
        haloColor: '#2563eb',
        fuzzCircleColor: '#3b82f6',
        familyRole: 'ADMIN',
        familyPrivacy: 'EXACT',
        weekendRole: 'MEMBER',
        weekendPrivacy: 'EXACT',
        displayPrivacy: 'EXACT',
        groupSummary: 'Family Circle (ADMIN), Weekend Escape (MEMBER)',
      },
      {
        id: DEMO_ACCOUNT_IDS.ben,
        email: 'ben@demo.lovedones.local',
        username: 'ben',
        haloColor: '#10b981',
        fuzzCircleColor: '#34d399',
        familyRole: 'MEMBER',
        familyPrivacy: 'FUZZED',
        weekendRole: 'ADMIN',
        weekendPrivacy: 'EXACT',
        displayPrivacy: 'FUZZED',
        groupSummary: 'Family Circle (MEMBER/FUZZED), Weekend Escape (ADMIN)',
      },
      {
        id: DEMO_ACCOUNT_IDS.clara,
        email: 'clara@demo.lovedones.local',
        username: 'clara',
        haloColor: '#f59e0b',
        fuzzCircleColor: '#fbbf24',
        familyRole: 'MEMBER',
        familyPrivacy: 'EXACT',
        weekendRole: 'MEMBER',
        weekendPrivacy: 'FUZZED',
        displayPrivacy: 'EXACT',
        groupSummary: 'Family Circle (MEMBER), Weekend Escape (MEMBER/FUZZED)',
      },
      {
        id: DEMO_ACCOUNT_IDS.david,
        email: 'david@demo.lovedones.local',
        username: 'david',
        haloColor: '#8b5cf6',
        fuzzCircleColor: '#a78bfa',
        familyRole: 'SPECTATOR',
        familyPrivacy: 'GHOST',
        weekendRole: null,
        weekendPrivacy: 'GHOST',
        displayPrivacy: 'GHOST',
        groupSummary: 'Family Circle (SPECTATOR/GHOST)',
      },
      {
        id: DEMO_ACCOUNT_IDS.elena,
        email: 'elena@demo.lovedones.local',
        username: 'elena',
        haloColor: '#ec4899',
        fuzzCircleColor: '#f472b6',
        familyRole: null,
        familyPrivacy: 'EXACT',
        weekendRole: 'MEMBER',
        weekendPrivacy: 'EXACT',
        displayPrivacy: 'EXACT',
        groupSummary: 'Weekend Escape (MEMBER)',
      },
    ];

    for (const acc of demoAccounts) {
      await pool.query(
        `INSERT INTO users (id, email, username, password_hash, role, halo_color, fuzz_circle_color)
         VALUES ($1, $2, $3, $4, 'USER', $5, $6)
         ON CONFLICT (id) DO UPDATE SET
           email = EXCLUDED.email,
           username = EXCLUDED.username,
           password_hash = EXCLUDED.password_hash,
           halo_color = EXCLUDED.halo_color,
           fuzz_circle_color = EXCLUDED.fuzz_circle_color`,
        [acc.id, acc.email, acc.username, demoPasswordHash, acc.haloColor, acc.fuzzCircleColor],
      );
    }

    // Seed Groups
    await pool.query(
      `INSERT INTO groups (id, name, created_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [DEMO_GROUP_IDS.family, 'Family Circle', DEMO_ACCOUNT_IDS.alice],
    );
    await pool.query(
      `INSERT INTO groups (id, name, created_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [DEMO_GROUP_IDS.weekend, 'Weekend Escape', DEMO_ACCOUNT_IDS.ben],
    );

    // Ensure HOST_ADMIN can immediately inspect Family Circle without altering their account
    await pool.query(
      `INSERT INTO group_memberships (user_id, group_id, role, privacy)
       VALUES ($1, $2, 'ADMIN', 'EXACT')
       ON CONFLICT (user_id, group_id) DO NOTHING`,
      [hostAdmin.id, DEMO_GROUP_IDS.family],
    );

    for (const acc of demoAccounts) {
      if (acc.familyRole) {
        await pool.query(
          `INSERT INTO group_memberships (user_id, group_id, role, privacy)
           VALUES ($1, $2, $3::group_role, $4::privacy_mode)
           ON CONFLICT (user_id, group_id) DO UPDATE SET
             role = EXCLUDED.role,
             privacy = EXCLUDED.privacy`,
          [acc.id, DEMO_GROUP_IDS.family, acc.familyRole, acc.familyPrivacy],
        );
      }
      if (acc.weekendRole) {
        await pool.query(
          `INSERT INTO group_memberships (user_id, group_id, role, privacy)
           VALUES ($1, $2, $3::group_role, $4::privacy_mode)
           ON CONFLICT (user_id, group_id) DO UPDATE SET
             role = EXCLUDED.role,
             privacy = EXCLUDED.privacy`,
          [acc.id, DEMO_GROUP_IDS.weekend, acc.weekendRole, acc.weekendPrivacy],
        );
      }
    }

    const nowMs = Date.now();
    const coord = (dLatFrac: number, dLonFrac: number) => ({
      lat: Number((mapCenter.lat + dLatFrac * mapCenter.spanLat).toFixed(6)),
      lon: Number((mapCenter.lon + dLonFrac * mapCenter.spanLon).toFixed(6)),
    });

    // Saved geofenced Places
    const homePt = coord(-0.32, -0.35);
    const cafePt = coord(-0.04, -0.05);
    const officePt = coord(0.18, 0.36);
    const lookoutPt = coord(0.34, 0.48);

    const placeSpecs = [
      {
        id: DEMO_PLACE_IDS.home,
        groupId: DEMO_GROUP_IDS.family,
        name: 'Home Base',
        pt: homePt,
        radiusMeters: 120,
        createdBy: DEMO_ACCOUNT_IDS.alice,
      },
      {
        id: DEMO_PLACE_IDS.cafe,
        groupId: DEMO_GROUP_IDS.family,
        name: 'Morning Café',
        pt: cafePt,
        radiusMeters: 85,
        createdBy: DEMO_ACCOUNT_IDS.alice,
      },
      {
        id: DEMO_PLACE_IDS.office,
        groupId: DEMO_GROUP_IDS.family,
        name: 'Downtown Office',
        pt: officePt,
        radiusMeters: 150,
        createdBy: DEMO_ACCOUNT_IDS.ben,
      },
      {
        id: DEMO_PLACE_IDS.lookout,
        groupId: DEMO_GROUP_IDS.weekend,
        name: 'Trailhead Lookout',
        pt: lookoutPt,
        radiusMeters: 200,
        createdBy: DEMO_ACCOUNT_IDS.ben,
      },
    ];

    for (const p of placeSpecs) {
      await pool.query(
        `INSERT INTO group_places (id, group_id, is_private, name, center, radius_meters, created_by)
         VALUES ($1, $2, FALSE, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography, $6, $7)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           center = EXCLUDED.center,
           radius_meters = EXCLUDED.radius_meters`,
        [p.id, p.groupId, p.name, p.pt.lon, p.pt.lat, p.radiusMeters, p.createdBy],
      );
    }

    await pool.query(
      `INSERT INTO group_place_states (place_id, user_id, is_inside, last_transition_at)
       VALUES
         ($1, $5, TRUE, $9),
         ($2, $6, FALSE, $10),
         ($3, $7, TRUE, $11),
         ($4, $8, TRUE, $12)
       ON CONFLICT (place_id, user_id) DO UPDATE SET
         is_inside = EXCLUDED.is_inside,
         last_transition_at = EXCLUDED.last_transition_at`,
      [
        DEMO_PLACE_IDS.cafe,
        DEMO_PLACE_IDS.office,
        DEMO_PLACE_IDS.lookout,
        DEMO_PLACE_IDS.lookout,
        DEMO_ACCOUNT_IDS.alice,
        DEMO_ACCOUNT_IDS.ben,
        DEMO_ACCOUNT_IDS.ben,
        DEMO_ACCOUNT_IDS.elena,
        new Date(nowMs - 4 * 60_000),
        new Date(nowMs - 45 * 60_000),
        new Date(nowMs - 8 * 60_000),
        new Date(nowMs - 15 * 60_000),
      ],
    );

    const placeEventsSpec = [
      {
        id: DEMO_PLACE_EVENT_IDS.e1,
        groupId: DEMO_GROUP_IDS.family,
        placeId: DEMO_PLACE_IDS.home,
        placeName: 'Home Base',
        userId: DEMO_ACCOUNT_IDS.alice,
        transition: 'exit',
        at: new Date(nowMs - 180 * 60_000),
      },
      {
        id: DEMO_PLACE_EVENT_IDS.e2,
        groupId: DEMO_GROUP_IDS.family,
        placeId: DEMO_PLACE_IDS.cafe,
        placeName: 'Morning Café',
        userId: DEMO_ACCOUNT_IDS.alice,
        transition: 'enter',
        at: new Date(nowMs - 155 * 60_000),
      },
      {
        id: DEMO_PLACE_EVENT_IDS.e3,
        groupId: DEMO_GROUP_IDS.family,
        placeId: DEMO_PLACE_IDS.office,
        placeName: 'Downtown Office',
        userId: DEMO_ACCOUNT_IDS.ben,
        transition: 'enter',
        at: new Date(nowMs - 175 * 60_000),
      },
      {
        id: DEMO_PLACE_EVENT_IDS.e4,
        groupId: DEMO_GROUP_IDS.weekend,
        placeId: DEMO_PLACE_IDS.lookout,
        placeName: 'Trailhead Lookout',
        userId: DEMO_ACCOUNT_IDS.elena,
        transition: 'enter',
        at: new Date(nowMs - 15 * 60_000),
      },
    ];

    for (const evt of placeEventsSpec) {
      await pool.query(
        `INSERT INTO group_place_events (id, group_id, place_id, place_name, user_id, transition, recorded_at)
         VALUES ($1, $2, $3, $4, $5, $6::place_transition_type, $7)
         ON CONFLICT (id) DO NOTHING`,
        [evt.id, evt.groupId, evt.placeId, evt.placeName, evt.userId, evt.transition, evt.at],
      );
    }

    // Multi-modal LocationPings & Trails (replace only demo accounts' trail points so re-runs stay idempotent)
    await pool.query('DELETE FROM location_history WHERE user_id = ANY($1::uuid[])', [
      [
        DEMO_ACCOUNT_IDS.alice,
        DEMO_ACCOUNT_IDS.ben,
        DEMO_ACCOUNT_IDS.clara,
        DEMO_ACCOUNT_IDS.david,
        DEMO_ACCOUNT_IDS.elena,
      ],
    ]);
    const trails = buildDemoTrailPoints(mapCenter, nowMs);
    let locationPointsCount = 0;
    for (const userTrail of trails) {
      for (const wp of userTrail.waypoints) {
        const pt = coord(wp.dLat, wp.dLon);
        const recordedAt = new Date(nowMs - wp.offsetMin * 60_000);
        await pool.query(
          `INSERT INTO location_history
             (user_id, coords, accuracy, speed, heading, activity, battery_level, recorded_at)
           VALUES
             ($1, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (user_id, recorded_at) DO NOTHING`,
          [
            userTrail.userId,
            pt.lon,
            pt.lat,
            10,
            wp.speed,
            wp.heading,
            wp.activity,
            wp.battery,
            recordedAt,
          ],
        );
        locationPointsCount += 1;
      }
    }

    // Copy media files to ATTACHMENTS_DIR and insert metadata
    let mediaBytesWritten = 0;

    const photoTrailKey = `attachments/${DEMO_GROUP_IDS.family}/${DEMO_ATTACHMENT_IDS.photoTrail}.${assets.photoTrail.extension}`;
    const voiceKey = `attachments/${DEMO_GROUP_IDS.family}/${DEMO_ATTACHMENT_IDS.voiceMemo}.${assets.voiceMemo.extension}`;
    const docKey = `attachments/${DEMO_GROUP_IDS.family}/${DEMO_ATTACHMENT_IDS.itineraryPdf}.${assets.itineraryPdf.extension}`;
    const photoMeetupKey = `attachments/${DEMO_GROUP_IDS.weekend}/${DEMO_ATTACHMENT_IDS.photoMeetup}.${assets.photoMeetup.extension}`;
    const videoWalkKey = `videos/${DEMO_ACCOUNT_IDS.alice}/${DEMO_SNIPPET_IDS.walk}.${assets.videoWalk.extension}`;
    const videoBikeKey = `videos/${DEMO_ACCOUNT_IDS.ben}/${DEMO_SNIPPET_IDS.bike}.${assets.videoBike.extension}`;

    mediaBytesWritten += await copyAssetToStorage(cli.attachmentsDir, photoTrailKey, assets.photoTrail.bytes);
    mediaBytesWritten += await copyAssetToStorage(cli.attachmentsDir, voiceKey, assets.voiceMemo.bytes);
    mediaBytesWritten += await copyAssetToStorage(cli.attachmentsDir, docKey, assets.itineraryPdf.bytes);
    mediaBytesWritten += await copyAssetToStorage(cli.attachmentsDir, photoMeetupKey, assets.photoMeetup.bytes);
    mediaBytesWritten += await copyAssetToStorage(cli.attachmentsDir, videoWalkKey, assets.videoWalk.bytes);
    mediaBytesWritten += await copyAssetToStorage(cli.attachmentsDir, videoBikeKey, assets.videoBike.bytes);

    const chatMessagesSpec: Array<{
      id: string;
      groupId: string;
      senderId: string;
      content: string;
      kind: 'text' | 'system_place_created';
      metadata: Record<string, unknown> | null;
      createdAt: Date;
    }> = [
      {
        id: DEMO_MESSAGE_IDS.m1,
        groupId: DEMO_GROUP_IDS.family,
        senderId: DEMO_ACCOUNT_IDS.alice,
        content: 'Morning everyone! Heading past Morning Café on foot—coffee is open.',
        kind: 'text',
        metadata: null,
        createdAt: new Date(nowMs - 140 * 60_000),
      },
      {
        id: DEMO_MESSAGE_IDS.m2,
        groupId: DEMO_GROUP_IDS.family,
        senderId: DEMO_ACCOUNT_IDS.alice,
        content: 'Saved Morning Café as a shared Place.',
        kind: 'system_place_created',
        metadata: {
          placeId: DEMO_PLACE_IDS.cafe,
          placeName: 'Morning Café',
          latitude: cafePt.lat,
          longitude: cafePt.lon,
          radiusMeters: 85,
        },
        createdAt: new Date(nowMs - 135 * 60_000),
      },
      {
        id: DEMO_MESSAGE_IDS.m3,
        groupId: DEMO_GROUP_IDS.family,
        senderId: DEMO_ACCOUNT_IDS.clara,
        content: 'Just took this photo along the park path!',
        kind: 'text',
        metadata: null,
        createdAt: new Date(nowMs - 95 * 60_000),
      },
      {
        id: DEMO_MESSAGE_IDS.m4,
        groupId: DEMO_GROUP_IDS.family,
        senderId: DEMO_ACCOUNT_IDS.ben,
        content: 'Quick voice update from my bike ride:',
        kind: 'text',
        metadata: null,
        createdAt: new Date(nowMs - 52 * 60_000),
      },
      {
        id: DEMO_MESSAGE_IDS.m5,
        groupId: DEMO_GROUP_IDS.family,
        senderId: DEMO_ACCOUNT_IDS.alice,
        content: 'Here is our weekend itinerary PDF for reference.',
        kind: 'text',
        metadata: null,
        createdAt: new Date(nowMs - 24 * 60_000),
      },
      {
        id: DEMO_MESSAGE_IDS.m6,
        groupId: DEMO_GROUP_IDS.weekend,
        senderId: DEMO_ACCOUNT_IDS.elena,
        content: 'Made it up to Trailhead Lookout—view is crystal clear!',
        kind: 'text',
        metadata: null,
        createdAt: new Date(nowMs - 16 * 60_000),
      },
      {
        id: DEMO_MESSAGE_IDS.m7,
        groupId: DEMO_GROUP_IDS.weekend,
        senderId: DEMO_ACCOUNT_IDS.ben,
        content: 'Awesome, just uploaded a short clip to Timelapse Story Mode.',
        kind: 'text',
        metadata: null,
        createdAt: new Date(nowMs - 6 * 60_000),
      },
    ];

    for (const msg of chatMessagesSpec) {
      await pool.query(
        `INSERT INTO messages (id, group_id, sender_id, content, kind, metadata, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET
           content = EXCLUDED.content,
           kind = EXCLUDED.kind,
           metadata = EXCLUDED.metadata`,
        [
          msg.id,
          msg.groupId,
          msg.senderId,
          msg.content,
          msg.kind,
          msg.metadata ? JSON.stringify(msg.metadata) : null,
          msg.createdAt,
        ],
      );
    }

    const attachmentRecords = [
      {
        id: DEMO_ATTACHMENT_IDS.photoTrail,
        messageId: DEMO_MESSAGE_IDS.m3,
        groupId: DEMO_GROUP_IDS.family,
        uploaderId: DEMO_ACCOUNT_IDS.clara,
        storageKey: photoTrailKey,
        asset: assets.photoTrail,
      },
      {
        id: DEMO_ATTACHMENT_IDS.voiceMemo,
        messageId: DEMO_MESSAGE_IDS.m4,
        groupId: DEMO_GROUP_IDS.family,
        uploaderId: DEMO_ACCOUNT_IDS.ben,
        storageKey: voiceKey,
        asset: assets.voiceMemo,
      },
      {
        id: DEMO_ATTACHMENT_IDS.itineraryPdf,
        messageId: DEMO_MESSAGE_IDS.m5,
        groupId: DEMO_GROUP_IDS.family,
        uploaderId: DEMO_ACCOUNT_IDS.alice,
        storageKey: docKey,
        asset: assets.itineraryPdf,
      },
      {
        id: DEMO_ATTACHMENT_IDS.photoMeetup,
        messageId: DEMO_MESSAGE_IDS.m6,
        groupId: DEMO_GROUP_IDS.weekend,
        uploaderId: DEMO_ACCOUNT_IDS.elena,
        storageKey: photoMeetupKey,
        asset: assets.photoMeetup,
      },
    ];

    for (const rec of attachmentRecords) {
      await pool.query(
        `INSERT INTO message_attachments
           (id, message_id, group_id, uploader_id, kind, storage_key, original_filename, mime_type, byte_size, width, height, duration_ms, sha256)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (id) DO UPDATE SET
           storage_key = EXCLUDED.storage_key,
           mime_type = EXCLUDED.mime_type,
           byte_size = EXCLUDED.byte_size,
           sha256 = EXCLUDED.sha256`,
        [
          rec.id,
          rec.messageId,
          rec.groupId,
          rec.uploaderId,
          rec.asset.kind,
          rec.storageKey,
          rec.asset.originalFilename,
          rec.asset.mimeType,
          rec.asset.byteSize,
          rec.asset.width,
          rec.asset.height,
          rec.asset.durationMs,
          rec.asset.sha256,
        ],
      );
    }

    // Read cursors (alice caught up, ben 1 message behind for unread badge demo; clara in Weekend Escape)
    const readCursorSpecs = [
      {
        groupId: DEMO_GROUP_IDS.family,
        userId: DEMO_ACCOUNT_IDS.alice,
        messageId: DEMO_MESSAGE_IDS.m5,
        at: new Date(nowMs - 20 * 60_000),
      },
      {
        groupId: DEMO_GROUP_IDS.family,
        userId: DEMO_ACCOUNT_IDS.ben,
        messageId: DEMO_MESSAGE_IDS.m4,
        at: new Date(nowMs - 48 * 60_000),
      },
      {
        groupId: DEMO_GROUP_IDS.weekend,
        userId: DEMO_ACCOUNT_IDS.clara,
        messageId: DEMO_MESSAGE_IDS.m6,
        at: new Date(nowMs - 12 * 60_000),
      },
    ];
    for (const rc of readCursorSpecs) {
      await pool.query(
        `INSERT INTO group_chat_read_cursors (group_id, user_id, last_read_message_id, last_read_at)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (group_id, user_id) DO UPDATE SET
           last_read_message_id = EXCLUDED.last_read_message_id,
           last_read_at = EXCLUDED.last_read_at`,
        [rc.groupId, rc.userId, rc.messageId, rc.at],
      );
    }

    // Location Video Snippets for Trail Timelapse Story Mode
    const snippetsSpec = [
      {
        id: DEMO_SNIPPET_IDS.walk,
        userId: DEMO_ACCOUNT_IDS.alice,
        pt: cafePt,
        placeId: DEMO_PLACE_IDS.cafe,
        locationLabel: 'Morning Café',
        caption: 'Coffee stop halfway through the morning walk',
        storageKey: videoWalkKey,
        asset: assets.videoWalk,
        recordedAt: new Date(nowMs - 145 * 60_000),
        groupIds: [DEMO_GROUP_IDS.family],
      },
      {
        id: DEMO_SNIPPET_IDS.bike,
        userId: DEMO_ACCOUNT_IDS.ben,
        pt: lookoutPt,
        placeId: DEMO_PLACE_IDS.lookout,
        locationLabel: 'Trailhead Lookout',
        caption: 'Summit overlook after the cycling climb',
        storageKey: videoBikeKey,
        asset: assets.videoBike,
        recordedAt: new Date(nowMs - 30 * 60_000),
        groupIds: [DEMO_GROUP_IDS.weekend, DEMO_GROUP_IDS.family],
      },
    ];

    for (const s of snippetsSpec) {
      await pool.query(
        `INSERT INTO location_video_snippets
           (id, user_id, coords, place_id, location_label, caption, storage_key, mime_type, byte_size, duration_ms, sha256, recorded_at)
         VALUES
           ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (id) DO UPDATE SET
           storage_key = EXCLUDED.storage_key,
           caption = EXCLUDED.caption,
           location_label = EXCLUDED.location_label,
           mime_type = EXCLUDED.mime_type,
           byte_size = EXCLUDED.byte_size,
           sha256 = EXCLUDED.sha256`,
        [
          s.id,
          s.userId,
          s.pt.lon,
          s.pt.lat,
          s.placeId,
          s.locationLabel,
          s.caption,
          s.storageKey,
          s.asset.mimeType,
          s.asset.byteSize,
          s.asset.durationMs ?? 3000,
          s.asset.sha256,
          s.recordedAt,
        ],
      );
      for (const gid of s.groupIds) {
        await pool.query(
          `INSERT INTO location_video_snippet_groups (snippet_id, group_id)
           VALUES ($1, $2)
           ON CONFLICT (snippet_id, group_id) DO NOTHING`,
          [s.id, gid],
        );
      }
    }

    // CheckInRequests
    const checkInSpecs = [
      {
        id: DEMO_REQUEST_IDS.checkInPending,
        groupId: DEMO_GROUP_IDS.family,
        requesterId: DEMO_ACCOUNT_IDS.alice,
        targetUserId: DEMO_ACCOUNT_IDS.ben,
        status: 'pending',
        duration: 30,
        message: 'Checking if you made it onto the bike trail safely!',
        expiresAt: new Date(nowMs + 48 * 3600_000),
        respondedAt: null as Date | null,
        createdAt: new Date(nowMs - 20 * 60_000),
      },
      {
        id: DEMO_REQUEST_IDS.checkInAccepted,
        groupId: DEMO_GROUP_IDS.weekend,
        requesterId: DEMO_ACCOUNT_IDS.ben,
        targetUserId: DEMO_ACCOUNT_IDS.clara,
        status: 'accepted',
        duration: 15,
        message: 'Share ETA when near the station?',
        expiresAt: new Date(nowMs + 24 * 3600_000),
        respondedAt: new Date(nowMs - 55 * 60_000),
        createdAt: new Date(nowMs - 70 * 60_000),
      },
    ];
    for (const req of checkInSpecs) {
      await pool.query(
        `INSERT INTO location_requests
           (id, group_id, requester_id, target_user_id, status, suggested_duration_minutes, message, expires_at, responded_at, created_at)
         VALUES ($1, $2, $3, $4, $5::location_request_status, $6, $7, $8, $9, $10)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           expires_at = EXCLUDED.expires_at`,
        [
          req.id,
          req.groupId,
          req.requesterId,
          req.targetUserId,
          req.status,
          req.duration,
          req.message,
          req.expiresAt,
          req.respondedAt,
          req.createdAt,
        ],
      );
    }

    // Group Invite + Public ShareLink + Guest check-in
    const future30d = new Date(nowMs + 30 * 86_400_000);
    const future7d = new Date(nowMs + 7 * 86_400_000);

    await pool.query(
      `INSERT INTO group_invites (token, group_id, assigned_role, created_by, max_uses, uses, expires_at)
       VALUES ($1, $2, 'MEMBER', $3, 25, 2, $4)
       ON CONFLICT (token) DO UPDATE SET expires_at = EXCLUDED.expires_at`,
      [SEEDED_INVITE_TOKEN, DEMO_GROUP_IDS.family, DEMO_ACCOUNT_IDS.alice, future30d],
    );

    await pool.query(
      `INSERT INTO location_share_links (token, user_id, group_id, label, allow_guest_sharing, expires_at, revoked_at)
       VALUES ($1, $2, $3, 'Weekend Trail Live View', TRUE, $4, NULL)
       ON CONFLICT (token) DO UPDATE SET
         expires_at = EXCLUDED.expires_at,
         revoked_at = NULL`,
      [SEEDED_SHARE_LINK_TOKEN, DEMO_ACCOUNT_IDS.alice, DEMO_GROUP_IDS.family, future7d],
    );

    const guestPt = coord(0.08, -0.14);
    await pool.query(
      `INSERT INTO location_share_guests (id, share_token, guest_secret, display_name, latitude, longitude, accuracy, updated_at)
       VALUES ($1, $2, $3, 'Alex (Guest)', $4, $5, 18, $6)
       ON CONFLICT (id) DO UPDATE SET
         latitude = EXCLUDED.latitude,
         longitude = EXCLUDED.longitude,
         updated_at = EXCLUDED.updated_at`,
      [
        DEMO_GUEST_IDS.alex,
        SEEDED_SHARE_LINK_TOKEN,
        seedUuid('guest-secret:alex'),
        guestPt.lat,
        guestPt.lon,
        new Date(nowMs - 4 * 60_000),
      ],
    );

    // Registration Requests & Map Download Requests for /admin testing
    await pool.query(
      `INSERT INTO registration_requests
         (id, email, username, password_hash, halo_color, fuzz_circle_color, invite_token, group_name, requester_ip, status, reviewed_by, reviewed_at, expires_at, created_at)
       VALUES
         ($1, 'sam.visitor@demo.lovedones.local', 'sam_visitor', $3, '#0ea5e9', '#38bdf8', $4, NULL, '127.0.0.1', 'PENDING', NULL, NULL, $5, $6),
         ($2, 'maya.approved@demo.lovedones.local', 'maya_past', $3, '#14b8a6', '#2dd4bf', NULL, 'Hiking Club', '127.0.0.1', 'APPROVED', $7, $8, $5, $9)
       ON CONFLICT (id) DO NOTHING`,
      [
        DEMO_REQUEST_IDS.regPending,
        DEMO_REQUEST_IDS.regApproved,
        demoPasswordHash,
        SEEDED_INVITE_TOKEN,
        future30d,
        new Date(nowMs - 45 * 60_000),
        hostAdmin.id,
        new Date(nowMs - 24 * 3600_000),
        new Date(nowMs - 26 * 3600_000),
      ],
    );

    await pool.query(
      `INSERT INTO map_download_requests
         (id, requester_id, requester_username, latitude, longitude, city_name, display_name, radius_km, status, reviewed_by, reviewed_by_username, created_at, reviewed_at)
       VALUES
         ($1, $3, 'clara', $5, $6, 'Local Valley', 'Demo Valley Surroundings', 25, 'PENDING', NULL, NULL, $7, NULL),
         ($2, $4, 'alice', $5, $6, 'Demo Metro', 'Demo Metro Region', 40, 'COMPLETED', $8, $9, $10, $11)
       ON CONFLICT (id) DO NOTHING`,
      [
        DEMO_REQUEST_IDS.mapPending,
        DEMO_REQUEST_IDS.mapApproved,
        DEMO_ACCOUNT_IDS.clara,
        DEMO_ACCOUNT_IDS.alice,
        mapCenter.lat,
        mapCenter.lon,
        new Date(nowMs - 90 * 60_000),
        hostAdmin.id,
        hostAdmin.username,
        new Date(nowMs - 48 * 3600_000),
        new Date(nowMs - 47 * 3600_000),
      ],
    );

    // Server settings defaults (preserve custom settings)
    await pool.query(
      `INSERT INTO server_settings (key, value, updated_by, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (key) DO NOTHING`,
      [FEATURE_POLICIES_SETTING_KEY, JSON.stringify(DEFAULT_FEATURE_POLICIES), hostAdmin.id],
    );

    // Redis telemetry defaults & demo presence
    let redisSeeded = false;
    const ownsRedis = !options.redis;
    const redis =
      options.redis ??
      new Redis(cli.redisUrl, {
        maxRetriesPerRequest: 2,
        connectTimeout: 3000,
        lazyConnect: true,
      });

    try {
      if (ownsRedis) {
        await redis.connect();
      }
      const resDefaults = getEnvResourceLimitsDefaults({
        maxAttachmentMb: 25,
        maxVideoSnippetMb: 35,
        maxMediaStorageMb: 512,
      });
      const logDefaults = getEnvLogRetentionDefaults();
      await redis.set(RESOURCE_LIMITS_CONFIG_KEY, JSON.stringify(resDefaults), 'NX');
      await redis.set(LOG_RETENTION_CONFIG_KEY, JSON.stringify(logDefaults), 'NX');

      const presenceSpecs: Array<{
        userId: string;
        trackingState: TrackingState;
        batteryLevel: number;
      }> = [
        { userId: DEMO_ACCOUNT_IDS.alice, trackingState: 'active', batteryLevel: 85 },
        { userId: DEMO_ACCOUNT_IDS.ben, trackingState: 'active', batteryLevel: 79 },
        { userId: DEMO_ACCOUNT_IDS.clara, trackingState: 'idle', batteryLevel: 87 },
        { userId: DEMO_ACCOUNT_IDS.david, trackingState: 'paused', batteryLevel: 64 },
        { userId: DEMO_ACCOUNT_IDS.elena, trackingState: 'active', batteryLevel: 87 },
      ];
      for (const p of presenceSpecs) {
        await redis.set(
          `${PRESENCE_USER_PREFIX}${p.userId}`,
          JSON.stringify({
            lastHeartbeatAt: new Date(nowMs - 120_000).toISOString(),
            trackingState: p.trackingState,
            batteryLevel: p.batteryLevel,
          }),
          'EX',
          86_400,
        );
      }
      redisSeeded = true;
    } catch {
      out.write('Notice: Redis unavailable during seed; skipped Redis telemetry/presence defaults.\n');
    } finally {
      if (ownsRedis) {
        redis.disconnect();
      }
    }

    const summary: SeedSummary = {
      existingDataDetected,
      wasReset,
      hostAdminCreated,
      hostAdmin,
      mapCenter,
      demoPassword: cli.demoPassword,
      accounts: [
        {
          id: hostAdmin.id,
          username: hostAdmin.username,
          email: hostAdmin.email,
          systemRole: 'HOST_ADMIN',
          groupRoles: 'Family Circle (ADMIN)',
          privacy: 'EXACT',
          passwordNote: hostAdminCreated ? '(set during prompt)' : '(existing preserved)',
        },
        ...demoAccounts.map((a) => ({
          id: a.id,
          username: a.username,
          email: a.email,
          systemRole: 'USER' as const,
          groupRoles: a.groupSummary,
          privacy: a.displayPrivacy,
          passwordNote: cli.demoPassword,
        })),
      ],
      groups: [
        { id: DEMO_GROUP_IDS.family, name: 'Family Circle' },
        { id: DEMO_GROUP_IDS.weekend, name: 'Weekend Escape' },
      ],
      inviteToken: SEEDED_INVITE_TOKEN,
      shareLinkToken: SEEDED_SHARE_LINK_TOKEN,
      counts: {
        locationPoints: locationPointsCount,
        places: placeSpecs.length,
        placeEvents: placeEventsSpec.length,
        messages: chatMessagesSpec.length,
        attachments: attachmentRecords.length,
        videoSnippets: snippetsSpec.length,
        checkInRequests: 2,
        registrationRequests: 2,
        mapDownloadRequests: 2,
        mediaBytesWritten,
      },
      redisSeeded,
    };

    printSeedSummary(summary, out);
    return summary;
  } finally {
    if (ownsPool) {
      await pool.end();
    }
  }
}

export function printSeedSummary(
  summary: SeedSummary,
  out: NodeJS.WritableStream = process.stdout,
): void {
  const mb = (summary.counts.mediaBytesWritten / 1024).toFixed(1);
  out.write('\n=== LovedOnes Dev Seed Complete ===\n');
  out.write(
    `Map Center : ${summary.mapCenter.lat.toFixed(5)}, ${summary.mapCenter.lon.toFixed(5)} (${summary.mapCenter.sourceLabel})\n`,
  );
  out.write(
    `Groups     : ${summary.groups.map((g) => g.name).join(', ')}\n`,
  );
  out.write(`Invite Code: ${summary.inviteToken}\n`);
  out.write(`Share Link : /share/${summary.shareLinkToken}\n`);
  out.write(
    `Seeded     : ${summary.counts.locationPoints} LocationPings, ${summary.counts.places} Places, ` +
      `${summary.counts.placeEvents} PlaceEvents, ${summary.counts.messages} Messages, ` +
      `${summary.counts.attachments} Attachments, ${summary.counts.videoSnippets} VideoSnippets (${mb} KB media)\n`,
  );
  out.write(`Redis      : ${summary.redisSeeded ? 'seeded resource defaults & presence' : 'skipped'}\n\n`);
  out.write('Demo Accounts:\n');
  for (const acc of summary.accounts) {
    out.write(
      `  - ${acc.username.padEnd(14)} | ${acc.email.padEnd(32)} | ${acc.systemRole.padEnd(10)} | ` +
        `${acc.privacy.padEnd(6)} | pwd: ${acc.passwordNote} | ${acc.groupRoles}\n`,
    );
  }
  out.write('\n');
}
