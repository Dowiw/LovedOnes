# Developer Testing Guide

Exact steps to verify the **container stack**, the **web frontend**, the **automated test suite**, and the **mobile client**.

---

## 1. Full Stack Verification

### Step 1 — Validate & Start the Stack

Stop `infra/docker/docker-compose.dev.yml` first if it is running so ports don't collide, then launch the stack with a single command:

```bash
# Validate Compose files
docker compose config -q \
  && docker compose -f docker-compose.yml -f infra/docker/docker-compose.cloud.yml config -q \
  && docker compose -f infra/docker/docker-compose.dev.yml config -q

# Ensure dev stack is down, then initialize .env (if absent), build, and start
docker compose -f infra/docker/docker-compose.dev.yml down
./bin/start
```

### Step 2 — Check Container Health & Startup Logs

```bash
docker compose ps
```

All 7 default containers must be `Up` (with `lovedones-postgres` and `lovedones-redis` showing `(healthy)`):
- `lovedones-gateway` (`0.0.0.0:8080->80/tcp`, also serves `/tiles/*` directly)
- `lovedones-web-dashboard` (`3000/tcp` internal)
- `lovedones-auth-admin` (`4001/tcp` internal)
- `lovedones-realtime` (`4002/tcp` internal)
- `lovedones-postgres` (`5432/tcp` internal)
- `lovedones-redis` (`6379/tcp` internal)
- `lovedones-system-updater` (`4010/tcp` internal)

*(Optional standalone range server: `docker compose --profile standalone-maps up -d map-service`)*

Check startup logs for clean listeners and zero Redis/Postgres errors:

```bash
docker compose logs --tail=30 auth-admin-service realtime-service web-dashboard gateway
```

Expected lines:
- `auth-admin-service listening` (`port: 4001`)
- `realtime-service listening` (`port: 4002`)
- `web-dashboard` → `✓ Ready`

### Step 3 — Verify Every Gateway Route (`http://localhost:8080`)

Run these checks against the reverse proxy gateway ([infra/caddy/Caddyfile](../infra/caddy/Caddyfile)):

```bash
# 1. Next.js HTML pages return 200 OK
curl -sI http://localhost:8080/
curl -sI http://localhost:8080/join
curl -sI http://localhost:8080/admin
curl -sI http://localhost:8080/admin/invites

# 2. Next.js CSS/JS static bundle resolves via standalone server
ASSET=$(curl -s http://localhost:8080/ | grep -oE "/_next/static/[^\"']+" | head -n 1)
curl -sI "http://localhost:8080${ASSET}"

# 3. Map service serves style.json and HTTP 206 Partial Content byte ranges
curl -sI http://localhost:8080/tiles/style.json
curl -sSi -H "Range: bytes=0-7" http://localhost:8080/tiles/region.pmtiles | head -n 12
# Expect: HTTP/1.1 206 Partial Content, Accept-Ranges: bytes, Content-Range: bytes 0-7/...

# 4. Gateway -> auth-admin-service proxy works (expects JSON 404 from Fastify)
curl -sSi http://localhost:8080/api/auth/invites/nonexistent

# 5. Gateway -> realtime-service Socket.io handshake works (expects HTTP 200)
curl -sSi "http://localhost:8080/socket.io/?EIO=4&transport=polling"
```

### Step 4 — Verify Persistence & Remote Ingress (Optional)

- **Restart persistence:** After creating a user/group in Section 2, run `docker compose restart`, refresh `http://localhost:8080/`, and confirm your account/group/messages persist via the database volume.
- **Reset to a fresh empty DB (if needed before a clean test):**
  ```bash
  docker compose down -v
  ./bin/start
  ```
  *(Warning: `-v` deletes all database, broker, and gateway data volumes.)*

#### Using Cloudflare (Optional Tunnel Profile)
- Set `CLOUDFLARE_TUNNEL_TOKEN` and `PUBLIC_SERVER_URL=https://<your-domain>` in `.env`, run `docker compose --profile tunnel up -d`, inspect `docker compose logs --tail=20 cloudflared` for registered connections, and open `https://<your-domain>/`.

---

## 2. Exact Frontend Testing Steps (`http://localhost:8080`)

Use **two browser sessions** side by side:
- **Window A (Normal browser):** Host Admin
- **Window B (Incognito / Private browser):** Invited Member

### Step 1 — Register the First Host Admin & Create a Group (Window A)

1. Open `http://localhost:8080/` (or your public domain).
2. Click **`Need an account? Register here`** to switch to registration mode (**`Create your LovedOnes account`**).
3. Enter Email (`admin@example.com`), Username (`HostAdmin`), Password (at least 8 characters), and submit.
4. Confirm the top bar shows `HostAdmin` with badge **`HOST_ADMIN`** and navigation links **`Live Map & Chat`**, **`Admin Telemetry`**, and **`QR Invites`**.
5. In the left sidebar under Groups, type `Family` into **`New group name...`** and click **`Add`**. Confirm `Family` becomes selected.

### Step 2 — Create & Redeem an Invite (Window A → Window B)

1. In Window A, click **`QR Invites`** in the top nav (`/admin/invites`).
2. Select Group **`Family`**, keep Role `MEMBER`, and click **`Create QR Invite`**.
3. Confirm both a QR image and **`Web Invite Link`** appear (check that the URL host matches `PUBLIC_SERVER_URL` in `.env`, e.g., `http://localhost:8080/join?token=inv_...` or your public `https://` origin).
4. Click **`Copy`** on **`Web Invite Link`**.
5. Paste and open that URL in **Window B (Incognito)** (`/join?token=inv_...`).
6. Verify the **`Group Invite`** card displays `Family` and role `MEMBER`.
7. Fill in Email (`member@example.com`), Username (`Alex`), Password, and click **`Register & Join Group`**.
8. Confirm Window B redirects to `/` showing `Alex` (`USER` badge — no `Admin Telemetry` or `QR Invites` nav tabs) with `Family` selected.

### Step 3 — Verify Live Location Pings, Privacy Modes & Chat

1. In **Window A**, click **`Send Test GPS Ping`** under **Foreground Web Beacon** (or click **`Start Web Geolocation`** and allow browser location access).
2. Verify in **Window B** (without refreshing):
   - **`Visible Members`** increments and lists `HostAdmin` with coordinates and a green **`EXACT`** badge.
   - A marker appears on the MapLibre canvas (click the member card to center on it).
3. In **Window A**, switch **Privacy Mode** from **`EXACT`** → **`FUZZED`**, then click **`Send Test GPS Ping`** again.
   - Verify **Window B** updates `HostAdmin`'s badge to amber **`FUZZED`** and shifts the coordinates to the ~1 km snapped grid cell.
4. In **Window A**, switch **Privacy Mode** to **`GHOST`**, then click **`Send Test GPS Ping`**.
   - Verify `HostAdmin`'s coordinates do not appear in Window B (and reloading Window B keeps `HostAdmin` hidden in **`Visible Members`**).
5. In **Window B**, type `Hello from Alex` in **`Message group...`** and click the send button.
   - Verify the message appears immediately in **Window A** and persists in both windows after a page refresh.

### Step 4 — Verify Admin Telemetry & Live Log Stream (Window A)

1. In **Window A**, click **`Admin Telemetry`** (`/admin`).
2. Verify the cards populate: **`Log Disk Usage`** (showing `Limit` and `%`), database size, total location points, active sockets, and the per-user breakdown table showing `HostAdmin` and `Alex`.
3. Confirm the **Live Log Terminal** connects via WebSocket and displays recent NDJSON logs; trigger a **`Send Test GPS Ping`** or chat message in **Window B** and confirm new log entries stream into `/admin` automatically.
4. Confirm **Window B (`Alex`)** gets **`HOST_ADMIN Access Required`** if navigating directly to `http://localhost:8080/admin`.

### Step 5 — Browser DevTools Check (`F12`)

With DevTools → **Network** open on `/` and `/admin`:
- Filter **WS**: confirm a `101 Switching Protocols` connection to `/socket.io/?EIO=4&transport=websocket` on `/`, and `/api/admin/logs/stream?token=...` on `/admin`.
- Filter **Fetch/XHR**: confirm `/tiles/region.pmtiles` requests receive `206 Partial Content` (or `200` on `style.json`) with no `404`/`500` console or asset errors.

---

## 3. Automated Test Suite (`pnpm test`)

### Fast In-Process Unit & Domain Tests (No External Services Needed)

```bash
pnpm --filter @loved-ones/shared test                                                              # 5 files, 58 tests
pnpm --filter @loved-ones/map-service test                                                         # 1 file, 1 test
pnpm --filter @loved-ones/web-dashboard test                                                       # 12 files, 47 tests
pnpm --filter @loved-ones/mobile-app test                                                          # 4 files, 41 tests
pnpm --filter @loved-ones/auth-admin-service exec vitest run \
  src/__tests__/auth-group-module.test.ts \
  src/__tests__/admin-policies-and-schedule.test.ts \
  src/__tests__/dev-impersonation.test.ts \
  src/__tests__/forgot-password.test.ts \
  src/__tests__/map-regions.test.ts \
  src/__tests__/sound-library.test.ts                                                              # 6 files, 21 tests
pnpm --filter @loved-ones/realtime-service exec vitest run \
  src/__tests__/realtime-module.test.ts \
  src/__tests__/media-video.test.ts \
  src/__tests__/push-notifications.test.ts \
  src/__tests__/road-trail-matcher.test.ts \
  src/__tests__/share-links.test.ts                                                                # 5 files, 29 tests
```

### Full Build, Typecheck & Postgres/Redis Integration Tests

Integration tests in `@loved-ones/db`, `auth-admin.test.ts`, and `realtime.test.ts` connect to `localhost:5432` and `localhost:6379` (exposed by `infra/docker/docker-compose.dev.yml`):

```bash
# 1. Stop default stack cleanly (keep pgdata) and start dev backing stores
docker compose down
docker compose -f infra/docker/docker-compose.dev.yml up -d --wait postgres redis

# 2. Build, typecheck, and run all 38 test files (214 tests)
pnpm build
pnpm typecheck
pnpm test

# 3. Restore the default stack on :8080
docker compose -f infra/docker/docker-compose.dev.yml down
./bin/start
```

> **Database isolation & parallelism note:**
> - `auth-admin.test.ts` drops and recreates `lovedones_test_auth` (Redis DB `/1`) and `realtime.test.ts` drops and recreates `lovedones_test_realtime` (Redis DB `/2`).
> - `@loved-ones/db` integration tests (`db.test.ts`, `seed.test.ts`, `trips.test.ts`) share `DATABASE_URL` (default `lovedones`) and clean up their synthetic rows after running. When invoking Vitest directly on `@loved-ones/db`, pass `--no-file-parallelism` so concurrent `runMigrations()` DDL statements do not deadlock:
>   ```bash
>   pnpm --filter @loved-ones/db exec vitest run --no-file-parallelism
>   ```

### Test Inventory (38 files · 214 tests)

| Package | Files | Tests | Dependencies | Key Coverage |
| :--- | :---: | :---: | :--- | :--- |
| [`@loved-ones/shared`](../packages/shared/src/__tests__/) | 5 | 58 | In-process | Zod schemas (`shared.test.ts`), privacy fuzzing, `pino-roll`, JWT tokens, OwnTracks/Overland, media/Moment schemas (`media.test.ts`), map clustering (`map-clustering.test.ts`), Material 3 customization (`m3-customization.test.ts`), Group Trip schemas & storage pool validation (`trips.test.ts`) |
| [`@loved-ones/db`](../packages/db/src/__tests__/) | 3 | 15 | Postgres (`:5432`) | PostGIS migrations (`0001_init.sql`, `0002_trips.sql`), idempotent GPS inserts, spatial trails, check-ins & `ST_DWithin` geofences (`db.test.ts`), idempotent demo seeding (`seed.test.ts`), Group Trip CRUD, RSVPs, unique-byte quota accounting, atomic rollback, retention guards & tombstoning (`trips.test.ts`) |
| [`@loved-ones/map-service`](../apps/map-service/src/__tests__/) | 1 | 1 | Local `infra/tiles` | `style.json` and `HTTP 206` byte ranges on `region.pmtiles` (`map-service.test.ts`) |
| [`@loved-ones/auth-admin-service`](../apps/auth-admin-service/src/__tests__/) | 7 | 22 | 6 in-process, 1 Postgres + Redis | First-user `HOST_ADMIN`, atomic invites, RBAC `403`, tracker tokens (`auth-group-module.test.ts`), feature policies & update schedule (`admin-policies-and-schedule.test.ts`), Sound Library packs & uploads (`sound-library.test.ts`), map regions (`map-regions.test.ts`), recovery codes (`forgot-password.test.ts`), dev impersonation (`dev-impersonation.test.ts`), E2E auth + `/api/admin/telemetry` + live log WS (`auth-admin.test.ts`) |
| [`@loved-ones/realtime-service`](../apps/realtime-service/src/__tests__/) | 6 | 30 | 5 in-process, 1 Postgres + Redis | Privacy filtering, Null Island/accuracy/velocity guards, OwnTracks/Overland, `ETag`/`?since=`, trails, check-ins, places, Group Trips (`realtime-module.test.ts`), Moments & chat media (`media-video.test.ts`), Web Push (`push-notifications.test.ts`), road-matched trails & 5-minute dwell splits (`road-trail-matcher.test.ts`), guest `ShareLink`s (`share-links.test.ts`), live Socket.io + REST E2E (`realtime.test.ts`) |
| [`@loved-ones/web-dashboard`](../apps/web-dashboard/src/__tests__/) | 12 | 47 | In-process | Gateway/WS helpers (`api-helpers.test.ts`), admin telemetry & quota panels (`admin-resource-panels.test.ts`), M3 customization (`customization.test.ts`), group chat attachments & read cursors (`group-chat.test.ts`), cluster pills (`map-clustering-ui.test.ts`), map style/theme/viewport (`map-style-url.test.ts`, `map-theme.test.ts`, `map-viewport.test.ts`, `mobile-viewport.test.ts`), IndexedDB offline Moment queue (`offline-moment-queue.test.ts`), PWA Web Push (`pwa-push.test.ts`), Sound Library UI (`sound-settings.test.ts`) |
| [`@loved-ones/mobile-app`](../apps/mobile-app/src/__tests__/) | 4 | 41 | In-process | QR & `/join?token=...` onboarding, offline location queue, `pmtiles://` styles (`mobile.test.ts`), M3 mobile UI parity & controls (`mobile-ui-rehaul.test.ts`), SQLite offline Moment queue (`offline-moment-queue.test.ts`), Group Trips API client & stop/RSVP helpers (`trips-api.test.ts`) |

---

## 4. Testing the Mobile App (`apps/mobile-app`)

Because the mobile client bundles native map rendering (`@maplibre/maplibre-react-native`), install a custom **Development Build** rather than a generic sandbox runner:

1. **Build and install the development client** for your mobile target from `apps/mobile-app` using cloud or local native build tooling.
2. **Start the dev server** (pass `--tunnel` if your test device is not on the same local network):
   ```bash
   pnpm --filter @loved-ones/mobile-app start
   ```
3. **Test end-to-end on device:**
   - Scan the QR code from `/admin/invites` on `QrOnboardingScreen` and verify `serverUrl` binds automatically.
   - Verify map tiles load from `/tiles/region.pmtiles` (swap [`infra/tiles/region.pmtiles`](../infra/tiles/region.pmtiles) with a regional vector extract for street-level detail).
   - Enable background tracking, toggle offline/airplane mode for 1–2 minutes to buffer points and Moments locally, then reconnect and confirm queued points flush to `POST /api/realtime/locations` and queued Moments upload automatically.

---

## 5. Populated Dev Database Seeding & `./bin/dev` Perspective Switcher

### Seeding Demo Data & Bundled Offline Assets

Populate Postgres/PostGIS, Redis telemetry defaults, and `./infra/attachments` with multi-role Accounts, Groups, multi-modal `Trail`s + `Moment`s (photo/video), seeded `GroupTrip`s (`City Day Out`, `Ridge Lookout Ride`, and `Spring Lookout Archive` with stops, RSVPs, linked Moments, and trail snapshots), saved `Place`s, Group chat media (photo, voice memo, PDF) + read cursors, `CheckInRequest`s, active `Invite` + `ShareLink`, and `/admin` moderation queues:

```bash
# Option A: Start dev stack and seed in one command
./bin/dev --seed

# Option B: Seed an already-running dev stack directly
pnpm db:seed

# Option C: Seed the Docker Compose stack (or run ./bin/start --seed)
./bin/seed --compose
```

Common options (for both `pnpm db:seed -- ...` and `./bin/seed ...`):
- `--reset`: Removes only previously seeded demo records and demo media files while preserving any existing `HOST_ADMIN` Account and user-created data (refuses `NODE_ENV=production` or remote DB hosts unless `ALLOW_SEED_RESET=true`).
- `--assets-dir <path>`: Substitute custom local image/audio/PDF/MP4 files over the bundled fixtures in `packages/db/fixtures/`.
- `--demo-password <password>`: Override the shared dev password (`dev-password-123` by default).
- `--admin-username`, `--admin-email`, `--admin-password` (or `-y` / `--non-interactive` with `SEED_ADMIN_*`): Create the initial `HOST_ADMIN` non-interactively if the database does not already have one; existing `HOST_ADMIN` credentials are never overwritten.

Default seeded demo Accounts (shared password `dev-password-123` unless overridden):

| Username | Email | Roles & Groups | Default Privacy |
| :--- | :--- | :--- | :--- |
| `alice` | `alice@demo.lovedones.local` | `Family Circle` (`ADMIN`), `Weekend Escape` (`MEMBER`) | `EXACT` |
| `ben` | `ben@demo.lovedones.local` | `Family Circle` (`MEMBER`), `Weekend Escape` (`ADMIN`) | `FUZZED` |
| `clara` | `clara@demo.lovedones.local` | `Family Circle` (`MEMBER`), `Weekend Escape` (`MEMBER`) | `EXACT` |
| `david` | `david@demo.lovedones.local` | `Family Circle` (`SPECTATOR`) | `GHOST` |
| `elena` | `elena@demo.lovedones.local` | `Weekend Escape` (`MEMBER`) | `EXACT` |

Active seeded invite code: `DEV-FAMILY-INVITE-2026` · Active ShareLink: `/share/DEV-WEEKEND-SHARE-2026`

### Using the `./bin/dev` Dev/Prod User-Perspective Switcher

1. Start the local dev stack with `./bin/dev` (which exports `ALLOW_DEV_IMPERSONATION=true` and `NEXT_PUBLIC_DEV_TOOLS=true` exclusively in development).
2. Use the floating **Dev** bar to switch instantaneously to any seeded Account (`HOST_ADMIN`, Group `ADMIN`, `MEMBER`, `SPECTATOR`, `EXACT`/`FUZZED`/`GHOST`), `Guest (ShareLink)`, or **Logged-out** view via dev-only JWT impersonation.
3. Click **Prod** on the Dev bar (or press `Alt+Shift+D`) to hide all Developer chrome and view the exact `./bin/start` UI and RBAC/`PrivacyMode` perspective for that selected user. Click the discreet top-edge **Dev** tab (or press `Alt+Shift+D`) to return to Developer mode.
4. In `./bin/start` (`NODE_ENV=production`), `/api/auth/dev/*` endpoints are unmounted and the Dev bar is excluded from the build.

