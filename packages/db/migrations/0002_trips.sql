CREATE TABLE IF NOT EXISTS trips (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    group_id UUID NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(120) NOT NULL,
    description VARCHAR(1000) NULL,
    start_at TIMESTAMPTZ NOT NULL,
    end_at TIMESTAMPTZ NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'PLANNED',
    is_archived BOOLEAN NOT NULL DEFAULT FALSE,
    pinned_trail_snapshot JSONB NULL,
    pinned_trail_bytes BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trips_group_dates
    ON trips (group_id, start_at DESC, end_at DESC);

CREATE TABLE IF NOT EXISTS trip_stops (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    trip_id UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    place_id UUID NULL REFERENCES group_places(id) ON DELETE SET NULL,
    label VARCHAR(120) NOT NULL,
    coords GEOGRAPHY(Point, 4326) NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    planned_at TIMESTAMPTZ NULL,
    notes VARCHAR(400) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trip_stops_trip_order
    ON trip_stops (trip_id, sort_order ASC, created_at ASC);

CREATE TABLE IF NOT EXISTS trip_participants (
    trip_id UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    rsvp_status VARCHAR(16) NOT NULL DEFAULT 'GOING',
    auto_save_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (trip_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_trip_participants_user
    ON trip_participants (user_id, auto_save_enabled);

CREATE TABLE IF NOT EXISTS trip_assets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    trip_id UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    asset_type VARCHAR(24) NOT NULL,
    chat_attachment_id UUID NULL REFERENCES message_attachments(id) ON DELETE SET NULL,
    location_video_id UUID NULL REFERENCES location_video_snippets(id) ON DELETE SET NULL,
    added_by UUID NULL REFERENCES users(id) ON DELETE SET NULL,
    byte_size BIGINT NOT NULL DEFAULT 0,
    original_filename VARCHAR(255) NULL,
    mime_type VARCHAR(127) NULL,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trip_assets_trip_created
    ON trip_assets (trip_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_trip_assets_unique_chat_attachment
    ON trip_assets (trip_id, chat_attachment_id)
    WHERE chat_attachment_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_trip_assets_unique_location_video
    ON trip_assets (trip_id, location_video_id)
    WHERE location_video_id IS NOT NULL;
