import {
  TRIP_QUOTA_EXCEEDED_MESSAGE,
  type CreateTripInput,
  type PinTripAssetInput,
  type TripDetail,
  type TripRsvpStatus,
  type TripSummary,
  type UpdateTripInput,
} from '@loved-ones/shared';
import { getServiceBaseUrls, requestAuthedJson } from './api';

export interface GroupAttachmentListItem {
  id: string;
  kind: string;
  originalFilename: string;
  mimeType: string;
  byteSize: number;
  durationMs: number | null;
  createdAt: string;
}

function normalizeTripError(err: unknown): Error {
  if (err instanceof Error) {
    if (
      err.message.includes('quota exceeded') ||
      err.message.includes('413')
    ) {
      return new Error(TRIP_QUOTA_EXCEEDED_MESSAGE);
    }
    return err;
  }
  return new Error('Trip request failed.');
}

export async function apiListTrips(
  accessToken: string,
  groupId: string,
): Promise<TripSummary[]> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ trips: TripSummary[] }>(
    `${realtimeBase}/api/realtime/trips?groupId=${encodeURIComponent(groupId)}`,
    accessToken,
  );
  return res.trips;
}

export async function apiGetTripDetail(
  accessToken: string,
  groupId: string,
  tripId: string,
): Promise<TripDetail> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ trip: TripDetail }>(
    `${realtimeBase}/api/realtime/trips/${encodeURIComponent(tripId)}?groupId=${encodeURIComponent(groupId)}`,
    accessToken,
  );
  return res.trip;
}

export async function apiCreateTrip(
  accessToken: string,
  payload: CreateTripInput,
): Promise<TripDetail> {
  const { realtimeBase } = getServiceBaseUrls();
  try {
    const res = await requestAuthedJson<{ trip: TripDetail }>(
      `${realtimeBase}/api/realtime/trips`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
    return res.trip;
  } catch (err) {
    throw normalizeTripError(err);
  }
}

export async function apiUpdateTrip(
  accessToken: string,
  tripId: string,
  payload: UpdateTripInput,
): Promise<TripDetail> {
  const { realtimeBase } = getServiceBaseUrls();
  try {
    const res = await requestAuthedJson<{ trip: TripDetail }>(
      `${realtimeBase}/api/realtime/trips/${encodeURIComponent(tripId)}`,
      accessToken,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    );
    return res.trip;
  } catch (err) {
    throw normalizeTripError(err);
  }
}

export async function apiDeleteTrip(
  accessToken: string,
  groupId: string,
  tripId: string,
): Promise<void> {
  const { realtimeBase } = getServiceBaseUrls();
  await requestAuthedJson<{ ok: boolean }>(
    `${realtimeBase}/api/realtime/trips/${encodeURIComponent(tripId)}?groupId=${encodeURIComponent(groupId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

export async function apiUpsertTripRsvp(
  accessToken: string,
  groupId: string,
  tripId: string,
  rsvpStatus: TripRsvpStatus,
  autoSaveEnabled?: boolean,
): Promise<TripDetail> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ trip: TripDetail }>(
    `${realtimeBase}/api/realtime/trips/${encodeURIComponent(tripId)}/rsvp`,
    accessToken,
    {
      method: 'PUT',
      body: JSON.stringify({
        groupId,
        rsvpStatus,
        ...(autoSaveEnabled !== undefined ? { autoSaveEnabled } : {}),
      }),
    },
  );
  return res.trip;
}

export async function apiPinTripAsset(
  accessToken: string,
  tripId: string,
  payload: PinTripAssetInput,
): Promise<{ assetId: string; trip: TripDetail }> {
  const { realtimeBase } = getServiceBaseUrls();
  try {
    return await requestAuthedJson<{ assetId: string; trip: TripDetail }>(
      `${realtimeBase}/api/realtime/trips/${encodeURIComponent(tripId)}/assets`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
  } catch (err) {
    throw normalizeTripError(err);
  }
}

export async function apiUnpinTripAsset(
  accessToken: string,
  groupId: string,
  tripId: string,
  assetId: string,
): Promise<TripDetail> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ ok: boolean; trip: TripDetail }>(
    `${realtimeBase}/api/realtime/trips/${encodeURIComponent(tripId)}/assets/${encodeURIComponent(assetId)}?groupId=${encodeURIComponent(groupId)}`,
    accessToken,
    { method: 'DELETE' },
  );
  return res.trip;
}

export async function apiSnapshotTripTrail(
  accessToken: string,
  groupId: string,
  tripId: string,
): Promise<{ pointCount: number; snapshotBytes: number; trip: TripDetail }> {
  const { realtimeBase } = getServiceBaseUrls();
  try {
    return await requestAuthedJson<{ pointCount: number; snapshotBytes: number; trip: TripDetail }>(
      `${realtimeBase}/api/realtime/trips/${encodeURIComponent(tripId)}/snapshot`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({ groupId }),
      },
    );
  } catch (err) {
    throw normalizeTripError(err);
  }
}

export async function apiListGroupAttachments(
  accessToken: string,
  groupId: string,
): Promise<GroupAttachmentListItem[]> {
  const { realtimeBase } = getServiceBaseUrls();
  const res = await requestAuthedJson<{ attachments: GroupAttachmentListItem[] }>(
    `${realtimeBase}/api/realtime/groups/${encodeURIComponent(groupId)}/attachments-list`,
    accessToken,
  );
  return res.attachments;
}
