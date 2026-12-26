# Development Setup

Two services share one PostgreSQL database.

| Service | Runtime | Port | Owns |
|---|---|---|---|
| `app` | Node 22 ESM (`src/`) | 8080 | farms, farmer sessions, admin console, Tlog dispatch |
| `geospatial` | Python 3.11 + FastAPI (`backend/`) | 8081 | satellite discovery, pixel extraction, weather, analytics |

The Node service proxies `/api/v1/*` to the geospatial service, so the browser
sees one origin, one TLS certificate and one session cookie.

---

## 1. Prerequisites

- **PostgreSQL 16 with PostGIS.** The geospatial service needs the `postgis`
  extension; the application role deliberately is not a superuser, so the
  extension has to be installed once by a database owner:

  ```sql
  CREATE EXTENSION IF NOT EXISTS postgis;
  ```

- **Node 22** for the farm management service.
- **A conda environment** for the geospatial service. Per `AGENTS.md`, Python
  packages are installed into a conda environment, never the base environment.

```bash
conda create -n farms python=3.11 -y
conda activate farms
pip install -r backend/requirements.txt
```

> On Windows the `conda` **libmamba** solver can crash the process. Invoke
> `conda.exe` directly rather than through `cmd /c`, or install the packages
> with `pip` inside the environment.

## 2. Configuration

Both services read the **same** `.env` at the repository root.

```bash
cp .env.example .env
```

Then set at least:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | `postgresql://tx_user:tx_pass@localhost:5432/tx_limited` |
| `DATABASE_SSL` | `false` for a local PostgreSQL without SSL |
| `SESSION_SECRET` | HMAC key for admin sessions; must be long and random |
| `ADMIN_PASSWORD` | the admin console password |
| `FARM_API_URL` | `http://127.0.0.1:8081` — where the Node service proxies `/api/v1/*` |
| `PUBLIC_DOMAIN` / `ADMIN_DOMAIN` | host-based routing |
| `DEMO_FARMER_PASSWORD` | password for the seeded demo farmer account |

## 3. Database

```bash
psql -U postgres -c "CREATE USER tx_user WITH PASSWORD 'tx_pass';"
psql -U postgres -c "CREATE DATABASE tx_limited OWNER tx_user;"
psql -U postgres -d tx_limited -c "CREATE EXTENSION IF NOT EXISTS postgis;"
```

Apply the geospatial migrations:

```bash
cd backend
alembic upgrade head
```

The migration is **additive and reversible**:

- it adds `farms.boundary` (a PostGIS geometry with a GiST index) alongside the
  legacy `farms.coordinates` JSONB column, which it leaves untouched;
- it backfills the geometry from the legacy ring, closing the ring explicitly
  because the legacy data does not repeat its first point;
- it records the area the client originally claimed in
  `farm_boundary_versions.legacy_area_hectares`, so `alembic downgrade base`
  restores the original values exactly.

The Node service creates its own tables on start-up and never drops them.

## 4. Running

```bash
# Terminal 1 - the geospatial service
cd backend
conda activate farms
alembic upgrade head
uvicorn app.main:app --reload --port 8081

# Terminal 2 - the farm management service
npm start
```

- Public site: <http://localhost:8080>
- Geospatial API: <http://127.0.0.1:8081/api/v1> (OpenAPI at `/docs`)
- Admin console: <http://admin.localhost:8080>

## 5. Tests

```bash
npm test                       # 57 cases, Node's built-in runner
cd backend && python -m pytest -q   # 37 cases
```

The Python suite uses the real PostgreSQL instance, because the point of it is
that both services agree about who a farmer is and which farms they own. It
skips itself when PostgreSQL is unreachable.

## 6. Docker

```bash
docker compose up -d --build
```

`docker-compose.yml` starts PostGIS, the Node service and the geospatial
service; the geospatial container applies the Alembic migrations before
starting Uvicorn. `docker-compose.prod.yml` adds Caddy and binds both
services to loopback only.

## 7. Notes for this machine

- `NODE_ENV=production` may be set in the shell. The Node service then treats
  the session secret and admin password as production values and refuses to
  start with the known defaults. Set real values in `.env`.
- The local PostgreSQL does not offer SSL, so `DATABASE_SSL=false` is required.
