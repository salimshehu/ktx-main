"""Shared pytest fixtures."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://tx_user:tx_pass@localhost:5432/tx_limited")


@pytest.fixture(scope="session")
def db_session():
    """A database session, or skip the test when PostgreSQL is unavailable."""
    from app.core.database import SessionLocal

    session = SessionLocal()
    try:
        session.execute(__import__("sqlalchemy").text("SELECT 1"))
    except Exception as exc:  # noqa: BLE001
        session.close()
        pytest.skip(f"PostgreSQL is not available: {exc}")
    yield session
    session.close()
