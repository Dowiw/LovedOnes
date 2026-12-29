# Project Specification: Self-Hosted Group Location & Messaging Platform
**Target Architectures:** `linux/amd64` and `linux/arm64` (cloud VMs, bare-metal Linux servers, macOS/Linux/WSL2 workstations, and ARM64 edge/SBC hosts)
**Monorepo Tooling:** `pnpm` workspaces + `Turborepo`

---

## 1. System Architecture & Services

The system is a decoupled microservices platform orchestrated via containers or local workspace processes and designed to run either as a single-node appliance or scaled horizontally behind any reverse proxy or load balancer. All application services are stateless and coordinate through a spatial SQL database and Redis-compatible pub/sub store.

### 1.1 Infrastructure & Ingress Services
* **`gateway` (Reverse Proxy):** Single HTTP/WebSocket entry point (bundled with Caddy 2, or replaceable by any external reverse proxy / cloud load balancer). Routes traffic by path or subdomain:
  * `/api/auth/*`, `/api/admin/*`, and `/api/maps/*` -> `auth-admin-service:4001`
  * `/api/realtime/*` and `/socket.io/*` -> `realtime-service:4002`
  * `/tiles/*` -> served directly from `/srv/tiles` with `Accept-Ranges: bytes` + CORS (`apps/map-service` remains available via optional `standalone-maps` profile)
  * `/*` -> `web-dashboard:3000`
* **`tunnel` (Optional Profile):** Optional encrypted ingress connector for zero-port-forward hosting on NATted or firewalled networks (bundled example uses `cloudflared`), forwarding directly to `http://gateway:80`.
* **`postgres` (Spatial Relational Store):** Primary PostgreSQL/PostGIS datastore (supports multi-arch container images or any external `DATABASE_URL`).
* **`redis` (Broker & Cache):** Pub/Sub message broker, WebSocket adapter, live log ring-buffer, session store, and per-user telemetry counter store (supports local container or external `REDIS_URL`).

### 1.2 Application Microservices & Clients (Monorepo Packages)
1. **`packages/shared` (`@loved-ones/shared`):**
   * Shared TypeScript interfaces, Zod validation schemas, Socket.io event payloads, privacy fuzzing (`EXACT`, `FUZZED`, `GHOST`), 3-way Pino logger, and Redis telemetry helpers.
   * Domain modules for road-snapped Trails & Timelapse playback (`trail.ts`, `timelapse.ts`), zoom-aware map clustering (`map-clustering.ts`, `cluster-geo.ts`), solar terminator (`solar.ts`), M3 personalization & sound packs (`customization.ts`, `sounds.ts`), chat delivery/read-cursor state (`chat.ts`), media validation (`media.ts`), app version evaluation (`version.ts`), shared brand artwork (`brand.ts`), and Group Trips (`trips.ts`).
2. **`apps/auth-admin-service` (Node.js 22 + Fastify + TypeScript):**
   * User authentication (JWT access + refresh tokens, Argon2id password hashing, optional backup recovery-email verification and password reset) and app version metadata (`/api/auth/version`).
   * Registration approval queue (`registration_requests`: uninvited onboarding requests expire after 24h unless approved/denied by `HOST_ADMIN`).
   * Role-Based Access Control (RBAC) group management (`ADMIN`, `MEMBER`, `SPECTATOR`), group creation (`POST /api/auth/groups`), and scoped HTTP `TrackerToken` management.
   * One-time invite token & QR onboarding payload generator (`HOST_ADMIN` or Group `ADMIN` via `requireAdmin`).
   * Host Admin controls: feature access policies (`feature_policies`), login appearance (`server_settings`), `SoundLibraryModule` (downloading/serving/removing UI SFX sound packs), dynamic city PMTiles downloader/region management (`map_download_requests`), system/per-user/media/trip storage telemetry, live log streaming, and optional remote `system-updater` control.
3. **`apps/realtime-service` (Node.js 22 + Fastify + Socket.io + TypeScript):**
   * Stateless, horizontally scalable WebSocket + REST ingestion service using `@socket.io/redis-adapter`.
   * Ingests live GPS batches (interactive JWT + scoped `TrackerToken` via native/OwnTracks/Overland endpoints), persists to PostGIS, evaluates geofenced `group_places` enter/exit transitions, and broadcasts to authorized group rooms.
   * Enforces privacy modes per group (`EXACT`, `FUZZED`, `GHOST`) plus temporary check-in `EXACT` overrides (`privacy_override_until`).
   * Serves road-matched Trails & synchronized Timelapse queries (`/api/realtime/groups/:groupId/trails`).
   * Manages group chat (`messages`), persistent media attachments (`message_attachments`), read receipts (`group_chat_read_cursors`), location-anchored **Moments** (`location_video_snippets` + `location_video_snippet_groups`), Web Push VAPID notifications (`push_subscriptions`), and isolated public temporary share links (`/api/realtime/share-links` + `/api/realtime/public/share/:token`).
   * Manages **Group Trips** (`/api/realtime/trips*`, `/api/realtime/groups/:groupId/attachments-list`) with itinerary stops, participant RSVPs (including `SPECTATOR`), auto-linking for active RSVP'd trips, manual pinning/unpinning, privacy-filtered trail snapshots, atomic quota rollback, and tombstoning deleted Moments/attachments.
4. **`apps/map-service` (Optional Standalone Range Server / `standalone-maps` Profile):**
   * Serves static `.pmtiles` vector archives and map styles/glyphs via HTTP Range Requests (`Accept-Ranges: bytes`) with CORS enabled for custom/standalone deployments (`gateway` serves `/tiles/*` directly in the default stack).
5. **`apps/web-dashboard` (Next.js App Router Web Portal):**
   * **User Portal:** Browser-accessible live map (3D globe, solar terminator, zoom-aware marker clustering/spiderfy), road-snapped Trails & Timelapse, Group Trips (`Trails | Trips` tab, saved Place `Plan Trip` shortcut, map stop picking, archive replay), geo-anchored Moments with offline Moment queue, group chat with media attachments & read receipts, check-in requests, geofenced places, M3 appearance & sound customization, and foreground Web Geolocation sharing.
   * **Admin Portal (`/admin`):** QR invite generator (`/admin/invites`), live scrolling `STDOUT` log terminal via WebSockets, Host/DB/Media/Trip storage pool breakdowns, quota & retention controls, feature policies, Sound Library management, tile request moderation, and remote updates.
6. **`apps/mobile-app` (Expo React Native Client):**
   * Native Android & iOS client with `v0.2.0` web-parity M3 UI, QR onboarding, SQLite offline GPS queue, offline photo/video Moment queue, native PMTiles map rendering (`pmtiles://https://...` and local cached `pmtiles://file://...` with daily Auto-update toggle), Trails & Timelapse, Group Trips parity (including `Plan Trip` Place shortcut, map stop picking, and archive replay), fullscreen safe-area media viewers, and OTA/version update checks.

### 1.3 Scaling Across Systems & Topologies
* **Stateless Horizontal Scaling:** Multiple replicas of `auth-admin-service` (stateless JWTs + Redis sessions) and `realtime-service` (`@socket.io/redis-adapter`) can run behind any L7 load balancer or reverse proxy without sticky state in process memory.
* **Edge & Cloud Storage Options:** Static `.pmtiles` archives served via HTTP Byte-Range requests can sit behind CDN caching or object storage proxies for multi-region clients.

---

## 2. Monorepo Directory Structure

```text
/
├── .github/
│   ├── CONTRIBUTING.md                 # Contribution guidelines
│   └── workflows/                      # CI, Docker multi-arch, and Mobile APK workflows
├── apps/
│   ├── auth-admin-service/             # Fastify REST API: Auth, Groups, Invites, Sound Library, Telemetry
│   ├── realtime-service/               # Fastify + Socket.io: GPS, Trails, Moments, Group Trips, Chat
│   ├── map-service/                    # Static HTTP Range Request server for PMTiles & styles
│   ├── web-dashboard/                  # Next.js App Router: User Map UI + Admin Console
│   └── mobile-app/                     # Expo React Native App (Android & iOS)
├── bin/
│   ├── dev                             # Local dev stack launcher (infra/docker/docker-compose.dev.yml + pnpm)
│   ├── start                           # Production Docker Compose launcher
│   ├── seed                            # Demo data seeder wrapper (dev & Compose modes)
│   ├── release                         # Version bump & release tag helper
│   └── danger/                         # Destructive localhost reset helpers
├── docs/
│   ├── SPEC.md                         # System architecture, DB schema, telemetry & RBAC spec
│   ├── GLOSSARY.md                     # Canonical domain terminology
│   ├── TESTING.md                      # Test inventory & verification playbook
│   ├── THIRD_PARTY_NOTICES             # Third-party attributions & licenses
│   ├── adr/                            # Architecture Decision Records (0001, 0002, ...)
│   └── benchmarks/                     # Sanitized trail accuracy & performance benchmarks
├── infra/
│   ├── attachments/                    # Mounted volume for chat media & Moment uploads
│   ├── caddy/                          # Reverse proxy & PMTiles static range-request configs
│   ├── docker/                         # docker-compose.dev.yml, docker-compose.cloud.yml, system-updater
│   └── tiles/                          # Mounted volume for regional .pmtiles files, sprites & fonts
├── logs/                               # Mounted host volume (/var/log/app) for rotating logs
├── packages/
│   ├── shared/                         # Shared Zod schemas, TS types, domain helpers, Pino logger
│   └── db/                             # Drizzle ORM schema, seed-core, PostGIS migrations (0001_init.sql, 0002_trips.sql)
├── AGENTS.md                           # AI agent development rules & verification discipline
├── LICENSE                             # GNU AGPL-3.0-or-later
├── README.md                           # Quick start & project overview
├── docker-compose.yml                  # Multi-arch production stack (amd64 / arm64)
├── package.json
├── pnpm-lock.yaml
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── turbo.json
```

---

## 3. Database Schema (PostgreSQL + PostGIS)

Migrations live in `packages/db/migrations/` and are applied in sorted filename order under a PostgreSQL advisory lock by `runMigrations()`:
- **`0001_init.sql`** (21 tables): identity, groups, invites, PostGIS location history, chat, media attachments, Moments, read cursors, geofenced places, check-ins, registration/tile request queues, Web Push, share links, and server settings.
- **`0002_trips.sql`** (4 tables): Group Trips, itinerary stops, participant RSVPs, and pinned media/tombstone assets.

Enable extensions on initialization:

```sql
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "postgis";
```

### 3.1 Table Inventory (25 Tables)

| Domain | Tables | Migration |
| :--- | :--- | :--- |
| **Identity & Groups** | `users`, `groups`, `group_memberships`, `group_invites`, `registration_requests` | `0001_init.sql` |
| **Locations & Places** | `location_history`, `location_requests`, `group_places`, `group_place_states`, `group_place_events` | `0001_init.sql` |
| **Chat & Media** | `messages`, `message_attachments`, `group_chat_read_cursors` | `0001_init.sql` |
| **Moments** | `location_video_snippets`, `location_video_snippet_groups` | `0001_init.sql` |
| **Push & Public Sharing** | `push_vapid_config`, `push_subscriptions`, `location_share_links`, `location_share_guests` | `0001_init.sql` |
| **Host Config & Maps** | `server_settings`, `map_download_requests` | `0001_init.sql` |
| **Group Trips** | `trips`, `trip_stops`, `trip_participants`, `trip_assets` | `0002_trips.sql` |

Core enums:
- `system_role`: `'HOST_ADMIN' | 'USER'`
- `group_role`: `'ADMIN' | 'MEMBER' | 'SPECTATOR'`
- `privacy_mode`: `'EXACT' | 'FUZZED' | 'GHOST'`
- `location_request_status`: `'pending' | 'accepted' | 'declined' | 'expired'`

---

## 4. Onboarding, Logging & Telemetry Specifications

### 4.1 Zero-Config QR Invite Flow

1. Host Admin opens `/admin/invites` on `web-dashboard` (accessible via local network IP or public HTTPS origin).
2. Admin selects a Group, Role, and Expiration, triggering `POST /api/admin/invites`.
3. `auth-admin-service` returns a JSON payload and deep link:
```json
{
  "v": 1,
  "serverUrl": "https://track.example.com",
  "inviteToken": "inv_9f8a7d6c5b4a3f2e1d",
  "groupName": "Family Group"
}
```
4. Dashboard renders both a scannable QR code and a copyable web invite URL (`https://track.example.com/join?token=inv_...`).
5. Scanning the QR code in `mobile-app` automatically sets the dynamic backend base URL in `expo-secure-store` and completes registration.

### 4.2 Dual Logging (`STDOUT` + Rotating Disk File + Live Admin Stream)

Every microservice must use the shared logger in `packages/shared/logger`:

* **Format:** Structured NDJSON via `pino`.
* **Target 1 (`STDOUT`):** Standard output for Docker container logs.
* **Target 2 (Physical Rotating File):** `pino-roll` writing to `/var/log/app/service.log` (rotated daily or at `50MB`, max 10 files retained).
* **Target 3 (Live Redis Stream):** Custom Pino transport pushes each serialized log entry into Redis list `logs:ring` (`LPUSH` + `LTRIM 0 499`) and publishes to Redis channel `logs:stream`. The Admin Dashboard subscribes to `logs:stream` to display a live terminal feed.
* **Mandatory User & Admin Action Auditing:** Every state-changing action performed by any user, guest, Group `ADMIN`, or `HOST_ADMIN` across every backend service (including auth, invites, profile/recovery, groups/privacy, tracker tokens, GPS ingestion, chat, attachments, Moments, Group Trips, check-ins, geofenced places, share links, push subscriptions, Sound Library, map downloads, log/resource retention, and system updates) MUST emit a structured `logger.info({ action, ... }, humanReadableMessage)` audit record while redacting secrets, passwords, raw tokens, and encryption keys.

### 4.3 Storage, Cluster Compute & Resource Allocation Telemetry

`auth-admin-service` exposes `GET /api/admin/telemetry` (polled every 5s), `GET/PATCH /api/admin/resource-limits`, `POST /api/admin/resource-limits/prune`, and `DELETE /api/admin/notices/:noticeId` (`DELETE /api/admin/notices`):

1. **Cluster Service Node Heartbeats (Single-Node & Separated Deployments):**
   * Each service (`auth-admin-service`, `realtime-service`, `map-service`, and `web-dashboard`) periodically publishes a TTL-expiring node snapshot (`telemetry:node:<service>:<instanceId>`) to Redis containing process CPU %, load average, RSS/heap RAM, container cgroup memory limits (when present), and `statfs` mount stats for `LOG_DIR` / `TILES_DIR`.
2. **Disk, Log, Map, Media & Trip Storage Pools:**
   * **Logs & Maps:** Tracks `/var/log/app` against `MAX_LOG_STORAGE_MB` / `LogRetentionSettings`, separating protected primary map storage (`region.pmtiles`) from deletable city `.pmtiles` extracts (`maxMapStorageMb`).
   * **Media Storage Pool (`mediaStorage`):** Tracks chat `message_attachments` and `location_video_snippets` against `maxAttachmentMb` (default `25`), `maxVideoSnippetMb` (default `35`), and `maxMediaStorageMb` (default `0` = unlimited).
   * **Trip Storage Pool (`tripStorage`):** Tracks pinned Group Trip media and trail snapshots against `perTripMaxStorageMb` and `maxTripArchiveStorageMb` (both default `0` = unlimited).
     * Counts **unique** pinned media bytes once via `DISTINCT ON` (never double-counting assets pinned to multiple trips or already counted in global media).
     * Enforces **atomic rollback** on quota overflow (HTTP `413` with exact message `"Trip cannot be saved due to quota exceeded, contact Admin."`, leaving zero partial artifacts).
     * **Retention-pruning guard:** `pruneResourceTables()` skips `messages` whose attachments are actively pinned (`is_deleted = FALSE`) in `trip_assets`; location history pruning is decoupled via `trips.pinned_trail_snapshot` JSONB.
3. **PostgreSQL System vs. Prunable Breakdown & Redis Introspection:**
   * Queries `pg_database_size`, per-table `pg_relation_size` / `pg_indexes_size` / `pg_stat_user_tables` (`n_live_tup`, `n_dead_tup`), and Redis `INFO memory` / `INFO stats`.
   * Separates protected system/identity tables (`users`, `groups`, `group_memberships`, `group_places`, `trips`, `spatial_ref_sys`, catalogs/WAL) from prunable operational data (`location_history`, `messages`, `group_place_events`, `location_requests`, `registration_requests`, `location_share_links`/`guests`).
4. **Per-User Database Footprint & Option A FIFO Quota Enforcement:**
   * Aggregates per-user `location_history` rows + proportional PostGIS index share + `messages` + inline `avatar_url` bytes.
   * When `autoTrimOnQuota` is enabled and `perUserMaxPoints`, `perUserMaxLocationMb`, or `maxDatabaseMb` is exceeded during location ingestion, the oldest `location_history` points are trimmed FIFO and a persistent `AdminNotice` is stored in Redis until dismissed by the `HOST_ADMIN`.
5. **Per-User Compute & Memory Attribution:**
   * A Fastify/Socket.io middleware wraps every authenticated request and WebSocket event with `performance.now()`.
   * Increments Redis hash counters per user (`HINCRBYFLOAT telemetry:user:<id> cpu_ms <elapsed>`, `HINCRBY telemetry:user:<id> events_count 1`) and measures Redis state size (`MEMORY USAGE session:user:<id>`).

---

## 5. Actors, Role Hierarchy & Permissions

### 5.1 System Infrastructure Summary

- **Ingress (`gateway` Caddy 2):** Terminates public/LAN HTTP(S) and routes `/api/auth/*` + `/api/admin/*` + `/api/maps/*` -> `auth-admin-service:4001`, `/api/realtime/*` + `/socket.io/*` -> `realtime-service:4002`, `/tiles/*` -> static `/srv/tiles` Byte-Range serving (or `map-service:8080`), and all UI pages (`/`, `/admin`, `/admin/invites`, `/join`, `/share/[token]`) -> `web-dashboard:3000`.
- **Backing Stores:** Shared PostgreSQL + PostGIS (all 25 tables listed in §3.1) plus Redis (Socket.io adapter, session/revocation state, `logs:ring` / `logs:stream`, `telemetry:user:<id>`, tracker tokens, email verification challenges, resource & log retention settings, and presence state).

### 5.2 Role Layers & Priority Hierarchy

Permissions operate across **two independent layers** (system-wide vs. per-group) plus **two scoped non-member actors**:

1. **System Roles (`users.role`) — `HOST_ADMIN` > `USER`**
   - **`HOST_ADMIN` (Server / Home Admin):** Automatically granted to the **first registered account** (`users` count == 0); all later accounts register as `USER`. Exercises server-wide authority (`requireHostAdmin`) for `/admin` telemetry, live/recent audit logs, log/resource quotas & pruning, feature policies, Sound Library management, registration request approve/deny, account deletion, map region deletion, and remote system updates, and satisfies `requireAdmin` across any group for invites, role changes, and Group Trip deletion. Still requires Group membership/role to view or post in private Groups.
   - **`USER` (Standard Account):** Can manage own profile/avatar/halo colors, customization & sound preferences, password, recovery email, personal HTTP `TrackerToken`, Web Push subscriptions, join Groups by invite, and create new Groups (`POST /api/auth/groups`, automatically becoming `ADMIN` of the created Group). Cannot access `/admin` host endpoints.
   - **Standalone Account (`USER` with 0 memberships):** May operate authenticated self-service settings, create a Group, or redeem an Invite; does not see other users' private Groups until joining or creating one.

2. **Group Roles (`group_memberships.role`, scoped per Group) — `ADMIN` > `MEMBER` > `SPECTATOR`**
   - **Group `ADMIN`:** Assigned automatically on Group creation (`createGroup`) or via Invite/promotion (`updateMemberRole`). Can manage shared Geofenced `group_places` (`POST`/`DELETE`), promote/demote members in that Group, create/delete Invites for that Group (`requireAdmin`), and delete any Group Trip in that Group, in addition to full `MEMBER` capabilities.
   - **Group `MEMBER`:** Shares GPS locations, Trails, and Moments into the Group (strictly filtered by per-Group `PrivacyMode`: `EXACT`, `FUZZED`, or `GHOST`), participates in Group chat with media attachments, creates/edits Group Trips (and pins/unpins media or snapshots trails; can delete Trips they created), requests/responds to `CheckInRequest` temporary `EXACT` overrides, and creates/revokes temporary `ShareLink`s.
   - **Group `SPECTATOR`:** Read-only observer inside that Group. Views live Group map pins, chat, trails, places, Moments, and Group Trips, and **may RSVP (`GOING | MAYBE | DECLINED`) to Group Trips**, but is suppressed from location broadcasts, snapshots, and trails, cannot create/edit/pin/unpin/snapshot/delete Group Trips, cannot request or accept `EXACT` check-ins, and cannot create `ShareLink`s for that Group.

3. **Scoped & External Actors (Lowest Privilege)**
   - **Public `ShareLink` Guest (`/share/[token]`):** Unauthenticated participant possessing a valid non-revoked, non-expired share token. Sees **only** the creator's `PrivacyMode`-filtered location and (when `allowGuestSharing` is enabled) peer guests holding `(guestId, guestSecret)` on that exact token—never any private Group member or Group data.
   - **Scoped HTTP Tracker Client (`TrackerToken` `trk_...`):** Authenticates only location ingestion endpoints (`OwnTracks`, `Overland`, or `/api/realtime/locations`) for its owning Account without access to REST/Admin/Chat/UI routes.
