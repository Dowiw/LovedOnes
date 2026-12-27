import { describe, expect, it } from 'vitest';
import {
  CreateTripSchema,
  PinTripAssetSchema,
  resolveEffectiveTripStatus,
  TRIP_DELETED_PLACEHOLDER_TEXT,
  TRIP_QUOTA_EXCEEDED_MESSAGE,
  TripStorageSummarySchema,
  UpdateResourceLimitsSchema,
  UpdateTripSchema,
  UpsertTripRsvpSchema,
} from '../index.js';

const GROUP_ID = '11111111-1111-4111-8111-111111111111';
const ATTACHMENT_ID = '22222222-2222-4222-8222-222222222222';
const MOMENT_ID = '33333333-3333-4333-8333-333333333333';

describe('trips shared schemas & helpers', () => {
  it('exposes the locked user-facing quota and deleted placeholder copy', () => {
    expect(TRIP_QUOTA_EXCEEDED_MESSAGE).toBe(
      'Trip cannot be saved due to quota exceeded, contact Admin.',
    );
    expect(TRIP_DELETED_PLACEHOLDER_TEXT).toBe('This message has been deleted');
  });

  it('validates CreateTripSchema date ordering and defaults', () => {
    const valid = CreateTripSchema.safeParse({
      groupId: GROUP_ID,
      title: 'Weekend in Lisbon',
      startAt: '2026-07-10T10:00:00.000Z',
      endAt: '2026-07-12T18:00:00.000Z',
      stops: [
        {
          label: 'Alfama',
          latitude: 38.7117,
          longitude: -9.1303,
        },
      ],
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.autoSaveEnabled).toBe(true);
      expect(valid.data.stops).toHaveLength(1);
    }

    const inverted = CreateTripSchema.safeParse({
      groupId: GROUP_ID,
      title: 'Invalid dates',
      startAt: '2026-07-12T18:00:00.000Z',
      endAt: '2026-07-10T10:00:00.000Z',
    });
    expect(inverted.success).toBe(false);
  });

  it('validates UpdateTripSchema and UpsertTripRsvpSchema', () => {
    expect(
      UpdateTripSchema.safeParse({
        groupId: GROUP_ID,
        title: 'Renamed Trip',
        isArchived: true,
      }).success,
    ).toBe(true);

    expect(
      UpsertTripRsvpSchema.safeParse({
        groupId: GROUP_ID,
        rsvpStatus: 'GOING',
        autoSaveEnabled: false,
      }).success,
    ).toBe(true);

    expect(
      UpsertTripRsvpSchema.safeParse({
        groupId: GROUP_ID,
        rsvpStatus: 'INVALID',
      }).success,
    ).toBe(false);
  });

  it('enforces matching ID fields in PinTripAssetSchema', () => {
    expect(
      PinTripAssetSchema.safeParse({
        groupId: GROUP_ID,
        assetType: 'chat_attachment',
        chatAttachmentId: ATTACHMENT_ID,
      }).success,
    ).toBe(true);

    expect(
      PinTripAssetSchema.safeParse({
        groupId: GROUP_ID,
        assetType: 'location_video',
        locationVideoId: MOMENT_ID,
      }).success,
    ).toBe(true);

    // Mismatched type vs ID
    expect(
      PinTripAssetSchema.safeParse({
        groupId: GROUP_ID,
        assetType: 'chat_attachment',
        locationVideoId: MOMENT_ID,
      }).success,
    ).toBe(false);

    // Both IDs provided
    expect(
      PinTripAssetSchema.safeParse({
        groupId: GROUP_ID,
        assetType: 'chat_attachment',
        chatAttachmentId: ATTACHMENT_ID,
        locationVideoId: MOMENT_ID,
      }).success,
    ).toBe(false);
  });

  it('resolves effective trip status from dates and archive flag', () => {
    const startAt = '2026-07-10T10:00:00.000Z';
    const endAt = '2026-07-12T10:00:00.000Z';
    expect(resolveEffectiveTripStatus({ startAt, endAt }, Date.parse('2026-07-09T00:00:00.000Z'))).toBe(
      'PLANNED',
    );
    expect(resolveEffectiveTripStatus({ startAt, endAt }, Date.parse('2026-07-11T00:00:00.000Z'))).toBe(
      'ACTIVE',
    );
    expect(resolveEffectiveTripStatus({ startAt, endAt }, Date.parse('2026-07-13T00:00:00.000Z'))).toBe(
      'ARCHIVED',
    );
    expect(
      resolveEffectiveTripStatus(
        { startAt, endAt, isArchived: true },
        Date.parse('2026-07-11T00:00:00.000Z'),
      ),
    ).toBe('ARCHIVED');
  });

  it('accepts trip quota fields in resource limits and telemetry summary', () => {
    const limits = UpdateResourceLimitsSchema.parse({
      perTripMaxStorageMb: 250,
      maxTripArchiveStorageMb: 1024,
    });
    expect(limits.perTripMaxStorageMb).toBe(250);
    expect(limits.maxTripArchiveStorageMb).toBe(1024);

    const summary = TripStorageSummarySchema.parse({
      tripCount: 2,
      assetCount: 15,
      deletedPlaceholderCount: 1,
      uniquePinnedBytes: 2048,
      pinnedSnapshotBytes: 512,
      totalArchiveBytes: 2560,
      perTripMaxStorageBytes: 0,
      maxTripArchiveStorageBytes: 0,
    });
    expect(summary.totalArchiveBytes).toBe(2560);
  });
});
