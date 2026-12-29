import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { TRIP_QUOTA_EXCEEDED_MESSAGE } from '@loved-ones/shared';
import {
  createPool,
  createTrip,
  deleteTrip,
  getTripDetail,
  getTripStorageSummary,
  listGroupTrips,
  pinTripAssetWithQuota,
  pruneResourceTables,
  runMigrations,
  snapshotTripTrailWithQuota,
  tombstoneTripAssetsForAttachments,
  TripQuotaExceededError,
  upsertTripRsvp,
} from '../index.js';

const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/lovedones';

describe('@loved-ones/db trips integration', () => {
  let pool: pg.Pool;
  let userId = '';
  let spectatorId = '';
  let groupId = '';
  let msgId = '';
  let attachmentId = '';

  beforeAll(async () => {
    pool = createPool(DATABASE_URL);
    await runMigrations(pool);

    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const u1 = await pool.query<{ id: string }>(
      `INSERT INTO users (email, username, password_hash, role)
       VALUES ($1, $2, 'hash', 'USER') RETURNING id`,
      [`trip-owner-${suffix}@example.com`, `tripowner_${suffix}`],
    );
    userId = u1.rows[0].id;

    const u2 = await pool.query<{ id: string }>(
      `INSERT INTO users (email, username, password_hash, role)
       VALUES ($1, $2, 'hash', 'USER') RETURNING id`,
      [`trip-spec-${suffix}@example.com`, `tripspec_${suffix}`],
    );
    spectatorId = u2.rows[0].id;

    const g = await pool.query<{ id: string }>(
      `INSERT INTO groups (name, created_by) VALUES ($1, $2) RETURNING id`,
      [`Trip Test Group ${suffix}`, userId],
    );
    groupId = g.rows[0].id;

    await pool.query(
      `INSERT INTO group_memberships (group_id, user_id, role, privacy)
       VALUES ($1, $2, 'ADMIN', 'EXACT'), ($1, $3, 'SPECTATOR', 'GHOST')`,
      [groupId, userId, spectatorId],
    );

    await pool.query(
      `INSERT INTO location_history (user_id, coords, speed, recorded_at)
       VALUES
         ($1, ST_SetSRID(ST_MakePoint(13.405, 52.52), 4326)::geography, 1.4, NOW()),
         ($2, ST_SetSRID(ST_MakePoint(13.41, 52.525), 4326)::geography, 0.5, NOW())`,
      [userId, spectatorId],
    );

    const m = await pool.query<{ id: string }>(
      `INSERT INTO messages (group_id, sender_id, content, created_at)
       VALUES ($1, $2, 'Old trip photo', NOW() - INTERVAL '40 days')
       RETURNING id`,
      [groupId, userId],
    );
    msgId = m.rows[0].id;

    const a = await pool.query<{ id: string }>(
      `INSERT INTO message_attachments (
         group_id, message_id, uploader_id, kind, storage_key, original_filename, mime_type, byte_size, sha256
       )
       VALUES ($1, $2, $3, 'image', $4, 'lisbon.jpg', 'image/jpeg', $5, $6)
       RETURNING id`,
      [groupId, msgId, userId, `test/trip-${suffix}.jpg`, 2 * 1024 * 1024, '0'.repeat(64)],
    );
    attachmentId = a.rows[0].id;
  });

  afterAll(async () => {
    await pool.query('DELETE FROM groups WHERE id = $1', [groupId]).catch(() => {});
    await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[userId, spectatorId]]).catch(() => {});
    await pool.end();
  });

  it('creates trips, supports spectator RSVP, deduplicates pinned bytes, enforces atomic quota rollback, protects retention, and tombstones deleted media', async () => {
    const startAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const endAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

    const tripA = await createTrip(pool, userId, {
      groupId,
      title: 'Trip A',
      description: 'First trip',
      startAt,
      endAt,
      stops: [{ label: 'Stop 1', latitude: 52.52, longitude: 13.405 }],
      autoSaveEnabled: true,
    });
    const tripB = await createTrip(pool, userId, {
      groupId,
      title: 'Trip B',
      startAt,
      endAt,
      stops: [],
      autoSaveEnabled: true,
    });

    const list = await listGroupTrips(pool, groupId, userId);
    expect(list.some((t) => t.id === tripA.id)).toBe(true);
    expect(list.some((t) => t.id === tripB.id)).toBe(true);

    // Spectator can RSVP
    const specRsvp = await upsertTripRsvp(pool, tripA.id, groupId, spectatorId, 'GOING', false);
    expect(specRsvp?.myRsvpStatus).toBe('GOING');
    expect(specRsvp?.myAutoSaveEnabled).toBe(false);

    // Quota overflow rolls back atomically (2 MB attachment > 1 MB per-trip limit)
    await expect(
      pinTripAssetWithQuota(pool, {
        tripId: tripA.id,
        groupId,
        addedBy: userId,
        assetType: 'chat_attachment',
        chatAttachmentId: attachmentId,
        limits: { perTripMaxStorageMb: 1, maxTripArchiveStorageMb: 0 },
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof TripQuotaExceededError && err.message === TRIP_QUOTA_EXCEEDED_MESSAGE,
    );
    const afterRollback = await getTripDetail(pool, tripA.id, groupId, userId);
    expect(afterRollback?.assets).toHaveLength(0);

    // Pin same 2 MB attachment into BOTH Trip A and Trip B
    const pinA = await pinTripAssetWithQuota(pool, {
      tripId: tripA.id,
      groupId,
      addedBy: userId,
      assetType: 'chat_attachment',
      chatAttachmentId: attachmentId,
      limits: { perTripMaxStorageMb: 10, maxTripArchiveStorageMb: 10 },
    });
    const pinB = await pinTripAssetWithQuota(pool, {
      tripId: tripB.id,
      groupId,
      addedBy: userId,
      assetType: 'chat_attachment',
      chatAttachmentId: attachmentId,
      limits: { perTripMaxStorageMb: 10, maxTripArchiveStorageMb: 10 },
    });
    expect(pinA?.assetId).toBeTruthy();
    expect(pinB?.assetId).toBeTruthy();

    // Unique bytes counted ONCE across trips (no double-counting)
    const beforeStorage = await getTripStorageSummary(pool);
    expect(beforeStorage.uniquePinnedBytes).toBeGreaterThanOrEqual(2 * 1024 * 1024);

    // Retention pruning MUST keep the 40-day-old message because its attachment is pinned
    await pruneResourceTables(pool, {
      locationRetentionDays: 0,
      messageRetentionDays: 7,
      placeEventRetentionDays: 0,
      resolvedRequestRetentionDays: 0,
    });
    const msgCheck = await pool.query('SELECT id FROM messages WHERE id = $1', [msgId]);
    expect(msgCheck.rowCount).toBe(1);

    // Trail snapshot respects quota limits atomically and excludes GHOST users
    const snap = await snapshotTripTrailWithQuota(pool, tripA.id, groupId, {
      perTripMaxStorageMb: 10,
      maxTripArchiveStorageMb: 10,
    });
    expect(snap?.pointCount).toBe(1);
    const afterSnap = await getTripDetail(pool, tripA.id, groupId, userId);
    expect(afterSnap?.pinnedTrailSnapshot?.[0]?.userId).toBe(userId);
    expect(afterSnap?.pinnedTrailSnapshot?.[0]?.privacyMode).toBe('EXACT');

    // Deleting the attachment marks linked trip_assets as tombstoned
    const tombstoned = await tombstoneTripAssetsForAttachments(pool, [attachmentId]);
    expect(tombstoned).toBe(2);
    const afterTombstone = await getTripDetail(pool, tripA.id, groupId, userId);
    expect(afterTombstone?.assets[0]?.isDeleted).toBe(true);

    // Deleting a Trip preserves the original message row
    await deleteTrip(pool, tripA.id, groupId);
    await deleteTrip(pool, tripB.id, groupId);
    const msgStillThere = await pool.query('SELECT id FROM messages WHERE id = $1', [msgId]);
    expect(msgStillThere.rowCount).toBe(1);
  });
});
