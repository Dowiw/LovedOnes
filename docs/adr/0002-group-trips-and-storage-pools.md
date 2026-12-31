# Group Trips, Trip Storage Pools, and Archive Replay

Status: accepted

## Context

Issue #67 introduces collaborative **Group Trips** (`PLANNED`, `ACTIVE`, `ARCHIVED`) with shared itinerary stops, participant RSVPs, curated media pools, and replayable trip timelapses across Web and Mobile.

Several constraints made a naive implementation unsafe:
1. **Navigation density:** Both Web and Mobile use a 4-item bottom dock (`Live | Trails | Places | Chat`); adding a 5th dock tab would crowd compact phone screens.
2. **Terminology collision:** Existing trail segmentation (#40) already used the term "Trip" for auto-detected movement segments (`TrailTripSummary`).
3. **Storage accounting & retention:** Pinned chat media and Moments must survive rolling retention pruning (`pruneResourceTables`) without double-counting bytes when the same asset is pinned to multiple Group Trips, and quota overflows must never leave partial records behind.
4. **Privacy & deletion semantics:** Archived trail replays must never leak `GHOST` accounts or un-fuzzed coordinates for `FUZZED` accounts, deleting a Trip must not destroy original chat messages or Moments, and deleting a chat message/Moment must not silently vanish from a Trip without user feedback.

## Decision

1. **Navigation & Entry Points:**
   - Mount Group Trips inside the existing Trails view via a **`Trails | Trips`** segmented toggle, keeping the bottom dock at 4 items (`Live | Trails | Places | Chat`).
   - Add a **`Plan Trip`** shortcut on saved `Place`s that opens the Trip Planner pre-filled with that Place as Stop 1, and support **Pick on map** stop selection with inline stop renaming on both Web and Mobile.
   - Disambiguate terminology in `docs/GLOSSARY.md`: **`TrailTrip` (Trail Segment)** for auto-detected movement legs vs. **`GroupTrip`** for planned/active/archived itineraries.
2. **Permissions:**
   - All Group `MEMBER`s and `ADMIN`s can create/edit Group Trips, pin/unpin assets, and save trail snapshots.
   - **`SPECTATOR`** accounts can **view and RSVP (`GOING | MAYBE | DECLINED`)** to Group Trips, but cannot create, edit, pin/unpin, snapshot, or delete them.
   - Deleting a Group Trip is restricted to the trip creator, a Group `ADMIN`, or `HOST_ADMIN`.
3. **Auto-Link + Manual Collection:**
   - While a Group Trip is active (`start_at..end_at`), RSVP'd participants (`GOING` / `MAYBE`) see a quiet **`Auto-save to [Trip Name]`** toggle (default ON) that automatically links new Moments and chat media to the Trip. Auto-link catches quota errors per-trip so normal chat and Moment uploads are never blocked.
   - Members can also manually pin/unpin any Group Moment or chat attachment at any time via **`Save to Trip`**.
4. **Trip Storage Pools & Atomic Rollback:**
   - Add `perTripMaxStorageMb` and `maxTripArchiveStorageMb` (both default `0` = unlimited) to `ResourceLimitsSettings` and `/admin` telemetry (`SystemTelemetry.tripStorage`).
   - Compute global archive usage with `DISTINCT ON` across active `trip_assets` rows plus `pinned_trail_bytes` so shared assets are counted once (zero double-counting).
   - Run quota checks inside PostgreSQL transactions (`FOR UPDATE` row lock on `trips`); any overflow rolls back atomically (all-or-nothing) and returns HTTP `413` with exact copy: `"Trip cannot be saved due to quota exceeded, contact Admin."`.
5. **Retention Protection, Privacy Snapshots & Tombstoning:**
   - `pruneResourceTables()` guards `messages` with `NOT EXISTS` against non-deleted `trip_assets` rows so pinned chat attachments survive rolling retention.
   - `snapshotTripTrailWithQuota()` writes a JSONB `pinned_trail_snapshot` passing coordinates through `applyPrivacyFuzzing()` at capture time and excluding `GHOST` accounts (`gm.privacy IN ('EXACT', 'FUZZED')`), decoupling archive replay from `location_history` pruning.
   - Deleting a Moment or chat attachment marks referencing `trip_assets` rows `is_deleted = TRUE` (`byte_size = 0`, FK cleared), rendered in both Web and Mobile UIs as a gray box reading `"This message has been deleted"`.
   - Deleting a Group Trip cascades only `trip_stops`, `trip_participants`, and `trip_assets` — original chat messages and Moments remain intact and resume normal retention.

## Consequences

- `packages/db/src/index.ts` (`runMigrations`) now scans and applies all sorted `.sql` files under `packages/db/migrations/` (`0001_init.sql`, `0002_trips.sql`) under the PostgreSQL advisory lock.
- Both `apps/web-dashboard` (`TrailsTimelapseOverlay`) and `apps/mobile-app` (`MobileMapScreen`) map `pinnedTrailSnapshot` points into `LocationBroadcast[]` (`isFuzzed: privacyMode === 'FUZZED'`) to reuse the existing Timelapse player cleanly.
- Demo seeding (`packages/db/src/seed-core.ts`) seeds deterministic `ACTIVE`, `PLANNED`, and `ARCHIVED` Group Trips including a `SPECTATOR` RSVP, a tombstoned placeholder tile, and a replayable trail snapshot.
