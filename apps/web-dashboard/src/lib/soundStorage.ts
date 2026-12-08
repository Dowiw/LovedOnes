'use client';

import {
  DEFAULT_SOUND_PREFERENCES,
  SOUND_CUSTOM_MAX_BYTES,
  SOUND_CUSTOM_MAX_DURATION_SECONDS,
  SOUND_SLOT_IDS,
  SoundPreferences,
  SoundPreferencesSchema,
  SoundSlotId,
  validateCustomSoundUpload,
} from '@loved-ones/shared';

const PREFS_KEY_PREFIX = 'lovedones:sound-prefs:v1:';
const LEGACY_CHAT_ALERTS_KEY = 'lovedones_chat_alerts_v1';
const DB_PREFIX = 'lovedones:sound-uploads:v1:';
const STORE_NAME = 'clips';

export interface StoredCustomSoundClip {
  slot: SoundSlotId;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number;
  arrayBuffer: ArrayBuffer;
  updatedAt: string;
}

export interface CustomSoundSummary {
  slot: SoundSlotId;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number;
  updatedAt: string;
}

function prefsStorageKey(userId: string | null): string {
  return `${PREFS_KEY_PREFIX}${userId ?? 'anon'}`;
}

export function readStoredSoundPreferences(userId: string | null): SoundPreferences {
  if (typeof window === 'undefined') {
    return DEFAULT_SOUND_PREFERENCES;
  }
  try {
    const raw = window.localStorage.getItem(prefsStorageKey(userId));
    if (raw) {
      const parsed = SoundPreferencesSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        return parsed.data;
      }
    }
    const legacyAlerts = window.localStorage.getItem(LEGACY_CHAT_ALERTS_KEY);
    if (legacyAlerts === 'off') {
      return {
        ...DEFAULT_SOUND_PREFERENCES,
        muted: true,
      };
    }
  } catch {
    // Ignore storage read failures
  }
  return DEFAULT_SOUND_PREFERENCES;
}

export function writeStoredSoundPreferences(
  userId: string | null,
  prefs: SoundPreferences,
): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized = SoundPreferencesSchema.parse(prefs);
    window.localStorage.setItem(prefsStorageKey(userId), JSON.stringify(normalized));
    window.localStorage.setItem(
      LEGACY_CHAT_ALERTS_KEY,
      normalized.muted || !normalized.tiers.alerts ? 'off' : 'on',
    );
  } catch {
    // Ignore storage write failures
  }
}

function openClipsDb(userId: string | null): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  const dbName = `${DB_PREFIX}${userId ?? 'anon'}`;
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'slot' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function listCustomSoundClips(
  userId: string | null,
): Promise<Partial<Record<SoundSlotId, StoredCustomSoundClip>>> {
  const db = await openClipsDb(userId);
  if (!db) return {};
  try {
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const result: Partial<Record<SoundSlotId, StoredCustomSoundClip>> = {};
        const items = Array.isArray(req.result) ? req.result : [];
        for (const item of items) {
          if (item && SOUND_SLOT_IDS.includes(item.slot)) {
            result[item.slot as SoundSlotId] = item as StoredCustomSoundClip;
          }
        }
        resolve(result);
      };
      req.onerror = () => resolve({});
    });
  } finally {
    db.close();
  }
}

export async function saveCustomSoundClip(
  userId: string | null,
  clip: StoredCustomSoundClip,
): Promise<void> {
  const validation = validateCustomSoundUpload({
    fileName: clip.fileName,
    mimeType: clip.mimeType,
    sizeBytes: clip.sizeBytes,
    durationSeconds: clip.durationSeconds,
  });
  if (!validation.ok) {
    throw new Error(validation.reason);
  }
  const db = await openClipsDb(userId);
  if (!db) {
    throw new Error('Local IndexedDB storage is unavailable in this browser.');
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(clip);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to store custom sound clip'));
    });
  } finally {
    db.close();
  }
}

export async function deleteCustomSoundClip(
  userId: string | null,
  slot: SoundSlotId,
): Promise<void> {
  const db = await openClipsDb(userId);
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(slot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}

export async function clearAllCustomSoundClips(userId: string | null): Promise<void> {
  const db = await openClipsDb(userId);
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}

export async function decodeAndValidateAudioFile(
  file: File,
  decodeAudio: (data: ArrayBuffer) => Promise<number>,
): Promise<Omit<StoredCustomSoundClip, 'slot' | 'updatedAt'>> {
  const preCheck = validateCustomSoundUpload({
    fileName: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
  });
  if (!preCheck.ok) {
    throw new Error(preCheck.reason);
  }
  if (file.size > SOUND_CUSTOM_MAX_BYTES) {
    throw new Error('Custom sound exceeds the 512 KB limit.');
  }
  const rawBuffer = await file.arrayBuffer();
  // Clone before decodeAudioData because Web Audio detaches passed ArrayBuffers in some browsers
  const bufferCopy = rawBuffer.slice(0);
  const durationSeconds = await decodeAudio(rawBuffer);
  const fullCheck = validateCustomSoundUpload({
    fileName: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    durationSeconds,
  });
  if (!fullCheck.ok) {
    throw new Error(
      fullCheck.reason ||
        `Audio clip must be playable and ${SOUND_CUSTOM_MAX_DURATION_SECONDS}s or shorter.`,
    );
  }
  return {
    fileName: file.name,
    mimeType: file.type || 'audio/mpeg',
    sizeBytes: file.size,
    durationSeconds,
    arrayBuffer: bufferCopy,
  };
}
