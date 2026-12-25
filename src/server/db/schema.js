export const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS divisions (
    slug TEXT PRIMARY KEY,
    eyebrow TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    bullets JSONB NOT NULL,
    sys_name TEXT NOT NULL,
    sys_status TEXT NOT NULL,
    kpis JSONB NOT NULL,
    stack JSONB NOT NULL,
    lead_role TEXT NOT NULL DEFAULT 'Field Engineering Team'
  );

  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    full_name TEXT NOT NULL,
    phone_number TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL,
    id_type TEXT NOT NULL DEFAULT 'NIN',
    id_number TEXT NOT NULL,
    id_verification_status TEXT NOT NULL DEFAULT 'pending',
    selected_services JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    password_hash TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS farms (
    id SERIAL PRIMARY KEY,
    farmer_name TEXT NOT NULL,
    contact TEXT NOT NULL DEFAULT '',
    phone_number TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    id_type TEXT NOT NULL DEFAULT 'NIN',
    id_number TEXT NOT NULL DEFAULT '',
    id_verification_status TEXT NOT NULL DEFAULT 'pending',
    farm_name TEXT NOT NULL,
    crop_type TEXT NOT NULL,
    plan_tier TEXT NOT NULL DEFAULT 'free',
    coordinates JSONB NOT NULL,
    area_hectares NUMERIC(10, 2) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    owner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS deployments (
    id SERIAL PRIMARY KEY,
    sector TEXT NOT NULL,
    division_slug TEXT NOT NULL,
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    outcome TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS inquiries (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    organization TEXT NOT NULL,
    division TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS telemetry_logs (
    id SERIAL PRIMARY KEY,
    node_id TEXT NOT NULL,
    division TEXT NOT NULL,
    metric_name TEXT NOT NULL,
    metric_value TEXT NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS field_historical_records (
    id SERIAL PRIMARY KEY,
    region_name TEXT NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    season TEXT NOT NULL,
    soil_moisture_pct DOUBLE PRECISION NOT NULL,
    temperature_c DOUBLE PRECISION NOT NULL,
    rainfall_mm DOUBLE PRECISION NOT NULL,
    humidity_pct DOUBLE PRECISION NOT NULL,
    soil_ph DOUBLE PRECISION NOT NULL,
    nitrogen_ppm DOUBLE PRECISION NOT NULL,
    phosphorus_ppm DOUBLE PRECISION NOT NULL,
    potassium_ppm DOUBLE PRECISION NOT NULL,
    ndvi_mean DOUBLE PRECISION NOT NULL,
    crop_grown TEXT NOT NULL,
    yield_tons_per_ha DOUBLE PRECISION NOT NULL
  );

  CREATE TABLE IF NOT EXISTS farm_observations (
    id SERIAL PRIMARY KEY,
    farm_id INTEGER NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    observation_type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'medium',
    notes TEXT NOT NULL DEFAULT '',
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS satellite_imagery_history (
    id SERIAL PRIMARY KEY,
    region_name TEXT NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    captured_at DATE NOT NULL,
    season TEXT NOT NULL,
    crop_cultivated TEXT NOT NULL,
    ndvi DOUBLE PRECISION NOT NULL,
    ndre DOUBLE PRECISION NOT NULL,
    ndwi DOUBLE PRECISION NOT NULL,
    cloud_cover_pct DOUBLE PRECISION NOT NULL DEFAULT 5,
    land_surface_temp_c DOUBLE PRECISION NOT NULL DEFAULT 29,
    health_label TEXT NOT NULL,
    index_source TEXT NOT NULL DEFAULT 'estimated'
  );

  CREATE TABLE IF NOT EXISTS admin_accounts (
    id SERIAL PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    full_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin',
    assigned_function TEXT NOT NULL DEFAULT 'Operations Admin',
    privileges JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_by TEXT NOT NULL DEFAULT 'system',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id SERIAL PRIMARY KEY,
    actor_username TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL DEFAULT '',
    target_id TEXT NOT NULL DEFAULT '',
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip_address TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS farm_coengine_snapshots (
    farm_id INTEGER PRIMARY KEY REFERENCES farms(id) ON DELETE CASCADE,
    scene_id TEXT NOT NULL DEFAULT '',
    recommended_crop TEXT NOT NULL DEFAULT '',
    health_score DOUBLE PRECISION NOT NULL DEFAULT 0,
    predicted_ndvi_14d DOUBLE PRECISION NOT NULL DEFAULT 0,
    estimated_yield_t_ha DOUBLE PRECISION NOT NULL DEFAULT 0,
    snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS tlog_dispatches (
    id SERIAL PRIMARY KEY,
    ride_type TEXT NOT NULL DEFAULT 'tlog-passenger',
    rider_name TEXT NOT NULL,
    phone_number TEXT NOT NULL DEFAULT '',
    pickup_location TEXT NOT NULL,
    dropoff_location TEXT NOT NULL,
    pickup_lat DOUBLE PRECISION NOT NULL,
    pickup_lng DOUBLE PRECISION NOT NULL,
    dropoff_lat DOUBLE PRECISION NOT NULL,
    dropoff_lng DOUBLE PRECISION NOT NULL,
    distance_km DOUBLE PRECISION NOT NULL DEFAULT 0,
    eta_minutes INTEGER NOT NULL DEFAULT 15,
    estimated_fare_ngn INTEGER NOT NULL DEFAULT 1500,
    driver_name TEXT NOT NULL DEFAULT 'Musa Abdullahi',
    vehicle_plate TEXT NOT NULL DEFAULT 'TRD-402-KN',
    status TEXT NOT NULL DEFAULT 'dispatched',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS user_sessions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
  );
`;
