# farmS geospatial API
#
# Rasterio, Shapely, pyproj and GeoPandas all publish manylinux wheels that
# bundle GEOS and PROJ, so no system GDAL is needed here.
FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /srv

RUN apt-get update \
 && apt-get install -y --no-install-recommends libpq5 curl \
 && rm -rf /var/lib/apt/lists/*

COPY pyproject.toml ./
RUN pip install --no-cache-dir \
      "fastapi>=0.115" "uvicorn[standard]>=0.30" "pydantic>=2.7" "pydantic-settings>=2.3" \
      "sqlalchemy>=2.0" "alembic>=1.13" "psycopg[binary]>=3.2" \
      "shapely>=2.0" "pyproj>=3.6" "geopandas>=1.0" "rasterio>=1.4" "rioxarray>=0.16" \
      "xarray>=2024.6" "numpy>=1.26" "pandas>=2.2" "pyarrow>=17" "geoalchemy2>=0.15" \
      "pystac-client>=0.8" "planetary-computer>=0.4" \
      "celery>=5.4" "redis>=5.0" "httpx>=0.27" "pyjwt>=2.8"

COPY alembic.ini ./
COPY alembic ./alembic
COPY app ./app

EXPOSE 8081

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8081/api/v1/health || exit 1

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8081"]
