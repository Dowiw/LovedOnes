import {
  resolveCachedVideoShareGroups,
  type CachedVideoShareGroupsPreference,
} from '@loved-ones/shared';
import * as SecureStore from 'expo-secure-store';
import type { SecureKeyValueStore } from './secureConfig';

const VIDEO_SHARE_GROUPS_KEY = 'lovedones.videoShareGroups.v1';

const defaultStore: SecureKeyValueStore = {
  getItemAsync: (k) => SecureStore.getItemAsync(k),
  setItemAsync: (k, v) => SecureStore.setItemAsync(k, v),
  deleteItemAsync: (k) => SecureStore.deleteItemAsync(k),
};

/**
 * Loads the user's cached video-sharing group choice from SecureStore and resolves
 * it against current non-spectator memberships via `resolveCachedVideoShareGroups`.
 */
export async function loadCachedVideoShareGroups(
  availableGroupIds: readonly string[],
  fallbackGroupId?: string | null,
  store: SecureKeyValueStore = defaultStore,
): Promise<CachedVideoShareGroupsPreference> {
  let cached: CachedVideoShareGroupsPreference | null = null;
  try {
    const raw = await store.getItemAsync(VIDEO_SHARE_GROUPS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CachedVideoShareGroupsPreference>;
      if (
        (parsed.mode === 'all' || parsed.mode === 'custom') &&
        Array.isArray(parsed.groupIds)
      ) {
        cached = {
          mode: parsed.mode,
          groupIds: parsed.groupIds.filter((id): id is string => typeof id === 'string'),
        };
      }
    }
  } catch {
    cached = null;
  }
  return resolveCachedVideoShareGroups(cached, availableGroupIds, fallbackGroupId);
}

export async function saveCachedVideoShareGroups(
  pref: CachedVideoShareGroupsPreference,
  store: SecureKeyValueStore = defaultStore,
): Promise<void> {
  try {
    await store.setItemAsync(VIDEO_SHARE_GROUPS_KEY, JSON.stringify(pref));
  } catch {
    // Ignore secure store persistence errors
  }
}

export async function clearCachedVideoShareGroups(
  store: SecureKeyValueStore = defaultStore,
): Promise<void> {
  await store.deleteItemAsync(VIDEO_SHARE_GROUPS_KEY).catch(() => {});
}

export { resolveCachedVideoShareGroups };
