import {
  TRIP_QUOTA_EXCEEDED_MESSAGE,
  type CreateTripInput,
  type LocationBroadcast,
  type PinTripAssetInput,
  type TripDetail,
  type TripRsvpStatus,
  type TripSummary,
  type UpdateTripInput,
} from '@loved-ones/shared';

export type MobileAuthedFetch = (path: string, init?: RequestInit) => Promise<Response>;

export interface MobileGroupAttachmentItem {
  id: string;
  kind: string;
  originalFilename: string;
  mimeType: string;
  byteSize: number;
  durationMs: number | null;
  createdAt: string;
}

export function formatMobileTripBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

async function parseTripResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = {};
    }
  }
  if (!res.ok) {
    if (res.status === 413) {
      throw new Error(TRIP_QUOTA_EXCEEDED_MESSAGE);
    }
    const serverMsg =
      typeof data === 'object' && data && 'error' in data
        ? String((data as { error: unknown }).error)
        : `HTTP ${res.status}`;
    if (serverMsg.toLowerCase().includes('quota exceeded')) {
      throw new Error(TRIP_QUOTA_EXCEEDED_MESSAGE);
    }
    throw new Error(serverMsg);
  }
  return data as T;
}

export async function mobileListTrips(
  authedFetch: MobileAuthedFetch,
  groupId: string,
): Promise<TripSummary[]> {
  const res = await authedFetch(
    `/api/realtime/trips?groupId=${encodeURIComponent(groupId)}`,
  );
  const data = await parseTripResponse<{ trips: TripSummary[] }>(res);
  return data.trips ?? [];
}

export async function mobileGetTripDetail(
  authedFetch: MobileAuthedFetch,
  groupId: string,
  tripId: string,
): Promise<TripDetail> {
  const res = await authedFetch(
    `/api/realtime/trips/${encodeURIComponent(tripId)}?groupId=${encodeURIComponent(groupId)}`,
  );
  const data = await parseTripResponse<{ trip: TripDetail }>(res);
  return data.trip;
}

export async function mobileCreateTrip(
  authedFetch: MobileAuthedFetch,
  payload: CreateTripInput,
): Promise<TripDetail> {
  const res = await authedFetch('/api/realtime/trips', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  const data = await parseTripResponse<{ trip: TripDetail }>(res);
  return data.trip;
}

export async function mobileUpdateTrip(
  authedFetch: MobileAuthedFetch,
  tripId: string,
  payload: UpdateTripInput,
): Promise<TripDetail> {
  const res = await authedFetch(`/api/realtime/trips/${encodeURIComponent(tripId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  const data = await parseTripResponse<{ trip: TripDetail }>(res);
  return data.trip;
}

export async function mobileDeleteTrip(
  authedFetch: MobileAuthedFetch,
  groupId: string,
  tripId: string,
): Promise<void> {
  const res = await authedFetch(
    `/api/realtime/trips/${encodeURIComponent(tripId)}?groupId=${encodeURIComponent(groupId)}`,
    { method: 'DELETE' },
  );
  await parseTripResponse<{ ok: boolean }>(res);
}

export async function mobileUpsertTripRsvp(
  authedFetch: MobileAuthedFetch,
  groupId: string,
  tripId: string,
  rsvpStatus: TripRsvpStatus,
  autoSaveEnabled?: boolean,
): Promise<TripDetail> {
  const res = await authedFetch(`/api/realtime/trips/${encodeURIComponent(tripId)}/rsvp`, {
    method: 'PUT',
    body: JSON.stringify({
      groupId,
      rsvpStatus,
      ...(autoSaveEnabled !== undefined ? { autoSaveEnabled } : {}),
    }),
  });
  const data = await parseTripResponse<{ trip: TripDetail }>(res);
  return data.trip;
}

export async function mobilePinTripAsset(
  authedFetch: MobileAuthedFetch,
  tripId: string,
  payload: PinTripAssetInput,
): Promise<{ assetId: string; trip: TripDetail }> {
  const res = await authedFetch(`/api/realtime/trips/${encodeURIComponent(tripId)}/assets`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return parseTripResponse<{ assetId: string; trip: TripDetail }>(res);
}

export async function mobileUnpinTripAsset(
  authedFetch: MobileAuthedFetch,
  groupId: string,
  tripId: string,
  assetId: string,
): Promise<TripDetail> {
  const res = await authedFetch(
    `/api/realtime/trips/${encodeURIComponent(tripId)}/assets/${encodeURIComponent(assetId)}?groupId=${encodeURIComponent(groupId)}`,
    { method: 'DELETE' },
  );
  const data = await parseTripResponse<{ ok: boolean; trip: TripDetail }>(res);
  return data.trip;
}

export async function mobileSnapshotTripTrail(
  authedFetch: MobileAuthedFetch,
  groupId: string,
  tripId: string,
): Promise<{ pointCount: number; snapshotBytes: number; trip: TripDetail }> {
  const res = await authedFetch(`/api/realtime/trips/${encodeURIComponent(tripId)}/snapshot`, {
    method: 'POST',
    body: JSON.stringify({ groupId }),
  });
  return parseTripResponse<{ pointCount: number; snapshotBytes: number; trip: TripDetail }>(res);
}

export async function mobileListGroupAttachments(
  authedFetch: MobileAuthedFetch,
  groupId: string,
): Promise<MobileGroupAttachmentItem[]> {
  const res = await authedFetch(
    `/api/realtime/groups/${encodeURIComponent(groupId)}/attachments-list`,
  );
  const data = await parseTripResponse<{ attachments: MobileGroupAttachmentItem[] }>(res);
  return data.attachments ?? [];
}

/**
 * Converts a Trip's pinned trail snapshot into `LocationBroadcast[]` so the existing
 * Trails map & Timelapse player can replay archived trips even after raw location rows
 * are pruned.
 */
export function tripSnapshotToLocationBroadcasts(trip: TripDetail): LocationBroadcast[] {
  if (!trip.pinnedTrailSnapshot || trip.pinnedTrailSnapshot.length === 0) return [];
  return trip.pinnedTrailSnapshot.map((pt) => ({
    userId: pt.userId,
    username: pt.username,
    haloColor: pt.haloColor ?? null,
    groupId: trip.groupId,
    latitude: pt.latitude,
    longitude: pt.longitude,
    speed: pt.speedMps ?? null,
    recordedAt: pt.recordedAt,
    privacyMode: pt.privacyMode,
    isFuzzed: pt.privacyMode === 'FUZZED',
  }));
}
