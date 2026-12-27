import {
  bigint,
  bigserial,
  boolean,
  customType,
  doublePrecision,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

export const systemRoleEnum = pgEnum('system_role', ['HOST_ADMIN', 'USER']);
export const groupRoleEnum = pgEnum('group_role', ['ADMIN', 'MEMBER', 'SPECTATOR']);
export const privacyModeEnum = pgEnum('privacy_mode', ['EXACT', 'FUZZED', 'GHOST']);
export const locationRequestStatusEnum = pgEnum('location_request_status', [
  'pending',
  'accepted',
  'declined',
  'expired',
]);
export const placeTransitionTypeEnum = pgEnum('place_transition_type', ['enter', 'exit']);
export const registrationRequestStatusEnum = pgEnum('registration_request_status', [
  'PENDING',
  'APPROVED',
  'DENIED',
  'EXPIRED',
]);

const geographyPoint = customType<{ data: string }>({
  dataType() {
    return 'geography(Point, 4326)';
  },
});

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  username: varchar('username', { length: 64 }).notNull(),
  passwordHash: text('password_hash').notNull(),
  role: systemRoleEnum('role').default('USER').notNull(),
  avatarUrl: text('avatar_url'),
  haloColor: varchar('halo_color', { length: 7 }),
  fuzzCircleColor: varchar('fuzz_circle_color', { length: 7 }),
  recoveryEmail: varchar('recovery_email', { length: 255 }),
  recoveryEmailVerified: boolean('recovery_email_verified').default(false).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const groups = pgTable('groups', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: varchar('name', { length: 100 }).notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const groupMemberships = pgTable(
  'group_memberships',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    role: groupRoleEnum('role').default('MEMBER').notNull(),
    privacy: privacyModeEnum('privacy').default('EXACT').notNull(),
    privacyOverrideUntil: timestamp('privacy_override_until', { withTimezone: true }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.groupId] })],
);

export const groupInvites = pgTable('group_invites', {
  token: varchar('token', { length: 128 }).primaryKey(),
  groupId: uuid('group_id')
    .notNull()
    .references(() => groups.id, { onDelete: 'cascade' }),
  assignedRole: groupRoleEnum('assigned_role').default('MEMBER').notNull(),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  maxUses: integer('max_uses').default(1).notNull(),
  uses: integer('uses').default(0).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

export const locationHistory = pgTable(
  'location_history',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    coords: geographyPoint('coords').notNull(),
    altitude: doublePrecision('altitude'),
    accuracy: doublePrecision('accuracy'),
    speed: doublePrecision('speed'),
    heading: doublePrecision('heading'),
    activity: varchar('activity', { length: 24 }),
    batteryLevel: smallint('battery_level'),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    userRecordedUniqueIdx: uniqueIndex('idx_location_user_recorded_unique').on(
      table.userId,
      table.recordedAt,
    ),
  }),
);

export const messages = pgTable('messages', {
  id: uuid('id').defaultRandom().primaryKey(),
  groupId: uuid('group_id')
    .notNull()
    .references(() => groups.id, { onDelete: 'cascade' }),
  senderId: uuid('sender_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  content: text('content').notNull(),
  kind: varchar('kind', { length: 32 }).default('text').notNull(),
  metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const groupChatReadCursors = pgTable(
  'group_chat_read_cursors',
  {
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lastReadMessageId: uuid('last_read_message_id').references(() => messages.id, {
      onDelete: 'set null',
    }),
    lastReadAt: timestamp('last_read_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.groupId, table.userId] })],
);

export const locationRequests = pgTable('location_requests', {
  id: uuid('id').defaultRandom().primaryKey(),
  groupId: uuid('group_id')
    .notNull()
    .references(() => groups.id, { onDelete: 'cascade' }),
  requesterId: uuid('requester_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  targetUserId: uuid('target_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  status: locationRequestStatusEnum('status').default('pending').notNull(),
  suggestedDurationMinutes: integer('suggested_duration_minutes').default(15).notNull(),
  message: varchar('message', { length: 240 }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  respondedAt: timestamp('responded_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const groupPlaces = pgTable('group_places', {
  id: uuid('id').defaultRandom().primaryKey(),
  groupId: uuid('group_id').references(() => groups.id, { onDelete: 'cascade' }),
  isPrivate: boolean('is_private').default(false).notNull(),
  name: varchar('name', { length: 100 }).notNull(),
  center: geographyPoint('center').notNull(),
  radiusMeters: doublePrecision('radius_meters').notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const groupPlaceStates = pgTable(
  'group_place_states',
  {
    placeId: uuid('place_id')
      .notNull()
      .references(() => groupPlaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    isInside: boolean('is_inside').notNull(),
    lastTransitionAt: timestamp('last_transition_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [primaryKey({ columns: [table.placeId, table.userId] })],
);

export const groupPlaceEvents = pgTable('group_place_events', {
  id: uuid('id').defaultRandom().primaryKey(),
  groupId: uuid('group_id')
    .notNull()
    .references(() => groups.id, { onDelete: 'cascade' }),
  placeId: uuid('place_id')
    .notNull()
    .references(() => groupPlaces.id, { onDelete: 'cascade' }),
  placeName: varchar('place_name', { length: 100 }).notNull(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  transition: placeTransitionTypeEnum('transition').notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const registrationRequests = pgTable('registration_requests', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 255 }).notNull(),
  username: varchar('username', { length: 64 }).notNull(),
  passwordHash: text('password_hash').notNull(),
  avatarUrl: text('avatar_url'),
  haloColor: varchar('halo_color', { length: 7 }),
  fuzzCircleColor: varchar('fuzz_circle_color', { length: 7 }),
  inviteToken: varchar('invite_token', { length: 128 }).references(() => groupInvites.token, {
    onDelete: 'set null',
  }),
  groupName: varchar('group_name', { length: 100 }),
  requesterIp: varchar('requester_ip', { length: 128 }).notNull(),
  status: registrationRequestStatusEnum('status').default('PENDING').notNull(),
  reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const pushVapidConfig = pgTable('push_vapid_config', {
  id: smallint('id').primaryKey().default(1),
  publicKey: text('public_key').notNull(),
  privateKey: text('private_key').notNull(),
  subject: text('subject').default('mailto:admin@lovedones.local').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const pushSubscriptions = pgTable('push_subscriptions', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  userAgent: text('user_agent'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const locationShareLinks = pgTable('location_share_links', {
  token: varchar('token', { length: 96 }).primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  groupId: uuid('group_id')
    .notNull()
    .references(() => groups.id, { onDelete: 'cascade' }),
  label: varchar('label', { length: 80 }),
  allowGuestSharing: boolean('allow_guest_sharing').default(true).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const locationShareGuests = pgTable('location_share_guests', {
  id: uuid('id').defaultRandom().primaryKey(),
  shareToken: varchar('share_token', { length: 96 })
    .notNull()
    .references(() => locationShareLinks.token, { onDelete: 'cascade' }),
  guestSecret: varchar('guest_secret', { length: 96 }).notNull(),
  displayName: varchar('display_name', { length: 40 }).notNull(),
  latitude: doublePrecision('latitude').notNull(),
  longitude: doublePrecision('longitude').notNull(),
  accuracy: doublePrecision('accuracy'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const serverSettings = pgTable('server_settings', {
  key: varchar('key', { length: 64 }).primaryKey(),
  value: text('value'),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const mapDownloadRequests = pgTable('map_download_requests', {
  id: uuid('id').defaultRandom().primaryKey(),
  requesterId: uuid('requester_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  requesterUsername: varchar('requester_username', { length: 64 }).notNull(),
  latitude: doublePrecision('latitude').notNull(),
  longitude: doublePrecision('longitude').notNull(),
  cityName: varchar('city_name', { length: 120 }),
  displayName: varchar('display_name', { length: 200 }),
  radiusKm: doublePrecision('radius_km'),
  status: varchar('status', { length: 16 }).default('PENDING').notNull(),
  jobId: varchar('job_id', { length: 64 }),
  reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
  reviewedByUsername: varchar('reviewed_by_username', { length: 64 }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
});

export const messageAttachments = pgTable('message_attachments', {
  id: uuid('id').defaultRandom().primaryKey(),
  messageId: uuid('message_id').references(() => messages.id, { onDelete: 'cascade' }),
  groupId: uuid('group_id')
    .notNull()
    .references(() => groups.id, { onDelete: 'cascade' }),
  uploaderId: uuid('uploader_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  kind: varchar('kind', { length: 16 }).notNull(),
  storageKey: text('storage_key').notNull(),
  originalFilename: varchar('original_filename', { length: 255 }).notNull(),
  mimeType: varchar('mime_type', { length: 127 }).notNull(),
  byteSize: bigint('byte_size', { mode: 'number' }).notNull(),
  width: integer('width'),
  height: integer('height'),
  durationMs: integer('duration_ms'),
  sha256: varchar('sha256', { length: 64 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const locationVideoSnippets = pgTable('location_video_snippets', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  coords: geographyPoint('coords').notNull(),
  placeId: uuid('place_id').references(() => groupPlaces.id, { onDelete: 'set null' }),
  locationLabel: varchar('location_label', { length: 120 }),
  caption: varchar('caption', { length: 280 }),
  storageKey: text('storage_key').notNull(),
  mimeType: varchar('mime_type', { length: 127 }).notNull(),
  byteSize: bigint('byte_size', { mode: 'number' }).notNull(),
  durationMs: integer('duration_ms').notNull(),
  sha256: varchar('sha256', { length: 64 }).notNull(),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const locationVideoSnippetGroups = pgTable(
  'location_video_snippet_groups',
  {
    snippetId: uuid('snippet_id')
      .notNull()
      .references(() => locationVideoSnippets.id, { onDelete: 'cascade' }),
    groupId: uuid('group_id')
      .notNull()
      .references(() => groups.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.snippetId, table.groupId] })],
);

export const trips = pgTable('trips', {
  id: uuid('id').defaultRandom().primaryKey(),
  groupId: uuid('group_id')
    .notNull()
    .references(() => groups.id, { onDelete: 'cascade' }),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  title: varchar('title', { length: 120 }).notNull(),
  description: varchar('description', { length: 1000 }),
  startAt: timestamp('start_at', { withTimezone: true }).notNull(),
  endAt: timestamp('end_at', { withTimezone: true }).notNull(),
  status: varchar('status', { length: 16 }).default('PLANNED').notNull(),
  isArchived: boolean('is_archived').default(false).notNull(),
  pinnedTrailSnapshot: jsonb('pinned_trail_snapshot'),
  pinnedTrailBytes: bigint('pinned_trail_bytes', { mode: 'number' }).default(0).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const tripStops = pgTable('trip_stops', {
  id: uuid('id').defaultRandom().primaryKey(),
  tripId: uuid('trip_id')
    .notNull()
    .references(() => trips.id, { onDelete: 'cascade' }),
  placeId: uuid('place_id').references(() => groupPlaces.id, { onDelete: 'set null' }),
  label: varchar('label', { length: 120 }).notNull(),
  coords: geographyPoint('coords').notNull(),
  sortOrder: integer('sort_order').default(0).notNull(),
  plannedAt: timestamp('planned_at', { withTimezone: true }),
  notes: varchar('notes', { length: 400 }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const tripParticipants = pgTable(
  'trip_participants',
  {
    tripId: uuid('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    rsvpStatus: varchar('rsvp_status', { length: 16 }).default('GOING').notNull(),
    autoSaveEnabled: boolean('auto_save_enabled').default(true).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.tripId, table.userId] })],
);

export const tripAssets = pgTable('trip_assets', {
  id: uuid('id').defaultRandom().primaryKey(),
  tripId: uuid('trip_id')
    .notNull()
    .references(() => trips.id, { onDelete: 'cascade' }),
  assetType: varchar('asset_type', { length: 24 }).notNull(),
  chatAttachmentId: uuid('chat_attachment_id').references(() => messageAttachments.id, {
    onDelete: 'set null',
  }),
  locationVideoId: uuid('location_video_id').references(() => locationVideoSnippets.id, {
    onDelete: 'set null',
  }),
  addedBy: uuid('added_by').references(() => users.id, { onDelete: 'set null' }),
  byteSize: bigint('byte_size', { mode: 'number' }).default(0).notNull(),
  originalFilename: varchar('original_filename', { length: 255 }),
  mimeType: varchar('mime_type', { length: 127 }),
  isDeleted: boolean('is_deleted').default(false).notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
