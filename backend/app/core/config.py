"""Application configuration.

Configuration is environment-driven. The same ``.env`` file at the repository
root is used by the Node service and by this service, so both always point at
one PostgreSQL instance and one set of secrets.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[3]
ENV_FILE = REPO_ROOT / ".env"


def _normalise_database_url(url: str) -> str:
    """Point a plain PostgreSQL URL at the psycopg 3 driver.

    The Node service stores ``postgresql://`` URLs; SQLAlchemy needs the driver
    to be named explicitly. Both services therefore share one URL in ``.env``.
    """
    if url.startswith("postgresql+"):
        return url
    if url.startswith("postgresql://"):
        return url.replace("postgresql://", "postgresql+psycopg://", 1)
    if url.startswith("postgres://"):
        return url.replace("postgres://", "postgresql+psycopg://", 1)
    return url


class Settings(BaseSettings):
    """Runtime settings, populated from the environment and the root ``.env``."""

    model_config = SettingsConfigDict(
        env_file=str(ENV_FILE) if ENV_FILE.exists() else None,
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # --- Service -------------------------------------------------------
    app_name: str = "farmS Geospatial API"
    app_version: str = "1.0.0"
    environment: str = Field(default="development", alias="NODE_ENV")
    log_level: str = "INFO"
    log_format: str = "json"

    # --- Database ------------------------------------------------------
    database_url: str = Field(
        default="postgresql+psycopg://tx_user:tx_pass@localhost:5432/tx_limited",
        alias="DATABASE_URL",
    )
    db_pool_size: int = 5
    db_max_overflow: int = 10
    db_pool_timeout: int = 30
    db_echo: bool = False

    # --- Security ------------------------------------------------------
    session_secret: str = Field(
        default="tx-dev-session-secret-change-me", alias="SESSION_SECRET"
    )
    jwt_secret: str = Field(default="", alias="JWT_SECRET")
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 60 * 24
    admin_domain: str = Field(default="admin.localhost", alias="ADMIN_DOMAIN")
    public_domain: str = Field(default="localhost", alias="PUBLIC_DOMAIN")
    cookie_secure: bool = False

    # --- Satellite provider --------------------------------------------
    planetary_computer_stac_url: str = (
        "https://planetarycomputer.microsoft.com/api/stac/v1"
    )
    satellite_collections: str = "sentinel-2-l2a,landsat-c2-l2"
    satellite_max_cloud_cover: int = 35
    satellite_window_meters: int = 640
    satellite_deadline_seconds: int = 120

    #: Upper bound for any single STAC catalogue round-trip. Without this,
    #: a stalled provider response would hang a worker indefinitely.
    stac_timeout_seconds: int = 45

    @field_validator("database_url")
    @classmethod
    def _apply_driver(cls, value: str) -> str:
        return _normalise_database_url(value)

    @field_validator("environment")
    @classmethod
    def _default_development(cls, value: str) -> str:
        return value or "development"

    @property
    def is_production(self) -> bool:
        return self.environment.lower() == "production"

    @property
    def collections(self) -> list[str]:
        return [c.strip() for c in self.satellite_collections.split(",") if c.strip()]


@lru_cache
def get_settings() -> Settings:
    """Cached settings accessor."""
    return Settings()
