import type { LocationVideoSnippet } from '@loved-ones/shared';
import { apiUploadLocationVideoSnippet } from './api';

export type WebQueuedMomentKind = 'photo' | 'video';
export type WebQueuedMomentStatus = 'pending' | 'failed';

export interface WebQueuedMomentRecord {
  id: string;
  blob: Blob;
  filename: string;
  mimeType: string;
  kind: WebQueuedMomentKind;
  durationMs: number;
  latitude: number;
  longitude: number;
  placeId: string | null;
  locationLabel: string | null;
  caption: string | null;
  groupIds: string[];
  recordedAt: string;
  status: WebQueuedMomentStatus;
  attempts: number;
  lastError: string | null;
  createdAt: string;
}

export interface WebMomentQueueStorage {
  enqueue(record: WebQueuedMomentRecord): Promise<void>;
  listAll(): Promise<WebQueuedMomentRecord[]>;
  getPending(): Promise<WebQueuedMomentRecord[]>;
  updateStatus(
    id: string,
    patch: { status?: WebQueuedMomentStatus; attempts?: number; lastError?: string | null },
  ): Promise<void>;
  deleteById(id: string): Promise<void>;
  countPending(): Promise<number>;
}

const DB_NAME = 'lovedones_offline_moments';
const STORE_NAME = 'moments';
const DB_VERSION = 1;

export function generateWebQueuedMomentId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `wqm-${Date.now()}-${rand}`;
}

export function isTransientWebMomentError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (err && typeof err === 'object' && 'status' in err) {
    const status = Number((err as { status?: unknown }).status);
    if (Number.isFinite(status)) {
      if (status === 0 || status === 401 || status === 408 || status === 429) return true;
      if (status >= 500) return true;
      if (status >= 400 && status < 500) return false;
    }
  }
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (/failed to fetch|networkerror|network request failed|load failed|offline|timeout/i.test(msg)) {
    return true;
  }
  const httpMatch = /\bHTTP\s+(\d{3})\b/i.exec(msg);
  if (httpMatch) {
    const status = Number(httpMatch[1]);
    return status === 401 || status === 408 || status === 429 || status >= 500;
  }
  // Treat plain TypeError / unknown transport rejections as transient so media is never lost.
  return err instanceof TypeError;
}

export function createInMemoryWebMomentQueueStorage(): WebMomentQueueStorage {
  let rows: WebQueuedMomentRecord[] = [];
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

function openMomentsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable in this browser'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open offline moments database'));
  });
}

function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openMomentsDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, mode);
        const store = tx.objectStore(STORE_NAME);
        const req = run(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
      }),
  );
}

let idbStorageSingleton: WebMomentQueueStorage | null = null;

export function getIndexedDbMomentQueueStorage(): WebMomentQueueStorage {
  if (!idbStorageSingleton) {
    idbStorageSingleton = {
      async enqueue(record) {
        await withStore('readwrite', (store) => store.put(record));
      },
      async listAll() {
        const all = await withStore<WebQueuedMomentRecord[]>('readonly', (store) => store.getAll());
        return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      },
      async getPending() {
        const all = await withStore<WebQueuedMomentRecord[]>('readonly', (store) => store.getAll());
        return all
          .filter((r) => r.status === 'pending')
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      },
      async updateStatus(id, patch) {
        const existing = await withStore<WebQueuedMomentRecord | undefined>('readonly', (store) =>
          store.get(id),
        );
        if (!existing) return;
        const updated: WebQueuedMomentRecord = {
          ...existing,
          status: patch.status ?? existing.status,
          attempts: patch.attempts ?? existing.attempts,
          lastError: patch.lastError !== undefined ? patch.lastError : existing.lastError,
        };
        await withStore('readwrite', (store) => store.put(updated));
      },
      async deleteById(id) {
        await withStore('readwrite', (store) => store.delete(id));
      },
      async countPending() {
        const all = await withStore<WebQueuedMomentRecord[]>('readonly', (store) => store.getAll());
        return all.filter((r) => r.status === 'pending').length;
      },
    };
  }
  return idbStorageSingleton;
}

export async function enqueueWebOfflineMoment(
  input: Omit<WebQueuedMomentRecord, 'id' | 'status' | 'attempts' | 'lastError' | 'createdAt'> & {
    id?: string;
  },
  storage?: WebMomentQueueStorage,
): Promise<{ record: WebQueuedMomentRecord; pendingCount: number }> {
  const s = storage ?? getIndexedDbMomentQueueStorage();
  const record: WebQueuedMomentRecord = {
    ...input,
    id: input.id ?? generateWebQueuedMomentId(),
    durationMs: input.kind === 'photo' ? 0 : Math.max(1, Math.round(input.durationMs)),
    groupIds: [...input.groupIds],
    status: 'pending',
    attempts: 0,
    lastError: null,
    createdAt: new Date().toISOString(),
  };
  await s.enqueue(record);
  return { record, pendingCount: await s.countPending() };
}

export async function getWebPendingMomentCount(storage?: WebMomentQueueStorage): Promise<number> {
  try {
    const s = storage ?? getIndexedDbMomentQueueStorage();
    return await s.countPending();
  } catch {
    return 0;
  }
}

export interface WebFlushResult {
  uploaded: number;
  failed: number;
  remaining: number;
  uploadedSnippets: LocationVideoSnippet[];
}

let inFlightWebFlush: Promise<WebFlushResult> | null = null;

export async function flushWebOfflineMoments(options: {
  accessToken: string;
  storage?: WebMomentQueueStorage;
  uploadFn?: (
    accessToken: string,
    input: {
      file: Blob;
      filename: string;
      latitude: number;
      longitude: number;
      placeId: string | null;
      locationLabel: string | null;
      caption: string | null;
      durationMs: number;
      recordedAt: string;
      groupIds: string[];
    },
  ) => Promise<LocationVideoSnippet>;
  onUploaded?: (snippet: LocationVideoSnippet) => void;
}): Promise<WebFlushResult> {
  if (!options.accessToken) {
    return {
      uploaded: 0,
      failed: 0,
      remaining: await getWebPendingMomentCount(options.storage),
      uploadedSnippets: [],
    };
  }
  if (!options.storage && inFlightWebFlush) {
    return inFlightWebFlush;
  }

  const run = async (): Promise<WebFlushResult> => {
    let storage: WebMomentQueueStorage;
    try {
      storage = options.storage ?? getIndexedDbMomentQueueStorage();
    } catch {
      return { uploaded: 0, failed: 0, remaining: 0, uploadedSnippets: [] };
    }
    const upload = options.uploadFn ?? apiUploadLocationVideoSnippet;

    let pending: WebQueuedMomentRecord[];
    try {
      pending = await storage.getPending();
    } catch {
      return { uploaded: 0, failed: 0, remaining: 0, uploadedSnippets: [] };
    }

    let uploaded = 0;
    let failed = 0;
    const uploadedSnippets: LocationVideoSnippet[] = [];

    for (const item of pending) {
      try {
        const snippet = await upload(options.accessToken, {
          file: item.blob,
          filename: item.filename,
          latitude: item.latitude,
          longitude: item.longitude,
          placeId: item.placeId,
          locationLabel: item.locationLabel,
          caption: item.caption,
          durationMs: item.kind === 'photo' ? 0 : item.durationMs,
          recordedAt: item.recordedAt,
          groupIds: item.groupIds,
        });
        await storage.deleteById(item.id);
        uploaded += 1;
        uploadedSnippets.push(snippet);
        options.onUploaded?.(snippet);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Upload failed';
        if (isTransientWebMomentError(err)) {
          await storage.updateStatus(item.id, {
            attempts: item.attempts + 1,
            lastError: msg,
          });
          break;
        }
        await storage.updateStatus(item.id, {
          status: 'failed',
          attempts: item.attempts + 1,
          lastError: msg,
        });
        failed += 1;
      }
    }

    const remaining = await storage.countPending().catch(() => 0);
    return { uploaded, failed, remaining, uploadedSnippets };
  };

  if (options.storage) {
    return run();
  }
  inFlightWebFlush = run().finally(() => {
    inFlightWebFlush = null;
  });
  return inFlightWebFlush;
}
