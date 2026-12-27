import { describe, expect, it, vi } from 'vitest';
import type { LocationVideoSnippet } from '@loved-ones/shared';
import {
  createInMemoryMomentQueueStorage,
  enqueueOfflineMoment,
  extensionForMomentMime,
  flushOfflineMoments,
  isTransientMomentUploadError,
  removeQueuedMoment,
} from '../services/offlineMomentQueue';

function fakeSnippet(id: string): LocationVideoSnippet {
  return {
    id,
    userId: '00000000-0000-4000-8000-000000000001',
    username: 'alice',
    avatarUrl: null,
    latitude: 52.52,
    longitude: 13.405,
    isFuzzed: false,
    placeId: null,
    placeName: null,
    locationLabel: 'Berlin',
    caption: 'Hello',
    mimeType: 'image/jpeg',
    byteSize: 1234,
    durationMs: 0,
    recordedAt: '2026-12-20T18:00:00.000Z',
    createdAt: '2026-12-20T18:00:01.000Z',
    groupIds: ['00000000-0000-4000-8000-000000000010'],
  };
}

describe('offlineMomentQueue', () => {
  it('maps mime types to extensions and classifies transient errors accurately', () => {
    expect(extensionForMomentMime('image/jpeg')).toBe('jpg');
    expect(extensionForMomentMime('image/png')).toBe('png');
    expect(extensionForMomentMime('video/quicktime')).toBe('mov');
    expect(extensionForMomentMime('video/mp4')).toBe('mp4');

    expect(isTransientMomentUploadError(undefined)).toBe(true);
    expect(isTransientMomentUploadError(0)).toBe(true);
    expect(isTransientMomentUploadError(401)).toBe(true);
    expect(isTransientMomentUploadError(503)).toBe(true);
    expect(isTransientMomentUploadError(400)).toBe(false);
    expect(isTransientMomentUploadError(413)).toBe(false);
  });

  it('persists a photo moment offline and flushes it once online, cleaning up the local file', async () => {
    const storage = createInMemoryMomentQueueStorage();
    const persisted = vi.fn(async (_src: string, id: string) => `file:///docs/queued_moments/${id}.jpg`);
    const deleted = vi.fn(async () => {});
    const onUploaded = vi.fn();

    const { record, pendingCount } = await enqueueOfflineMoment(
      {
        id: 'qm-1',
        sourceUri: 'file:///cache/snap.jpg',
        kind: 'photo',
        mimeType: 'image/jpeg',
        durationMs: 500, // should normalize to 0 for photo
        latitude: 52.52,
        longitude: 13.405,
        placeId: null,
        locationLabel: 'Cafe',
        caption: 'Morning',
        groupIds: ['g1'],
        recordedAt: '2026-12-20T18:00:00.000Z',
      },
      { storage, persistFileFn: persisted },
    );

    expect(pendingCount).toBe(1);
    expect(record.durationMs).toBe(0);
    expect(persisted).toHaveBeenCalledWith('file:///cache/snap.jpg', 'qm-1', 'image/jpeg');

    const res = await flushOfflineMoments({
      serverUrl: 'https://example.test/',
      accessToken: 'tok',
      storage,
      deleteFileFn: deleted,
      onUploaded,
      uploadFn: async (req) => {
        expect(req.url).toBe('https://example.test/api/realtime/location-videos');
        expect(req.fileUri).toBe('file:///docs/queued_moments/qm-1.jpg');
        expect(req.parameters?.durationMs).toBe('0');
        return { ok: true, status: 201, body: { snippet: fakeSnippet('snip-1') } };
      },
    });

    expect(res.uploaded).toBe(1);
    expect(res.remaining).toBe(0);
    expect(onUploaded).toHaveBeenCalledTimes(1);
    expect(deleted).toHaveBeenCalledWith('file:///docs/queued_moments/qm-1.jpg');
  });

  it('keeps items queued on network error and stops flushing further items', async () => {
    const storage = createInMemoryMomentQueueStorage();
    const deleted = vi.fn(async () => {});
    const persistFileFn = async (_src: string, id: string) => `file:///docs/${id}.mp4`;

    await enqueueOfflineMoment(
      {
        id: 'qm-a',
        sourceUri: 'file:///cache/a.mp4',
        kind: 'video',
        mimeType: 'video/mp4',
        durationMs: 4000,
        latitude: 52.5,
        longitude: 13.4,
        placeId: null,
        locationLabel: null,
        caption: null,
        groupIds: ['g1'],
        recordedAt: '2026-12-20T18:00:00.000Z',
      },
      { storage, persistFileFn },
    );
    await enqueueOfflineMoment(
      {
        id: 'qm-b',
        sourceUri: 'file:///cache/b.mp4',
        kind: 'video',
        mimeType: 'video/mp4',
        durationMs: 3000,
        latitude: 52.5,
        longitude: 13.4,
        placeId: null,
        locationLabel: null,
        caption: null,
        groupIds: ['g1'],
        recordedAt: '2026-12-20T18:01:00.000Z',
      },
      { storage, persistFileFn },
    );

    const uploadFn = vi.fn(async () => {
      throw new Error('Network request failed');
    });

    const res = await flushOfflineMoments({
      serverUrl: 'https://example.test',
      accessToken: 'tok',
      storage,
      uploadFn,
      deleteFileFn: deleted,
    });

    expect(uploadFn).toHaveBeenCalledTimes(1);
    expect(res.uploaded).toBe(0);
    expect(res.remaining).toBe(2);
    expect(deleted).not.toHaveBeenCalled();

    const rows = await storage.listAll();
    expect(rows[0].attempts).toBe(1);
    expect(rows[0].lastError).toMatch(/Network/);
  });

  it('marks permanent 4xx rejections failed and allows manual removal with file cleanup', async () => {
    const storage = createInMemoryMomentQueueStorage();
    const deleted = vi.fn(async () => {});
    await enqueueOfflineMoment(
      {
        id: 'qm-bad',
        sourceUri: 'file:///cache/bad.jpg',
        kind: 'photo',
        mimeType: 'image/jpeg',
        durationMs: 0,
        latitude: 52.5,
        longitude: 13.4,
        placeId: null,
        locationLabel: null,
        caption: null,
        groupIds: ['g1'],
        recordedAt: '2026-12-20T18:00:00.000Z',
      },
      { storage, persistFileFn: async () => 'file:///docs/bad.jpg' },
    );

    const res = await flushOfflineMoments({
      serverUrl: 'https://example.test',
      accessToken: 'tok',
      storage,
      deleteFileFn: deleted,
      uploadFn: async () => ({ ok: false, status: 413, body: { error: 'File too large' } }),
    });

    expect(res.failed).toBe(1);
    expect(res.remaining).toBe(0);
    expect(deleted).not.toHaveBeenCalled();

    const rows = await storage.listAll();
    expect(rows[0].status).toBe('failed');
    expect(rows[0].lastError).toBe('File too large');

    await removeQueuedMoment('qm-bad', { storage, deleteFileFn: deleted });
    expect(deleted).toHaveBeenCalledWith('file:///docs/bad.jpg');
    expect(await storage.listAll()).toHaveLength(0);
  });
});
