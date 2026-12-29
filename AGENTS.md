# AGENTS.md — Development Rules & Execution Guide

Read [`docs/SPEC.md`](docs/SPEC.md) as the single source of truth for schemas, services, actor/role hierarchy, logging, telemetry, and monorepo boundaries, and [`docs/GLOSSARY.md`](docs/GLOSSARY.md) for canonical domain terminology.

## Cross-Platform Development & Scaling Rules

The stack targets Linux, macOS, and Windows (WSL2) workstations as well as `amd64` and `arm64` servers and cloud hosts:

1. **Multi-Arch & External Backing Stores:** Both Compose stacks default to `postgis/postgis:16-3.4-alpine` (`amd64`), support overriding `POSTGIS_IMAGE=imresamu/postgis:16-3.4-alpine` for native `arm64` hosts (ARM workstations, cloud instances, and SBCs), and accept external `DATABASE_URL` / `REDIS_URL` endpoints for managed or horizontally scaled deployments.
2. **Filesystem Hygiene:** Keep the repository on the host's native Linux filesystem rather than a virtualized host share (e.g., `/mnt/c/...` on WSL2) so container mounts and file-watching stay fast.
3. **Mobile Testing Across Host OSes:** Because `@maplibre/maplibre-react-native` (v11+) includes custom native C++ code, it cannot run inside a generic sandbox runner. Compile a custom **Development Build** once via cloud or local native build tooling, install it on a device, and connect to the dev bundler over LAN or tunnel.

## Monorepo Architecture & Package Ownership

- `packages/shared` (`@loved-ones/shared`): Zod validation schemas (including Group Trips, Moments, clustering, M3 customization), TypeScript types, privacy fuzzing (`EXACT`, `FUZZED`, `GHOST`), 3-way Pino logger (`STDOUT`, `pino-roll`, Redis `logs:ring` + `logs:stream`), and Redis telemetry helpers.
- `packages/db` (`@loved-ones/db`): PostGIS SQL migrations (`0001_init.sql`, `0002_trips.sql`), Drizzle ORM schema, deterministic demo seeders, and PostGIS spatial + telemetry + Trip Storage Pool query helpers.
- `apps/auth-admin-service`: Fastify REST + WebSocket service (`:4001`) handling Argon2id auth, JWT tokens, group RBAC, QR invite payloads, Sound Library, feature policies, `/api/admin/telemetry`, and live log streaming.
- `apps/realtime-service`: Fastify + Socket.io + Redis adapter (`:4002`) handling GPS batch ingestion, privacy enforcement, Moments, Group Trips, check-ins, geofenced places, and group chat (attachments + read cursors).
- `apps/map-service`: HTTP Range Request (`Accept-Ranges: bytes`) server for `.pmtiles` archives, MapLibre styles, and glyphs (`:8080` internal / `:8085` local dev).
- `apps/web-dashboard`: Next.js App Router web portal (`Trails`, `Group Trips`, `Moments` + IndexedDB offline queue) + `/admin` console + `/join` invite + `/share/:token` guest flow (`:3000` default, or `WEB_PORT` via `./bin/dev`).
- `apps/mobile-app`: Expo React Native app with QR onboarding, SQLite offline location and Moment queues, background location tasks, Group Trips, offline PMTiles caching, and MapLibre native rendering.

## Commit & Verification Discipline

- Before implementing any requested feature or bug fix, fetch `origin/main` and create and check out a fresh branch (`git fetch origin && git checkout -b <type>/<short-name> origin/main`) before editing files; never commit feature work directly onto `main`, detached `HEAD`, or an unrelated branch.
- Run `pnpm typecheck`, `pnpm build`, and `pnpm test` before committing changes across packages. When running `@loved-ones/db` integration tests directly against the shared `lovedones` database, pass `--no-file-parallelism` (`pnpm --filter @loved-ones/db exec vitest run --no-file-parallelism`) to avoid concurrent `runMigrations()` DDL deadlocks.
- **Commit Every Mobile Change:** During mobile development (`apps/mobile-app`), commit each requested change on the active feature branch after checks pass so progress stays cleanly checkpointed and easy to bisect or roll back.
- **Verify Live `./bin/dev` Stack:** Always check changes against `./bin/dev` (and `./bin/dev --seed` / `pnpm db:seed` when testing populated data, media, or role/privacy UI): confirm `infra/docker/docker-compose.dev.yml` (`postgres`, `redis`, `gateway`) comes up healthy, `map-service`, `auth-admin-service`, `realtime-service`, and `web-dashboard` start and compile cleanly with zero runtime/Next.js/Caddy proxy errors, and interactive auth + **Dev ↔ Prod** user-perspective switching work as expected.
- Do not bypass Zod validation or privacy mode filtering (`EXACT`, `FUZZED`, `GHOST`) in any client or service layer.
- **Check Docker Cache Before Container Rebuilds:** Before rebuilding Docker images—and especially when retrying a failed or aborted build—run `docker system df` to inspect BuildKit cache and dangling images. Prune stale BuildKit cache (`docker builder prune`) or dangling layers (`docker image prune`) when oversized, build only the targeted service (`docker compose build <svc> && docker compose up -d --no-deps <svc>`), and never prune volumes automatically so Postgres, media, and PMTiles data remain intact.

## Responsive UI, Compactness & Layering Discipline

- **Check Compactness & Overlap Across Viewport Sizes:** Whenever adding a new UI element, expanding/resizing an existing component, or introducing controls/modals/drawers, always check layout compactness, safe-area clearance, and z-index layering across **phone, tablet, and desktop** viewports so expanded panels or composers render cleanly on top of background chrome and never get blocked by floating map widgets (e.g., compass/north controls, zoom controls, bottom switchers, or action buttons like Chat Send).

## Audit Logging Discipline (`/admin` Live Log Terminal)

- **Record Every User & Admin Action:** Every state-changing user action, guest action, and admin action across all services—including `HOST_ADMIN` and Group `ADMIN` actions (auth/onboarding, profile/password/recovery changes, invites, registration approvals/denials, account removals, group/role/privacy changes, tracker tokens, GPS ingestion, chat, check-ins, geofenced places, guest share links, Web Push subscriptions/tests, map downloads/deletions, log retention/pruning, and system updates)—MUST emit a structured `logger.info({ action, userId, username, ... }, humanReadableMessage)` entry through the shared 3-way Pino logger (`@loved-ones/shared/logger`).
- **Live Admin Visibility:** Entries logged this way automatically write to `STDOUT`, rotate to disk (`pino-roll`), and stream via Redis `logs:ring` + `logs:stream` to the Host Admin `/admin` Live Log Terminal.
- **No Secrets in Logs:** Never log passwords, raw JWTs, tracker/invite/share-link secret tokens, recovery codes, `guestSecret`, or push encryption keys (`p256dh`/`auth`).
