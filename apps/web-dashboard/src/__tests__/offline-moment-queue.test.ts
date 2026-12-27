import { describe, expect, it, vi } from 'vitest';
import type { LocationVideoSnippet } from '@loved-ones/shared';
import {
  createInMemoryWebMomentQueueStorage,
  enqueueWebOfflineMoment,
  flushWebOfflineMoments,
  isTransientWebMomentError,
} from '../lib/offlineMomentQueue';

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
    caption: 'Test',
    mimeType: 'image/jpeg',
    byteSize: 20,
    durationMs: 0,
    recordedAt: '2026-12-20T18:00:00.000Z',
    createdAt: '2026-12-20T18:00:01.000Z',
    groupIds: ['g1'],
  };
}

describe('web offlineMomentQueue', () => {
  it('classifies transient vs permanent upload errors', () => {
    expect(isTransientWebMomentError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isTransientWebMomentError(new Error('Request failed (HTTP 503)'))).toBe(true);
    expect(isTransientWebMomentError(new Error('Request failed (HTTP 401)'))).toBe(true);
    expect(isTransientWebMomentError(new Error('Request failed (HTTP 400)'))).toBe(false);
    expect(isTransientWebMomentError(new Error('Request failed (HTTP 413)'))).toBe(false);
  });

  it('queues a photo moment and flushes when back online', async () => {
    const storage = createInMemoryWebMomentQueueStorage();
    const onUploaded = vi.fn();

    const { pendingCount, record } = await enqueueWebOfflineMoment(
      {
        id: 'wqm-1',
        blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
        filename: 'moment.jpg',
        mimeType: 'image/jpeg',
        kind: 'photo',
        durationMs: 1200,
        latitude: 52.52,
        longitude: 13.405,
        placeId: null,
        locationLabel: 'Park',
        caption: 'Sunny',
        groupIds: ['g1'],
        recordedAt: '2026-12-20T18:00:00.000Z',
      },
      storage,
    );

    expect(pendingCount).toBe(1);
    expect(record.durationMs).toBe(0);

    const res = await flushWebOfflineMoments({
      accessToken: 'tok',
      storage,
      onUploaded,
      uploadFn: async (_tok, input) => {
        expect(input.durationMs).toBe(0);
        expect(input.filename).toBe('moment.jpg');
        return fakeSnippet('snip-1');
      },
    });

    expect(res.uploaded).toBe(1);
    expect(res.remaining).toBe(0);
    expect(onUploaded).toHaveBeenCalledTimes(1);
  });

  it('keeps moments queued on transient error and marks permanent 4xx errors failed', async () => {
    const storage = createInMemoryWebMomentQueueStorage();
    await enqueueWebOfflineMoment(
      {
        id: 'wqm-net',
        blob: new Blob(['a'], { type: 'video/mp4' }),
        filename: 'a.mp4',
        mimeType: 'video/mp4',
        kind: 'video',
        durationMs: 3000,
        latitude: 52.5,
        longitude: 13.4,
        placeId: null,
        locationLabel: null,
        caption: null,
        groupIds: ['g1'],
        recordedAt: '2026-12-20T18:00:00.000Z',
      },
      storage,
    );

    const netRes = await flushWebOfflineMoments({
      accessToken: 'tok',
      storage,
      uploadFn: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    expect(netRes.remaining).toBe(1);
    expect((await storage.listAll())[0].attempts).toBe(1);

    const badRes = await flushWebOfflineMoments({
      accessToken: 'tok',
      storage,
      uploadFn: async () => {
        throw new Error('Request failed (HTTP 413)');
      },
    });
    expect(badRes.failed).toBe(1);
    expect(badRes.remaining).toBe(0);
    expect((await storage.listAll())[0].status).toBe('failed');
  });
});
