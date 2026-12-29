import { z } from 'zod';

export const TRIP_QUOTA_EXCEEDED_MESSAGE =
  'Trip cannot be saved due to quota exceeded, contact Admin.';

export const TRIP_DELETED_PLACEHOLDER_TEXT = 'This message has been deleted';

export const TripStatusSchema = z.enum(['PLANNED', 'ACTIVE', 'ARCHIVED']);
export type TripStatus = z.infer<typeof TripStatusSchema>;

export const TripRsvpStatusSchema = z.enum(['GOING', 'MAYBE', 'DECLINED']);
export type TripRsvpStatus = z.infer<typeof TripRsvpStatusSchema>;

export const TripAssetTypeSchema = z.enum(['chat_attachment', 'location_video']);
export type TripAssetType = z.infer<typeof TripAssetTypeSchema>;

export const TripStopInputSchema = z.object({
  placeId: z.string().uuid().nullable().optional(),
  label: z.string().trim().min(1).max(120),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  plannedAt: z.string().datetime().nullable().optional(),
  notes: z.string().trim().max(400).nullable().optional(),
});
export type TripStopInput = z.infer<typeof TripStopInputSchema>;

export const CreateTripSchema = z
  .object({
    groupId: z.string().uuid(),
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000).nullable().optional(),
    startAt: z.string().datetime(),
    endAt: z.string().datetime(),
    stops: z.array(TripStopInputSchema).max(50).default([]),
    autoSaveEnabled: z.boolean().default(true),
  })
  .refine((v) => Date.parse(v.endAt) >= Date.parse(v.startAt), {
    message: 'End date must be on or after start date.',
    path: ['endAt'],
  });
export type CreateTripInput = z.infer<typeof CreateTripSchema>;

export const UpdateTripSchema = z
  .object({
    groupId: z.string().uuid(),
    title: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(1000).nullable().optional(),
    startAt: z.string().datetime().optional(),
    endAt: z.string().datetime().optional(),
    status: TripStatusSchema.optional(),
    isArchived: z.boolean().optional(),
    stops: z.array(TripStopInputSchema).max(50).optional(),
  })
  .refine(
    (v) =>
      v.startAt === undefined ||
      v.endAt === undefined ||
      Date.parse(v.endAt) >= Date.parse(v.startAt),
    {
      message: 'End date must be on or after start date.',
      path: ['endAt'],
    },
  );
export type UpdateTripInput = z.infer<typeof UpdateTripSchema>;

export const UpsertTripRsvpSchema = z.object({
  groupId: z.string().uuid(),
  rsvpStatus: TripRsvpStatusSchema,
  autoSaveEnabled: z.boolean().optional(),
});
export type UpsertTripRsvpInput = z.infer<typeof UpsertTripRsvpSchema>;

export const PinTripAssetSchema = z
  .object({
    groupId: z.string().uuid(),
    assetType: TripAssetTypeSchema,
    chatAttachmentId: z.string().uuid().optional(),
    locationVideoId: z.string().uuid().optional(),
  })
  .refine(
    (v) =>
      (v.assetType === 'chat_attachment' && Boolean(v.chatAttachmentId) && !v.locationVideoId) ||
      (v.assetType === 'location_video' && Boolean(v.locationVideoId) && !v.chatAttachmentId),
    {
      message: 'Provide the matching attachment or moment ID for assetType.',
    },
  );
export type PinTripAssetInput = z.infer<typeof PinTripAssetSchema>;

export const TripStopItemSchema = z.object({
  id: z.string().uuid(),
  tripId: z.string().uuid(),
  placeId: z.string().uuid().nullable(),
  label: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  sortOrder: z.number().int(),
  plannedAt: z.string().nullable(),
  notes: z.string().nullable(),
  createdAt: z.string(),
});
export type TripStopItem = z.infer<typeof TripStopItemSchema>;

export const TripParticipantItemSchema = z.object({
  tripId: z.string().uuid(),
  userId: z.string().uuid(),
  username: z.string(),
  avatarUrl: z.string().nullable().optional(),
  rsvpStatus: TripRsvpStatusSchema,
  autoSaveEnabled: z.boolean(),
  updatedAt: z.string(),
});
export type TripParticipantItem = z.infer<typeof TripParticipantItemSchema>;

export const TripAssetItemSchema = z.object({
  id: z.string().uuid(),
  tripId: z.string().uuid(),
  assetType: TripAssetTypeSchema,
  chatAttachmentId: z.string().uuid().nullable(),
  locationVideoId: z.string().uuid().nullable(),
  addedBy: z.string().uuid().nullable(),
  addedByUsername: z.string().nullable().optional(),
  byteSize: z.number().int().nonnegative(),
  originalFilename: z.string().nullable(),
  mimeType: z.string().nullable(),
  isDeleted: z.boolean(),
  deletedAt: z.string().nullable(),
  createdAt: z.string(),
  /** Optional metadata hydrated for browsing & replay when not deleted. */
  latitude: z.number().nullable().optional(),
  longitude: z.number().nullable().optional(),
  recordedAt: z.string().nullable().optional(),
  caption: z.string().nullable().optional(),
  durationMs: z.number().int().nullable().optional(),
});
export type TripAssetItem = z.infer<typeof TripAssetItemSchema>;

export const TripTrailPointSchema = z.object({
  userId: z.string().uuid(),
  username: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  recordedAt: z.string(),
  privacyMode: z.enum(['EXACT', 'FUZZED']),
  speedMps: z.number().nullable().optional(),
  haloColor: z.string().nullable().optional(),
});
export type TripTrailPoint = z.infer<typeof TripTrailPointSchema>;

export const TripSummarySchema = z.object({
  id: z.string().uuid(),
  groupId: z.string().uuid(),
  createdBy: z.string().uuid(),
  createdByUsername: z.string().optional(),
  title: z.string(),
  description: z.string().nullable(),
  startAt: z.string(),
  endAt: z.string(),
  status: TripStatusSchema,
  isArchived: z.boolean(),
  stopCount: z.number().int().nonnegative(),
  participantCount: z.number().int().nonnegative(),
  assetCount: z.number().int().nonnegative(),
  pinnedAssetBytes: z.number().int().nonnegative(),
  pinnedTrailBytes: z.number().int().nonnegative(),
  hasTrailSnapshot: z.boolean(),
  myRsvpStatus: TripRsvpStatusSchema.nullable(),
  myAutoSaveEnabled: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TripSummary = z.infer<typeof TripSummarySchema>;

export const TripDetailSchema = TripSummarySchema.extend({
  stops: z.array(TripStopItemSchema),
  participants: z.array(TripParticipantItemSchema),
  assets: z.array(TripAssetItemSchema),
  pinnedTrailSnapshot: z.array(TripTrailPointSchema).nullable(),
});
export type TripDetail = z.infer<typeof TripDetailSchema>;

export const TripStorageSummarySchema = z.object({
  tripCount: z.number().int().nonnegative(),
  assetCount: z.number().int().nonnegative(),
  deletedPlaceholderCount: z.number().int().nonnegative(),
  uniquePinnedBytes: z.number().int().nonnegative(),
  pinnedSnapshotBytes: z.number().int().nonnegative(),
  totalArchiveBytes: z.number().int().nonnegative(),
  perTripMaxStorageBytes: z.number().int().nonnegative(),
  maxTripArchiveStorageBytes: z.number().int().nonnegative(),
});
export type TripStorageSummary = z.infer<typeof TripStorageSummarySchema>;

/**
 * Resolves the effective display status of a Trip based on its time window and archive flag.
 */
export function resolveEffectiveTripStatus(
  trip: { startAt: string; endAt: string; isArchived?: boolean },
  nowMs: number = Date.now(),
): TripStatus {
  if (trip.isArchived) return 'ARCHIVED';
  const startMs = Date.parse(trip.startAt);
  const endMs = Date.parse(trip.endAt);
  if (Number.isFinite(endMs) && nowMs > endMs) return 'ARCHIVED';
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && nowMs >= startMs && nowMs <= endMs) {
    return 'ACTIVE';
  }
  return 'PLANNED';
}
