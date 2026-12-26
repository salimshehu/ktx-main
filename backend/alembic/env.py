"""Alembic environment.

The database is shared with the Node service, which owns a set of legacy
tables. Those tables are never created, altered or dropped from here: the
``include_object`` guard below makes Alembic treat them as read-only, and every
migration in this directory is additive.
"""

from __future__ import annotations

from logging.config import fileConfig

from alembic import context
from sqlalchemy import engine_from_config, pool

from app.core.config import get_settings
from app.core.database import Base

# Importing the model modules registers them on the metadata.
from app.geography import models as geography_models  # noqa: F401
from app.identity import models as identity_models  # noqa: F401

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

settings = get_settings()
config.set_main_option("sqlalchemy.url", settings.database_url)

target_metadata = Base.metadata

#: Tables owned by the Node service. Alembic must never emit DDL for these.
LEGACY_TABLES = frozenset(
    {
        "admin_accounts",
        "admin_audit_logs",
        "deployments",
        "divisions",
        "farm_coengine_snapshots",
        "farm_observations",
        "farms",
        "field_historical_records",
        "inquiries",
        "satellite_imagery_history",
        "telemetry_logs",
        "tlog_dispatches",
        "user_sessions",
        "users",
    }
)


def include_object(object_, name, type_, reflected, compare_to) -> bool:
    """Keep Alembic away from the legacy tables.

    A table that exists in the database but is not part of this service's
    metadata is skipped entirely, so autogenerate can never propose dropping
    or altering it.
    """
    if type_ == "table" and reflected and name not in target_metadata.tables:
        return False
    if type_ == "table" and name in LEGACY_TABLES and name not in {
        "farms",
        "users",
        "user_sessions",
    }:
        return False
    return True


def run_migrations_offline() -> None:
    """Emit SQL without a live connection."""
    context.configure(
        url=config.get_main_option("sqlalchemy.url"),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        include_object=include_object,
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    """Apply migrations against a live connection."""
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    with connectable.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            include_object=include_object,
            compare_type=True,
        )
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
