"""farmS geospatial API.

The service owns the satellite, pixel, weather and analytics domains. It shares
one PostgreSQL database with the Node service, so a farmer's session and farm
ownership mean the same thing on both sides.

Run with::

    conda run -n farms python -m uvicorn app.main:app --port 8081
"""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.v1 import farms as farms_router
from app.api.v1 import health as health_router
from app.api.v1 import pixels as pixels_router
from app.api.v1 import satellite as satellite_router
from app.core.config import get_settings
from app.core.errors import FarmSError
from app.core.logging import configure_logging, get_logger

_settings = get_settings()
configure_logging()
_logger = get_logger("farms.api")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Prepare the service on start-up."""
    _logger.info(
        "starting",
        extra={
            "context": {
                "service": _settings.app_name,
                "version": _settings.app_version,
                "environment": _settings.environment,
                "collections": _settings.collections,
            }
        },
    )
    yield
    _logger.info("stopping")


app = FastAPI(
    title=_settings.app_name,
    version=_settings.app_version,
    description=(
        "Farm-specific numerical geospatial intelligence for Nigerian agriculture. "
        "Satellite rasters are read remotely over HTTP range requests; only "
        "farm-specific values are retained."
    ),
    lifespan=lifespan,
)

# The browser reaches this service through the Node proxy on the same origin,
# so CORS is only needed for direct API clients.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)

app.include_router(health_router.router, prefix="/api/v1")
app.include_router(farms_router.router, prefix="/api/v1")
app.include_router(satellite_router.router, prefix="/api/v1")
app.include_router(pixels_router.router, prefix="/api/v1")


@app.exception_handler(FarmSError)
async def handle_domain_error(request: Request, exc: FarmSError) -> JSONResponse:
    """Turn a deliberate domain error into a structured response."""
    _logger.warning(
        exc.message,
        extra={"context": {"path": request.url.path, "code": exc.code}},
    )
    return JSONResponse(status_code=exc.status_code, content=exc.to_payload())


@app.get("/")
def root() -> dict:
    """Service banner."""
    return {
        "service": _settings.app_name,
        "version": _settings.app_version,
        "api": "/api/v1",
        "docs": "/docs",
    }
