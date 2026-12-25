# farmS — Documentation

Documentation for the farmS platform and its production architecture
transformation.

## Architecture

| Document | Purpose |
|---|---|
| [EXISTING_ARCHITECTURE_AUDIT.md](architecture/EXISTING_ARCHITECTURE_AUDIT.md) | What the repository actually is today — verified by reading the source and exercising the running service. Route table, data model, satellite path, frontend, tests, deployment, and 20 numbered findings. |
| [TARGET_ARCHITECTURE.md](architecture/TARGET_ARCHITECTURE.md) | The target design: service topology, provider adapter interface, CRS policy, geometry model, band registry, indices, dual storage, ingestion, API design, intelligence and security model. |
| [MIGRATION_PLAN.md](architecture/MIGRATION_PLAN.md) | The 28-row gap analysis, the decisions taken with their accepted consequences, the nine-phase sequence with verification and rollback for each phase, and the risk register. |

## Progress

| Document | Purpose |
|---|---|
| [IMPLEMENTATION_PROGRESS.md](IMPLEMENTATION_PROGRESS.md) | Running log: what was inspected, changed and why; files touched; database changes; tests executed and their results; outstanding issues; next phase. |

## Root documentation

- `README.md` — setup and execution for the current Node service.
- `DEPLOY.md` — VPS deployment.

## Conventions

- **farmS** is the product name and is preserved throughout.
- **Microsoft Planetary Computer** is the primary satellite platform.
- The central principle: *extract and retain farm-specific numerical geospatial
  intelligence, not satellite datasets.* Satellite scenes are never downloaded to
  the application server; band rasters are read remotely over HTTP range
  requests, restricted to the farm's own window.
- Values are always labelled with their provenance. A measurement derived from
  real band reflectance is distinguished from an estimate, and a resolution is
  never collapsed.
