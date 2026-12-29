# LovedOnes

Self-hosted private group location sharing and messaging platform.

## Language

**Account**:
A registered identity with a system role (`HOST_ADMIN` or `USER`) authenticated via credentials and session tokens.
_Avoid_: User profile, client, login record

**Group**:
A named private circle within which Accounts share locations, Moments, Group Trips, and chat messages.
_Avoid_: Room, circle, channel, team

**Membership**:
The association between an Account and a Group carrying a group role (`ADMIN`, `MEMBER`, or `SPECTATOR`) and a `PrivacyMode`.
_Avoid_: Subscription, participant, seat

**Invite**:
A time-bounded, usage-capped token that grants a specific group role when redeemed by an existing or newly registered Account.
_Avoid_: Referral, ticket, join code

**PrivacyMode**:
A per-Membership visibility rule (`EXACT`, `FUZZED`, or `GHOST`) governing how an Account's coordinates appear to fellow Group members.
_Avoid_: ACTIVE, FUZZED_1KM, visibility flag

**LocationPing**:
A timestamped geographic sample (`latitude`, `longitude`, optional `altitude`, `speed`, `heading`, `activity`, `batteryLevel`, and `recordedAt`) recorded by an Account's device.
_Avoid_: Coordinate, fix, beacon

**TelemetrySnapshot**:
A host-level diagnostic report aggregating log, map, media, and Trip Storage Pool usage, spatial database footprint, and per-Account compute and socket counts.
_Avoid_: Metrics, health stats, analytics

**Host Admin (`HOST_ADMIN`)**:
The single-tier server owner system role (assigned automatically to the first registered Account) with host-wide `/admin` privileges (telemetry, live audit logs, log/resource quotas & pruning, feature policies, Sound Library management, registration approvals/removals, map region deletion, remote system updates, and server-wide invite/role override authority).
_Avoid_: Superuser, root account

**Group Admin (`ADMIN`)**:
Per-Membership Group role granted automatically to a Group's creator or via invite/promotion; manages invites, member roles, shared geofenced `Place`s, and Group Trip deletion within that Group.
_Avoid_: Moderator, group owner

**Member (`MEMBER`)**:
Standard per-Membership Group role with full two-way location sharing (filtered by `PrivacyMode`), chat, Moments, Group Trip planning/pinning, check-in requests, and temporary `ShareLink` creation.
_Avoid_: Regular user, peer

**Spectator (`SPECTATOR`)**:
Read-only per-Membership Group role that can view Group map state, trails, places, Moments, chat, and Group Trips, and **may RSVP to Group Trips**, but never shares live GPS, creates/edits/pins/deletes Group Trips, activates `EXACT` check-in overrides, or creates `ShareLink`s.
_Avoid_: Lurker, guest

**Standalone Account**:
A registered `USER` Account that currently has zero `Membership`s; may manage own profile/credentials/tracker token, join an existing Group via `Invite`, or create a new Group via `POST /api/auth/groups` (becoming that Group's `ADMIN`).
_Avoid_: Orphan user, pending user

**Guest (`ShareLink` Participant)**:
An unauthenticated external visitor accessing `/share/[token]` on a valid `ShareLink`; sees only that link creator's `PrivacyMode`-filtered pin plus fellow guests on the same token (if `allowGuestSharing` is enabled), isolated from private Group members and other links.
_Avoid_: Public user, spectator

**TrackerToken**:
A scoped `trk_...` token bound to one Account for headless HTTP location ingestion (`OwnTracks`, `Overland`, or direct `/api/realtime/locations`) without interactive login privileges.
_Avoid_: API key, session token

**Place**:
A Group-scoped (or private) named geofence circle (`center`, `radiusMeters`) that records enter/exit transitions and triggers notifications.
_Avoid_: Zone, geofence, waypoint

**CheckInRequest**:
A Group-scoped time-bounded prompt asking another Group member (`MEMBER` or `ADMIN`) to temporarily override their `PrivacyMode` to `EXACT` (`privacyOverrideUntil`).
_Avoid_: Ping request, location demand

**ShareLink**:
A revocable, expiring temporary URL (`/share/[token]`) created by a `MEMBER` or `ADMIN` to share their live `PrivacyMode`-filtered location (and optionally mutual guest pins) without exposing their private Group.
_Avoid_: Invite link, group link

### Chat, Media & Moments

**Moment**:
A location-anchored photo or short video clip (`location_video_snippets`, shared to one or more Groups via `location_video_snippet_groups`) that appears on the live map, in Timelapse Story Mode, and inside Group Trips.
_Avoid_: Story, reel, video pin

**Attachment**:
A persistent file, photo, audio voice memo, or video uploaded to Group chat (`message_attachments`), stored under `ATTACHMENTS_DIR` and optionally pinned into a Group Trip.
_Avoid_: Blob, chat file

**ReadCursor**:
A per-Group, per-Account marker (`group_chat_read_cursors`) tracking the latest read chat message to power unread badges and thin check/double-check read receipts.
_Avoid_: Seen pointer, unread watermark

### Trails, Timelapse & Group Trips

**Trail**:
An Account's time-bounded history of `LocationPing`s within a Group, filtered by the Account's `PrivacyMode`.
_Avoid_: Track, breadcrumb, route history

**Stop**:
A spatially clustered location along a `Trail`, with each chronological arrival-to-departure occurrence at that cluster tracked as a **Visit** (and marked as a dwell when stationary past the dwell threshold). Within a **GroupTrip**, an itinerary waypoint (`trip_stops`) picked from a saved `Place` or directly on the map.
_Avoid_: Waypoint, checkpoint, cluster

**TrailTrip (Trail Segment)**:
An auto-detected contiguous movement segment of a `Trail` (`TrailTripSummary`) delimited by significant stationary dwells (`>= 5 min`), telemetry gaps, or `PrivacyMode` transitions. Distinct from a user-planned **GroupTrip**.
_Avoid_: Leg, session (and avoid unqualified `Trip` when contrasting with `GroupTrip`)

**GroupTrip**:
A user-planned Group itinerary (`trips`: `PLANNED`, `ACTIVE`, or `ARCHIVED`) with a date window, ordered stops (`trip_stops`), participant RSVPs (`trip_participants`), a Media Pool (`trip_assets`) that supports auto-saving during active dates and manual pinning, and an optional replayable `TrailSnapshot`.
_Avoid_: Event, album, route segment

**TrailSnapshot**:
A capture-time `PrivacyMode`-filtered JSONB copy of Group trail points stored on a `GroupTrip` (`trips.pinned_trail_snapshot`) so archived trips remain replayable even after raw `location_history` rows are pruned. `GHOST` accounts are excluded and `FUZZED` points stay ~1 km fuzzed.
_Avoid_: Trail backup, frozen track

**Trip Storage Pool**:
Dedicated storage accounting and quota controls (`perTripMaxStorageMb`, `maxTripArchiveStorageMb`) measuring unique deduplicated bytes pinned across `trip_assets` plus `pinned_trail_bytes`, enforced via atomic rollback on overflow (HTTP `413`).
_Avoid_: Trip bucket, album quota

**Tombstone Placeholder**:
A retained `trip_assets` row with `is_deleted = TRUE` left behind when an underlying chat Attachment or Moment is deleted, rendered in the Trip Media Pool as an empty gray box reading `"This message has been deleted"`.
_Avoid_: Broken image, missing asset

**Timelapse**:
Synchronized chronological playback of one or more Group members' `Trail`s across a selected time window, `TrailTrip`, or archived `GroupTrip` `TrailSnapshot`.
_Avoid_: Replay mode, animation

### Platform, UI & Offline

**Feature Policy**:
A Host Admin toggle (`server_settings`) controlling optional instance capabilities such as public `ShareLink`s, HTTP `TrackerToken`s, server tile downloads (`auto | manual | disabled`), and the Sound Library.
_Avoid_: Feature flag, global switch

**Sound Library / Sound Pack**:
Curated UI SFX audio packs managed by `SoundLibraryModule` on `auth-admin-service` (with synthesized chimes and custom local uploads as fallbacks) and mapped per-event in user sound preferences.
_Avoid_: Ringtone set, notification pack

**Offline Queue**:
Client-side durable local storage buffering outbound data while disconnected — SQLite for mobile `LocationPing` batches and local queue storage (web IndexedDB / mobile filesystem + SQLite) for pending `Moment` photo/video uploads.
_Avoid_: Retry cache, draft store

**Cluster / Spiderfy**:
Screen-space grouping of overlapping map pins (people, Moments, Places) into a single zoom-aware labeled pill that expands cleanly into a popover or fans out when zoomed/tapped.
_Avoid_: Pin stack, marker group

## Role & Actor Priority

- **System level (`users.role`):** `HOST_ADMIN` > `USER` (server-wide administration vs. standard self-service account).
- **Group level (`group_memberships.role`, per Group):** `ADMIN` > `MEMBER` > `SPECTATOR` (independent across different Groups).
- **Scoped / External actors:** Public `ShareLink` Guests and `TrackerToken` clients have strictly single-link or ingestion-only capabilities and zero Group/system access.
