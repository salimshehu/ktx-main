# farmS — Target Architecture

**Status:** approved design · **Date:** 2026-12-24
**Primary satellite platform:** Microsoft Planetary Computer
**Core principle:** *extract and retain farm-specific numerical geospatial
intelligence — never whole satellite datasets.*

---

## 1. Architectural principles

1. **Values, not imagery.** The application server never downloads a satellite
   scene. Band rasters are read remotely as cloud-optimised GeoTIFFs over HTTP
   range requests, restricted to the farm's own window, and only derived values
   are persisted. This is already proven by the existing
   `src/server/services/satelliteIndices.js` and is carried into the new service.
2. **Every farm is an independent monitoring unit.** Geometry is stored in
   PostGIS in EPSG:4326, versioned, validated, and indexed. Area is computed
   server-side and never accepted from the client.
3. **Provider-specific code stays behind an adapter.** Farm management and
   agricultural analytics must not know which satellite platform served the data.
4. **Native resolution is never disguised.** A 20 m measurement is stored and
   reported as a 20 m measurement. Resampling is explicit, declared and recorded.
5. **Interpretation over fabrication.** Where training data does not exist, the
   platform ships transparent rules, not invented model output.
6. **One identity.** A farmer's session means the same thing to every service.
7. **Modular monolith plus independent workers.** No microservices for their own
   sake.

---

## 2. Service topology

```
                       ┌─────────────────────────────────────┐
   Browser ───────────▶│ Caddy 2  (TLS, :80 / :443)          │
   (src/web/**)        └──────────────────┬──────────────────┘
                                          │ reverse_proxy
                       ┌──────────────────▼──────────────────┐
                       │ Node service   :8080                │
                       │ src/server/**                       │
                       │  /api/*     farms · auth · admin    │
                       │             Tlog dispatch           │
                       │  /api/v1/* ─────────┐                │
                       └────────────────────┼────────────────┘
                                            │ proxy (same origin)
                       ┌────────────────────▼────────────────┐
                       │ FastAPI service :8081                │
                       │ backend/app/**                      │
                       │  /api/v1/satellite · pixels         │
                       │  /api/v1/weather   · analytics      │
                       │  /api/v1/farms     (geospatial view)│
                       └────────────────────┬────────────────┘
                                            │
                       ┌────────────────────▼────────────────┐
                       │ PostgreSQL 16 + PostGIS            │
                       │  shared: users, user_sessions,      │
                       │          farms, farm_boundary_...   │
                       │  geospatial: pixel_datasets,        │
                       │               farm_statistics       │
                       │  ops: processing_jobs, job_events   │
                       └─────────────────────────────────────┘
                                            │
              ┌─────────────────────────────┴──────────────────┐
              │                                                │
   ┌──────────▼───────────┐                      ┌─────────────▼────────────┐
   │ Celery workers       │                      │ Object storage (S3-compat)│
   │ Redis broker         │                      │ COG · Zarr · Parquet      │
   │ ingestion · backfill │                      │ (Phase 3+)               │
   └──────────────────────┘                      └──────────────────────────┘
```

### 2.1 Why the Node service stays

The chosen split is deliberate:

| Concern | Owner | Reason |
|---|---|---|
| User and farm registration, admin console, Tlog dispatch | Node | Already working, tested, and not the bottleneck. Rewriting it adds risk without adding capability. |
| Satellite discovery, pixel extraction, statistics, weather, analytics | FastAPI | New domain; needs GDAL/Rasterio, a raster IO stack and a geospatial data model that the Node runtime does not serve well. |

The Node service proxies `/api/v1/*` to FastAPI. Caddy, TLS termination, the
public origin and the cookie domain are all unchanged, so the browser sees a
single origin and a single session.

### 2.2 One identity across both services

FastAPI resolves the **same** `tx_user_session` cookie by reading the **same**
`user_sessions` and `users` tables. There is no second token exchange and no
second user store.

```
Browser ── tx_user_session cookie ──┬──▶ Node   → user_sessions lookup → user id
                                     └──▶ FastAPI → user_sessions lookup → user id
```

Consequences:

- `farms.owner_user_id` is the single ownership source of truth.
- Every farm-scoped route in **both** services resolves the owner from the
  session and compares it to `owner_user_id`. A mismatch is `403`.
- The admin cookie (`tx_admin_session`, HMAC) is verified with the same
  `SESSION_SECRET`.
- API clients that are not browsers authenticate with a JWT issued by
  `/api/v1/auth/token`; the browser path keeps using the cookie.

---

## 3. Python service layout

```
backend/
├─ app/
│  ├─ main.py                    FastAPI app, lifespan, router mounting, error handlers
│  ├─ core/
│  │  ├─ config.py               pydantic-settings, env-driven
│  │  ├─ database.py             SQLAlchemy 2.x engine + session factory
│  │  ├─ logging.py              structured JSON logging
│  │  ├─ security.py             cookie + JWT resolution, ownership dependencies
│  │  ├─ errors.py               domain exceptions → HTTP mapping
│  │  └─ pagination.py           shared pagination / filtering helpers
│  ├─ geography/
│  │  ├─ crs.py                  EPSG:4326 ↔ UTM (auto) ↔ EPSG:6933
│  │  ├─ geometry.py             validation, area, centroid, fingerprints
│  │  ├─ models.py               Farm, FarmBoundaryVersion, CropCycle
│  │  ├─ schemas.py              Pydantic request/response models
│  │  └─ service.py              farm and boundary use cases
│  ├─ satellite/
│  │  ├─ base.py                 SatelliteProvider protocol + dataclasses
│  │  ├─ planetary_computer.py   the adapter
│  │  ├─ stac_catalogue.py       collection metadata via pystac-client
│  │  ├─ acquisition_search.py   farm polygon × date range × cloud cover
│  │  ├─ asset_access.py         signing + Rasterio /vsicurl windowed reads
│  │  ├─ band_registry.py        metadata-driven band descriptors
│  │  ├─ indices.py              NDVI, NDWI, NDMI, EVI, SAVI, red-edge
│  │  ├─ quality.py              SCL / cloud_qa masks, valid-pixel accounting
│  │  ├─ extraction.py           farm polygon → window → values → statistics
│  │  └─ metadata.py             acquisition and collection metadata
│  ├─ observations/
│  │  ├─ models.py               PixelDataset, FarmStatistic, ProcessingJob
│  │  ├─ storage.py              storage adapter (Postgres now, S3 later)
│  │  └─ service.py
│  ├─ weather/                   provider adapter + models (Phase 5)
│  ├─ analytics/                 vegetation / water / anomaly / crop rules (Phase 7)
│  └─ api/v1/
│     ├─ health.py  auth.py  farms.py  satellite.py  pixels.py
│     ├─ weather.py  analytics.py
├─ alembic/
│  ├─ env.py  script.py.mako  versions/
├─ tests/
├─ pyproject.toml
└─ README.md
```

### 3.1 Provider adapter interface

```python
class SatelliteProvider(Protocol):
    def search_acquisitions(self, geometry, *, start, end, collections,
                            max_cloud_cover) -> list[Acquisition]: ...
    def get_collection_metadata(self, collection_id) -> CollectionMetadata: ...
    def get_acquisition_metadata(self, collection_id, item_id) -> AcquisitionMetadata: ...
    def sign_assets(self, assets: dict[str, Asset]) -> dict[str, Asset]: ...
    def inspect_raster_assets(self, assets) -> list[RasterAssetInfo]: ...
    def extract_pixel_values(self, assets, window, geometry) -> PixelValues: ...
    def extract_statistics(self, values, geometry) -> Statistics: ...
    def get_observation_metadata(self, acquisition) -> ObservationMetadata: ...
```

Provider-specific code stays inside `planetary_computer.py`. `extraction.py`,
`indices.py` and `quality.py` are provider-neutral and consume the adapter's
typed outputs.

---

## 4. CRS policy

| Purpose | CRS | Rule |
|---|---|---|
| Canonical storage, GeoJSON exchange, mobile GPS | **EPSG:4326** | Always transformed, never relabelled |
| Local area and raster window computation | **UTM, zone chosen per farm** | Nigeria spans zones 31–34 (EPSG:32631–32634) |
| National equal-area analysis | **EPSG:6933** (WGS84 / NSIDC EASE-Grid 2.0 Global) | For national totals and density surfaces |
| Raster processing | **Source-native** (`proj:epsg` from STAC) | Affine transform, resolution, width/height, NoData retained |

Every stored observation records its CRS, affine transform, pixel resolution,
raster width/height and NoData value. A Sentinel-2 10 m product and a Landsat
30 m product remain distinguishable in the database and in every API response.

The existing `src/shared/utm.js` (Snyder series, verified to sub-metre round-trip)
is the reference implementation for the Python `crs.py`.

---

## 5. Geometry model

### 5.1 Storage

`farms.boundary geometry(Polygon, 4326)` — additive column, backfilled from the
existing `farms.coordinates` JSONB, with a GiST index. The JSONB column is
retained for one release cycle so the backfill is reversible.

`farm_boundary_versions` holds the immutable history:

| Column | Purpose |
|---|---|
| `id` UUID PK | |
| `farm_id` FK | owning farm |
| `version` integer | monotonically increasing per farm |
| `boundary` geometry(Polygon, 4326) | the geometry as drawn |
| `area_hectares` numeric | server-computed |
| `area_method` text | `geodesic-wgs84` or `projected-utm` |
| `utm_zone` integer | the zone used for the projected area |
| `source` text | `mobile-gps`, `drawn`, `imported` |
| `captured_at`, `created_by`, `created_at` | |

### 5.2 Validation rules

Applied server-side on every submission:

| Rule | Implementation |
|---|---|
| Ring closed, ≥ 3 distinct points | Shapely |
| Self-intersection | `geom.is_valid` and `shapely.validation.explain_validity` |
| Coordinate range | −90 ≤ lat ≤ 90, −180 ≤ lng ≤ 180 |
| Winding / orientation | normalised to right-hand rule |
| Polygon and multipolygon | both accepted |
| Duplicate detection | normalised WKB hash + geometry equality |
| Empty / degenerate (zero area) | rejected |
| Area | computed server-side; a client-supplied area is ignored |

### 5.3 Pixel inclusion policy

Pixel **centre** inside the farm polygon, evaluated in the raster's native CRS:

1. Compute the farm's bounding window in the raster's affine grid from
   `proj:transform` and `proj:bbox` (no raster header read required).
2. Read only that window over HTTP range requests.
3. Transform pixel centres to the farm polygon CRS and test containment.
4. Record the count of included and excluded pixels.

The policy, the CRS used for the test and the raster's native grid are stored
with every dataset so statistics can be reproduced from the retained pixels.

---

## 6. Band registry

Built by inspecting STAC metadata at runtime — never hardcoded. Sentinel-2 and
Landsat differ in scale, offset, band naming and resolution.

| Descriptor | Source |
|---|---|
| Band identifier | asset key |
| Common name, centre wavelength | `eo:bands` |
| Native resolution | `raster:bands[0].spatial_resolution`, cross-checked with `gsd` |
| Scale, offset, NoData, dtype | `raster:bands[0]` |
| Classification classes | `raster:bands[0].classification` (SCL) |
| Supported indices | registry rule keyed on common name |
| Resampling policy | explicit, declared per target resolution |

Observed values (verified against the live catalogue):

| Collection | Band | Common name | Native | Scale / offset |
|---|---|---|---|---|
| sentinel-2-l2a | B02 / B03 / B04 / B08 | blue / green / red / nir | 10 m | 0.0001 / −0.1 |
| sentinel-2-l2a | B05 / B06 / B07 / B8A / B11 / B12 | rededge ×4, swir16, swir22 | 20 m | 0.0001 / −0.1 |
| sentinel-2-l2a | B01 / B09 | coastal, water vapour | 60 m | 0.0001 / −0.1 |
| sentinel-2-l2a | SCL | scene classification | 20 m | class codes 0–11 |
| landsat-c2-l2 | red / green / blue / nir08 / swir16 / swir22 | — | 30 m | 0.0000275 / −0.2 |
| landsat-c2-l2 | lwir11 | thermal surface temperature | 100 m | 0.00341802 / +149 (kelvin) |

The differing scale/offset between collections is exactly why the registry must
be metadata-driven: a hardcoded `0.0001` would silently corrupt every Landsat
measurement.

---

## 7. Indices

```
NDVI = (NIR - RED) / (NIR + RED)
NDWI = (GREEN - NIR) / (GREEN + NIR)
NDMI = (NIR - SWIR16) / (NIR + SWIR16)
EVI  = 2.5 (NIR - RED) / (NIR + 6 RED - 7.5 BLUE + 1)
SAVI = 1.5 (NIR - RED) / (NIR + RED + 0.5)
```

Red-edge indices are available where the red-edge bands are present.

Rules:

- An index is computed only when every band it requires is present at the same
  native resolution, or an explicit, recorded resampling has been applied.
- Division by zero yields NaN, never a fabricated zero.
- Indices are not asserted for crops or sensors where they are not defensible.

---

## 8. Dual data storage

### 8.1 Pixel level — `pixel_datasets`

| Column | Purpose |
|---|---|
| `id` UUID PK | |
| `farm_id` FK | |
| `boundary_version_id` FK | the exact geometry used |
| `acquisition_id` | satellite acquisition |
| `sensor`, `platform` | provenance |
| `band` / `index` | what the dataset holds |
| `native_resolution_m` | 10, 20, 30, 60, 100 — never collapsed |
| `crs`, `transform` (jsonb), `width`, `height` | the raster grid |
| `nodata` | NoData semantics |
| `quality_mask` | cloud / shadow / water / snow flags |
| `observation_datetime` | acquisition time |
| `processing_version` | code version that produced it |
| `payload` | Parquet bytes (Phase 2: `bytea`; Phase 3+: object storage) |

Only farm-relevant pixels are retained — never a national scene.

### 8.2 Statistical level — `farm_statistics`

mean, min, max, std, median, percentiles (p10, p25, p75, p90), valid pixel
count, invalid pixel count, valid coverage %, cloud contamination %.

Statistics are computed over valid farm-intersecting pixels only and are
reproducible from the retained pixel dataset.

### 8.3 Storage adapter

`observations/storage.py` defines a single interface so the backing store can
change without touching schema or call sites:

```python
class PixelStore(Protocol):
    def put(self, key: str, data: bytes, content_type: str) -> str: ...
    def get(self, key: str) -> bytes: ...
    def exists(self, key: str) -> bool: ...
```

Phase 2 implements `PostgresBlobStore` (Parquet in `bytea`). Phase 3 adds
`S3ObjectStore`. Only permanent object references are stored — never expiring
signed URLs.

> **Known limitation.** With PostgreSQL-only storage, per-farm pixel payloads
> live in the database. This is the right choice for the current scale but it
> blocks the 1 M-farm target, where pixel payloads must move to object storage.
> The adapter boundary exists so that migration is a configuration change.

---

## 9. Automated ingestion

```
Celery beat (every 6 h)
   │
   ├─▶ poll STAC catalogue for new acquisitions
   │      collections × date window × max cloud cover
   │
   ├─▶ register each new acquisition
   │      unique constraint on (collection, provider, item_id)
   │      → duplicate prevention at the database level
   │
   ├─▶ intersect acquisition footprint with farm boundaries
   │      PostGIS GiST index: ST_Intersects(acquisition.geometry, farms.boundary)
   │
   ├─▶ group affected farms by acquisition
   │      one raster window read serves every farm in that tile
   │
   ├─▶ enqueue extraction jobs (high / normal / backfill priority)
   │      idempotency key: (acquisition_id, farm_id, boundary_version_id)
   │
   └─▶ worker
          sign assets → open remote COG → read farm window → mask → indices
          → statistics → store pixels → store stats → update intelligence
          → notify farmer
```

Job controls: priority queues, retry limits with exponential backoff, locking,
idempotency keys, duplicate prevention, dead-letter handling and a job history
(`processing_jobs`, `job_events`).

Catalogue polling frequency (6–12 h) is deliberately independent of satellite
revisit frequency (≈5 days for Sentinel-2 at the equator).

---

## 10. API design

Versioned under `/api/v1/`. Long-running operations return `202 Accepted` with a
job identifier.

**Farms**
```
POST   /api/v1/farms
GET    /api/v1/farms
GET    /api/v1/farms/{farm_id}
PATCH  /api/v1/farms/{farm_id}
POST   /api/v1/farms/{farm_id}/boundaries
GET    /api/v1/farms/{farm_id}/boundaries
```

**Satellite**
```
POST   /api/v1/satellite/search
POST   /api/v1/satellite/extractions          → 202 + job_id
GET    /api/v1/satellite/extractions/{job_id}
GET    /api/v1/farms/{farm_id}/satellite/latest
GET    /api/v1/farms/{farm_id}/satellite/history
```

**Pixels and statistics**
```
GET    /api/v1/farms/{farm_id}/pixels
GET    /api/v1/observations/{observation_id}/pixels
GET    /api/v1/observations/{observation_id}/statistics
```

**Weather** (Phase 5)
```
GET    /api/v1/farms/{farm_id}/weather/current
GET    /api/v1/farms/{farm_id}/weather/history
GET    /api/v1/farms/{farm_id}/weather/forecast
```

**Intelligence** (Phase 7)
```
GET    /api/v1/farms/{farm_id}/health
GET    /api/v1/farms/{farm_id}/trends
GET    /api/v1/farms/{farm_id}/risks
GET    /api/v1/farms/{farm_id}/recommendations
```

Rules:

- Every farm-scoped route resolves the owner from the session and compares it to
  `farms.owner_user_id`. No route relies on the client asserting ownership.
- Pagination and filtering on every list endpoint.
- Pixel payloads are never returned as one unbounded JSON response; they are
  paginated or served through the storage adapter with a short-lived reference.
- The existing Node API continues to serve `/api/*` unchanged during the
  transition.

---

## 11. Agricultural intelligence

A separate analytical service consuming **stored values only** — it never
receives a raster.

Modules: `vegetation/`, `water/`, `weather/`, `anomaly/`, `crops/`,
`predictions/`, `recommendations/`.

Initially rule-based and interpretable: NDVI and EVI trend monitoring, water
stress, rainfall deficit, heat exposure, evapotranspiration, vegetation anomaly
against the farm's own history, crop development indicators.

Crops supported: maize, rice, sorghum, millet, groundnut, cowpea, soybean,
cassava, yam.

Machine learning is introduced only where adequate training data exists. Where it
does not, transparent rules are shipped. Every prediction carries a model
version, the dates of its input data, a confidence or uncertainty figure, and
its training-data provenance.

The existing `src/shared/farmHealthAI.js` is the prototype for this layer and
will be ported rather than rewritten from scratch.

---

## 12. Security model

| Concern | Control |
|---|---|
| Browser sessions | `tx_user_session`, host-only, HttpOnly, SameSite=Lax, SHA-256 token hashes in the database, revocable |
| Admin sessions | HMAC-signed, 8 h, `SameSite=Strict`, CSRF origin check on every state change |
| API clients | JWT with a configurable expiry and a signing key from the environment |
| Authorisation | `owner_user_id` compared against the session on every farm-scoped route in both services |
| Tenant isolation | Every query filtered by the resolved owner; no cross-tenant query paths |
| Transport | TLS at Caddy, HSTS, `Secure` cookies in production |
| Rate limiting | Per-route buckets, swept periodically |
| Secrets | Environment only; `.env` is gitignored; `.dockerignore` excludes it from the image |
| Provider credentials | Environment configuration; none invented; Sentinel-1 is account-gated and excluded until configured |
| Audit | Admin actions, exports and processing jobs are logged |
| Errors | Generic messages to clients, detail to the server log |

Never exposed: database credentials, provider credentials, SAS tokens, private
object-storage URLs, or another farmer's geographical information.

---

## 13. Infrastructure

| Component | Technology |
|---|---|
| Edge | Caddy 2 (TLS, two vhosts) |
| Application | Node service + FastAPI service, both behind the Node proxy |
| Database | PostgreSQL 16 + PostGIS |
| Workers | Celery + Redis |
| Object storage | S3-compatible (Phase 3+) |
| Development | Docker Compose: `postgres/postgis`, node app, fastapi app, redis, caddy |
| CI/CD | GitHub Actions: test → build → deploy to VPS |
| Monitoring | Prometheus + Grafana (Phase 8), structured JSON logs from day one |

---

## 14. Migration summary

| Domain | Today | Target |
|---|---|---|
| Runtime | Node only | Node (farm mgmt, admin, dispatch) + Python (geospatial) |
| API | `/api/*` | `/api/*` (Node, unchanged) + `/api/v1/*` (FastAPI) |
| Geometry | JSONB | PostGIS geometry, versioned, indexed |
| Area | client-supplied | server-computed, geodesic + projected |
| Satellite provider | Element84 | Planetary Computer (+ Element84 retained as a secondary adapter) |
| Sensors | Sentinel-2 | Sentinel-2 + Landsat C2 L2 (+ Sentinel-1, account-gated) |
| Extraction | farm means only | per-pixel values + full statistics |
| Cloud masking | none | SCL / cloud_qa per pixel |
| Jobs | in-process timer | Celery + Redis, idempotent, retried |
| Intelligence | Node rules | Python rules, ported from the proven engine |
| Storage | PostgreSQL | PostgreSQL now, object storage in Phase 3 |
