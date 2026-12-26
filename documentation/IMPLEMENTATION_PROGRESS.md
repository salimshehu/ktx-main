# farmS — Implementation Progress

Running log of the production architecture transformation. Each phase records what
was inspected, what changed and why, the files touched, database changes, the
tests executed and their results, outstanding issues, and the next phase.

**Project:** farmS (TX Limited platform) — identity preserved.
**Primary satellite platform:** Microsoft Planetary Computer.
**Plan:** `documentation/architecture/MIGRATION_PLAN.md`.

---

## Status

| Phase | Scope | State |
|---|---|---|
| 0 | Repository audit and documentation | **Complete** |
| 1 | Core foundation (FastAPI, PostGIS, SQLAlchemy, Alembic, CRS, geometry, auth) | **Complete** |
| 2 | Planetary Computer integration | Next |
| 3 | Multi-resolution output and object storage | Planned |
| 4 | Automated ingestion (Celery + Redis) | Planned |
| 5 | Weather intelligence | Planned |
| 6 | Raster upload fallback | Planned |
| 7 | Agricultural intelligence | Planned |
| 8 | Production hardening | Planned |

---

## Phase 0 — Repository audit and documentation

**Completed:** 2026-12-24

### 1. What was inspected

- Full source tree of `src/shared`, `src/web`, `src/server`, `test`, `deploy`,
  `.github`, plus `Dockerfile`, both compose files, `Caddyfile`, `package.json`
  and both `.env` examples.
- Every route definition in `src/server/routes/`.
- The complete schema and seed logic in `src/server/db/`.
- The satellite path end to end: `satelliteImagery.js` → `satelliteIndices.js` →
  `satelliteSync.js` → `satellite_imagery_history` → the shared analysis engine.
- The live **Microsoft Planetary Computer** STAC catalogue: the `sentinel-2-l2a`,
  `landsat-c2-l2` and `sentinel-1-rtc` collections, one real Sentinel-2 item over
  Kano, and the SAS signing endpoint for the Sentinel-2 container.
- Git history and working-tree state.

### 2. What changed

- Committed the in-flight Node farmer-session and authorisation work so nothing
  was lost before the Python work began (`4bca677`).
- Wrote three architecture documents plus this progress log and an index:
  - `documentation/architecture/EXISTING_ARCHITECTURE_AUDIT.md`
  - `documentation/architecture/TARGET_ARCHITECTURE.md`
  - `documentation/architecture/MIGRATION_PLAN.md`
  - `documentation/IMPLEMENTATION_PROGRESS.md`
  - `documentation/README.md`

### 3. Why

The specification requires an audit of the real repository before any rewrite,
with an explicit gap analysis and a migration sequence. The audit also surfaced
that the existing code already satisfies the platform's central architectural
requirement — remote COG windowed reads with value-only retention — which
changes the migration from a rewrite into an extension.

### 4. Files created

```
documentation/architecture/EXISTING_ARCHITECTURE_AUDIT.md
documentation/architecture/TARGET_ARCHITECTURE.md
documentation/architecture/MIGRATION_PLAN.md
documentation/IMPLEMENTATION_PROGRESS.md
documentation/README.md
```

### 5. Files modified

None beyond the commit of already-written Node code.

### 6. Database changes

None.

### 7–8. Tests executed and results

`node --test test/**/*.test.js` → **57 passed, 0 failed**.
`node --check` across 67 source and test files → **0 failures**.

### 9. Key findings

1. **The satellite path is already remote.** `satelliteIndices.js` reads Sentinel-2
   band COGs over HTTP range requests and persists only index values. The scene is
   never downloaded. This is the requirement the new service must extend, not
   reinvent.
2. **Planetary Computer is materially better for this workload than the current
   provider.** Its items carry `proj:transform` and `proj:shape` per asset, so the
   farm's pixel window is computable from metadata alone without opening the
   raster. It also publishes a 320 m `preview` overview, per-pixel `SCL` cloud
   masks and a partitioned GeoParquet catalogue of every item. The current
   provider's COGs have **no overviews at all**.
3. **A hardcoded reflectance scale would corrupt Landsat.** Sentinel-2 uses
   `scale 0.0001, offset −0.1`; Landsat C2 L2 uses `scale 0.0000275, offset −0.2`.
   The band registry must therefore be driven by live STAC metadata.
4. **Landsat provides the only real surface temperature available.** `lwir11`
   carries kelvin with `scale 0.00341802, offset 149`, replacing the hard-coded
   `30` currently stored.
5. **Sentinel-1 RTC requires a Planetary Computer account**
   (`msft:requires_account: true`), so it is deferred behind an account gate and
   excluded from Phase 0–2 verification. No credentials were invented.
6. **The geometry model is the weakest link.** `farms.coordinates` is JSONB with
   no spatial index, no validity checking and no boundary history; the reported
   area is client-supplied and computed from a `2.2 × 2.2` constant.
7. **No pixel-level values are retained** — only farm-level means, with no
   min/max/std/median/coverage and no cloud masking.

### 10. Outstanding issues

- PostGIS is not installed on the current local PostgreSQL. The development
  database must move to `postgis/postgis:16-3.5` before any geospatial migration
  runs.
- The conda environment `farms` has not been created yet; the Python stack is
  not installed.
- The Python service does not exist yet.

### 11. Next phase

**Phase 1 — Core foundation.** Create the conda environment, enable PostGIS,
initialise Alembic against the existing schema with additive-only migrations,
and build `core/` (config, database, logging, security) and `geography/`
(crs, geometry, models, schemas, service) with the `/api/v1/farms` endpoints,
shared-session authentication and the Node proxy for `/api/v1/*`.

---

## Phase 1 — Core foundation

**Completed:** 2026-12-26

### 1. What was inspected

- The live Planetary Computer catalogue, the `sentinel-2-l2a` and
  `landsat-c2-l2` collection documents, a real Sentinel-2 item over Kano, and
  the SAS signing endpoint (Phase 0).
- The local PostgreSQL: version 16.15, PostGIS 3.6.2 **available but not
  installed**, 14 tables.
- The existing Node service's session and ownership model, to make sure the
  Python service resolves identity the same way.

### 2. What changed

**A new Python service** at `backend/`, owning the geospatial domain while the
Node service keeps farm management, the admin console and dispatch.

```
backend/
├─ app/
│  ├─ main.py                  FastAPI app, routers, domain error handler
│  ├─ core/                    config, database, logging, security, errors
│  ├─ identity/                User, UserSession, AdminAccount, Organisation
│  ├─ geography/               crs, geometry, models, schemas, service
│  └─ api/v1/                  health, farms
├─ alembic/versions/0001_geospatial_foundation.py
├─ tests/                      conftest, test_geometry, test_crs, test_api_farms
├─ pyproject.toml  requirements.txt  Dockerfile  .dockerignore
```

**One identity across both services.** The Python service resolves the *same*
`tx_user_session` cookie by reading the *same* `user_sessions` table, so
ownership means the same thing on either side and there is no second token
exchange. The Node service proxies `/api/v1/*` to it, so the browser still
sees one origin and one cookie.

**The migration is additive and reversible.** It adds `farms.boundary` (a
PostGIS geometry with a GiST index) alongside the legacy JSONB column, backfills
the geometry from the legacy ring — closing the ring explicitly, because the
legacy data does not repeat its first point — and records the area the client
originally claimed in `farm_boundary_versions.legacy_area_hectares` so
`alembic downgrade base` restores the original values exactly. It also adds the
boundary-history and crop-cycle tables.

**Geometry is now measured on the server.** The area is computed from the
WGS84 ellipsoid and never accepted from the client. The Node service's farm
insert writes the same geometry and measures the same area, so the two
representations cannot drift.

**Deployment.** `docker-compose.yml` and `docker-compose.prod.yml` now use
`postgis/postgis:16-3.5` and run the geospatial service alongside the Node
service, applying the Alembic migrations before starting Uvicorn. A root
`.dockerignore` keeps the host `node_modules` and any local `.env` out of the
image.

### 3. Why

The specification requires PostGIS geometry, boundary history, server-side area
and ownership checks on every farm-scoped route, and a Python geospatial
service beside the working Node service. Splitting the services this way lands
the geospatial stack where it belongs without rewriting working features.

### 4. Files created

```
backend/app/{__init__,main}.py
backend/app/core/{__init__,config,database,logging,security,errors}.py
backend/app/identity/{__init__,models}.py
backend/app/geography/{__init__,crs,geometry,models,schemas,service}.py
backend/app/api/{__init__}.py  backend/app/api/v1/{__init__,health,farms}.py
backend/alembic/{env.py,script.py.mako}
backend/alembic/versions/0001_geospatial_foundation.py
backend/tests/{conftest,test_geometry,test_crs,test_api_farms}.py
backend/{pyproject.toml,requirements.txt,Dockerfile,.dockerignore,alembic.ini}
documentation/deployment/DEVELOPMENT_SETUP.md
.dockerignore
```

### 5. Files modified

```
src/server/config.js                     FARM_API_URL
src/server/http/body.js                  readRawBody
src/server/http/proxy.js                 NEW: /api/v1 proxy to the geospatial service
src/server/index.js                      route /api/v1/* to the proxy
src/server/routes/farms.js               write the PostGIS geometry and a measured area
src/server/db/capabilities.js            NEW: PostGIS detection, coordinates -> WKT
docker-compose.yml                       PostGIS image + geospatial service
docker-compose.prod.yml                  PostGIS image + geospatial service
```

### 6. Database changes

- `CREATE EXTENSION postgis` (installed by a database owner; the application
  role is not a superuser).
- `farms.boundary geometry(Polygon, 4326)` + GiST index; `farms.owner_user_id`
  index.
- `farm_boundary_versions` — immutable boundary history with the measured area,
  the method, the UTM zone, the source and the legacy area.
- `crop_cycles` — planting and harvest dates.
- `organisations` — tenant grouping.
- `farms.area_hectares` recomputed from the geometry.

**The audit's area finding is confirmed by the migration.** The client-supplied
areas were badly wrong: farm 1 was 14.80 ha against a measured 14.99 ha, but
farm 2 was **10.87 ha against 43.31 ha** and farm 3 was **9.20 ha against
36.65 ha** — off by a factor of four, because the frontend derived the area
from canvas pixels with a fixed `2.2 x 2.2` metres-per-pixel constant.

### 7–8. Tests executed and results

- `node --test test/**/*.test.js` → **57 passed, 0 failed**.
- `python -m pytest -q` (backend) → **37 passed, 0 failed**.
- `alembic upgrade head` → applied; `alembic downgrade base` → applied, and
  the farms' areas were confirmed restored to their original 14.80 / 10.87 /
  9.20 values; `alembic upgrade head` re-applied.
- End-to-end through the Node proxy: an unauthenticated `/api/v1/farms` → 401;
  a session issued by the Node service authorises the geospatial API through
  the proxy; `POST /api/v1/farms` → 201 with a server-measured area of 19.27 ha,
  UTM zone 32 and one recorded boundary version.

The Python suite found four real defects during development, all fixed:
`Transformer.transform` is not a geometry transformer; a GeoJSON `Feature` was
not dispatched; the fingerprint was not canonical across winding order; and
the perimeter was being measured in degrees rather than metres.

### 9. Outstanding issues

- Pixel-level storage is still on the farm-level means; the `pixel_datasets`
  and `farm_statistics` tables arrive in Phase 2.
- The Node service still computes a legacy area for farms it inserts on a
  database without PostGIS. On a PostGIS database it writes the geometry and
  the measured area.
- The `admin.js` console is still a classic script rather than a module.
- PostGIS must be installed by a database owner; the migration says so
  explicitly rather than failing with a raw permission error.

### 10. Notes for this machine

- The `conda` libmamba solver crashes on this host when invoked through
  `cmd /c`. Invoking `conda.exe` directly works, and installing the wheels
  with `pip` inside the environment is faster and more reliable.
- `NODE_ENV=production` is set in the shell, so the Node service treats the
  session secret and admin password as production values and refuses to start
  with the known defaults. The local `.env` sets real values.
- The local PostgreSQL does not offer SSL, so `DATABASE_SSL=false` is required.

### 11. Next phase

**Phase 2 — Planetary Computer integration.** The provider adapter
(`satellite/base.py`, `satellite/planetary_computer.py`, `stac_catalogue.py`,
`acquisition_search.py`, `asset_access.py`, `band_registry.py`, `indices.py`,
`quality.py`, `extraction.py`), the pixel and statistics tables behind a
storage adapter, and the `/api/v1/satellite` endpoints — verified against a
real Sentinel-2 acquisition over a Kano farm, with the values checked against
an independent Rasterio calculation and the bytes transferred checked to prove
no full-scene download.
