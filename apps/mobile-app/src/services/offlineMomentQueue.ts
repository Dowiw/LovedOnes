import type { LocationVideoSnippet } from '@loved-ones/shared';
import {
  type MultipartUploadRequest,
  type MultipartUploadResponse,
  uploadMultipartFile,
} from './multipartUpload';

export type QueuedMomentKind = 'photo' | 'video';
export type QueuedMomentStatus = 'pending' | 'failed';

export interface QueuedMomentInput {
  id?: string;
  sourceUri: string;
  kind: QueuedMomentKind;
  mimeType: string;
  durationMs: number;
  latitude: number;
  longitude: number;
  placeId: string | null;
  locationLabel: string | null;
  caption: string | null;
  groupIds: string[];
  recordedAt: string;
}

export interface QueuedMomentRecord {
  id: string;
  localUri: string;
  kind: QueuedMomentKind;
  mimeType: string;
  durationMs: number;
  latitude: number;
  longitude: number;
  placeId: string | null;
  locationLabel: string | null;
  caption: string | null;
  groupIds: string[];
  recordedAt: string;
  status: QueuedMomentStatus;
  attempts: number;
  lastError: string | null;
  createdAt: string;
}

export interface MomentQueueStorage {
  enqueue(record: QueuedMomentRecord): Promise<void>;
  listAll(): Promise<QueuedMomentRecord[]>;
  getPending(): Promise<QueuedMomentRecord[]>;
  updateStatus(
    id: string,
    patch: { status?: QueuedMomentStatus; attempts?: number; lastError?: string | null },
  ): Promise<void>;
  deleteById(id: string): Promise<void>;
  countPending(): Promise<number>;
}

export function extensionForMomentMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower === 'image/png') return 'png';
  if (lower === 'image/webp') return 'webp';
  if (lower === 'image/gif') return 'gif';
  if (lower === 'image/jpeg' || lower === 'image/jpg') return 'jpg';
  if (lower === 'video/quicktime') return 'mov';
  if (lower === 'video/webm') return 'webm';
  return 'mp4';
}

export function generateQueuedMomentId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `qm-${Date.now()}-${rand}`;
}

export function isTransientMomentUploadError(status?: number | null): boolean {
  if (status == null || status === 0) return true;
  if (status === 401 || status === 408 || status === 429) return true;
  return status >= 500;
}

export function createInMemoryMomentQueueStorage(): MomentQueueStorage {
  let rows: QueuedMomentRecord[] = [];
  return {
    async enqueue(record) {
      rows.push({ ...record, groupIds: [...record.groupIds] });
    },
    async listAll() {
      return rows.map((r) => ({ ...r, groupIds: [...r.groupIds] }));
    },
    async getPending() {
      return rows
        .filter((r) => r.status === 'pending')
        .map((r) => ({ ...r, groupIds: [...r.groupIds] }));
    },
    async updateStatus(id, patch) {
      rows = rows.map((r) =>
        r.id === id
          ? {
              ...r,
              status: patch.status ?? r.status,
              attempts: patch.attempts ?? r.attempts,
              lastError: patch.lastError !== undefined ? patch.lastError : r.lastError,
            }
          : r,
      );
    },
    async deleteById(id) {
      rows = rows.filter((r) => r.id !== id);
    },
    async countPending() {
      return rows.filter((r) => r.status === 'pending').length;
    },
  };
}

let sqliteMomentStoragePromise: Promise<MomentQueueStorage> | null = null;

interface RawSqliteMomentRow {
  id: string;
  local_uri: string;
  kind: string;
  mime_type: string;
  duration_ms: number;
  latitude: number;
  longitude: number;
  place_id: string | null;
  location_label: string | null;
  caption: string | null;
  group_ids_json: string;
  recorded_at: string;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
}

function mapSqliteRow(row: RawSqliteMomentRow): QueuedMomentRecord {
  let groupIds: string[] = [];
  try {
    const parsed = JSON.parse(row.group_ids_json) as unknown;
    if (Array.isArray(parsed)) {
      groupIds = parsed.filter((v): v is string => typeof v === 'string');
    }
  } catch {
    groupIds = [];
  }
  return {
    id: row.id,
    localUri: row.local_uri,
    kind: row.kind === 'photo' ? 'photo' : 'video',
    mimeType: row.mime_type,
    durationMs: row.duration_ms,
    latitude: row.latitude,
    longitude: row.longitude,
    placeId: row.place_id,
    locationLabel: row.location_label,
    caption: row.caption,
    groupIds,
    recordedAt: row.recorded_at,
    status: row.status === 'failed' ? 'failed' : 'pending',
    attempts: row.attempts,
    lastError: row.last_error,
    createdAt: row.created_at,
  };
}

export async function getSqliteMomentQueueStorage(): Promise<MomentQueueStorage> {
  if (!sqliteMomentStoragePromise) {
    sqliteMomentStoragePromise = (async () => {
      const SQLite = await import('expo-sqlite');
      const db = await SQLite.openDatabaseAsync('lovedones_queue.db');
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS queued_moments (
          id TEXT PRIMARY KEY NOT NULL,
          local_uri TEXT NOT NULL,
          kind TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          duration_ms INTEGER NOT NULL DEFAULT 0,
          latitude REAL NOT NULL,
          longitude REAL NOT NULL,
          place_id TEXT,
          location_label TEXT,
          caption TEXT,
          group_ids_json TEXT NOT NULL,
          recorded_at TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          attempts INTEGER NOT NULL DEFAULT 0,
          last_error TEXT,
          created_at TEXT NOT NULL
        );
      `);

      return {
        async enqueue(record) {
          await db.runAsync(
            `INSERT INTO queued_moments (
              id, local_uri, kind, mime_type, duration_ms, latitude, longitude,
              place_id, location_label, caption, group_ids_json, recorded_at,
              status, attempts, last_error, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            record.id,
            record.localUri,
            record.kind,
            record.mimeType,
            record.durationMs,
            record.latitude,
            record.longitude,
            record.placeId,
            record.locationLabel,
            record.caption,
            JSON.stringify(record.groupIds),
            record.recordedAt,
            record.status,
            record.attempts,
            record.lastError,
            record.createdAt,
          );
        },
        async listAll() {
          const rows = await db.getAllAsync<RawSqliteMomentRow>(
            'SELECT * FROM queued_moments ORDER BY created_at ASC',
          );
          return rows.map(mapSqliteRow);
        },
        async getPending() {
          const rows = await db.getAllAsync<RawSqliteMomentRow>(
            "SELECT * FROM queued_moments WHERE status = 'pending' ORDER BY created_at ASC",
          );
          return rows.map(mapSqliteRow);
        },
        async updateStatus(id, patch) {
          const sets: string[] = [];
          const params: Array<string | number | null> = [];
          if (patch.status !== undefined) {
            sets.push('status = ?');
            params.push(patch.status);
          }
          if (patch.attempts !== undefined) {
            sets.push('attempts = ?');
            params.push(patch.attempts);
          }
          if (patch.lastError !== undefined) {
            sets.push('last_error = ?');
            params.push(patch.lastError);
          }
          if (sets.length === 0) return;
          params.push(id);
          await db.runAsync(`UPDATE queued_moments SET ${sets.join(', ')} WHERE id = ?`, ...params);
        },
        async deleteById(id) {
          await db.runAsync('DELETE FROM queued_moments WHERE id = ?', id);
        },
        async countPending() {
          const row = await db.getFirstAsync<{ cnt: number }>(
            "SELECT COUNT(*) AS cnt FROM queued_moments WHERE status = 'pending'",
          );
          return row?.cnt ?? 0;
        },
      };
    })();
  }
  return sqliteMomentStoragePromise;
}

/**
 * Copies a captured/picked Moment file out of ephemeral cache storage into app
 * documents storage (`queued_moments/<id>.<ext>`) so Android/iOS cannot evict it
 * before the device comes back online.
 */
export async function persistMomentMediaToDocuments(
  sourceUri: string,
  id: string,
  mimeType: string,
): Promise<string> {
  const { Directory, File, Paths } = await import('expo-file-system');
  const queueDir = new Directory(Paths.document, 'queued_moments');
  if (!queueDir.exists) {
    queueDir.create({ intermediates: true, idempotent: true });
  }
  const ext = extensionForMomentMime(mimeType);
  const src = new File(sourceUri);
  const dest = new File(queueDir, `${id}.${ext}`);
  if (dest.exists) {
    dest.delete();
  }
  src.copy(dest);
  return dest.uri;
}

export async function deletePersistedMomentFile(localUri: string): Promise<void> {
  try {
    const { File } = await import('expo-file-system');
    const file = new File(localUri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Best-effort cleanup
  }
}

export async function enqueueOfflineMoment(
  input: QueuedMomentInput,
  deps?: {
    storage?: MomentQueueStorage;
    persistFileFn?: (sourceUri: string, id: string, mimeType: string) => Promise<string>;
  },
): Promise<{ record: QueuedMomentRecord; pendingCount: number }> {
  const storage = deps?.storage ?? (await getSqliteMomentQueueStorage());
  const persistFile = deps?.persistFileFn ?? persistMomentMediaToDocuments;
  const id = input.id ?? generateQueuedMomentId();
  const localUri = await persistFile(input.sourceUri, id, input.mimeType);
  const record: QueuedMomentRecord = {
    id,
    localUri,
    kind: input.kind,
    mimeType: input.mimeType,
    durationMs: input.kind === 'photo' ? 0 : Math.max(1, Math.round(input.durationMs)),
    latitude: input.latitude,
    longitude: input.longitude,
    placeId: input.placeId,
    locationLabel: input.locationLabel,
    caption: input.caption,
    groupIds: [...input.groupIds],
    recordedAt: input.recordedAt,
    status: 'pending',
    attempts: 0,
    lastError: null,
    createdAt: new Date().toISOString(),
  };
  await storage.enqueue(record);
  const pendingCount = await storage.countPending();
  return { record, pendingCount };
}

export async function getPendingMomentCount(storage?: MomentQueueStorage): Promise<number> {
  const s = storage ?? (await getSqliteMomentQueueStorage());
  return s.countPending();
}

export async function listQueuedMoments(
  storage?: MomentQueueStorage,
): Promise<QueuedMomentRecord[]> {
  const s = storage ?? (await getSqliteMomentQueueStorage());
  return s.listAll();
}

export async function removeQueuedMoment(
  id: string,
  deps?: {
    storage?: MomentQueueStorage;
    deleteFileFn?: (localUri: string) => Promise<void>;
  },
): Promise<number> {
  const s = deps?.storage ?? (await getSqliteMomentQueueStorage());
  const del = deps?.deleteFileFn ?? deletePersistedMomentFile;
  const all = await s.listAll();
  const match = all.find((r) => r.id === id);
  await s.deleteById(id);
  if (match) {
    await del(match.localUri);
  }
  return s.countPending();
}

export interface FlushOfflineMomentsResult {
  uploaded: number;
  failed: number;
  remaining: number;
  uploadedSnippets: LocationVideoSnippet[];
}

let inFlightFlush: Promise<FlushOfflineMomentsResult> | null = null;

export async function flushOfflineMoments(options: {
  serverUrl: string;
  accessToken: string;
  storage?: MomentQueueStorage;
  uploadFn?: (
    req: MultipartUploadRequest,
  ) => Promise<MultipartUploadResponse<{ snippet?: LocationVideoSnippet; error?: string }>>;
  deleteFileFn?: (localUri: string) => Promise<void>;
  onUploaded?: (snippet: LocationVideoSnippet) => void;
}): Promise<FlushOfflineMomentsResult> {
  const cleanUrl = options.serverUrl.replace(/\/$/, '');
  if (!cleanUrl || !options.accessToken) {
    const s = options.storage ?? (await getSqliteMomentQueueStorage());
    return {
      uploaded: 0,
      failed: 0,
      remaining: await s.countPending(),
      uploadedSnippets: [],
    };
  }

  // Deduplicate concurrent flushes against default SQLite storage
  if (!options.storage && inFlightFlush) {
    return inFlightFlush;
  }

  const run = async (): Promise<FlushOfflineMomentsResult> => {
    const storage = options.storage ?? (await getSqliteMomentQueueStorage());
    const upload =
      options.uploadFn ??
      uploadMultipartFile<{ snippet?: LocationVideoSnippet; error?: string }>;
    const deleteFile = options.deleteFileFn ?? deletePersistedMomentFile;

    const pending = await storage.getPending();
    let uploaded = 0;
    let failed = 0;
    const uploadedSnippets: LocationVideoSnippet[] = [];

    for (const item of pending) {
      const parameters: Record<string, string> = {
        latitude: String(item.latitude),
        longitude: String(item.longitude),
        durationMs: String(item.kind === 'photo' ? 0 : item.durationMs),
        groupIds: JSON.stringify(item.groupIds),
        recordedAt: item.recordedAt,
      };
      if (item.placeId) parameters.placeId = item.placeId;
      if (item.locationLabel) parameters.locationLabel = item.locationLabel;
      if (item.caption) parameters.caption = item.caption;

      try {
        const res = await upload({
          url: `${cleanUrl}/api/realtime/location-videos`,
          accessToken: options.accessToken,
          fileUri: item.localUri,
          fieldName: 'video',
          mimeType: item.mimeType,
          parameters,
        });

        if (res.ok && res.body?.snippet) {
          await storage.deleteById(item.id);
          await deleteFile(item.localUri);
          uploaded += 1;
          uploadedSnippets.push(res.body.snippet);
          options.onUploaded?.(res.body.snippet);
          continue;
        }

        const errMsg = res.body?.error || `Upload failed (HTTP ${res.status})`;
        if (isTransientMomentUploadError(res.status)) {
          await storage.updateStatus(item.id, {
            attempts: item.attempts + 1,
            lastError: errMsg,
          });
          // Stop flushing further items when server/network is unreachable or auth expired
          break;
        }

        // Permanent 4xx error — mark failed so it does not retry forever
        await storage.updateStatus(item.id, {
          status: 'failed',
          attempts: item.attempts + 1,
          lastError: errMsg,
        });
        failed += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Network error';
        await storage.updateStatus(item.id, {
          attempts: item.attempts + 1,
          lastError: msg,
        });
        // Assume offline — stop retrying remaining items until next reconnect
        break;
      }
    }

    const remaining = await storage.countPending();
    return { uploaded, failed, remaining, uploadedSnippets };
  };

  if (options.storage) {
    return run();
  }

  inFlightFlush = run().finally(() => {
    inFlightFlush = null;
  });
  return inFlightFlush;
}
