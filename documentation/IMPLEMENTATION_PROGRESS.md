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
| 1 | Core foundation (FastAPI, PostGIS, SQLAlchemy, Alembic, CRS, geometry, auth) | Next |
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
