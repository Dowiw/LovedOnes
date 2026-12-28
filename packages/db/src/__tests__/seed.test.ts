import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { Redis } from 'ioredis';
import {
  assertResetAllowed,
  DEFAULT_DEMO_PASSWORD,
  DEFAULT_FALLBACK_CENTER,
  DEMO_ACCOUNT_IDS,
  DEMO_GROUP_IDS,
  detectMapCenter,
  getBundledFixturesDir,
  INTERNATIONAL_MIN_SEPARATION_METERS,
  parseSeedCliArgs,
  promptForHostAdminInput,
  resolveInternationalHubs,
  resolveSeedAssets,
  seedDatabase,
  seedUuid,
} from '../seed-core.js';

const tmpDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterAll(async () => {
  await Promise.all(tmpDirs.map((d) => fs.rm(d, { recursive: true, force: true }).catch(() => {})));
});

interface FakeQueryCall {
  sql: string;
  params: unknown[];
}

function createFakeSeedPool(options: {
  initialUsers?: Array<{ id: string; username: string; email: string; role: 'HOST_ADMIN' | 'USER' }>;
  existingCounts?: Partial<{
    users: number;
    groups: number;
    locations: number;
    places: number;
    messages: number;
  }>;
}) {
  const queries: FakeQueryCall[] = [];
  const hostAdmin = options.initialUsers?.find((u) => u.role === 'HOST_ADMIN') ?? null;

  const pool = {
    async query(sqlInput: string | { text: string }, params: unknown[] = []) {
      const sql = typeof sqlInput === 'string' ? sqlInput : sqlInput.text;
      queries.push({ sql, params });

      if (sql.includes('CREATE TABLE IF NOT EXISTS _migrations')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('SELECT name FROM _migrations')) {
        return { rows: [{ name: '0001_init.sql' }], rowCount: 1 };
      }
      if (sql.includes('AS user_count') && sql.includes('FROM users')) {
        const c = options.existingCounts ?? {};
        return {
          rows: [
            {
              user_count: String(c.users ?? options.initialUsers?.length ?? 0),
              group_count: String(c.groups ?? 0),
              location_count: String(c.locations ?? 0),
              place_count: String(c.places ?? 0),
              message_count: String(c.messages ?? 0),
              attachment_count: '0',
              snippet_count: '0',
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("WHERE role = 'HOST_ADMIN'")) {
        return {
          rows: hostAdmin ? [{ id: hostAdmin.id, username: hostAdmin.username, email: hostAdmin.email }] : [],
          rowCount: hostAdmin ? 1 : 0,
        };
      }
      if (sql.includes('INSERT INTO users') && sql.includes('RETURNING id, username, email')) {
        return {
          rows: [
            {
              id: params[0],
              email: params[1],
              username: params[2],
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 1 };
    },
    async connect() {
      return {
        query: pool.query,
        release() {},
      };
    },
    async end() {},
  } as unknown as pg.Pool;

  return { pool, queries };
}

function createFakeRedis() {
  const store = new Map<string, string>();
  const redis = {
    async set(key: string, val: string, ...args: unknown[]) {
      if (args.includes('NX') && store.has(key)) {
        return null;
      }
      store.set(key, val);
      return 'OK';
    },
    disconnect() {},
  } as unknown as Redis;
  return { redis, store };
}

describe('seed-core unit tests', () => {
  it('generates deterministic valid UUIDs for seed keys', () => {
    const a1 = seedUuid('user:alice');
    const a2 = seedUuid('user:alice');
    const b1 = seedUuid('user:ben');
    expect(a1).toBe(a2);
    expect(a1).not.toBe(b1);
    expect(a1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('parses CLI flags and environment fallbacks accurately', () => {
    const opts = parseSeedCliArgs(
      [
        '--',
        '--reset',
        '-y',
        '--demo-password',
        'custom-pass',
        '--admin-username=rootadmin',
        '--admin-email',
        'root@example.com',
        '--admin-password',
        'secretpass123',
      ],
      { ALLOW_SEED_RESET: 'true' },
      '/tmp/repo',
    );

    expect(opts.reset).toBe(true);
    expect(opts.nonInteractive).toBe(true);
    expect(opts.allowReset).toBe(true);
    expect(opts.demoPassword).toBe('custom-pass');
    expect(opts.adminUsername).toBe('rootadmin');
    expect(opts.adminEmail).toBe('root@example.com');
    expect(opts.adminPassword).toBe('secretpass123');
    expect(opts.tilesDir).toBe('/tmp/repo/infra/tiles');
    expect(opts.attachmentsDir).toBe('/tmp/repo/infra/attachments');
  });

  it('guards --reset against production NODE_ENV and remote hosts unless explicitly allowed', () => {
    expect(() =>
      assertResetAllowed({
        databaseUrl: 'postgresql://postgres:postgres@localhost:5432/lovedones',
        nodeEnv: 'production',
        allowReset: false,
      }),
    ).toThrow(/NODE_ENV=production/);

    expect(() =>
      assertResetAllowed({
        databaseUrl: 'postgresql://user:pass@prod-db.example.com:5432/lovedones',
        nodeEnv: 'development',
        allowReset: false,
      }),
    ).toThrow(/non-local database host/);

    expect(() =>
      assertResetAllowed({
        databaseUrl: 'postgresql://postgres:postgres@localhost:5432/lovedones',
        nodeEnv: 'development',
        allowReset: false,
      }),
    ).not.toThrow();

    expect(() =>
      assertResetAllowed({
        databaseUrl: 'postgresql://user:pass@prod-db.example.com:5432/lovedones',
        nodeEnv: 'production',
        allowReset: true,
      }),
    ).not.toThrow();
  });

  it('validates all bundled offline fixtures cleanly and supports --assets-dir override', async () => {
    const bundled = await resolveSeedAssets({});
    expect(bundled.photoTrail.kind).toBe('image');
    expect(bundled.photoTrail.width).toBe(320);
    expect(bundled.photoTrail.height).toBe(240);
    expect(bundled.photoMeetup.kind).toBe('image');
    expect(bundled.voiceMemo.kind).toBe('audio');
    expect(bundled.itineraryPdf.kind).toBe('file');
    expect(bundled.videoWalk.kind).toBe('video');
    expect(bundled.videoBike.kind).toBe('video');

    const customDir = await makeTempDir('seed-custom-assets-');
    await fs.writeFile(path.join(customDir, 'notes.txt'), 'Custom itinerary note');
    const overridden = await resolveSeedAssets({ customDir });
    expect(overridden.itineraryPdf.originalFilename).toBe('notes.txt');
    expect(overridden.itineraryPdf.mimeType).toBe('text/plain');
    // Unmatched slots fall back to bundled assets
    expect(overridden.videoWalk.sourcePath.startsWith(getBundledFixturesDir())).toBe(true);
  });

  it('falls back to Berlin coordinates when no regional PMTiles bounds exist', async () => {
    const emptyTiles = await makeTempDir('seed-empty-tiles-');
    const center = await detectMapCenter(emptyTiles);
    expect(center.fromPmtiles).toBe(false);
    expect(center.lat).toBe(DEFAULT_FALLBACK_CENTER.lat);
    expect(center.lon).toBe(DEFAULT_FALLBACK_CENTER.lon);
  });

  it('requires HOST_ADMIN flags in non-interactive mode when missing and supports interactive prompts', async () => {
    const cli = parseSeedCliArgs(['--non-interactive'], {});
    await expect(promptForHostAdminInput({ cli })).rejects.toThrow(/HOST_ADMIN/);

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    let seen = '';
    let sentStep = 0;
    stdout.on('data', (chunk) => {
      seen += String(chunk);
      if (sentStep === 0 && seen.includes('HOST_ADMIN username')) {
        sentStep = 1;
        stdin.write('myhost\n');
      } else if (sentStep === 1 && seen.includes('HOST_ADMIN email')) {
        sentStep = 2;
        stdin.write('host@local.test\n');
      } else if (sentStep === 2 && seen.includes('HOST_ADMIN password')) {
        sentStep = 3;
        stdin.write('supersecret88\n');
      }
    });

    const result = await promptForHostAdminInput({
      cli: parseSeedCliArgs([], {}),
      stdin,
      stdout,
    });
    expect(result).toEqual({
      username: 'myhost',
      email: 'host@local.test',
      password: 'supersecret88',
    });
  });

  it('preserves existing HOST_ADMIN, reports existing data, writes media blobs, and supports safe --reset', async () => {
    const attachmentsDir = await makeTempDir('seed-att-');
    const tilesDir = await makeTempDir('seed-tiles-');
    const existingAdmin = {
      id: '11111111-1111-4111-8111-111111111111',
      username: 'realowner',
      email: 'owner@real.org',
      role: 'HOST_ADMIN' as const,
    };

    const { pool, queries } = createFakeSeedPool({
      initialUsers: [existingAdmin],
      existingCounts: { users: 2, groups: 1, locations: 5, messages: 3 },
    });
    const { redis, store } = createFakeRedis();
    let outputText = '';
    const stdout = new PassThrough();
    stdout.on('data', (chunk) => {
      outputText += String(chunk);
    });

    const cli = parseSeedCliArgs(
      ['--reset', '-y', '--tiles-dir', tilesDir, '--attachments-dir', attachmentsDir],
      { ALLOW_SEED_RESET: 'true' },
    );

    const summary = await seedDatabase({ cli, pool, redis, stdout });
    expect(summary.existingDataDetected).toBe(true);
    expect(summary.wasReset).toBe(true);
    expect(summary.hostAdminCreated).toBe(false);
    expect(summary.hostAdmin.email).toBe('owner@real.org');
    expect(summary.demoPassword).toBe(DEFAULT_DEMO_PASSWORD);
    expect(summary.accounts.length).toBe(11);
    expect(summary.groups.map((g) => g.name)).toEqual([
      'Family Circle',
      'Weekend Escape',
      'Global Travels',
    ]);
    expect(summary.internationalHubs.map((h) => h.country)).toEqual([
      'France',
      'Japan',
      'United States of America',
      'United Kingdom',
      'Brazil',
    ]);
    expect(summary.redisSeeded).toBe(true);
    expect(store.has('config:resource_limits')).toBe(true);
    expect(store.has('config:log_retention')).toBe(true);

    // Ensure notice + HOST_ADMIN preservation message + global hubs printed
    expect(outputText).toContain('Existing database detected: 2 Account(s)');
    expect(outputText).toContain('Existing HOST_ADMIN preserved: realowner (owner@real.org)');
    expect(outputText).toContain('Global Hubs:');

    // Ensure reset delete query explicitly excluded HOST_ADMIN, included international demo users/group, and never upserted existing HOST_ADMIN
    const resetUserDelete = queries.find((q) =>
      q.sql.includes("DELETE FROM users WHERE id = ANY($1::uuid[]) AND role <> 'HOST_ADMIN'"),
    );
    expect(resetUserDelete).toBeDefined();
    expect(resetUserDelete?.params[0]).toContain(DEMO_ACCOUNT_IDS.felix);
    expect(resetUserDelete?.params[0]).toContain(DEMO_ACCOUNT_IDS.mateo);
    const resetGroupDelete = queries.find((q) =>
      q.sql.includes('DELETE FROM groups WHERE id = ANY($1::uuid[])'),
    );
    expect(resetGroupDelete?.params[0]).toContain(DEMO_GROUP_IDS.global);
    const resetTripDelete = queries.find((q) =>
      q.sql.includes('DELETE FROM trips WHERE id = ANY($1::uuid[])'),
    );
    expect(resetTripDelete).toBeDefined();
    expect(summary.counts.trips).toBe(3);
    expect(outputText).toContain('3 Trips');
    const userUpserts = queries.filter((q) => q.sql.includes('INSERT INTO users'));
    expect(userUpserts.every((q) => q.params[0] !== existingAdmin.id)).toBe(true);

    // Ensure non-demo alice seeded & attachments written to ATTACHMENTS_DIR
    expect(summary.counts.mediaBytesWritten).toBeGreaterThan(10_000);
    const stat = await fs.stat(
      path.join(
        attachmentsDir,
        `videos/${DEMO_ACCOUNT_IDS.alice}/${seedUuid('snippet:walk-moment')}.mp4`,
      ),
    );
    expect(stat.size).toBeGreaterThan(1000);
  });

  it('swaps any international hub that overlaps the active PMTiles mapCenter', async () => {
    const { haversineMeters } = await import('@loved-ones/shared');
    const parisCenter = { lat: 48.8566, lon: 2.3522 };
    const resolved = resolveInternationalHubs(parisCenter);
    expect(resolved).toHaveLength(5);

    const felix = resolved.find((h) => h.username === 'felix')!;
    expect(felix.city).not.toBe('Paris');
    expect(felix.swappedFromCity).toBe('Paris');
    expect(new Set(resolved.map((h) => h.city)).size).toBe(5);

    for (const hub of resolved) {
      expect(
        haversineMeters(parisCenter.lat, parisCenter.lon, hub.lat, hub.lon),
      ).toBeGreaterThanOrEqual(INTERNATIONAL_MIN_SEPARATION_METERS);
    }

    const tokyoCenter = { lat: 35.6762, lon: 139.6503 };
    const tokyoResolved = resolveInternationalHubs(tokyoCenter);
    expect(tokyoResolved.find((h) => h.username === 'hana')?.swappedFromCity).toBe('Tokyo');
    expect(new Set(tokyoResolved.map((h) => h.city)).size).toBe(5);
  });
});
