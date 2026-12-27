# farmS — Existing Architecture Audit

**Audit date:** 2026-12-24 · **Repository:** `C:\Users\PC\Desktop\ktx-main`
**Project identity:** farmS (TX Limited platform) — preserved.

This document records what the repository actually is today, verified by reading the
source and by exercising the running service. It is the baseline for
`TARGET_ARCHITECTURE.md` and `MIGRATION_PLAN.md`.

---

## 1. Summary

farmS is a **Node.js 22 ESM monolith** with **no build step and no bundler**, serving a
**vanilla-JS single-page-ish frontend** and a **PostgreSQL 16** database.

| Attribute | Value |
|---|---|
| Runtime | Node.js 22 (ESM, `"type": "module"`) |
| Runtime dependencies | `pg` ^8.23.1, `geotiff` ^2.1.3 |
| Web framework | none — raw `node:http` with a hand-written router |
| Frontend | vanilla ES modules, no framework, no bundler, no TypeScript |
| Database | PostgreSQL 16, **no PostGIS**, **no spatial types** |
| Background jobs | in-process `setInterval` scheduler |
| Tests | 57 cases, Node's built-in `node:test` runner |
| CI | one GitHub Actions workflow (test + deploy to VPS) |
| Deploy | Docker (node:22-alpine) + Caddy 2 TLS reverse proxy, host-routed |

The most important positive finding: **the codebase already satisfies the core
architectural requirement of the target platform.** Band rasters are read as remote
cloud-optimised GeoTIFFs over HTTP range requests and only derived *values* are
persisted. The scene is never downloaded to the application server. That mechanism
was built in this session's Phase 3 and is the piece the new service must carry
forward rather than reinvent.

---

## 2. Repository layout

```
ktx-main/
├─ src/
│  ├─ shared/                 pure ES modules, executed in BOTH browser and Node
│  │  ├─ cropAdvisor.js       224  CROP_PROFILES, IDW aggregation, 4-factor scoring
│  │  ├─ farmHealthAI.js      727  health score, yield, prescriptions, attention zones
│  │  ├─ fieldNavigator.js     98  haversine, bearing, point-in-polygon
│  │  ├─ hausaLocalization.js  194  37-state Nigerian dialect detection, 10 locales
│  │  └─ utm.js                97  WGS84 <-> UTM (Snyder), sub-metre round-trip
│  ├─ web/
│  │  ├─ pages/               index, register, farms, tlog, biotx, techx, vmines, admin
│  │  ├─ js/
│  │  │  ├─ main.js            36  bootstrap only
│  │  │  ├─ core/             api.js, dom.js, offline.js
│  │  │  ├─ site/             header, slideshow, sectorPanel, previews, reviews,
│  │  │  │                    mobileApp, contact, heroCanvas
│  │  │  ├─ farms/            hub, walkMapper, satellite, navigator, aiHealth, insights
│  │  │  ├─ i18n/hausa.js     applyLanguage, dialect detection
│  │  │  ├─ forms/registration.js
│  │  │  ├─ tlog/tride.js
│  │  │  └─ admin.js         959  admin console controller (classic script)
│  │  └─ styles/index.css    1935  the single design system
│  └─ server/
│     ├─ index.js              HTTP bootstrap, host routing, route dispatch
│     ├─ config.js             .env loader, domain constants, production guard
│     ├─ http/                 security.js, body.js, respond.js, static.js, session.js
│     ├─ routes/               public, auth, farms, admin, tlog, ai, misc
│     ├─ services/             aiEngine, satelliteImagery, satelliteIndices,
│     │                        satelliteSync, tlogEngine, cropAdvisor, farmHealthAI
│     └─ db/                   pool, schema, migrations, seed, crypto, audit, index
├─ test/                       shared/ · server/ · web/  (57 node:test cases)
├─ assets/                     8 images
├─ deploy/vps-bootstrap.sh
├─ .github/workflows/deploy-vps.yml
├─ Dockerfile, docker-compose.yml, docker-compose.prod.yml, Caddyfile
├─ sw.js, manifest.webmanifest, capacitor.config.json
├─ package.json, README.md, DEPLOY.md
└─ .env.example, .env.production.example
```

### 2.1 Import rules that must survive the migration

`src/shared/*` is executed verbatim by the browser **and** by Node. Browser code
imports with absolute specifiers (`'/src/shared/cropAdvisor.js'`); Node code uses
relative specifiers (`'../../shared/cropAdvisor.js'`). The server serves
`/src/shared/**` and `/src/web/js/**` through an allowlist resolver with a path
containment check.

---

## 3. Runtime behaviour

### 3.1 Host routing

The server is reachable on one port and serves **two disjoint surfaces** chosen by
the `Host` header (`src/server/index.js`, `src/server/http/security.js`):

| Host | Surface | Content |
|---|---|---|
| `PUBLIC_DOMAIN` (default `localhost`) | public | landing page, registration, farmS workspace, public APIs |
| `ADMIN_DOMAIN` (default `admin.localhost`) | admin | admin console, admin APIs |
| anything else | — | `404` |

`/admin*` and `/api/admin*` return `404` on the public host; `/index.html` and
`/main.js` return `404` on the admin host. The admin surface additionally sends
`X-Robots-Tag: noindex, nofollow` and `X-Frame-Options: DENY`.

**Finding:** `parseHostHeader` prefers `x-forwarded-host` over `Host`
unconditionally. Behind a trusted proxy this is correct; if port 8080 is ever
directly reachable, a caller can set `X-Forwarded-Host: admin.localhost` and
obtain the admin surface. Gating this on an explicit `TRUST_PROXY` flag is
scheduled for the production-hardening phase.

### 3.2 Route table

Public host API:

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/health` | — | liveness + database name |
| GET | `/api/divisions` | — | division catalogue |
| GET | `/api/deployments` | — | deployment history |
| GET | `/api/mobile/links` | — | store URLs |
| POST | `/api/inquiries` | — | partnership enquiry |
| POST | `/api/users/register` | — | creates user + password + session |
| POST | `/api/auth/login` | — | farmer sign-in |
| POST | `/api/auth/logout` | — | farmer sign-out |
| GET | `/api/auth/me` | cookie | current farmer |
| GET | `/api/farms` | cookie | **own** farms only, with coordinates |
| POST | `/api/farms` | cookie | register farm, `owner_user_id` from session |
| GET | `/api/farms/historical-records` | — | regional reference data |
| GET | `/api/farms/satellite-history` | cookie | **own** farms' index records |
| GET | `/api/farms/satellite-sources` | — | basemap catalogue |
| GET | `/api/farms/satellite-scenes` | cookie | STAC scene discovery |
| GET | `/api/farms/satellite-sync-status` | — | scheduler status |
| POST | `/api/farms/:id/satellite-sync` | owner | sync **this** farm |
| POST | `/api/farms/recommend-crop` | — | polygon crop suitability |
| POST | `/api/farms/predict-health` | — | polygon health |
| POST | `/api/farms/ai-recommendations` | — | polygon prescriptions |
| GET | `/api/farms/:id/crop-recommendation` | owner | — |
| GET | `/api/farms/:id/observations` | owner | — |
| POST | `/api/farms/:id/observations` | owner | — |
| POST | `/api/farms/:id/observations/:obsId/resolve` | owner | — |
| POST | `/api/farms/:id/ai-sync` | owner | — |
| GET | `/api/farms/:id/ai-health` | owner | — |
| GET | `/api/farms/:id/ai-recommendations` | owner | — |
| GET | `/api/farms/:id/insights` | owner | composite insight payload |
| GET | `/api/tlog/dispatches` | — | dispatch list |
| POST | `/api/tlog/quote` | — | fare + ETA quote |
| POST | `/api/tlog/dispatches` | — | book dispatch |
| POST | `/api/tlog/dispatches/:id/status` | cookie, owner | advance status |
| GET | `/api/ai/config` | — | AI configuration |
| POST | `/api/ai/config` | admin | mutate AI configuration |

Admin host API: `POST /api/admin/login`, `POST /api/admin/logout`,
`GET /api/admin/session`, `GET /api/admin/config`, `GET|POST /api/admin/admins`,
`PATCH|DELETE /api/admin/admins/:id`, `GET /api/admin/audit-logs`,
`POST /api/admin/satellite-sync`, `GET /api/admin/health`,
`GET /api/admin/divisions`, `GET /api/admin/summary`, `GET /api/admin/inquiries`,
`DELETE /api/admin/inquiries/:id`, `GET /api/admin/farms`, `GET /api/admin/users`,
`GET /api/admin/sectors/:sector`, `GET /api/admin/telemetry`,
`POST /api/admin/telemetry`.

### 3.3 Authentication and authorisation

Two independent mechanisms:

- **Farmer sessions** — `tx_user_session` cookie. The token is random 32 bytes;
  only its **SHA-256 hash** is stored in `user_sessions`. Host-only, `HttpOnly`,
  `SameSite=Lax`, `Secure` in production, 30-day expiry. Revocable.
- **Admin sessions** — `tx_admin_session` cookie carrying
  `base64url(payload).base64url(HMAC-SHA256(payload, SESSION_SECRET))` with an
  8-hour expiry. Stateless, therefore **not revocable** — changing an admin's
  password does not invalidate outstanding cookies.

Ownership is enforced server-side on every farm-scoped route via
`farms.owner_user_id`. Cross-tenant access is covered by tests.

### 3.4 Rate limiting, CSRF, CORS

- In-memory fixed-window buckets: admin login 10/15 min, registration 30/5 min,
  farm registration 30/5 min. The map is never swept, so distinct client IPs
  grow it without bound.
- CSRF origin check applies to all state-changing admin-host requests. It passes
  when neither `Origin` nor `Referer` is present.
- CORS is host-scoped: the admin host allows credentials for its own origin, the
  public host allows its own origin without credentials.

---

## 4. Data model

13 tables, all `CREATE TABLE IF NOT EXISTS` plus one block of idempotent
`ALTER TABLE ... ADD COLUMN IF NOT EXISTS`. There are **no Alembic migrations**,
**no indexes beyond primary keys**, and **no spatial types**.

| Table | Purpose | Notes |
|---|---|---|
| `divisions` | four product divisions | seeded, always re-upserted |
| `users` | registered farmers | `password_hash`, `hausa_dialect`, `preferred_language` |
| `farms` | farm records | `coordinates JSONB`, `area_hectares`, `owner_user_id` |
| `farm_boundary_versions` | **absent** — no boundary history | required by the target spec |
| `crop_cycles` | **absent** — no planting/harvest dates | required by the target spec |
| `deployments` | delivery history | seeded with one orphaned `mining` row |
| `inquiries` | partnership enquiries | |
| `telemetry_logs` | operational metrics | |
| `field_historical_records` | regional reference observations | used by crop suitability |
| `farm_observations` | field observations | `farm_id` FK cascade |
| `satellite_imagery_history` | per-pass index values | `index_source` provenance column |
| `admin_accounts` | console operators | salted scrypt hashes, JSONB privileges |
| `admin_audit_logs` | audit trail | non-fatal writes |
| `farm_coengine_snapshots` | latest co-engine state per farm | |
| `tlog_dispatches` | TRide bookings | |
| `user_sessions` | farmer sessions | token hashes |

**Geometry storage:** `farms.coordinates` is a JSONB array of `{lat, lng}` pairs —
not GeoJSON, not a geometry type, and with no ring-closure or winding guarantee.
There is no spatial index, so "which farms does this acquisition footprint touch"
is an O(n) table scan.

**Area:** `farms.area_hectares` is supplied by the client. The frontend computed it
from canvas pixels with a hard-coded `2.2 * 2.2` metres-per-pixel constant. The
server stored it unverified.

---

## 5. Satellite data path

```
STAC search ──► Element84 Earth Search
  https://earth-search.aws.element84.com/v1/search
  collection: sentinel-2-l2a, public, no key
        │
        ▼
normalizeStacFeature()  ──► scene + band hrefs + raster:bands (scale/offset/nodata)
        │
        ▼
computeSceneIndices()  ──► sampleSceneBands()
        │                   HTTP range reads against
        │                   sentinel-cogs.s3.us-west-2.amazonaws.com (COG)
        │                   ├─ red    B04  10 m
        │                   ├─ nir    B08  10 m
        │                   ├─ green  B03  10 m
        │                   └─ rededge B05 20 m  (resampled to the 10 m grid)
        ▼
computeIndicesFromBands()
  NDVI = (NIR-RED)/(NIR+RED)
  NDRE = (NIR-REDEDGE)/(NIR+REDEDGE)
  NDWI = (GREEN-NIR)/(GREEN-NIR)
        │
        ▼
satellite_imagery_history  ──► values only, with index_source provenance
```

**What is real:** the STAC search, the range reads, the reflectance conversion
(`value * scale + offset` using the STAC `raster:bands` metadata), the index
formulas, the per-pixel grid sampler, and the UTM projection.

**What is simulated or missing:**

| Item | Status |
|---|---|
| NDVI / NDRE / NDWI | **real**, measured from band rasters (was a 0.72 baseline heuristic before Phase 3) |
| Land surface temperature | **hard-coded `30`** — Sentinel-2 has no thermal band; Landsat `lwir11` would give a real measurement |
| Cloud masking | **none** — only the scene-level `eo:cloud_cover` figure; no per-pixel mask |
| Land surface temperature | hard-coded `30` |
| 20 m rededge | **silently resampled** onto the 10 m grid; native resolution is not recorded per band |
| Pixel-level storage | **none** — only farm-level means are stored |
| Per-farm statistics | mean only; no min/max/std/median/percentiles/coverage |

**Measured performance on this machine:** a 64×64 pixel window over four bands
takes ~35 s with the reads running concurrently. The bottleneck is bandwidth to
the S3 bucket (≈48 KB/s measured), not the code. The COGs have **no overviews**,
so every window read pulls a full 1024×1024 tile per band.

**Provider comparison against Microsoft Planetary Computer** (verified against
the live catalogue in this audit):

| Property | Element84 (current) | Planetary Computer (target) |
|---|---|---|
| Asset keys | `red`, `nir`, `green`, `rededge1` | `B04`, `B08`, `B03`, `B05` |
| `raster:bands` scale/offset | present | present, per item |
| `proj:transform` / `proj:shape` | absent on items | **present on every asset** |
| Overviews | **none** | `preview` at 320 m |
| Per-pixel cloud mask | not exposed | `SCL` with 12 documented classes |
| Item catalogue snapshot | none | partitioned **GeoParquet** |
| Signing | not needed | SAS via SDK; S2 L2A itself is unsigned |
| Second sensor | none | `landsat-c2-l2` with real surface temperature |

---

## 6. Frontend

Vanilla ES modules, no build step, served statically.

- `index.html` hosts the real farmS workspace (`#farms-workspace`): walk-around
  boundary mapper, crop suitability preview, observation navigator with GPS
  guidance, Leaflet satellite map with Sentinel-2 scene strip, and the AI health
  panel. `farms.html` is a static brochure with no script tag.
- Offline-first: `localStorage` cache (`farms_offline_cache_v1`) plus a mutation
  queue (`farms_sync_queue_v1`) replayed on the `online` event. The service
  worker (`sw.js`, cache `farms-offline-v21`) precaches 33 shell URLs and serves
  network-first with cache fallback.
- Hausa / Nigerian localisation: 37-state dialect detection with 10 locales.
- Admin console (`admin.html` + `admin.js`): own stylesheet block, role and
  privilege model, sector partitions, audit log.

**Known geometry weakness:** the walk mapper converts canvas pixels to coordinates
with a fixed `0.00004°/px` and maps real GPS fixes onto arbitrary canvas slots
(`100 + (idx*90)%340`). Area comes from the `2.2 * 2.2` constant. Both are
placeholders, not geodesy.

---

## 7. Tests

57 cases across 9 files, using Node's built-in `node:test` runner with
`node:assert/strict`. No mocks library, no fixtures framework. Database-touching
tests inject a hand-written fake pool; network-touching tests inject a fake
`fetch`.

| File | Cases | Subject |
|---|---|---|
| `test/server/aiEngine.test.js` | 3 | AI config, Open-Meteo parsing, co-engine run |
| `test/server/cropAdvisor.test.js` | 6 | IDW weighting, crop recommendation |
| `test/server/farmHealthAI.test.js` | 9 | health scoring, yield, prescriptions |
| `test/server/satelliteImagery.test.js` | 5 | STAC payload, feature normalisation |
| `test/server/satelliteIndices.test.js` | 7 | band math, clamping, labelled fallback |
| `test/server/satelliteSync.test.js` | 2 | centroid, ingestion |
| `test/server/security.test.js` | 3 | scrypt hashing, AES-GCM PII, masking |
| `test/server/tlogEngine.test.js` | 2 | fare/ETA, driver assignment |
| `test/shared/fieldNavigator.test.js` | 4 | haversine, bearing, point-in-polygon |
| `test/shared/hausaLocalization.test.js` | 7 | dialect detection |
| `test/shared/utm.test.js` | 4 | zone selection, projection round-trip |
| `test/web/domContract.test.js` | 4 | DOM id contract, reachability, panel visibility |

**No integration test exercises a real satellite acquisition end to end.** The
real-data verification was performed manually during Phase 3.

---

## 8. Deployment

- `Dockerfile`: `node:22-alpine`, single stage, `COPY . .`, healthcheck against
  `http://localhost:8080/api/health`.
- `docker-compose.yml` (dev): `postgres:16-alpine` + app.
- `docker-compose.prod.yml`: `postgres:16-alpine` + app bound to `127.0.0.1:8080`
  + Caddy 2 on 80/443.
- `Caddyfile`: two vhosts (`PUBLIC_DOMAIN`, `ADMIN_DOMAIN`) both proxying to the
  same app, which does the host-based routing internally.
- CI: one workflow, `node --test backend/*.test.js` (bash glob) then SSH deploy.
- `.env`: `PORT`, `PUBLIC_DOMAIN`, `ADMIN_DOMAIN`, `DATABASE_URL`,
  `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `SESSION_SECRET`, `SAT_SYNC_INTERVAL_MS`.

**Operational findings:**

- The Docker healthcheck requests `localhost`, but `classifyHost` only treats
  `PUBLIC_DOMAIN` and `127.0.0.1` as public. In production
  (`PUBLIC_DOMAIN=yourdomain.com`) the healthcheck returns `404` and the
  container is reported unhealthy.
- No `.dockerignore`, so `COPY . .` ships the host `node_modules` and any local
  `.env` into the image.
- `package.json` has no `test` script; CI shells out to a bash glob that does not
  expand on Windows.
- `deploy/vps-bootstrap.sh` clones a hard-coded upstream URL and leaves
  `ADMIN_PASSWORD` as a literal placeholder.

---

## 9. Findings summary

### 9.1 Assets worth preserving

| Asset | Value |
|---|---|
| `src/shared/farmHealthAI.js` | 727 lines of interpretable agronomy rules — directly reusable as the target's "scientifically interpretable" intelligence layer |
| `src/shared/cropAdvisor.js` | IDW-weighted historical suitability |
| `src/shared/utm.js` | Verified WGS84↔UTM, sub-metre round-trip; the baseline for the Python CRS policy |
| `src/server/services/satelliteIndices.js` | Proves remote-COG windowed reads and value-only retention — the core architectural requirement |
| `src/shared/hausaLocalization.js` | Genuine product differentiator for the Nigerian market |
| `src/web/**` | Working, tested frontend with PWA offline support |
| `src/server/routes/admin.js` | Working privilege model and audit trail |
| `src/server/http/session.js` | Revocable, hash-stored farmer sessions — reusable by the Python service |

### 9.2 Deficiencies to remediate

| # | Finding | Severity |
|---|---|---|
| F-01 | No PostGIS; geometry is JSONB; no spatial index | High |
| F-02 | No boundary history, no crop cycles | High |
| F-03 | Area is client-supplied and computed from a magic constant | High |
| F-04 | No geometry validation (self-intersection, coordinate range, duplicates) | High |
| F-05 | Pixel-level values are not retained; only farm-level means | High |
| F-06 | No per-pixel cloud mask; scene cloud cover only | High |
| F-07 | 20 m rededge silently resampled to 10 m without recording native resolution | Medium |
| F-08 | Land surface temperature hard-coded to `30` | Medium |
| F-09 | Indices limited to NDVI/NDRE/NDWI; no NDMI, EVI or SAVI | Medium |
| F-10 | Single provider, single sensor, no Landsat | Medium |
| F-11 | Synchronous processing on the request path; no job model, no retries, no idempotency | Medium |
| F-12 | In-process scheduler; no Celery/Redis | Medium |
| F-13 | Admin session is stateless and therefore not revocable | Medium |
| F-14 | `x-forwarded-host` trusted unconditionally | Medium |
| F-15 | No DB indexes beyond primary keys; unbounded rate-limit map | Medium |
| F-16 | Docker healthcheck fails in production; no `.dockerignore` | Medium |
| F-17 | No monitoring, no metrics, no structured logging | Medium |
| F-18 | Documentation limited to README + DEPLOY.md | Low |
| F-19 | `AI_TRANSLATIONS` covers only 7 UI strings; the rest of the workspace is English-only | Low |
| F-20 | Seed writes an orphaned `deployments.division_slug = 'mining'` row | Low |

---

## 10. Conclusion

farmS is a credible working prototype with a genuinely valuable core: real remote
raster access, real agronomic rules, real Nigerian localisation, and a working
offline-capable frontend. Its deficiencies are structural rather than cosmetic —
there is no spatial database, no pixel-level storage, no background job system,
and no provider abstraction.

The transformation is therefore **additive rather than corrective**: the Python
service extends the platform into the geospatial domain while the existing Node
service keeps farm management, the admin console and dispatch working throughout.
