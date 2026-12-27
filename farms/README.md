# farmS — Precision Agriculture Platform

Standalone, production-ready **farmS** stack separated from `ktx-main`:
- **Web & API Gateway** (`src/server/index.js`, Node.js 22 ESM, port `8080`): Serves the farmS PWA, farmer authentication (`/api/auth/*`), farm management & AI advisory (`/api/farms/*`, `/api/ai/*`), and proxies `/api/v1/*` to the geospatial service.
- **Geospatial Service** (`backend/`, Python 3.11 + FastAPI + PostGIS + Alembic, port `8081`): Handles farm geometry/UTM CRS, Sentinel-2 / Planetary Computer satellite discovery, pixel extraction, and observations.
- **Database**: PostgreSQL 16 with PostGIS (`postgis/postgis:16-3.5`).

## Local Development

1. Configure `.env` from `.env.example` (ensure `DATABASE_URL`, `FARM_API_URL=http://127.0.0.1:8081`, and `SESSION_SECRET` are set).
2. Install Node dependencies:
   ```bash
   npm ci
   ```
3. Install Python dependencies (in a dedicated conda/venv environment) and run migrations:
   ```bash
   cd backend
   pip install -r requirements.txt
   alembic upgrade head
   uvicorn app.main:app --reload --port 8081
   ```
4. Start the Node gateway in another terminal:
   ```bash
   npm start
   ```
5. Open `http://localhost:8080` (FastAPI OpenAPI docs at `http://127.0.0.1:8081/docs`).

## Tests

```bash
npm test
cd backend && python -m pytest -q
```

## Production (Docker Compose)

```bash
docker compose up -d --build
```
