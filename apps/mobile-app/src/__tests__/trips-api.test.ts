import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  TRIP_DELETED_PLACEHOLDER_TEXT,
  TRIP_QUOTA_EXCEEDED_MESSAGE,
  type TripDetail,
} from '@loved-ones/shared';
import {
  formatMobileTripBytes,
  mobileCreateTrip,
  mobileDeleteTrip,
  mobileListGroupAttachments,
  mobileListTrips,
  mobilePinTripAsset,
  mobileSnapshotTripTrail,
  mobileUnpinTripAsset,
  mobileUpsertTripRsvp,
  tripSnapshotToLocationBroadcasts,
  type MobileAuthedFetch,
} from '../services/tripsApi';

const GROUP_ID = '11111111-1111-4111-8111-111111111111';
const TRIP_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '33333333-3333-4333-8333-333333333333';
const ATT_ID = '44444444-4444-4444-8444-444444444444';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeSampleTrip(overrides: Partial<TripDetail> = {}): TripDetail {
  return {
    id: TRIP_ID,
    groupId: GROUP_ID,
    createdBy: USER_ID,
    title: 'Weekend in Lisbon',
    description: 'Pastel de nata run',
    startAt: '2026-07-10T10:00:00.000Z',
    endAt: '2026-07-12T18:00:00.000Z',
    status: 'PLANNED',
    isArchived: false,
    stopCount: 1,
    participantCount: 2,
    assetCount: 1,
    pinnedAssetBytes: 1024,
    pinnedTrailBytes: 256,
    hasTrailSnapshot: true,
    myRsvpStatus: 'GOING',
    myAutoSaveEnabled: true,
    createdAt: '2026-07-01T10:00:00.000Z',
    updatedAt: '2026-07-01T10:00:00.000Z',
    stops: [],
    participants: [],
    assets: [],
    pinnedTrailSnapshot: [
      {
        userId: USER_ID,
        username: 'alice',
        latitude: 38.7117,
        longitude: -9.1303,
        recordedAt: '2026-07-10T12:00:00.000Z',
        privacyMode: 'EXACT',
        speedMps: 1.2,
        haloColor: '#10b981',
      },
      {
        userId: '55555555-5555-4555-8555-555555555555',
        username: 'ben',
        latitude: 38.72,
        longitude: -9.14,
        recordedAt: '2026-07-10T12:05:00.000Z',
        privacyMode: 'FUZZED',
        speedMps: null,
        haloColor: null,
      },
    ],
    ...overrides,
  };
}

describe('mobile trips API client & helpers', () => {
  it('lists trips, creates a trip, updates RSVP, pins/unpins, snapshots, and deletes via authedFetch', async () => {
    const sample = makeSampleTrip();
    const fetcher = vi.fn<MobileAuthedFetch>(async (url, init) => {
      if (url.startsWith('/api/realtime/trips?') && (!init?.method || init.method === 'GET')) {
        return makeJsonResponse({ trips: [sample] });
      }
      if (url === '/api/realtime/trips' && init?.method === 'POST') {
        return makeJsonResponse({ trip: sample }, 201);
      }
      if (url.endsWith('/rsvp') && init?.method === 'PUT') {
        return makeJsonResponse({ trip: { ...sample, myRsvpStatus: 'MAYBE', myAutoSaveEnabled: false } });
      }
      if (url.endsWith('/assets') && init?.method === 'POST') {
        return makeJsonResponse({ assetId: ATT_ID, trip: sample }, 201);
      }
      if (url.includes('/assets/') && init?.method === 'DELETE') {
        return makeJsonResponse({ ok: true, trip: sample });
      }
      if (url.endsWith('/snapshot') && init?.method === 'POST') {
        return makeJsonResponse({ pointCount: 2, snapshotBytes: 256, trip: sample });
      }
      if (url.includes('/attachments-list')) {
        return makeJsonResponse({ attachments: [] });
      }
      if (init?.method === 'DELETE') {
        return makeJsonResponse({ ok: true });
      }
      return makeJsonResponse({ error: 'Not found' }, 404);
    });

    const list = await mobileListTrips(fetcher, GROUP_ID);
    expect(list).toHaveLength(1);

    const created = await mobileCreateTrip(fetcher, {
      groupId: GROUP_ID,
      title: 'Weekend in Lisbon',
      startAt: sample.startAt,
      endAt: sample.endAt,
      stops: [],
      autoSaveEnabled: true,
    });
    expect(created.id).toBe(TRIP_ID);

    const rsvp = await mobileUpsertTripRsvp(fetcher, GROUP_ID, TRIP_ID, 'MAYBE', false);
    expect(rsvp.myRsvpStatus).toBe('MAYBE');
    expect(rsvp.myAutoSaveEnabled).toBe(false);

    const pinned = await mobilePinTripAsset(fetcher, TRIP_ID, {
      groupId: GROUP_ID,
      assetType: 'chat_attachment',
      chatAttachmentId: ATT_ID,
    });
    expect(pinned.assetId).toBe(ATT_ID);

    const unpinned = await mobileUnpinTripAsset(fetcher, GROUP_ID, TRIP_ID, ATT_ID);
    expect(unpinned.id).toBe(TRIP_ID);

    const snap = await mobileSnapshotTripTrail(fetcher, GROUP_ID, TRIP_ID);
    expect(snap.pointCount).toBe(2);

    const attachments = await mobileListGroupAttachments(fetcher, GROUP_ID);
    expect(attachments).toEqual([]);

    await expect(mobileDeleteTrip(fetcher, GROUP_ID, TRIP_ID)).resolves.toBeUndefined();
  });

  it('normalizes HTTP 413 quota responses to the exact locked quota message', async () => {
    const fetcher = vi.fn<MobileAuthedFetch>(async () =>
      makeJsonResponse({ error: 'Quota exceeded for this trip' }, 413),
    );
    await expect(
      mobilePinTripAsset(fetcher, TRIP_ID, {
        groupId: GROUP_ID,
        assetType: 'chat_attachment',
        chatAttachmentId: ATT_ID,
      }),
    ).rejects.toThrow(TRIP_QUOTA_EXCEEDED_MESSAGE);
  });

  it('converts pinned trail snapshots into privacy-preserving LocationBroadcasts', () => {
    const trip = makeSampleTrip();
    const broadcasts = tripSnapshotToLocationBroadcasts(trip);
    expect(broadcasts).toHaveLength(2);
    expect(broadcasts[0]).toMatchObject({
      userId: USER_ID,
      username: 'alice',
      groupId: GROUP_ID,
      privacyMode: 'EXACT',
      isFuzzed: false,
      speed: 1.2,
    });
    expect(broadcasts[1]).toMatchObject({
      username: 'ben',
      privacyMode: 'FUZZED',
      isFuzzed: true,
      speed: null,
    });

    expect(tripSnapshotToLocationBroadcasts(makeSampleTrip({ pinnedTrailSnapshot: null }))).toEqual([]);
  });

  it('formats archive byte sizes cleanly', () => {
    expect(formatMobileTripBytes(0)).toBe('0 B');
    expect(formatMobileTripBytes(512)).toBe('512 B');
    expect(formatMobileTripBytes(2048)).toBe('2.0 KB');
    expect(formatMobileTripBytes(3 * 1024 * 1024)).toBe('3.0 MB');
  });

  it('enforces MobileTripsPanel UI invariants (no em-dashes, no fontWeight on APP_FONTS, deleted placeholder constant)', () => {
    const panelSource = fs.readFileSync(
      path.resolve(__dirname, '../components/MobileTripsPanel.tsx'),
      'utf8',
    );
    expect(panelSource).not.toContain('—');
    expect(panelSource).not.toMatch(/fontWeight\s*:/);
    expect(panelSource).toContain('TRIP_DELETED_PLACEHOLDER_TEXT');
    expect(TRIP_DELETED_PLACEHOLDER_TEXT).toBe('This message has been deleted');
  });
});
