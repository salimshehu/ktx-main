import { pool } from './pool.js';
import { hashPassword, ALL_ADMIN_PRIVILEGES } from './crypto.js';
import { ADMIN_USERNAME, ADMIN_PASSWORD } from '../config.js';

export const DEMO_FARMER_PHONE = '+234 803 451 9021';
export const DEMO_FARMER_PASSWORD = process.env.DEMO_FARMER_PASSWORD || 'tx_demo_farmer';

const SEED_DIVISIONS = [
  {
    slug: 'agriculture',
    eyebrow: 'farmS · Precision Agriculture',
    title: 'farmS: Walk-Around Farm Mapping, Weather & Crop Health',
    description:
      'Register on web or download the farmS app (Google Play & App Store / iCloud), walk your perimeter to capture GPS boundaries, and receive crop health and weather advisories on Free or Pro Subscription plans.',
    bullets: [
      'Walk-around GPS polygon mapping via smartphone or web boundary tool',
      'Hyperlocal weather forecasts, rainfall alerts, and irrigation guidance',
      'Daily NDVI crop health monitoring and agronomist support',
    ],
    sys_name: 'farmS',
    sys_status: 'LIVE FIELD SYNC',
    kpis: [
      { num: '+24.6%', desc: 'Net marketable yield uplift' },
      { num: '32%', desc: 'Freshwater & input savings' },
      { num: '1.2 cm', desc: 'Multispectral resolution' },
      { num: 'Free / $12', desc: 'Monthly farmer plans' },
    ],
    stack: ['Mobile GPS Walk', 'Google Play & iCloud', 'Weather & NDVI', 'Agronomist Review'],
    lead_role: 'Agronomists & Hydrologists',
  },
  {
    slug: 'logistics',
    eyebrow: 'Tlog · Logistics & Mobility',
    title: 'Tlog: Fleet Dispatch, Cargo Routing & Last-Mile Logistics',
    description:
      'Tlog unifies on-demand passenger rides, commercial & bulk cargo vans, express parcel dispatch, and live GPS fleet routing.',
    bullets: [
      'Tlog Passenger, Cargo Freight, and Express Parcel dispatch in one unified fleet',
      'Real-time Haversine route distance, ETA, and transparent NGN fare calculation',
      'Automated captain matching and live dispatch status tracking across regional hubs',
    ],
    sys_name: 'Tlog',
    sys_status: 'TLOG LIVE',
    kpis: [
      { num: '4.2 min', desc: 'Average Tlog pickup dispatch' },
      { num: '99.4%', desc: 'On-time cargo & parcel delivery' },
      { num: '3 Modes', desc: 'Passenger · Cargo · Express' },
      { num: '24/7', desc: 'Live GPS fleet telemetry' },
    ],
    stack: ['Tlog Dispatch', 'GPS Routing', 'Dynamic Fare Engine', 'Last-Mile Hub'],
    lead_role: 'Fleet Captains & Logistics Ops',
  },
  {
    slug: 'aiml',
    eyebrow: 'techx · AI & Machine Learning',
    title: 'techx: Human-Interpretable Edge AI for Field Operations',
    description:
      'techx builds transparent computer vision, geospatial transformers, and predictive maintenance models that run locally on rugged hardware with human-in-the-loop oversight.',
    bullets: [
      'Air-gapped edge deployment on industrial ARM and GPU modules',
      'Explainable anomaly flags showing operators exact sensor evidence',
      'Continuous active-learning loops curated by domain specialists',
    ],
    sys_name: 'techx',
    sys_status: 'HUMAN-IN-LOOP',
    kpis: [
      { num: '8 ms', desc: 'On-device vision latency' },
      { num: '99.1%', desc: 'Anomaly recall rate' },
      { num: '0 kbps', desc: 'Required uplink for inference' },
      { num: '4.8 TB', desc: 'Daily field telemetry' },
    ],
    stack: ['Geospatial ViT', 'Quantized TensorRT', 'Explainable Alerts', 'Federated Sync'],
    lead_role: 'Applied ML Researchers',
  },
  {
    slug: 'biotech',
    eyebrow: 'Biotx · Biotech Technology',
    title: 'Biotx: Wet-Lab Bio-Foundries & Microbial Fermentation',
    description:
      'Biotx advances high-throughput microbial strain engineering, enzyme optimization, and closed-loop clean-room bioreactor fermentation.',
    bullets: [
      'Droplet microfluidics screening 45,000+ natural microbial variants weekly',
      'Clean-room bioreactor telemetry tracking pH, DO, and optical density',
      'ISO-verified biological formulations and cellular assay pipelines',
    ],
    sys_name: 'Biotx',
    sys_status: 'CULTURE OPTIMAL',
    kpis: [
      { num: '45,000', desc: 'Automated assays / week' },
      { num: '4.2x', desc: 'Faster strain optimization' },
      { num: '99.4%', desc: 'Bioreactor batch purity' },
      { num: '-41%', desc: 'Synthetic urea dependency' },
    ],
    stack: ['Microfluidic Screening', 'Genomic Modeling', 'Bioreactor Telemetry', 'Wet-Lab Validation'],
    lead_role: 'Microbiologists & Bioprocess Leads',
  },
];

async function seedTlogDispatches() {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM tlog_dispatches');
  if (rows[0].count !== 0) return;
  await pool.query(
    `INSERT INTO tlog_dispatches
      (ride_type, rider_name, phone_number, pickup_location, dropoff_location, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, distance_km, eta_minutes, estimated_fare_ngn, driver_name, vehicle_plate, status)
     VALUES
      ('tlog-cargo', 'Amina Bello', '+234 803 451 9021', 'Dawakin Tofa Agro Hub', 'Kano Dawanau Grain Market', 11.9812, 8.5201, 12.045, 8.481, 8.27, 20, 5273, 'Musa Abdullahi', 'TRD-402-KN', 'en_route'),
      ('tlog-passenger', 'Yusuf Suleiman', '+234 809 220 1184', 'Abuja Wuse II Terminal', 'Garki Area 11 Hub', 9.0765, 7.4799, 9.0358, 7.4951, 4.82, 11, 1760, 'Chinedu Okafor', 'TRD-819-ABJ', 'dispatched')`
  );
}

async function seedFarms(ownerUserId) {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM farms');
  if (rows[0].count !== 0) {
    if (ownerUserId) {
      await pool.query(
        'UPDATE farms SET owner_user_id = $1 WHERE owner_user_id IS NULL AND farmer_name = $2',
        [ownerUserId, 'Ibrahim Musa']
      );
    }
    return;
  }
  const sampleCoords = [
    { lat: 11.9812, lng: 8.5201 },
    { lat: 11.9845, lng: 8.5204 },
    { lat: 11.9843, lng: 8.5242 },
    { lat: 11.981, lng: 8.5238 },
  ];
  await pool.query(
    `INSERT INTO farms (farmer_name, contact, phone_number, location, id_type, id_number, id_verification_status, farm_name, crop_type, plan_tier, coordinates, area_hectares, owner_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13)`,
    [
      'Ibrahim Musa',
      '+234 803 451 9021',
      '+234 803 451 9021',
      'Kano, Dawakin Tofa',
      'NIN',
      '48291038471',
      'pending',
      'Kano North Maize Block',
      'Maize',
      'pro',
      JSON.stringify(sampleCoords),
      14.8,
      ownerUserId || null,
    ]
  );
}

async function seedHistoricalRecords() {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM field_historical_records');
  if (rows[0].count !== 0) return;
  const seedHist = [
    ['Kano Savanna', 11.982, 8.522, '2024 Wet', 46, 28, 860, 62, 6.4, 42, 22, 128, 0.82, 'Maize', 5.2],
    ['Kano Savanna', 11.991, 8.531, '2025 Wet', 44, 29, 820, 60, 6.5, 39, 24, 132, 0.80, 'Soybean', 2.9],
    ['Dryland Sahel', 12.65, 7.95, '2024 Wet', 28, 33, 520, 44, 6.9, 28, 16, 102, 0.64, 'Sorghum', 3.4],
    ['Hadejia Floodplain', 12.45, 10.04, '2024 Wet', 74, 27, 1380, 78, 5.9, 46, 20, 118, 0.85, 'Rice', 6.1],
    ['Guinea Savanna', 10.52, 7.43, '2024 Wet', 48, 27, 1120, 68, 6.1, 34, 18, 145, 0.79, 'Cassava', 18.5],
    ['Guinea Savanna', 10.55, 7.45, '2025 Wet', 50, 26, 1090, 66, 6.3, 44, 23, 130, 0.81, 'Maize', 5.6],
  ];
  for (const h of seedHist) {
    await pool.query(
      `INSERT INTO field_historical_records
       (region_name, lat, lng, season, soil_moisture_pct, temperature_c, rainfall_mm, humidity_pct, soil_ph, nitrogen_ppm, phosphorus_ppm, potassium_ppm, ndvi_mean, crop_grown, yield_tons_per_ha)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      h
    );
  }
}

async function seedDemoFarmer() {
  const { rows } = await pool.query('SELECT id FROM users WHERE phone_number = $1 LIMIT 1', [DEMO_FARMER_PHONE]);
  if (rows.length) return rows[0].id;

  const { rows: created } = await pool.query(
    `INSERT INTO users (full_name, phone_number, email, location, id_type, id_number, id_verification_status, selected_services, hausa_dialect, preferred_language, password_hash)
     VALUES ($1, $2, $3, $4, 'NIN', $5, 'verified', $6::jsonb, 'Kananci', 'ha', $7)
     RETURNING id`,
    [
      'Ibrahim Musa',
      DEMO_FARMER_PHONE,
      'ibrahim.musa@tx.demo',
      'Kano, Dawakin Tofa',
      '48291038471',
      JSON.stringify(['farmS', 'Tlog']),
      hashPassword(DEMO_FARMER_PASSWORD),
    ]
  );
  return created[0].id;
}

async function seedObservations() {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM farm_observations');
  if (rows[0].count !== 0) return;
  const { rows: firstFarm } = await pool.query('SELECT id FROM farms ORDER BY id ASC LIMIT 1');
  if (!firstFarm.length) return;
  const fid = firstFarm[0].id;
  const seedObs = [
    [fid, 'Low Moisture Pocket (NW)', 'moisture', 'high', 'Sub-surface probe dropped to 24%; inspect drip manifold.', 11.9838, 8.5209, 'open'],
    [fid, 'Stem Borer Sighting', 'pest', 'medium', 'Early leaf-whorl feeding spotted on row 14.', 11.9825, 8.5226, 'open'],
    [fid, 'Nitrogen Chlorosis Patch', 'nutrient', 'low', 'Mild yellowing along east border; verify bio-inoculant.', 11.9818, 8.5234, 'open'],
  ];
  for (const o of seedObs) {
    await pool.query(
      `INSERT INTO farm_observations (farm_id, title, observation_type, severity, notes, lat, lng, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      o
    );
  }
}

async function seedSatelliteHistory() {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM satellite_imagery_history');
  if (rows[0].count !== 0) return;
  const seedSat = [
    ['Kano Savanna', 11.982, 8.522, '2023-08-18', '2023 Wet', 'Sorghum', 0.72, 0.48, 0.24, 6, 30, 'Healthy'],
    ['Kano Savanna', 11.983, 8.521, '2024-08-22', '2024 Wet', 'Maize', 0.79, 0.54, 0.30, 4, 28, 'Healthy'],
    ['Kano Savanna', 11.984, 8.523, '2025-08-20', '2025 Wet', 'Soybean', 0.81, 0.57, 0.32, 3, 27, 'Healthy'],
    ['Kano Savanna', 11.982, 8.522, '2026-07-12', '2026 Early', 'Maize', 0.76, 0.49, 0.27, 8, 29, 'Healthy'],
    ['Dryland Sahel', 12.65, 7.95, '2024-08-14', '2024 Wet', 'Sorghum', 0.58, 0.36, 0.11, 2, 34, 'Water Deficit'],
    ['Dryland Sahel', 13.03, 8.32, '2025-08-10', '2025 Wet', 'Sorghum', 0.62, 0.39, 0.15, 3, 33, 'Moderate Stress'],
    ['Hadejia Floodplain', 12.45, 10.04, '2025-09-02', '2025 Wet', 'Rice', 0.86, 0.61, 0.41, 9, 27, 'Healthy'],
    ['Guinea Savanna', 10.52, 7.43, '2025-08-25', '2025 Wet', 'Cassava', 0.80, 0.52, 0.31, 7, 27, 'Healthy'],
  ];
  for (const s of seedSat) {
    await pool.query(
      `INSERT INTO satellite_imagery_history
       (region_name, lat, lng, captured_at, season, crop_cultivated, ndvi, ndre, ndwi, cloud_cover_pct, land_surface_temp_c, health_label)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      s
    );
  }
}

async function seedDivisions() {
  await pool.query("DELETE FROM divisions WHERE slug = 'mining'");
  await pool.query("UPDATE deployments SET division_slug = 'logistics' WHERE division_slug = 'mining'");

  for (const d of SEED_DIVISIONS) {
    await pool.query(
      `INSERT INTO divisions (slug, eyebrow, title, description, bullets, sys_name, sys_status, kpis, stack, lead_role)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8::jsonb, $9::jsonb, $10)
       ON CONFLICT (slug) DO UPDATE SET
         eyebrow = EXCLUDED.eyebrow,
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         bullets = EXCLUDED.bullets,
         sys_name = EXCLUDED.sys_name,
         sys_status = EXCLUDED.sys_status,
         kpis = EXCLUDED.kpis,
         stack = EXCLUDED.stack,
         lead_role = EXCLUDED.lead_role`,
      [
        d.slug,
        d.eyebrow,
        d.title,
        d.description,
        JSON.stringify(d.bullets),
        d.sys_name,
        d.sys_status,
        JSON.stringify(d.kpis),
        JSON.stringify(d.stack),
        d.lead_role,
      ]
    );
  }
}

async function seedDeployments() {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM deployments');
  if (rows[0].count !== 0) return;
  const seedDeployments = [
    {
      sector: 'Precision Ag × Biotech',
      division_slug: 'agriculture',
      title: 'Nitrogen-fixing bio-inoculants paired with drone variable dosing',
      summary:
        'Deployed across 42,000 hectares of commercial maize and sorghum estates with local agronomists reviewing weekly prescription maps.',
      outcome: '-41% synthetic urea · +19% harvest',
    },
    {
      sector: 'Mining Tech × AI&ML',
      division_slug: 'mining',
      title: 'Real-time ore sorting & operator-assisted haulage dispatch',
      summary:
        'Integrated conveyor-mounted XRF sensors and explainable computer vision to separate waste rock before primary crushing.',
      outcome: '-29% mill energy · +14% recovery',
    },
    {
      sector: 'Biotech × Mining Tech',
      division_slug: 'biotech',
      title: 'Tailings bio-remediation & secondary metal recovery',
      summary:
        'Bioprocess teams deployed acidophilic microbial consortia with pH/redox telemetry to extract residual cobalt and neutralize runoff.',
      outcome: '88% leachate detox · New metal yield',
    },
    {
      sector: 'AI&ML × Precision Ag',
      division_slug: 'aiml',
      title: 'Offline edge vision for smallholder cooperative grain grading',
      summary:
        'Trained lightweight optical models with cooperative inspectors to grade moisture and kernel quality at rural collection hubs.',
      outcome: '8 ms grading · 3.4x faster payout',
    },
  ];

  for (const dep of seedDeployments) {
    await pool.query(
      `INSERT INTO deployments (sector, division_slug, title, summary, outcome)
       VALUES ($1, $2, $3, $4, $5)`,
      [dep.sector, dep.division_slug, dep.title, dep.summary, dep.outcome]
    );
  }
}

async function seedTelemetry() {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS count FROM telemetry_logs');
  if (rows[0].count !== 0) return;
  await pool.query(
    `INSERT INTO telemetry_logs (node_id, division, metric_name, metric_value)
     VALUES
       ('AG-01', 'agriculture', 'NDVI_MEAN', '0.84'),
       ('MN-04', 'mining', 'ORE_PURITY', '94.2%'),
       ('AI-07', 'aiml', 'EDGE_LATENCY', '8ms'),
       ('BIO-02', 'biotech', 'BIOREACTOR_PH', '6.82')`
  );
}

async function seedSuperAdmin() {
  const { rows } = await pool.query('SELECT id FROM admin_accounts WHERE username = $1', [ADMIN_USERNAME]);
  if (rows.length) return;
  await pool.query(
    `INSERT INTO admin_accounts (username, full_name, password_hash, role, assigned_function, privileges, is_active, created_by)
     VALUES ($1, 'TX Super Administrator', $2, 'super_admin', 'Super Administrator (All Privileges)', $3::jsonb, true, 'system')`,
    [ADMIN_USERNAME, hashPassword(ADMIN_PASSWORD), JSON.stringify(['*', ...ALL_ADMIN_PRIVILEGES])]
  );
}

export async function runSeeds() {
  await seedTlogDispatches();
  const ownerUserId = await seedDemoFarmer();
  await seedFarms(ownerUserId);
  await seedHistoricalRecords();
  await seedObservations();
  await seedSatelliteHistory();
  await seedDivisions();
  await seedDeployments();
  await seedTelemetry();
  await seedSuperAdmin();
}
