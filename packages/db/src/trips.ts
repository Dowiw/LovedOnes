import type pg from 'pg';
import {
  applyPrivacyFuzzing,
  resolveEffectiveTripStatus,
  TRIP_QUOTA_EXCEEDED_MESSAGE,
  type CreateTripInput,
  type TripAssetItem,
  type TripDetail,
  type TripParticipantItem,
  type TripRsvpStatus,
  type TripStopInput,
  type TripStopItem,
  type TripStorageSummary,
  type TripSummary,
  type TripTrailPoint,
  type UpdateTripInput,
} from '@loved-ones/shared';

export interface TripQuotaLimits {
  perTripMaxStorageMb: number;
  maxTripArchiveStorageMb: number;
}

export class TripQuotaExceededError extends Error {
  readonly statusCode = 413;
  readonly code = 'TRIP_QUOTA_EXCEEDED';

  constructor(message: string = TRIP_QUOTA_EXCEEDED_MESSAGE) {
    super(message);
    this.name = 'TripQuotaExceededError';
  }
}

function mbToBytes(mb: number): number {
  if (!Number.isFinite(mb) || mb <= 0) return 0;
  return Math.round(mb * 1024 * 1024);
}

async function computeTripBytesInTx(
  client: pg.PoolClient,
  tripId: string,
): Promise<{ assetBytes: number; snapshotBytes: number }> {
  const [assetRes, snapRes] = await Promise.all([
    client.query<{ total: string }>(
      `SELECT COALESCE(SUM(byte_size), 0)::text AS total
       FROM trip_assets
       WHERE trip_id = $1 AND is_deleted = FALSE`,
      [tripId],
    ),
    client.query<{ snap: string }>(
      `SELECT COALESCE(pinned_trail_bytes, 0)::text AS snap
       FROM trips
       WHERE id = $1`,
      [tripId],
    ),
  ]);
  return {
    assetBytes: Number(assetRes.rows[0]?.total ?? 0),
    snapshotBytes: Number(snapRes.rows[0]?.snap ?? 0),
  };
}

async function computeGlobalUniqueTripBytesInTx(
  client: pg.PoolClient,
): Promise<{ uniquePinnedBytes: number; pinnedSnapshotBytes: number }> {
  const [chatRes, videoRes, snapRes] = await Promise.all([
    client.query<{ total: string }>(
      `SELECT COALESCE(SUM(sub.byte_size), 0)::text AS total
       FROM (
         SELECT DISTINCT ON (chat_attachment_id) byte_size
         FROM trip_assets
         WHERE asset_type = 'chat_attachment'
           AND chat_attachment_id IS NOT NULL
           AND is_deleted = FALSE
       ) sub`,
    ),
    client.query<{ total: string }>(
      `SELECT COALESCE(SUM(sub.byte_size), 0)::text AS total
       FROM (
         SELECT DISTINCT ON (location_video_id) byte_size
         FROM trip_assets
         WHERE asset_type = 'location_video'
           AND location_video_id IS NOT NULL
           AND is_deleted = FALSE
       ) sub`,
    ),
    client.query<{ total: string }>(
      `SELECT COALESCE(SUM(pinned_trail_bytes), 0)::text AS total FROM trips`,
    ),
  ]);
  return {
    uniquePinnedBytes:
      Number(chatRes.rows[0]?.total ?? 0) + Number(videoRes.rows[0]?.total ?? 0),
    pinnedSnapshotBytes: Number(snapRes.rows[0]?.total ?? 0),
  };
}

async function assertTripQuotasInTx(
  client: pg.PoolClient,
  tripId: string,
  limits: TripQuotaLimits,
): Promise<void> {
  const perTripCap = mbToBytes(limits.perTripMaxStorageMb);
  const globalCap = mbToBytes(limits.maxTripArchiveStorageMb);
  if (perTripCap <= 0 && globalCap <= 0) return;

  if (perTripCap > 0) {
    const tripBytes = await computeTripBytesInTx(client, tripId);
    if (tripBytes.assetBytes + tripBytes.snapshotBytes > perTripCap) {
      throw new TripQuotaExceededError(TRIP_QUOTA_EXCEEDED_MESSAGE);
    }
  }

  if (globalCap > 0) {
    const globalBytes = await computeGlobalUniqueTripBytesInTx(client);
    if (globalBytes.uniquePinnedBytes + globalBytes.pinnedSnapshotBytes > globalCap) {
      throw new TripQuotaExceededError(TRIP_QUOTA_EXCEEDED_MESSAGE);
    }
  }
}

async function insertStopsInTx(
  client: pg.PoolClient,
  tripId: string,
  stops: readonly TripStopInput[],
): Promise<void> {
  for (let i = 0; i < stops.length; i++) {
    const stop = stops[i]!;
    await client.query(
      `INSERT INTO trip_stops (trip_id, place_id, label, coords, sort_order, planned_at, notes)
       VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4, $5), 4326)::geography, $6, $7, $8)`,
      [
        tripId,
        stop.placeId ?? null,
        stop.label,
        stop.longitude,
        stop.latitude,
        stop.sortOrder ?? i,
        stop.plannedAt ?? null,
        stop.notes ?? null,
      ],
    );
  }
}

interface RawTripSummaryRow {
  id: string;
  group_id: string;
  created_by: string;
  created_by_username: string;
  title: string;
  description: string | null;
  start_at: Date | string;
  end_at: Date | string;
  status: string;
  is_archived: boolean;
  pinned_trail_bytes: string | number;
  has_snapshot: boolean;
  stop_count: string | number;
  participant_count: string | number;
  asset_count: string | number;
  pinned_asset_bytes: string | number;
  my_rsvp_status: TripRsvpStatus | null;
  my_auto_save_enabled: boolean | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapTripSummaryRow(row: RawTripSummaryRow): TripSummary {
  const startAt = new Date(row.start_at).toISOString();
  const endAt = new Date(row.end_at).toISOString();
  return {
    id: row.id,
    groupId: row.group_id,
    createdBy: row.created_by,
    createdByUsername: row.created_by_username,
    title: row.title,
    description: row.description,
    startAt,
    endAt,
    status: resolveEffectiveTripStatus({ startAt, endAt, isArchived: row.is_archived }),
    isArchived: Boolean(row.is_archived),
    stopCount: Number(row.stop_count ?? 0),
    participantCount: Number(row.participant_count ?? 0),
    assetCount: Number(row.asset_count ?? 0),
    pinnedAssetBytes: Number(row.pinned_asset_bytes ?? 0),
    pinnedTrailBytes: Number(row.pinned_trail_bytes ?? 0),
    hasTrailSnapshot: Boolean(row.has_snapshot),
    myRsvpStatus: row.my_rsvp_status ?? null,
    myAutoSaveEnabled: row.my_auto_save_enabled ?? false,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export async function listGroupTrips(
  pool: pg.Pool,
  groupId: string,
  viewerUserId: string,
): Promise<TripSummary[]> {
  const res = await pool.query<RawTripSummaryRow>(
    `SELECT
       t.id,
       t.group_id,
       t.created_by,
       u.username AS created_by_username,
       t.title,
       t.description,
       t.start_at,
       t.end_at,
       t.status,
       t.is_archived,
       t.pinned_trail_bytes,
       (t.pinned_trail_snapshot IS NOT NULL) AS has_snapshot,
       (SELECT COUNT(*) FROM trip_stops s WHERE s.trip_id = t.id) AS stop_count,
       (SELECT COUNT(*) FROM trip_participants p WHERE p.trip_id = t.id AND p.rsvp_status <> 'DECLINED') AS participant_count,
       (SELECT COUNT(*) FROM trip_assets a WHERE a.trip_id = t.id) AS asset_count,
       (SELECT COALESCE(SUM(a.byte_size), 0) FROM trip_assets a WHERE a.trip_id = t.id AND a.is_deleted = FALSE) AS pinned_asset_bytes,
       mp.rsvp_status AS my_rsvp_status,
       mp.auto_save_enabled AS my_auto_save_enabled,
       t.created_at,
       t.updated_at
     FROM trips t
     JOIN users u ON u.id = t.created_by
     LEFT JOIN trip_participants mp ON mp.trip_id = t.id AND mp.user_id = $2
     WHERE t.group_id = $1
     ORDER BY t.is_archived ASC, t.start_at DESC`,
    [groupId, viewerUserId],
  );
  return res.rows.map(mapTripSummaryRow);
}

export async function getTripDetail(
  pool: pg.Pool,
  tripId: string,
  groupId: string,
  viewerUserId: string,
): Promise<TripDetail | null> {
  const tripRes = await pool.query<
    RawTripSummaryRow & { pinned_trail_snapshot: TripTrailPoint[] | null }
  >(
    `SELECT
       t.id,
       t.group_id,
       t.created_by,
       u.username AS created_by_username,
       t.title,
       t.description,
       t.start_at,
       t.end_at,
       t.status,
       t.is_archived,
       t.pinned_trail_bytes,
       (t.pinned_trail_snapshot IS NOT NULL) AS has_snapshot,
       t.pinned_trail_snapshot,
       (SELECT COUNT(*) FROM trip_stops s WHERE s.trip_id = t.id) AS stop_count,
       (SELECT COUNT(*) FROM trip_participants p WHERE p.trip_id = t.id AND p.rsvp_status <> 'DECLINED') AS participant_count,
       (SELECT COUNT(*) FROM trip_assets a WHERE a.trip_id = t.id) AS asset_count,
       (SELECT COALESCE(SUM(a.byte_size), 0) FROM trip_assets a WHERE a.trip_id = t.id AND a.is_deleted = FALSE) AS pinned_asset_bytes,
       mp.rsvp_status AS my_rsvp_status,
       mp.auto_save_enabled AS my_auto_save_enabled,
       t.created_at,
       t.updated_at
     FROM trips t
     JOIN users u ON u.id = t.created_by
     LEFT JOIN trip_participants mp ON mp.trip_id = t.id AND mp.user_id = $3
     WHERE t.id = $1 AND t.group_id = $2`,
    [tripId, groupId, viewerUserId],
  );

  const row = tripRes.rows[0];
  if (!row) return null;

  const [stopsRes, participantsRes, assetsRes] = await Promise.all([
    pool.query<{
      id: string;
      trip_id: string;
      place_id: string | null;
      label: string;
      latitude: number;
      longitude: number;
      sort_order: number;
      planned_at: Date | string | null;
      notes: string | null;
      created_at: Date | string;
    }>(
      `SELECT
         id,
         trip_id,
         place_id,
         label,
         ST_Y(coords::geometry) AS latitude,
         ST_X(coords::geometry) AS longitude,
         sort_order,
         planned_at,
         notes,
         created_at
       FROM trip_stops
       WHERE trip_id = $1
       ORDER BY sort_order ASC, created_at ASC`,
      [tripId],
    ),
    pool.query<{
      trip_id: string;
      user_id: string;
      username: string;
      avatar_url: string | null;
      rsvp_status: TripRsvpStatus;
      auto_save_enabled: boolean;
      updated_at: Date | string;
    }>(
      `SELECT
         tp.trip_id,
         tp.user_id,
         u.username,
         u.avatar_url,
         tp.rsvp_status,
         tp.auto_save_enabled,
         tp.updated_at
       FROM trip_participants tp
       JOIN users u ON u.id = tp.user_id
       WHERE tp.trip_id = $1
       ORDER BY tp.updated_at ASC`,
      [tripId],
    ),
    pool.query<{
      id: string;
      trip_id: string;
      asset_type: 'chat_attachment' | 'location_video';
      chat_attachment_id: string | null;
      location_video_id: string | null;
      added_by: string | null;
      added_by_username: string | null;
      byte_size: string | number;
      original_filename: string | null;
      mime_type: string | null;
      is_deleted: boolean;
      deleted_at: Date | string | null;
      created_at: Date | string;
      latitude: number | null;
      longitude: number | null;
      recorded_at: Date | string | null;
      caption: string | null;
      duration_ms: number | null;
    }>(
      `SELECT
         a.id,
         a.trip_id,
         a.asset_type,
         a.chat_attachment_id,
         a.location_video_id,
         a.added_by,
         u.username AS added_by_username,
         a.byte_size,
         a.original_filename,
         a.mime_type,
         a.is_deleted,
         a.deleted_at,
         a.created_at,
         CASE WHEN a.is_deleted THEN NULL ELSE ST_Y(v.coords::geometry) END AS latitude,
         CASE WHEN a.is_deleted THEN NULL ELSE ST_X(v.coords::geometry) END AS longitude,
         CASE WHEN a.is_deleted THEN NULL ELSE COALESCE(v.recorded_at, ma.created_at) END AS recorded_at,
         CASE WHEN a.is_deleted THEN NULL ELSE v.caption END AS caption,
         CASE WHEN a.is_deleted THEN NULL ELSE COALESCE(v.duration_ms, ma.duration_ms) END AS duration_ms
       FROM trip_assets a
       LEFT JOIN users u ON u.id = a.added_by
       LEFT JOIN message_attachments ma ON ma.id = a.chat_attachment_id
       LEFT JOIN location_video_snippets v ON v.id = a.location_video_id
       WHERE a.trip_id = $1
       ORDER BY a.created_at DESC`,
      [tripId],
    ),
  ]);

  const stops: TripStopItem[] = stopsRes.rows.map((s) => ({
    id: s.id,
    tripId: s.trip_id,
    placeId: s.place_id,
    label: s.label,
    latitude: Number(s.latitude),
    longitude: Number(s.longitude),
    sortOrder: Number(s.sort_order),
    plannedAt: s.planned_at ? new Date(s.planned_at).toISOString() : null,
    notes: s.notes,
    createdAt: new Date(s.created_at).toISOString(),
  }));

  const participants: TripParticipantItem[] = participantsRes.rows.map((p) => ({
    tripId: p.trip_id,
    userId: p.user_id,
    username: p.username,
    avatarUrl: p.avatar_url,
    rsvpStatus: p.rsvp_status,
    autoSaveEnabled: Boolean(p.auto_save_enabled),
    updatedAt: new Date(p.updated_at).toISOString(),
  }));

  const assets: TripAssetItem[] = assetsRes.rows.map((a) => ({
    id: a.id,
    tripId: a.trip_id,
    assetType: a.asset_type,
    chatAttachmentId: a.chat_attachment_id,
    locationVideoId: a.location_video_id,
    addedBy: a.added_by,
    addedByUsername: a.added_by_username,
    byteSize: Number(a.byte_size ?? 0),
    originalFilename: a.original_filename,
    mimeType: a.mime_type,
    isDeleted: Boolean(a.is_deleted),
    deletedAt: a.deleted_at ? new Date(a.deleted_at).toISOString() : null,
    createdAt: new Date(a.created_at).toISOString(),
    latitude: a.latitude !== null ? Number(a.latitude) : null,
    longitude: a.longitude !== null ? Number(a.longitude) : null,
    recordedAt: a.recorded_at ? new Date(a.recorded_at).toISOString() : null,
    caption: a.caption,
    durationMs: a.duration_ms !== null ? Number(a.duration_ms) : null,
  }));

  return {
    ...mapTripSummaryRow(row),
    stops,
    participants,
    assets,
    pinnedTrailSnapshot: Array.isArray(row.pinned_trail_snapshot)
      ? row.pinned_trail_snapshot
      : null,
  };
}

export async function createTrip(
  pool: pg.Pool,
  creatorUserId: string,
  input: CreateTripInput,
): Promise<TripDetail> {
  const client = await pool.connect();
  let tripId = '';
  try {
    await client.query('BEGIN');
    const status = resolveEffectiveTripStatus({
      startAt: input.startAt,
      endAt: input.endAt,
    });
    const res = await client.query<{ id: string }>(
      `INSERT INTO trips (group_id, created_by, title, description, start_at, end_at, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        input.groupId,
        creatorUserId,
        input.title,
        input.description ?? null,
        input.startAt,
        input.endAt,
        status,
      ],
    );
    tripId = res.rows[0]!.id;

    if (input.stops.length > 0) {
      await insertStopsInTx(client, tripId, input.stops);
    }

    await client.query(
      `INSERT INTO trip_participants (trip_id, user_id, rsvp_status, auto_save_enabled)
       VALUES ($1, $2, 'GOING', $3)
       ON CONFLICT (trip_id, user_id) DO UPDATE
       SET rsvp_status = EXCLUDED.rsvp_status,
           auto_save_enabled = EXCLUDED.auto_save_enabled,
           updated_at = NOW()`,
      [tripId, creatorUserId, input.autoSaveEnabled ?? true],
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  const created = await getTripDetail(pool, tripId, input.groupId, creatorUserId);
  if (!created) throw new Error('Failed to load newly created trip.');
  return created;
}

export async function updateTrip(
  pool: pg.Pool,
  tripId: string,
  groupId: string,
  viewerUserId: string,
  patch: UpdateTripInput,
): Promise<TripDetail | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existingRes = await client.query<{
      id: string;
      start_at: Date | string;
      end_at: Date | string;
      is_archived: boolean;
    }>(
      `SELECT id, start_at, end_at, is_archived
       FROM trips
       WHERE id = $1 AND group_id = $2
       FOR UPDATE`,
      [tripId, groupId],
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      await client.query('ROLLBACK');
      return null;
    }

    const nextStart = patch.startAt ?? new Date(existing.start_at).toISOString();
    const nextEnd = patch.endAt ?? new Date(existing.end_at).toISOString();
    if (Date.parse(nextEnd) < Date.parse(nextStart)) {
      throw new Error('End date must be on or after start date.');
    }
    const nextArchived = patch.isArchived ?? existing.is_archived;
    const nextStatus =
      patch.status ??
      resolveEffectiveTripStatus({
        startAt: nextStart,
        endAt: nextEnd,
        isArchived: nextArchived,
      });

    await client.query(
      `UPDATE trips
       SET title = COALESCE($3, title),
           description = CASE WHEN $4::boolean THEN $5 ELSE description END,
           start_at = $6,
           end_at = $7,
           status = $8,
           is_archived = $9,
           updated_at = NOW()
       WHERE id = $1 AND group_id = $2`,
      [
        tripId,
        groupId,
        patch.title ?? null,
        patch.description !== undefined,
        patch.description ?? null,
        nextStart,
        nextEnd,
        nextStatus,
        nextArchived,
      ],
    );

    if (patch.stops !== undefined) {
      await client.query(`DELETE FROM trip_stops WHERE trip_id = $1`, [tripId]);
      if (patch.stops.length > 0) {
        await insertStopsInTx(client, tripId, patch.stops);
      }
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  return getTripDetail(pool, tripId, groupId, viewerUserId);
}

/**
 * Deletes only the Trip plan, snapshot, and `trip_assets` link rows.
 * Original chat messages and Moments remain intact and resume normal retention.
 */
export async function deleteTrip(
  pool: pg.Pool,
  tripId: string,
  groupId: string,
): Promise<{ deleted: boolean; createdBy?: string }> {
  const res = await pool.query<{ created_by: string }>(
    `DELETE FROM trips WHERE id = $1 AND group_id = $2 RETURNING created_by`,
    [tripId, groupId],
  );
  if (res.rowCount === 0) return { deleted: false };
  return { deleted: true, createdBy: res.rows[0]?.created_by };
}

export async function upsertTripRsvp(
  pool: pg.Pool,
  tripId: string,
  groupId: string,
  userId: string,
  rsvpStatus: TripRsvpStatus,
  autoSaveEnabled?: boolean,
): Promise<TripDetail | null> {
  const tripCheck = await pool.query<{ id: string }>(
    `SELECT id FROM trips WHERE id = $1 AND group_id = $2`,
    [tripId, groupId],
  );
  if (tripCheck.rowCount === 0) return null;

  const autoSave = autoSaveEnabled ?? rsvpStatus !== 'DECLINED';
  await pool.query(
    `INSERT INTO trip_participants (trip_id, user_id, rsvp_status, auto_save_enabled, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (trip_id, user_id) DO UPDATE
     SET rsvp_status = EXCLUDED.rsvp_status,
         auto_save_enabled = CASE WHEN $5::boolean THEN EXCLUDED.auto_save_enabled ELSE trip_participants.auto_save_enabled END,
         updated_at = NOW()`,
    [tripId, userId, rsvpStatus, autoSave, autoSaveEnabled !== undefined],
  );

  return getTripDetail(pool, tripId, groupId, userId);
}

/**
 * Atomically pins a chat attachment or location Moment into a Trip Storage Pool.
 * Rolls back completely and throws `TripQuotaExceededError` if either the per-trip
 * or global unique archive quota would be exceeded.
 */
export async function pinTripAssetWithQuota(
  pool: pg.Pool,
  params: {
    tripId: string;
    groupId: string;
    addedBy: string;
    assetType: 'chat_attachment' | 'location_video';
    chatAttachmentId?: string;
    locationVideoId?: string;
    limits: TripQuotaLimits;
  },
): Promise<{ assetId: string; alreadyPinned: boolean } | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Lock trip row for serialized quota checks
    const tripRes = await client.query<{ id: string }>(
      `SELECT id FROM trips WHERE id = $1 AND group_id = $2 FOR UPDATE`,
      [params.tripId, params.groupId],
    );
    if (tripRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    let byteSize = 0;
    let originalFilename: string | null = null;
    let mimeType: string | null = null;

    if (params.assetType === 'chat_attachment' && params.chatAttachmentId) {
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM trip_assets WHERE trip_id = $1 AND chat_attachment_id = $2`,
        [params.tripId, params.chatAttachmentId],
      );
      if (existing.rows[0]) {
        await client.query('COMMIT');
        return { assetId: existing.rows[0].id, alreadyPinned: true };
      }

      const src = await client.query<{
        byte_size: string | number;
        original_filename: string;
        mime_type: string;
      }>(
        `SELECT byte_size, original_filename, mime_type
         FROM message_attachments
         WHERE id = $1 AND group_id = $2`,
        [params.chatAttachmentId, params.groupId],
      );
      if (!src.rows[0]) {
        await client.query('ROLLBACK');
        throw new Error('Chat attachment not found in this group.');
      }
      byteSize = Number(src.rows[0].byte_size ?? 0);
      originalFilename = src.rows[0].original_filename;
      mimeType = src.rows[0].mime_type;
    } else if (params.assetType === 'location_video' && params.locationVideoId) {
      const existing = await client.query<{ id: string }>(
        `SELECT id FROM trip_assets WHERE trip_id = $1 AND location_video_id = $2`,
        [params.tripId, params.locationVideoId],
      );
      if (existing.rows[0]) {
        await client.query('COMMIT');
        return { assetId: existing.rows[0].id, alreadyPinned: true };
      }

      const src = await client.query<{
        byte_size: string | number;
        location_label: string | null;
        caption: string | null;
        mime_type: string;
      }>(
        `SELECT v.byte_size, v.location_label, v.caption, v.mime_type
         FROM location_video_snippets v
         JOIN location_video_snippet_groups sg ON sg.snippet_id = v.id
         WHERE v.id = $1 AND sg.group_id = $2`,
        [params.locationVideoId, params.groupId],
      );
      if (!src.rows[0]) {
        await client.query('ROLLBACK');
        throw new Error('Moment not found in this group.');
      }
      byteSize = Number(src.rows[0].byte_size ?? 0);
      originalFilename = src.rows[0].caption || src.rows[0].location_label || 'Moment';
      mimeType = src.rows[0].mime_type;
    } else {
      await client.query('ROLLBACK');
      throw new Error('Invalid trip asset reference.');
    }

    const ins = await client.query<{ id: string }>(
      `INSERT INTO trip_assets (
         trip_id, asset_type, chat_attachment_id, location_video_id, added_by,
         byte_size, original_filename, mime_type
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        params.tripId,
        params.assetType,
        params.chatAttachmentId ?? null,
        params.locationVideoId ?? null,
        params.addedBy,
        byteSize,
        originalFilename,
        mimeType,
      ],
    );

    // Atomic all-or-nothing quota validation inside the same transaction
    await assertTripQuotasInTx(client, params.tripId, params.limits);

    await client.query(`UPDATE trips SET updated_at = NOW() WHERE id = $1`, [params.tripId]);
    await client.query('COMMIT');
    return { assetId: ins.rows[0]!.id, alreadyPinned: false };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function unpinTripAsset(
  pool: pg.Pool,
  tripId: string,
  groupId: string,
  assetId: string,
): Promise<boolean> {
  const res = await pool.query(
    `DELETE FROM trip_assets a
     USING trips t
     WHERE a.trip_id = t.id
       AND a.id = $1
       AND t.id = $2
       AND t.group_id = $3`,
    [assetId, tripId, groupId],
  );
  return (res.rowCount ?? 0) > 0;
}

/**
 * Captures an archive snapshot of participating members' trail points during
 * `start_at..end_at`, honoring capture-time privacy (`EXACT`/`FUZZED`, excluding `GHOST`).
 * Rolls back atomically if quota is exceeded.
 */
export async function snapshotTripTrailWithQuota(
  pool: pg.Pool,
  tripId: string,
  groupId: string,
  limits: TripQuotaLimits,
): Promise<{ pointCount: number; snapshotBytes: number } | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tripRes = await client.query<{
      id: string;
      start_at: Date | string;
      end_at: Date | string;
    }>(
      `SELECT id, start_at, end_at
       FROM trips
       WHERE id = $1 AND group_id = $2
       FOR UPDATE`,
      [tripId, groupId],
    );
    const trip = tripRes.rows[0];
    if (!trip) {
      await client.query('ROLLBACK');
      return null;
    }

    const ptsRes = await client.query<{
      user_id: string;
      username: string;
      halo_color: string | null;
      latitude: number;
      longitude: number;
      recorded_at: Date | string;
      privacy: 'EXACT' | 'FUZZED';
      speed: number | null;
    }>(
      `SELECT
         lh.user_id,
         u.username,
         u.halo_color,
         ST_Y(lh.coords::geometry) AS latitude,
         ST_X(lh.coords::geometry) AS longitude,
         lh.recorded_at,
         gm.privacy,
         lh.speed
       FROM location_history lh
       JOIN users u ON u.id = lh.user_id
       JOIN group_memberships gm ON gm.user_id = lh.user_id AND gm.group_id = $1
       LEFT JOIN trip_participants tp ON tp.trip_id = $2 AND tp.user_id = lh.user_id
       WHERE lh.recorded_at >= $3
         AND lh.recorded_at <= $4
         AND gm.privacy IN ('EXACT', 'FUZZED')
         AND (tp.rsvp_status IS NULL OR tp.rsvp_status <> 'DECLINED')
       ORDER BY lh.recorded_at ASC
       LIMIT 10000`,
      [groupId, tripId, trip.start_at, trip.end_at],
    );

    const snapshot: TripTrailPoint[] = [];
    for (const r of ptsRes.rows) {
      const recordedAtIso = new Date(r.recorded_at).toISOString();
      const filtered = applyPrivacyFuzzing(
        Number(r.latitude),
        Number(r.longitude),
        r.privacy,
        r.user_id,
        Date.parse(recordedAtIso),
      );
      if (!filtered.visible) continue;
      snapshot.push({
        userId: r.user_id,
        username: r.username,
        latitude: filtered.latitude,
        longitude: filtered.longitude,
        recordedAt: recordedAtIso,
        privacyMode: r.privacy,
        speedMps: r.speed !== null ? Number(r.speed) : null,
        haloColor: r.halo_color,
      });
    }

    const serialized = JSON.stringify(snapshot);
    const snapshotBytes = Buffer.byteLength(serialized, 'utf8');

    await client.query(
      `UPDATE trips
       SET pinned_trail_snapshot = $3::jsonb,
           pinned_trail_bytes = $4,
           updated_at = NOW()
       WHERE id = $1 AND group_id = $2`,
      [tripId, groupId, serialized, snapshotBytes],
    );

    await assertTripQuotasInTx(client, tripId, limits);
    await client.query('COMMIT');
    return { pointCount: snapshot.length, snapshotBytes };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Marks any `trip_assets` referencing deleted chat attachments as tombstoned
 * placeholders so Trip Archives display "This message has been deleted".
 */
export async function tombstoneTripAssetsForAttachments(
  pool: pg.Pool,
  attachmentIds: readonly string[],
): Promise<number> {
  if (attachmentIds.length === 0) return 0;
  const res = await pool.query(
    `UPDATE trip_assets
     SET is_deleted = TRUE,
         deleted_at = NOW(),
         byte_size = 0,
         chat_attachment_id = NULL
     WHERE chat_attachment_id = ANY($1::uuid[])`,
    [attachmentIds],
  );
  return res.rowCount ?? 0;
}

/**
 * Marks any `trip_assets` referencing a deleted location Moment as tombstoned.
 */
export async function tombstoneTripAssetsForLocationVideo(
  pool: pg.Pool,
  snippetId: string,
): Promise<number> {
  const res = await pool.query(
    `UPDATE trip_assets
     SET is_deleted = TRUE,
         deleted_at = NOW(),
         byte_size = 0,
         location_video_id = NULL
     WHERE location_video_id = $1`,
    [snippetId],
  );
  return res.rowCount ?? 0;
}

/**
 * Auto-links newly created chat attachments or Moments into active Trips where
 * the uploader is RSVP'd ('GOING' / 'MAYBE') with `auto_save_enabled = TRUE`.
 * Quota errors are caught per-trip so normal chat/Moment uploads are never blocked.
 */
export async function autoLinkMediaToActiveTrips(
  pool: pg.Pool,
  params: {
    groupIds: readonly string[];
    uploaderId: string;
    recordedAtIso: string;
    assetType: 'chat_attachment' | 'location_video';
    assetIds: readonly string[];
    limits: TripQuotaLimits;
  },
): Promise<{ linked: number; skippedForQuota: number }> {
  if (params.groupIds.length === 0 || params.assetIds.length === 0) {
    return { linked: 0, skippedForQuota: 0 };
  }

  const tripsRes = await pool.query<{ id: string; group_id: string }>(
    `SELECT t.id, t.group_id
     FROM trips t
     JOIN trip_participants tp ON tp.trip_id = t.id AND tp.user_id = $2
     WHERE t.group_id = ANY($1::uuid[])
       AND t.is_archived = FALSE
       AND t.start_at <= $3::timestamptz
       AND t.end_at >= $3::timestamptz
       AND tp.rsvp_status IN ('GOING', 'MAYBE')
       AND tp.auto_save_enabled = TRUE`,
    [params.groupIds, params.uploaderId, params.recordedAtIso],
  );

  let linked = 0;
  let skippedForQuota = 0;
  for (const trip of tripsRes.rows) {
    for (const assetId of params.assetIds) {
      try {
        const res = await pinTripAssetWithQuota(pool, {
          tripId: trip.id,
          groupId: trip.group_id,
          addedBy: params.uploaderId,
          assetType: params.assetType,
          ...(params.assetType === 'chat_attachment'
            ? { chatAttachmentId: assetId }
            : { locationVideoId: assetId }),
          limits: params.limits,
        });
        if (res && !res.alreadyPinned) linked += 1;
      } catch (err) {
        if (err instanceof TripQuotaExceededError) {
          skippedForQuota += 1;
        }
      }
    }
  }
  return { linked, skippedForQuota };
}

/**
 * Computes Host Admin Trip Storage Pool telemetry using DISTINCT referenced
 * attachment/video IDs so shared blobs are never double-counted.
 */
export async function getTripStorageSummary(
  pool: pg.Pool,
  limits: TripQuotaLimits = { perTripMaxStorageMb: 0, maxTripArchiveStorageMb: 0 },
): Promise<TripStorageSummary> {
  const [countsRes, chatBytesRes, videoBytesRes] = await Promise.all([
    pool.query<{
      trip_count: string;
      asset_count: string;
      deleted_count: string;
      snap_bytes: string;
    }>(
      `SELECT
         (SELECT COUNT(*) FROM trips)::text AS trip_count,
         (SELECT COUNT(*) FROM trip_assets WHERE is_deleted = FALSE)::text AS asset_count,
         (SELECT COUNT(*) FROM trip_assets WHERE is_deleted = TRUE)::text AS deleted_count,
         (SELECT COALESCE(SUM(pinned_trail_bytes), 0) FROM trips)::text AS snap_bytes`,
    ),
    pool.query<{ total: string }>(
      `SELECT COALESCE(SUM(sub.byte_size), 0)::text AS total
       FROM (
         SELECT DISTINCT ON (chat_attachment_id) byte_size
         FROM trip_assets
         WHERE asset_type = 'chat_attachment'
           AND chat_attachment_id IS NOT NULL
           AND is_deleted = FALSE
       ) sub`,
    ),
    pool.query<{ total: string }>(
      `SELECT COALESCE(SUM(sub.byte_size), 0)::text AS total
       FROM (
         SELECT DISTINCT ON (location_video_id) byte_size
         FROM trip_assets
         WHERE asset_type = 'location_video'
           AND location_video_id IS NOT NULL
           AND is_deleted = FALSE
       ) sub`,
    ),
  ]);

  const uniquePinnedBytes =
    Number(chatBytesRes.rows[0]?.total ?? 0) + Number(videoBytesRes.rows[0]?.total ?? 0);
  const pinnedSnapshotBytes = Number(countsRes.rows[0]?.snap_bytes ?? 0);

  return {
    tripCount: Number(countsRes.rows[0]?.trip_count ?? 0),
    assetCount: Number(countsRes.rows[0]?.asset_count ?? 0),
    deletedPlaceholderCount: Number(countsRes.rows[0]?.deleted_count ?? 0),
    uniquePinnedBytes,
    pinnedSnapshotBytes,
    totalArchiveBytes: uniquePinnedBytes + pinnedSnapshotBytes,
    perTripMaxStorageBytes: mbToBytes(limits.perTripMaxStorageMb),
    maxTripArchiveStorageBytes: mbToBytes(limits.maxTripArchiveStorageMb),
  };
}
