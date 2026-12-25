# farmS — Migration Plan

**Date:** 2026-12-24 · **Plan status:** Phase 0 in progress
**Companion documents:** `EXISTING_ARCHITECTURE_AUDIT.md`, `TARGET_ARCHITECTURE.md`

---

## 1. Scope of this pass

This pass covers **Phase 0, Phase 1 and Phase 2** of the nine-phase programme:

| Phase | Outcome | Gate |
|---|---|---|
| 0 | Repository audit, architecture documents, gap analysis, progress log | Documents complete; existing service still green |
| 1 | FastAPI/PostGIS/SQLAlchemy/Alembic foundation: CRS, geometry validation, area, boundary versions, shared-session auth, farm APIs, Node proxy | pytest green, `npm test` green, Node service unaffected |
| 2 | Planetary Computer adapter: discovery, signing, remote COG extraction, indices, cloud masking, statistics, storage, satellite APIs | Real extraction over a Nigerian farm verified against an independent Rasterio calculation |

Phases 3–8 follow in later passes. The sequence and their gates are recorded in
§5 so the roadmap is complete even though execution is incremental.

---

## 2. Gap analysis

| # | Area | Existing | Recommended | Required modifications | Risk | Dependencies | Priority |
|---|---|---|---|---|---|---|---|
| G-01 | Runtime | Node 22 ESM, raw `node:http` | Python 3.11 + FastAPI + Uvicorn | New Python service beside the Node service; Node keeps farm mgmt, admin and dispatch | Two runtimes to maintain and deploy | conda env, Docker | **P1** |
| G-02 | Satellite provider | Element84 Earth Search, unsigned public COGs | Microsoft Planetary Computer | New provider adapter; Element84 retained as a secondary adapter | Element84 COGs have **no overviews** and slow range reads; PC has a 320 m `preview` overview | PC SDK | **P2** |
| G-03 | Asset signing | Not required | `planetary-computer` SDK | Sign per request; refresh on expiry; never persist a signed URL | S2 L2A is unsigned; Landsat and S1 may require signing | PC SDK | **P2** |
| G-04 | Geometry storage | `farms.coordinates JSONB` | PostGIS `geometry(Polygon,4326)` | Additive column + GiST index + backfill from JSONB; JSONB kept one cycle | PostGIS not installed yet | PostGIS-enabled PostgreSQL | **P1** |
| G-05 | CRS handling | Ad-hoc UTM helpers in `src/shared/utm.js` | EPSG:4326 storage, auto UTM, EPSG:6933 national | New `crs.py`; the existing module becomes the reference implementation | Nigeria spans UTM zones 31–34 | pyproj | **P1** |
| G-06 | Area calculation | `2.2 * 2.2` constant in the frontend; client-supplied to the server | Server-computed geodesic and projected area | New `geometry.py`; ignore any client-supplied area | Today's reported hectare figures are wrong | shapely, pyproj | **P1** |
| G-07 | Geometry validation | None | Validity, self-intersection, coordinate range, duplicates, ring closure | New `geometry.py` + Pydantic schemas | Will reject some polygons accepted today | shapely | **P1** |
| G-08 | Boundary history | None | `farm_boundary_versions` | New table + Alembic migration | — | Alembic | **P1** |
| G-09 | Crop cycles | None | `crop_cycles` (planting, harvest) | New table + Alembic migration | — | Alembic | P3 |
| G-10 | Pixel-level storage | None; farm means only | `pixel_datasets` + `farm_statistics` | New tables; Parquet payload behind a storage adapter | Postgres-only storage blocks the 1 M-farm target | pyarrow | **P2** |
| G-11 | Multi-resolution | 20 m rededge silently resampled onto the 10 m grid | Native resolution preserved and declared per band | Band registry carries native resolution; 10/20/60/100 m stay distinct | Existing code mixes resolutions | STAC `raster:bands` | **P2** |
| G-12 | Cloud masking | Scene-level `eo:cloud_cover` only | Per-pixel `SCL` / `cloud_qa` masks | New `quality.py` | PC exposes 12 SCL classes | rasterio | **P2** |
| G-13 | Land surface temperature | Hard-coded `30` | Landsat `lwir11` (kelvin, scale 0.00341802, offset 149) | Add the thermal band to the registry | 16-day revisit vs 5-day for S2 | Landsat | P3 |
| G-14 | Index set | NDVI, NDRE, NDWI | + NDMI, EVI, SAVI | New `indices.py` | — | — | **P2** |
| G-15 | Automated ingestion | In-process 6-hourly timer over all farms | Celery + Redis, acquisition→farm spatial match, idempotent | New worker service | Provider quotas at scale | Celery, Redis | P4 |
| G-16 | Weather | Open-Meteo current conditions only | Provider adapter: current, hourly, daily, historical, evapotranspiration | New `weather/` module | — | Open-Meteo | P5 |
| G-17 | API shape | Unversioned `/api/*` | `/api/v1/*` for the geospatial domain | FastAPI routers; Node proxies `/api/v1/*` | Two API surfaces during the transition | — | **P1** |
| G-18 | Authentication | Cookie sessions (farmer + admin HMAC) | JWT for API clients; the same cookie for the browser | FastAPI resolves the same `tx_user_session` against the same `user_sessions` table | Two auth implementations if done naively | shared PostgreSQL | **P1** |
| G-19 | Authorisation | Node checks `owner_user_id` | FastAPI enforces it identically | Shared ownership column + dependency | Cross-service leak if missed | — | **P1** |
| G-20 | Async processing | Synchronous HTTP calls | `202 Accepted` + job id, retries, idempotency | `processing_jobs` + `job_events` | — | Celery | P4 |
| G-21 | Object storage | None | S3-compatible | Deferred; Parquet in Postgres `bytea` behind an adapter | Blocks the 1 M-farm target | MinIO / S3 | P4 |
| G-22 | Raster upload fallback | None | COG ingest, CRS validation, georeferencing checks | New module | — | GDAL, rasterio | P6 |
| G-23 | Machine learning | None | NumPy, Scikit-learn, XGBoost | Rule-based first; ML only with real training data | No training data exists today | — | P7 |
| G-24 | Monitoring | `console.log` only | Prometheus + Grafana + Sentry | New modules | — | — | P8 |
| G-25 | Documentation | README + DEPLOY.md | `documentation/` tree | Produce in Phase 0 | — | — | **P0** |
| G-26 | Database migrations | Idempotent `ALTER TABLE` blocks, no versioning | Alembic, reversible, additive | Initialise Alembic against the existing schema with include-object guards | Legacy tables must never be dropped | Alembic | **P1** |
| G-27 | Indexing | Primary keys only | GiST on geometry, btree on foreign keys and time columns | New indexes via Alembic | N+1 storms on admin routes | — | **P1** |
| G-28 | Observability of jobs | None | Job history, failure management | `processing_jobs`, `job_events` | — | Celery | P4 |

---

## 3. Decisions taken

| Decision | Choice | Rationale | Consequence accepted |
|---|---|---|---|
| Service split | Hybrid: Node for farm mgmt/admin/dispatch, FastAPI for geospatial | Avoids a risky rewrite of working features while still landing the geospatial stack where it belongs | Two runtimes, two deploy targets; mitigated by one shared session table and a single public origin |
| Pixel storage | PostgreSQL `bytea` now, object storage in Phase 3 | Simplest correct path at current scale; the adapter boundary makes the change a configuration swap | The 1 M-farm target is **not** reachable until object storage lands — stated, not absorbed |
| Satellite provider | Microsoft Planetary Computer primary, Element84 retained | PC exposes per-item `proj:transform` (so the window is computable from metadata alone), a 320 m overview, per-pixel `SCL` masks and a GeoParquet item catalogue for scale | Two providers to keep working; the adapter isolates the difference |
| Sentinel-1 RTC | Deferred behind an account gate | The collection sets `msft:requires_account: true` | No SAR-derived indices until a Planetary Computer account is configured. No credentials are invented |
| Landsat | Added in Phase 2 alongside Sentinel-2 | Provides a second sensor and the only real land surface temperature | Landsat revisits every 16 days against Sentinel-2's 5, so the platform must present both without implying they are equivalent |
| Frontend | Preserved | It works, is tested, and carries the offline and Hausa localisation features | No React rewrite; the frontend gains the new APIs incrementally |
| Public API | `/api/*` unchanged, new `/api/v1/*` | The browser talks to one origin either way | Two API surfaces during the transition; both documented |

---

## 4. Phase 0 — Repository audit and documentation

**Deliverables**

1. Commit the in-flight Node farmer-session work so nothing is lost.
2. `documentation/architecture/EXISTING_ARCHITECTURE_AUDIT.md`
3. `documentation/architecture/TARGET_ARCHITECTURE.md`
4. `documentation/architecture/MIGRATION_PLAN.md` (this document)
5. `documentation/IMPLEMENTATION_PROGRESS.md`
6. `documentation/README.md`

**Verification** — documents cover every section of the specification; the Node
service's 57 tests remain green.

**Rollback** — documentation only; `git revert` of the documentation commit.

---

## 5. Phase 1 — Core foundation

**Deliverables**

1. Conda environment `farms` with the geospatial stack (per `AGENTS.md`, confirmed).
2. PostGIS enabled; `docker-compose.yml` moves to `postgis/postgis:16-3.5`.
3. Alembic initialised against the existing schema, additive-only.
4. Migration: `CREATE EXTENSION postgis`; `farm_boundary_versions`; `crop_cycles`;
   `farms.boundary` geometry column + GiST index; backfill from the existing
   JSONB; foreign-key and time indexes.
5. `core/`: config, database engine/session, structured logging, errors.
6. `geography/crs.py`: Nigeria UTM zone selection, 4326↔UTM↔6933, WGS84 area.
7. `geography/geometry.py`: validation, area, centroid, duplicate fingerprint.
8. `core/security.py`: shared-session resolution, ownership dependency.
9. `api/v1/farms.py`: farm CRUD and boundary endpoints.
10. Node proxy for `/api/v1/*`.
11. `pytest` suite: geometry, CRS, area, multi-zone, session, cross-farmer access.

**Verification** — pytest green; `npm test` green; a farm created through the
Node proxy has a server-computed area that differs from any client-supplied
value; user A's session cannot read user B's farm; `GET /api/v1/health` reports
the PostGIS version.

**Rollback** — the Alembic downgrade drops the new columns and tables and leaves
the legacy JSONB geometry intact; the Node proxy is a single guarded block.

---

## 6. Phase 2 — Planetary Computer integration

**Deliverables**

1. `satellite/base.py` — provider protocol.
2. `satellite/planetary_computer.py` — the adapter.
3. `satellite/stac_catalogue.py` — collection metadata via pystac-client.
4. `satellite/acquisition_search.py` — farm polygon × date × cloud cover.
5. `satellite/asset_access.py` — signing and Rasterio `/vsicurl` windowed reads.
6. `satellite/band_registry.py` — metadata-driven band descriptors.
7. `satellite/quality.py` — SCL and `cloud_qa` masking.
8. `satellite/indices.py` — NDVI, NDWI, NDMI, EVI, SAVI.
9. `satellite/extraction.py` — window computation from `proj:transform`, per-pixel
   values, statistics.
10. `observations/` — `pixel_datasets`, `farm_statistics`, storage adapter.
11. `api/v1/satellite.py` and `api/v1/pixels.py`.
12. Tests over **real** data.

**Verification** — a real Sentinel-2 acquisition over a Kano farm produces
NDVI/NDWI/EVI/SAVI whose values match an independent Rasterio calculation to two
decimal places; the bytes transferred for the farm window are a small fraction of
the scene size (proving no full-scene download); cloud pixels are excluded by the
SCL mask; a duplicate acquisition is rejected by a unique constraint; a missing
band produces a clear error rather than a silent zero.

**Rollback** — the new tables are dropped; the existing Node satellite path keeps
working unchanged.

---

## 7. Remaining phases

| Phase | Deliverables | Gate |
|---|---|---|
| 3 | Multi-resolution output products (COG, Zarr, Parquet), object-storage adapter, retrieval APIs | Pixel datasets reproducible from storage |
| 4 | Celery + Redis ingestion, acquisition→farm matching, idempotency, retries, job history | A new acquisition produces a new observation without manual action |
| 5 | Weather provider adapter (current, hourly, daily, historical, evapotranspiration) and storage | Weather returned per farm with units and provenance |
| 6 | Raster upload service: format validation, CRS inspection, georeferencing checks, COG conversion | An unreferenced image is rejected; an RGB photo is never treated as multispectral |
| 7 | Agricultural intelligence: vegetation, water, anomaly, crop rules, recommendations, notifications | Every recommendation cites the observation it came from |
| 8 | Performance, security, monitoring, backup and recovery, CI/CD, deployment documentation | Load test at the target farm count passes |

---

## 8. Risk register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Hybrid split lets the two services disagree about ownership | Medium | High | Both resolve the same cookie against the same `user_sessions` table; `owner_user_id` is the single source of truth; cross-farmer access is a required test in both services |
| PostgreSQL-only pixel storage blocks the 1 M-farm target | Certain | Medium | Accepted by decision; storage adapter makes it a configuration change; flagged in the progress log |
| Sentinel-1 RTC needs a Planetary Computer account | Certain | Low | Account-gated adapter, excluded from Phase 0–2 verification, no credentials invented |
| Signed asset URLs expire | Certain | Medium | Sign per request, refresh on expiry, persist only permanent references |
| Alembic against a 13-table legacy schema could damage data | Low | High | `include_object` guards, additive-only migrations, reversible backfill, JSONB geometry retained, no drops |
| PostGIS unavailable on the current PostgreSQL | Medium | Medium | Switch the dev database to `postgis/postgis:16-3.5`; `CREATE EXTENSION` is idempotent and verified before any migration runs |
| Range reads to Azure Blob are slow on this link (≈48 KB/s measured to Element84) | High | Medium | Read only the farm window; cache acquisition metadata; read each scene's bands once and reuse across farms in the same tile; prefer the 320 m overview for screening |
| Two services to deploy and monitor | Certain | Medium | Node proxies `/api/v1/*`, so Caddy, TLS and the public origin are unchanged; compose gains one service |
| The spec's frontend target is React but the existing frontend is vanilla JS | Certain | Low | The existing frontend is preserved per the spec's own instruction; React is not introduced without a demonstrated need |
