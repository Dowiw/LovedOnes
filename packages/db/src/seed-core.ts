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
  haversineMeters,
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
export const INTERNATIONAL_MIN_SEPARATION_METERS = 300_000;

export interface InternationalSeedHub {
  city: string;
  country: string;
  placeName: string;
  lat: number;
  lon: number;
  spanLat: number;
  spanLon: number;
  activity: 'walking' | 'on_bicycle' | 'in_vehicle';
}

export interface ResolvedInternationalHub extends InternationalSeedHub {
  username: 'felix' | 'hana' | 'lucas' | 'sofia' | 'mateo';
  swappedFromCity?: string;
}

export const INTERNATIONAL_DEFAULT_HUBS: ReadonlyArray<
  InternationalSeedHub & { username: ResolvedInternationalHub['username'] }
> = [
  {
    username: 'felix',
    city: 'Paris',
    country: 'France',
    placeName: 'Eiffel Viewpoint',
    lat: 48.8566,
    lon: 2.3522,
    spanLat: 0.018,
    spanLon: 0.026,
    activity: 'walking',
  },
  {
    username: 'hana',
    city: 'Tokyo',
    country: 'Japan',
    placeName: 'Shibuya Crossing Café',
    lat: 35.6762,
    lon: 139.6503,
    spanLat: 0.016,
    spanLon: 0.024,
    activity: 'walking',
  },
  {
    username: 'lucas',
    city: 'New York',
    country: 'United States of America',
    placeName: 'Central Park Terrace',
    lat: 40.7128,
    lon: -74.006,
    spanLat: 0.02,
    spanLon: 0.028,
    activity: 'on_bicycle',
  },
  {
    username: 'sofia',
    city: 'London',
    country: 'United Kingdom',
    placeName: 'Thames Footbridge',
    lat: 51.5072,
    lon: -0.1276,
    spanLat: 0.018,
    spanLon: 0.026,
    activity: 'walking',
  },
  {
    username: 'mateo',
    city: 'São Paulo',
    country: 'Brazil',
    placeName: 'Ibirapuera Overlook',
    lat: -23.5505,
    lon: -46.6333,
    spanLat: 0.02,
    spanLon: 0.028,
    activity: 'in_vehicle',
  },
];

export const INTERNATIONAL_FALLBACK_HUBS: ReadonlyArray<InternationalSeedHub> = [
  {
    city: 'Sydney',
    country: 'Australia',
    placeName: 'Harbour Walk',
    lat: -33.8688,
    lon: 151.2093,
    spanLat: 0.018,
    spanLon: 0.026,
    activity: 'walking',
  },
  {
    city: 'Reykjavik',
    country: 'Iceland',
    placeName: 'Harpa Pier',
    lat: 64.1466,
    lon: -21.9426,
    spanLat: 0.014,
    spanLon: 0.024,
    activity: 'walking',
  },
  {
    city: 'Toronto',
    country: 'Canada',
    placeName: 'Waterfront Boardwalk',
    lat: 43.6532,
    lon: -79.3832,
    spanLat: 0.018,
    spanLon: 0.026,
    activity: 'on_bicycle',
  },
  {
    city: 'Cape Town',
    country: 'South Africa',
    placeName: 'Sea Point Promenade',
    lat: -33.9249,
    lon: 18.4241,
    spanLat: 0.016,
    spanLon: 0.024,
    activity: 'walking',
  },
  {
    city: 'Seoul',
    country: 'South Korea',
    placeName: 'Hangang Park',
    lat: 37.5665,
    lon: 126.978,
    spanLat: 0.016,
    spanLon: 0.024,
    activity: 'on_bicycle',
  },
];

/**
 * Picks international test hubs guaranteed to sit at least 300 km away from
 * the active `mapCenter` (so if `.pmtiles` is centered on Paris, Tokyo, etc.,
 * that slot automatically swaps to a distinct fallback country).
 */
export function resolveInternationalHubs(mapCenter: {
  lat: number;
  lon: number;
}): ResolvedInternationalHub[] {
  const usedCities = new Set<string>();
  const resolved: ResolvedInternationalHub[] = [];
  const isFarEnough = (hub: InternationalSeedHub) =>
    haversineMeters(mapCenter.lat, mapCenter.lon, hub.lat, hub.lon) >=
    INTERNATIONAL_MIN_SEPARATION_METERS;

  for (const preferred of INTERNATIONAL_DEFAULT_HUBS) {
    if (isFarEnough(preferred) && !usedCities.has(preferred.city)) {
      usedCities.add(preferred.city);
      resolved.push({ ...preferred });
      continue;
    }
    const replacement = INTERNATIONAL_FALLBACK_HUBS.find(
      (cand) => isFarEnough(cand) && !usedCities.has(cand.city),
    );
    if (replacement) {
      usedCities.add(replacement.city);
      resolved.push({
        ...replacement,
        username: preferred.username,
        swappedFromCity: preferred.city,
      });
    } else {
      usedCities.add(preferred.city);
      resolved.push({ ...preferred });
    }
  }
  return resolved;
}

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
  internationalHubs: ResolvedInternationalHub[];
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
    trips: number;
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
  felix: seedUuid('user:felix'),
  hana: seedUuid('user:hana'),
  lucas: seedUuid('user:lucas'),
  sofia: seedUuid('user:sofia'),
  mateo: seedUuid('user:mateo'),
  hostAdminFallback: seedUuid('user:host-admin-seed'),
} as const;

export const DEMO_GROUP_IDS = {
  family: seedUuid('group:family-circle'),
  weekend: seedUuid('group:weekend-escape'),
  global: seedUuid('group:global-travels'),
} as const;

export const DEMO_PLACE_IDS = {
  home: seedUuid('place:home-base'),
  cafe: seedUuid('place:morning-cafe'),
  office: seedUuid('place:downtown-office'),
  lookout: seedUuid('place:trailhead-lookout'),
  parisSpot: seedUuid('place:global-paris'),
  tokyoSpot: seedUuid('place:global-tokyo'),
  nySpot: seedUuid('place:global-new-york'),
  londonSpot: seedUuid('place:global-london'),
} as const;

export const DEMO_MESSAGE_IDS = {
  m1: seedUuid('msg:family-1'),
  m2: seedUuid('msg:family-2-place'),
  m3: seedUuid('msg:family-3-photo'),
  m4: seedUuid('msg:family-4-voice'),
  m5: seedUuid('msg:family-5-doc'),
  m6: seedUuid('msg:weekend-1-photo'),
  m7: seedUuid('msg:weekend-2-reply'),
  m8: seedUuid('msg:global-1-welcome'),
  m9: seedUuid('msg:global-2-tokyo'),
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
  e5: seedUuid('pevt:felix-enter-global'),
  e6: seedUuid('pevt:hana-enter-global'),
} as const;

export const DEMO_TRIP_IDS = {
  activeFamily: seedUuid('trip:family-city-day'),
  upcomingWeekend: seedUuid('trip:weekend-summit-run'),
  archivedFamily: seedUuid('trip:family-spring-archive'),
} as const;

export const DEMO_TRIP_STOP_IDS = {
  activeHome: seedUuid('tripstop:active-home'),
  activeCafe: seedUuid('tripstop:active-cafe'),
  activeOffice: seedUuid('tripstop:active-office'),
  upcomingLookout: seedUuid('tripstop:upcoming-lookout'),
  upcomingCafe: seedUuid('tripstop:upcoming-cafe'),
  archivedHome: seedUuid('tripstop:archived-home'),
  archivedLookout: seedUuid('tripstop:archived-lookout'),
} as const;

export const DEMO_TRIP_ASSET_IDS = {
  activePhoto: seedUuid('tripasset:active-photo-trail'),
  activeMoment: seedUuid('tripasset:active-moment-walk'),
  activeDeleted: seedUuid('tripasset:active-deleted-placeholder'),
  archivedMoment: seedUuid('tripasset:archived-moment-bike'),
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
    DEMO_ACCOUNT_IDS.felix,
    DEMO_ACCOUNT_IDS.hana,
    DEMO_ACCOUNT_IDS.lucas,
    DEMO_ACCOUNT_IDS.sofia,
    DEMO_ACCOUNT_IDS.mateo,
  ];
  const demoGroupIds = [DEMO_GROUP_IDS.family, DEMO_GROUP_IDS.weekend, DEMO_GROUP_IDS.global];

  await pool.query('DELETE FROM location_share_links WHERE token = $1', [SEEDED_SHARE_LINK_TOKEN]);
  await pool.query('DELETE FROM group_invites WHERE token = $1', [SEEDED_INVITE_TOKEN]);
  await pool.query('DELETE FROM trips WHERE id = ANY($1::uuid[])', [
    Object.values(DEMO_TRIP_IDS),
  ]);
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

    const internationalHubs = resolveInternationalHubs(mapCenter);
    const hubByUser = new Map(internationalHubs.map((h) => [h.username, h]));
    const hubLabel = (u: ResolvedInternationalHub['username']) => {
      const h = hubByUser.get(u)!;
      return `${h.city}, ${h.country}`;
    };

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
      globalRole: GroupRole | null;
      globalPrivacy: PrivacyMode;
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
        globalRole: 'MEMBER',
        globalPrivacy: 'EXACT',
        displayPrivacy: 'EXACT',
        groupSummary: 'Family Circle (ADMIN), Weekend Escape (MEMBER), Global Travels (MEMBER)',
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
        globalRole: null,
        globalPrivacy: 'EXACT',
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
        globalRole: null,
        globalPrivacy: 'EXACT',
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
        globalRole: null,
        globalPrivacy: 'GHOST',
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
        globalRole: null,
        globalPrivacy: 'EXACT',
        displayPrivacy: 'EXACT',
        groupSummary: 'Weekend Escape (MEMBER)',
      },
      {
        id: DEMO_ACCOUNT_IDS.felix,
        email: 'felix@demo.lovedones.local',
        username: 'felix',
        haloColor: '#06b6d4',
        fuzzCircleColor: '#22d3ee',
        familyRole: 'MEMBER',
        familyPrivacy: 'EXACT',
        weekendRole: null,
        weekendPrivacy: 'EXACT',
        globalRole: 'ADMIN',
        globalPrivacy: 'EXACT',
        displayPrivacy: 'EXACT',
        groupSummary: `Family Circle (MEMBER), Global Travels (ADMIN) · ${hubLabel('felix')}`,
      },
      {
        id: DEMO_ACCOUNT_IDS.hana,
        email: 'hana@demo.lovedones.local',
        username: 'hana',
        haloColor: '#f43f5e',
        fuzzCircleColor: '#fb7185',
        familyRole: 'MEMBER',
        familyPrivacy: 'FUZZED',
        weekendRole: null,
        weekendPrivacy: 'EXACT',
        globalRole: 'MEMBER',
        globalPrivacy: 'EXACT',
        displayPrivacy: 'FUZZED',
        groupSummary: `Family Circle (MEMBER/FUZZED), Global Travels (MEMBER) · ${hubLabel('hana')}`,
      },
      {
        id: DEMO_ACCOUNT_IDS.lucas,
        email: 'lucas@demo.lovedones.local',
        username: 'lucas',
        haloColor: '#f97316',
        fuzzCircleColor: '#fb923c',
        familyRole: 'MEMBER',
        familyPrivacy: 'EXACT',
        weekendRole: null,
        weekendPrivacy: 'EXACT',
        globalRole: 'MEMBER',
        globalPrivacy: 'EXACT',
        displayPrivacy: 'EXACT',
        groupSummary: `Family Circle (MEMBER), Global Travels (MEMBER) · ${hubLabel('lucas')}`,
      },
      {
        id: DEMO_ACCOUNT_IDS.sofia,
        email: 'sofia@demo.lovedones.local',
        username: 'sofia',
        haloColor: '#14b8a6',
        fuzzCircleColor: '#2dd4bf',
        familyRole: null,
        familyPrivacy: 'EXACT',
        weekendRole: 'MEMBER',
        weekendPrivacy: 'EXACT',
        globalRole: 'MEMBER',
        globalPrivacy: 'EXACT',
        displayPrivacy: 'EXACT',
        groupSummary: `Weekend Escape (MEMBER), Global Travels (MEMBER) · ${hubLabel('sofia')}`,
      },
      {
        id: DEMO_ACCOUNT_IDS.mateo,
        email: 'mateo@demo.lovedones.local',
        username: 'mateo',
        haloColor: '#84cc16',
        fuzzCircleColor: '#a3e635',
        familyRole: null,
        familyPrivacy: 'EXACT',
        weekendRole: null,
        weekendPrivacy: 'EXACT',
        globalRole: 'MEMBER',
        globalPrivacy: 'FUZZED',
        displayPrivacy: 'FUZZED',
        groupSummary: `Global Travels (MEMBER/FUZZED) · ${hubLabel('mateo')}`,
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
    await pool.query(
      `INSERT INTO groups (id, name, created_by)
       VALUES ($1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [DEMO_GROUP_IDS.global, 'Global Travels', DEMO_ACCOUNT_IDS.felix],
    );

    // Ensure HOST_ADMIN can immediately inspect Family Circle and Global Travels without altering their account
    await pool.query(
      `INSERT INTO group_memberships (user_id, group_id, role, privacy)
       VALUES ($1, $2, 'ADMIN', 'EXACT')
       ON CONFLICT (user_id, group_id) DO NOTHING`,
      [hostAdmin.id, DEMO_GROUP_IDS.family],
    );
    await pool.query(
      `INSERT INTO group_memberships (user_id, group_id, role, privacy)
       VALUES ($1, $2, 'ADMIN', 'EXACT')
       ON CONFLICT (user_id, group_id) DO NOTHING`,
      [hostAdmin.id, DEMO_GROUP_IDS.global],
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
      if (acc.globalRole) {
        await pool.query(
          `INSERT INTO group_memberships (user_id, group_id, role, privacy)
           VALUES ($1, $2, $3::group_role, $4::privacy_mode)
           ON CONFLICT (user_id, group_id) DO UPDATE SET
             role = EXCLUDED.role,
             privacy = EXCLUDED.privacy`,
          [acc.id, DEMO_GROUP_IDS.global, acc.globalRole, acc.globalPrivacy],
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

    const felixHub = hubByUser.get('felix')!;
    const hanaHub = hubByUser.get('hana')!;
    const lucasHub = hubByUser.get('lucas')!;
    const sofiaHub = hubByUser.get('sofia')!;
    const mateoHub = hubByUser.get('mateo')!;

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
      {
        id: DEMO_PLACE_IDS.parisSpot,
        groupId: DEMO_GROUP_IDS.global,
        name: felixHub.placeName,
        pt: { lat: felixHub.lat, lon: felixHub.lon },
        radiusMeters: 140,
        createdBy: DEMO_ACCOUNT_IDS.felix,
      },
      {
        id: DEMO_PLACE_IDS.tokyoSpot,
        groupId: DEMO_GROUP_IDS.global,
        name: hanaHub.placeName,
        pt: { lat: hanaHub.lat, lon: hanaHub.lon },
        radiusMeters: 120,
        createdBy: DEMO_ACCOUNT_IDS.hana,
      },
      {
        id: DEMO_PLACE_IDS.nySpot,
        groupId: DEMO_GROUP_IDS.global,
        name: lucasHub.placeName,
        pt: { lat: lucasHub.lat, lon: lucasHub.lon },
        radiusMeters: 160,
        createdBy: DEMO_ACCOUNT_IDS.lucas,
      },
      {
        id: DEMO_PLACE_IDS.londonSpot,
        groupId: DEMO_GROUP_IDS.global,
        name: sofiaHub.placeName,
        pt: { lat: sofiaHub.lat, lon: sofiaHub.lon },
        radiusMeters: 140,
        createdBy: DEMO_ACCOUNT_IDS.sofia,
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
         ($1, $7, TRUE, $13),
         ($2, $8, FALSE, $14),
         ($3, $9, TRUE, $15),
         ($4, $10, TRUE, $16),
         ($5, $11, TRUE, $17),
         ($6, $12, TRUE, $18)
       ON CONFLICT (place_id, user_id) DO UPDATE SET
         is_inside = EXCLUDED.is_inside,
         last_transition_at = EXCLUDED.last_transition_at`,
      [
        DEMO_PLACE_IDS.cafe,
        DEMO_PLACE_IDS.office,
        DEMO_PLACE_IDS.lookout,
        DEMO_PLACE_IDS.lookout,
        DEMO_PLACE_IDS.parisSpot,
        DEMO_PLACE_IDS.tokyoSpot,
        DEMO_ACCOUNT_IDS.alice,
        DEMO_ACCOUNT_IDS.ben,
        DEMO_ACCOUNT_IDS.ben,
        DEMO_ACCOUNT_IDS.elena,
        DEMO_ACCOUNT_IDS.felix,
        DEMO_ACCOUNT_IDS.hana,
        new Date(nowMs - 4 * 60_000),
        new Date(nowMs - 45 * 60_000),
        new Date(nowMs - 8 * 60_000),
        new Date(nowMs - 15 * 60_000),
        new Date(nowMs - 6 * 60_000),
        new Date(nowMs - 11 * 60_000),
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
      {
        id: DEMO_PLACE_EVENT_IDS.e5,
        groupId: DEMO_GROUP_IDS.global,
        placeId: DEMO_PLACE_IDS.parisSpot,
        placeName: felixHub.placeName,
        userId: DEMO_ACCOUNT_IDS.felix,
        transition: 'enter',
        at: new Date(nowMs - 22 * 60_000),
      },
      {
        id: DEMO_PLACE_EVENT_IDS.e6,
        groupId: DEMO_GROUP_IDS.global,
        placeId: DEMO_PLACE_IDS.tokyoSpot,
        placeName: hanaHub.placeName,
        userId: DEMO_ACCOUNT_IDS.hana,
        transition: 'enter',
        at: new Date(nowMs - 11 * 60_000),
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
        DEMO_ACCOUNT_IDS.felix,
        DEMO_ACCOUNT_IDS.hana,
        DEMO_ACCOUNT_IDS.lucas,
        DEMO_ACCOUNT_IDS.sofia,
        DEMO_ACCOUNT_IDS.mateo,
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

    // International hub trails (compact 4-point tracks around each resolved hub)
    const intlTrailEntries: Array<{ userId: string; hub: ResolvedInternationalHub; baseOffsetMin: number; battery: number }> = [
      { userId: DEMO_ACCOUNT_IDS.felix, hub: felixHub, baseOffsetMin: 4, battery: 92 },
      { userId: DEMO_ACCOUNT_IDS.hana, hub: hanaHub, baseOffsetMin: 6, battery: 74 },
      { userId: DEMO_ACCOUNT_IDS.lucas, hub: lucasHub, baseOffsetMin: 9, battery: 83 },
      { userId: DEMO_ACCOUNT_IDS.sofia, hub: sofiaHub, baseOffsetMin: 7, battery: 88 },
      { userId: DEMO_ACCOUNT_IDS.mateo, hub: mateoHub, baseOffsetMin: 14, battery: 67 },
    ];
    for (const entry of intlTrailEntries) {
      const speed =
        entry.hub.activity === 'in_vehicle'
          ? 11.4
          : entry.hub.activity === 'on_bicycle'
            ? 5.1
            : 1.35;
      const steps: Array<{ offsetMin: number; dLat: number; dLon: number; heading: number; activity: string; battery: number }> = [
        { offsetMin: entry.baseOffsetMin + 95, dLat: -0.45, dLon: -0.4, heading: 48, activity: entry.hub.activity, battery: Math.min(100, entry.battery + 6) },
        { offsetMin: entry.baseOffsetMin + 60, dLat: -0.22, dLon: -0.18, heading: 52, activity: entry.hub.activity, battery: Math.min(100, entry.battery + 4) },
        { offsetMin: entry.baseOffsetMin + 24, dLat: -0.05, dLon: -0.04, heading: 64, activity: entry.hub.activity, battery: Math.min(100, entry.battery + 2) },
        { offsetMin: entry.baseOffsetMin, dLat: 0, dLon: 0, heading: 90, activity: 'still', battery: entry.battery },
      ];
      for (const wp of steps) {
        const lat = Number((entry.hub.lat + wp.dLat * entry.hub.spanLat).toFixed(6));
        const lon = Number((entry.hub.lon + wp.dLon * entry.hub.spanLon).toFixed(6));
        const recordedAt = new Date(nowMs - wp.offsetMin * 60_000);
        await pool.query(
          `INSERT INTO location_history
             (user_id, coords, accuracy, speed, heading, activity, battery_level, recorded_at)
           VALUES
             ($1, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (user_id, recorded_at) DO NOTHING`,
          [entry.userId, lon, lat, 12, wp.activity === 'still' ? 0.1 : speed, wp.heading, wp.activity, wp.battery, recordedAt],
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
      {
        id: DEMO_MESSAGE_IDS.m8,
        groupId: DEMO_GROUP_IDS.global,
        senderId: DEMO_ACCOUNT_IDS.felix,
        content: `Checking in from ${felixHub.city}, ${felixHub.country} near ${felixHub.placeName}!`,
        kind: 'text',
        metadata: null,
        createdAt: new Date(nowMs - 19 * 60_000),
      },
      {
        id: DEMO_MESSAGE_IDS.m9,
        groupId: DEMO_GROUP_IDS.global,
        senderId: DEMO_ACCOUNT_IDS.hana,
        content: `Evening stroll in ${hanaHub.city} (${hanaHub.country}) — ${hanaHub.placeName} is lively.`,
        kind: 'text',
        metadata: null,
        createdAt: new Date(nowMs - 8 * 60_000),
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
      {
        groupId: DEMO_GROUP_IDS.global,
        userId: DEMO_ACCOUNT_IDS.alice,
        messageId: DEMO_MESSAGE_IDS.m8,
        at: new Date(nowMs - 14 * 60_000),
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

    // Group Trips (ACTIVE, PLANNED, and ARCHIVED with snapshot + tombstoned media placeholder)
    const archivedSnapshotPoints = [
      {
        userId: DEMO_ACCOUNT_IDS.alice,
        username: 'alice',
        latitude: homePt.lat,
        longitude: homePt.lon,
        recordedAt: new Date(nowMs - 10 * 86_400_000).toISOString(),
        privacyMode: 'EXACT' as const,
        speedMps: 1.2,
        haloColor: '#10b981',
      },
      {
        userId: DEMO_ACCOUNT_IDS.alice,
        username: 'alice',
        latitude: (homePt.lat + cafePt.lat) / 2,
        longitude: (homePt.lon + cafePt.lon) / 2,
        recordedAt: new Date(nowMs - 10 * 86_400_000 + 25 * 60_000).toISOString(),
        privacyMode: 'EXACT' as const,
        speedMps: 1.4,
        haloColor: '#10b981',
      },
      {
        userId: DEMO_ACCOUNT_IDS.alice,
        username: 'alice',
        latitude: cafePt.lat,
        longitude: cafePt.lon,
        recordedAt: new Date(nowMs - 10 * 86_400_000 + 50 * 60_000).toISOString(),
        privacyMode: 'EXACT' as const,
        speedMps: 0.2,
        haloColor: '#10b981',
      },
      {
        userId: DEMO_ACCOUNT_IDS.alice,
        username: 'alice',
        latitude: lookoutPt.lat,
        longitude: lookoutPt.lon,
        recordedAt: new Date(nowMs - 10 * 86_400_000 + 110 * 60_000).toISOString(),
        privacyMode: 'EXACT' as const,
        speedMps: 0.1,
        haloColor: '#10b981',
      },
    ];
    const archivedSnapshotJson = JSON.stringify(archivedSnapshotPoints);
    const archivedSnapshotBytes = Buffer.byteLength(archivedSnapshotJson, 'utf8');

    const demoTripSpecs = [
      {
        id: DEMO_TRIP_IDS.activeFamily,
        groupId: DEMO_GROUP_IDS.family,
        createdBy: DEMO_ACCOUNT_IDS.alice,
        title: 'City Day Out',
        description: 'Coffee meetup, afternoon walk, and downtown dinner with the family.',
        startAt: new Date(nowMs - 4 * 3600_000),
        endAt: new Date(nowMs + 20 * 3600_000),
        status: 'ACTIVE',
        isArchived: false,
        snapshotJson: null as string | null,
        snapshotBytes: 0,
      },
      {
        id: DEMO_TRIP_IDS.upcomingWeekend,
        groupId: DEMO_GROUP_IDS.weekend,
        createdBy: DEMO_ACCOUNT_IDS.ben,
        title: 'Ridge Lookout Ride',
        description: 'Planned weekend loop starting from Morning Café up to Trailhead Lookout.',
        startAt: new Date(nowMs + 2 * 86_400_000),
        endAt: new Date(nowMs + 4 * 86_400_000),
        status: 'PLANNED',
        isArchived: false,
        snapshotJson: null as string | null,
        snapshotBytes: 0,
      },
      {
        id: DEMO_TRIP_IDS.archivedFamily,
        groupId: DEMO_GROUP_IDS.family,
        createdBy: DEMO_ACCOUNT_IDS.alice,
        title: 'Spring Lookout Archive',
        description: 'Completed trip with a pinned trail snapshot ready for timelapse replay.',
        startAt: new Date(nowMs - 10 * 86_400_000 - 3600_000),
        endAt: new Date(nowMs - 9 * 86_400_000),
        status: 'ARCHIVED',
        isArchived: true,
        snapshotJson: archivedSnapshotJson,
        snapshotBytes: archivedSnapshotBytes,
      },
    ];

    for (const trip of demoTripSpecs) {
      await pool.query(
        `INSERT INTO trips
           (id, group_id, created_by, title, description, start_at, end_at, status, is_archived, pinned_trail_snapshot, pinned_trail_bytes)
         VALUES
           ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11)
         ON CONFLICT (id) DO UPDATE SET
           title = EXCLUDED.title,
           description = EXCLUDED.description,
           start_at = EXCLUDED.start_at,
           end_at = EXCLUDED.end_at,
           status = EXCLUDED.status,
           is_archived = EXCLUDED.is_archived,
           pinned_trail_snapshot = EXCLUDED.pinned_trail_snapshot,
           pinned_trail_bytes = EXCLUDED.pinned_trail_bytes,
           updated_at = NOW()`,
        [
          trip.id,
          trip.groupId,
          trip.createdBy,
          trip.title,
          trip.description,
          trip.startAt,
          trip.endAt,
          trip.status,
          trip.isArchived,
          trip.snapshotJson,
          trip.snapshotBytes,
        ],
      );
    }

    const demoTripStopSpecs = [
      {
        id: DEMO_TRIP_STOP_IDS.activeHome,
        tripId: DEMO_TRIP_IDS.activeFamily,
        placeId: DEMO_PLACE_IDS.home,
        label: 'Home Base',
        pt: homePt,
        sortOrder: 0,
        notes: 'Meet out front before heading out.',
      },
      {
        id: DEMO_TRIP_STOP_IDS.activeCafe,
        tripId: DEMO_TRIP_IDS.activeFamily,
        placeId: DEMO_PLACE_IDS.cafe,
        label: 'Morning Café',
        pt: cafePt,
        sortOrder: 1,
        notes: 'Quick espresso and pastries.',
      },
      {
        id: DEMO_TRIP_STOP_IDS.activeOffice,
        tripId: DEMO_TRIP_IDS.activeFamily,
        placeId: DEMO_PLACE_IDS.office,
        label: 'Downtown Office',
        pt: officePt,
        sortOrder: 2,
        notes: 'Drop off bags and pick up ben.',
      },
      {
        id: DEMO_TRIP_STOP_IDS.upcomingCafe,
        tripId: DEMO_TRIP_IDS.upcomingWeekend,
        placeId: DEMO_PLACE_IDS.cafe,
        label: 'Morning Café',
        pt: cafePt,
        sortOrder: 0,
        notes: 'Rollout point at 9:00 AM.',
      },
      {
        id: DEMO_TRIP_STOP_IDS.upcomingLookout,
        tripId: DEMO_TRIP_IDS.upcomingWeekend,
        placeId: DEMO_PLACE_IDS.lookout,
        label: 'Trailhead Lookout',
        pt: lookoutPt,
        sortOrder: 1,
        notes: 'Lunch stop at the ridge.',
      },
      {
        id: DEMO_TRIP_STOP_IDS.archivedHome,
        tripId: DEMO_TRIP_IDS.archivedFamily,
        placeId: DEMO_PLACE_IDS.home,
        label: 'Home Base',
        pt: homePt,
        sortOrder: 0,
        notes: 'Start of the spring loop.',
      },
      {
        id: DEMO_TRIP_STOP_IDS.archivedLookout,
        tripId: DEMO_TRIP_IDS.archivedFamily,
        placeId: DEMO_PLACE_IDS.lookout,
        label: 'Trailhead Lookout',
        pt: lookoutPt,
        sortOrder: 1,
        notes: 'Summit viewpoint finish.',
      },
    ];

    for (const stop of demoTripStopSpecs) {
      await pool.query(
        `INSERT INTO trip_stops (id, trip_id, place_id, label, coords, sort_order, notes)
         VALUES ($1, $2, $3, $4, ST_SetSRID(ST_MakePoint($5, $6), 4326)::geography, $7, $8)
         ON CONFLICT (id) DO UPDATE SET
           label = EXCLUDED.label,
           coords = EXCLUDED.coords,
           sort_order = EXCLUDED.sort_order,
           notes = EXCLUDED.notes`,
        [
          stop.id,
          stop.tripId,
          stop.placeId,
          stop.label,
          stop.pt.lon,
          stop.pt.lat,
          stop.sortOrder,
          stop.notes,
        ],
      );
    }

    const demoTripParticipants = [
      { tripId: DEMO_TRIP_IDS.activeFamily, userId: DEMO_ACCOUNT_IDS.alice, rsvp: 'GOING', autoSave: true },
      { tripId: DEMO_TRIP_IDS.activeFamily, userId: DEMO_ACCOUNT_IDS.ben, rsvp: 'GOING', autoSave: true },
      { tripId: DEMO_TRIP_IDS.activeFamily, userId: DEMO_ACCOUNT_IDS.clara, rsvp: 'GOING', autoSave: true },
      // Spectator RSVP demo
      { tripId: DEMO_TRIP_IDS.activeFamily, userId: DEMO_ACCOUNT_IDS.david, rsvp: 'MAYBE', autoSave: false },
      { tripId: DEMO_TRIP_IDS.upcomingWeekend, userId: DEMO_ACCOUNT_IDS.ben, rsvp: 'GOING', autoSave: true },
      { tripId: DEMO_TRIP_IDS.upcomingWeekend, userId: DEMO_ACCOUNT_IDS.clara, rsvp: 'MAYBE', autoSave: true },
      { tripId: DEMO_TRIP_IDS.archivedFamily, userId: DEMO_ACCOUNT_IDS.alice, rsvp: 'GOING', autoSave: true },
    ];
    for (const tp of demoTripParticipants) {
      await pool.query(
        `INSERT INTO trip_participants (trip_id, user_id, rsvp_status, auto_save_enabled)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (trip_id, user_id) DO UPDATE SET
           rsvp_status = EXCLUDED.rsvp_status,
           auto_save_enabled = EXCLUDED.auto_save_enabled,
           updated_at = NOW()`,
        [tp.tripId, tp.userId, tp.rsvp, tp.autoSave],
      );
    }

    const demoTripAssets = [
      {
        id: DEMO_TRIP_ASSET_IDS.activePhoto,
        tripId: DEMO_TRIP_IDS.activeFamily,
        assetType: 'chat_attachment',
        chatAttachmentId: DEMO_ATTACHMENT_IDS.photoTrail,
        locationVideoId: null as string | null,
        addedBy: DEMO_ACCOUNT_IDS.alice,
        byteSize: assets.photoTrail.byteSize,
        originalFilename: assets.photoTrail.originalFilename,
        mimeType: assets.photoTrail.mimeType,
        isDeleted: false,
        deletedAt: null as Date | null,
      },
      {
        id: DEMO_TRIP_ASSET_IDS.activeMoment,
        tripId: DEMO_TRIP_IDS.activeFamily,
        assetType: 'location_video',
        chatAttachmentId: null as string | null,
        locationVideoId: DEMO_SNIPPET_IDS.walk,
        addedBy: DEMO_ACCOUNT_IDS.alice,
        byteSize: assets.videoWalk.byteSize,
        originalFilename: assets.videoWalk.originalFilename,
        mimeType: assets.videoWalk.mimeType,
        isDeleted: false,
        deletedAt: null as Date | null,
      },
      // Tombstoned placeholder demo ("This message has been deleted")
      {
        id: DEMO_TRIP_ASSET_IDS.activeDeleted,
        tripId: DEMO_TRIP_IDS.activeFamily,
        assetType: 'chat_attachment',
        chatAttachmentId: null as string | null,
        locationVideoId: null as string | null,
        addedBy: DEMO_ACCOUNT_IDS.ben,
        byteSize: 0,
        originalFilename: 'removed-photo.jpg',
        mimeType: 'image/jpeg',
        isDeleted: true,
        deletedAt: new Date(nowMs - 45 * 60_000),
      },
      {
        id: DEMO_TRIP_ASSET_IDS.archivedMoment,
        tripId: DEMO_TRIP_IDS.archivedFamily,
        assetType: 'location_video',
        chatAttachmentId: null as string | null,
        locationVideoId: DEMO_SNIPPET_IDS.bike,
        addedBy: DEMO_ACCOUNT_IDS.ben,
        byteSize: assets.videoBike.byteSize,
        originalFilename: assets.videoBike.originalFilename,
        mimeType: assets.videoBike.mimeType,
        isDeleted: false,
        deletedAt: null as Date | null,
      },
    ];
    for (const ta of demoTripAssets) {
      await pool.query(
        `INSERT INTO trip_assets
           (id, trip_id, asset_type, chat_attachment_id, location_video_id, added_by, byte_size, original_filename, mime_type, is_deleted, deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (id) DO UPDATE SET
           byte_size = EXCLUDED.byte_size,
           original_filename = EXCLUDED.original_filename,
           mime_type = EXCLUDED.mime_type,
           is_deleted = EXCLUDED.is_deleted,
           deleted_at = EXCLUDED.deleted_at`,
        [
          ta.id,
          ta.tripId,
          ta.assetType,
          ta.chatAttachmentId,
          ta.locationVideoId,
          ta.addedBy,
          ta.byteSize,
          ta.originalFilename,
          ta.mimeType,
          ta.isDeleted,
          ta.deletedAt,
        ],
      );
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
        { userId: DEMO_ACCOUNT_IDS.felix, trackingState: 'active', batteryLevel: 92 },
        { userId: DEMO_ACCOUNT_IDS.hana, trackingState: 'idle', batteryLevel: 74 },
        { userId: DEMO_ACCOUNT_IDS.lucas, trackingState: 'active', batteryLevel: 83 },
        { userId: DEMO_ACCOUNT_IDS.sofia, trackingState: 'active', batteryLevel: 88 },
        { userId: DEMO_ACCOUNT_IDS.mateo, trackingState: 'idle', batteryLevel: 67 },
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
      internationalHubs,
      demoPassword: cli.demoPassword,
      accounts: [
        {
          id: hostAdmin.id,
          username: hostAdmin.username,
          email: hostAdmin.email,
          systemRole: 'HOST_ADMIN',
          groupRoles: 'Family Circle (ADMIN), Global Travels (ADMIN)',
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
        { id: DEMO_GROUP_IDS.global, name: 'Global Travels' },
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
        trips: demoTripSpecs.length,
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
  if (summary.internationalHubs.length > 0) {
    const hubsText = summary.internationalHubs
      .map((h) => `${h.username}→${h.city}, ${h.country}`)
      .join(' | ');
    out.write(`Global Hubs: ${hubsText}\n`);
  }
  out.write(
    `Groups     : ${summary.groups.map((g) => g.name).join(', ')}\n`,
  );
  out.write(`Invite Code: ${summary.inviteToken}\n`);
  out.write(`Share Link : /share/${summary.shareLinkToken}\n`);
  out.write(
    `Seeded     : ${summary.counts.locationPoints} LocationPings, ${summary.counts.places} Places, ` +
      `${summary.counts.placeEvents} PlaceEvents, ${summary.counts.messages} Messages, ` +
      `${summary.counts.attachments} Attachments, ${summary.counts.videoSnippets} VideoSnippets, ` +
      `${summary.counts.trips} Trips (${mb} KB media)\n`,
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
