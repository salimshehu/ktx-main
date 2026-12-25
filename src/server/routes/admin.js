import { pool, ALL_ADMIN_PRIVILEGES, hashPassword, verifyPassword, maskIdNumber } from '../db/index.js';
import { recordAuditLog } from '../db/audit.js';
import { recommendCropForFarm } from '../services/cropAdvisor.js';
import { predictHealthForFarm } from '../services/farmHealthAI.js';
import { syncSatelliteAndCoEngines } from '../services/satelliteSync.js';
import {
  signSessionToken,
  checkCsrfOrigin,
  checkRateLimit,
  getClientIp,
  isHttpsRequest,
} from '../http/security.js';
import { resolveAdminSession } from '../http/session.js';
import { resolveStatic, sendStaticFile } from '../http/static.js';
import { ADMIN_DOMAIN, PORT, PUBLIC_DOMAIN } from '../config.js';

const SECTOR_MAP = {
  agriculture: { slug: 'agriculture', name: 'farmS', priv: 'view_farms' },
  farms: { slug: 'agriculture', name: 'farmS', priv: 'view_farms' },
  logistics: { slug: 'logistics', name: 'Tlog', priv: 'view_mining' },
  tlog: { slug: 'logistics', name: 'Tlog', priv: 'view_mining' },
  mining: { slug: 'logistics', name: 'Tlog', priv: 'view_mining' },
  vmines: { slug: 'logistics', name: 'Tlog', priv: 'view_mining' },
  biotech: { slug: 'biotech', name: 'Biotx', priv: 'view_biotech' },
  biotx: { slug: 'biotech', name: 'Biotx', priv: 'view_biotech' },
  aiml: { slug: 'aiml', name: 'techx', priv: 'view_aiml' },
  techx: { slug: 'aiml', name: 'techx', priv: 'view_aiml' },
};

async function enrichUsersWithAllData(users) {
  if (!users.length) return [];
  const [allFarmsRes, allObsRes, allInqRes] = await Promise.all([
    pool.query('SELECT * FROM farms ORDER BY id DESC'),
    pool.query('SELECT * FROM farm_observations ORDER BY status ASC, id DESC'),
    pool.query('SELECT * FROM inquiries ORDER BY id DESC'),
  ]);
  const allFarms = allFarmsRes.rows;
  const allObs = allObsRes.rows;
  const allInq = allInqRes.rows;

  return Promise.all(
    users.map(async (u) => {
      const uPhone = String(u.phone_number || '').trim();
      const uName = String(u.full_name || '').trim().toLowerCase();
      const uEmail = String(u.email || '').trim().toLowerCase();

      const userFarms = allFarms.filter(
        (f) =>
          (uPhone && (f.phone_number === uPhone || f.contact === uPhone)) ||
          (uName && String(f.farmer_name || '').trim().toLowerCase() === uName)
      );

      const farmIds = new Set(userFarms.map((f) => f.id));
      const userObservations = allObs.filter((o) => farmIds.has(o.farm_id));
      const userInquiries = allInq.filter(
        (i) =>
          (uEmail && String(i.email || '').trim().toLowerCase() === uEmail) ||
          (uName && String(i.name || '').trim().toLowerCase() === uName)
      );

      const userAiReports = await Promise.all(
        userFarms.map(async (f) => {
          const [aiHealth, cropRec] = await Promise.all([
            predictHealthForFarm(pool, f.id),
            recommendCropForFarm(pool, f.id),
          ]);
          return {
            farm_id: f.id,
            farm_name: f.farm_name,
            crop_type: f.crop_type,
            area_hectares: Number(f.area_hectares),
            plan_tier: f.plan_tier,
            ai_health: aiHealth,
            crop_recommendation: cropRec,
          };
        })
      );

      const total_user_hectares = Number(
        userFarms.reduce((sum, f) => sum + Number(f.area_hectares || 0), 0).toFixed(2)
      );
      const total_user_yield_tons = Number(
        userAiReports
          .reduce((sum, r) => sum + Number(r.ai_health?.yield_detection?.estimated_total_tons || 0), 0)
          .toFixed(2)
      );

      return {
        ...u,
        id_number: maskIdNumber(u.id_number),
        total_user_hectares,
        total_user_yield_tons,
        farms: userFarms.map((f) => ({ ...f, id_number: maskIdNumber(f.id_number) })),
        observations: userObservations,
        inquiries: userInquiries,
        ai_reports: userAiReports,
      };
    })
  );
}

async function handleAdminStatic(ctx) {
  const { req, res, url, secHeaders } = ctx;
  if (req.method !== 'GET') return false;

  // The admin console is host-isolated: public landing pages stay off this host.
  if (url.pathname === '/index.html' || url.pathname === '/main.js') {
    ctx.sendJson(res, 404, { error: 'Not found' }, secHeaders);
    return true;
  }

  const file = resolveStatic(url.pathname, 'admin');
  if (!file) return false;
  await sendStaticFile(res, file, 200, secHeaders);
  return true;
}

async function handleAdminAuth(ctx) {
  const { req, res, url, secHeaders, readJsonBody, sendJson } = ctx;

  if (req.method === 'POST' && url.pathname === '/api/admin/login') {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`admin-login:${ip}`, 10, 15 * 60 * 1000);
    if (!rl.allowed) {
      sendJson(
        res,
        429,
        { error: 'Too many login attempts. Try again later.' },
        { ...secHeaders, 'Retry-After': String(rl.retryAfterSec) }
      );
      return true;
    }

    const body = await readJsonBody(req);
    const username = String(body.username || '').trim();
    const password = String(body.password || '');

    const { rows: acctRows } = await pool.query(
      'SELECT * FROM admin_accounts WHERE username = $1 AND is_active = true',
      [username]
    );
    const acct = acctRows[0];
    const valid = acct ? verifyPassword(password, acct.password_hash) : false;

    if (!valid) {
      await recordAuditLog(username || 'anonymous', 'login_failed', 'admin_session', username, {}, req);
      sendJson(res, 401, { error: 'Invalid admin credentials' }, secHeaders);
      return true;
    }

    const token = signSessionToken(acct.username);
    const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
    // Host-only cookie: NO Domain= attribute, HttpOnly, SameSite=Strict
    const cookie = `tx_admin_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/${secureAttr}`;
    await recordAuditLog(acct.username, 'login_success', 'admin_session', String(acct.id), { role: acct.role }, req);
    sendJson(
      res,
      200,
      {
        authenticated: true,
        user: acct.username,
        full_name: acct.full_name,
        role: acct.role,
        assigned_function: acct.assigned_function,
        privileges: acct.privileges || [],
      },
      { ...secHeaders, 'Set-Cookie': cookie }
    );
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/admin/logout') {
    const secureAttr = isHttpsRequest(req) ? '; Secure' : '';
    const cookie = `tx_admin_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secureAttr}`;
    sendJson(res, 200, { authenticated: false }, { ...secHeaders, 'Set-Cookie': cookie });
    return true;
  }

  return false;
}

async function handleAdminApi(ctx) {
  const { req, res, url, secHeaders, adminAccount, hasPrivilege, readJsonBody, sendJson } = ctx;

  if (req.method === 'GET' && url.pathname === '/api/admin/session') {
    if (!adminAccount) {
      sendJson(res, 401, { authenticated: false }, secHeaders);
      return true;
    }
    sendJson(
      res,
      200,
      {
        authenticated: true,
        user: adminAccount.username,
        full_name: adminAccount.full_name,
        role: adminAccount.role,
        assigned_function: adminAccount.assigned_function,
        privileges: adminAccount.privileges || [],
        available_privileges: ALL_ADMIN_PRIVILEGES,
      },
      secHeaders
    );
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/config') {
    const portSuffix = PORT === 80 || PORT === 443 ? '' : `:${PORT}`;
    sendJson(res, 200, { publicUrl: `http://${PUBLIC_DOMAIN}${portSuffix}` }, secHeaders);
    return true;
  }

  if (!url.pathname.startsWith('/api/admin/')) return false;

  if (!adminAccount) {
    sendJson(res, 401, { error: 'Admin authentication required' }, secHeaders);
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/admins') {
    if (adminAccount.role !== 'super_admin') {
      sendJson(res, 403, { error: 'Super Admin role required to manage admins and privileges.' }, secHeaders);
      return true;
    }
    const { rows } = await pool.query(
      `SELECT id, username, full_name, role, assigned_function, privileges, is_active, created_by, created_at
       FROM admin_accounts
       ORDER BY CASE WHEN role = 'super_admin' THEN 0 ELSE 1 END, id ASC`
    );
    sendJson(res, 200, { admins: rows, available_privileges: ALL_ADMIN_PRIVILEGES }, secHeaders);
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/admin/admins') {
    if (adminAccount.role !== 'super_admin') {
      sendJson(res, 403, { error: 'Super Admin role required to create admins and allocate privileges.' }, secHeaders);
      return true;
    }
    const body = await readJsonBody(req);
    const username = String(body.username || '').trim().toLowerCase();
    const fullName = String(body.full_name || '').trim();
    const password = String(body.password || '');
    const assignedFunction = String(body.assigned_function || '').trim() || 'Operations Admin';
    const role = body.role === 'super_admin' ? 'super_admin' : 'admin';
    const rawPrivs = Array.isArray(body.privileges) ? body.privileges : [];
    const privileges =
      role === 'super_admin'
        ? ['*', ...ALL_ADMIN_PRIVILEGES]
        : rawPrivs.filter((p) => ALL_ADMIN_PRIVILEGES.includes(p) && p !== 'manage_admins');

    if (!username || !fullName || password.length < 6) {
      sendJson(res, 400, { error: 'Username, full name, and password (min 6 chars) are required.' }, secHeaders);
      return true;
    }

    try {
      const { rows } = await pool.query(
        `INSERT INTO admin_accounts (username, full_name, password_hash, role, assigned_function, privileges, is_active, created_by)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, true, $7)
         RETURNING id, username, full_name, role, assigned_function, privileges, is_active, created_by, created_at`,
        [username, fullName, hashPassword(password), role, assignedFunction, JSON.stringify(privileges), adminAccount.username]
      );
      await recordAuditLog(adminAccount.username, 'create_admin', 'admin_account', String(rows[0].id), { username, assignedFunction, privileges }, req);
      sendJson(res, 201, { admin: rows[0] }, secHeaders);
    } catch (e) {
      if (e.code === '23505') {
        sendJson(res, 409, { error: `Admin username "${username}" already exists.` }, secHeaders);
        return true;
      }
      throw e;
    }
    return true;
  }

  if (req.method === 'PATCH' && /^\/api\/admin\/admins\/\d+$/.test(url.pathname)) {
    if (adminAccount.role !== 'super_admin') {
      sendJson(res, 403, { error: 'Super Admin role required to update admin privileges.' }, secHeaders);
      return true;
    }
    const targetId = Number(url.pathname.split('/').pop());
    const { rows: existingRows } = await pool.query('SELECT * FROM admin_accounts WHERE id = $1', [targetId]);
    if (!existingRows.length) {
      sendJson(res, 404, { error: 'Admin account not found.' }, secHeaders);
      return true;
    }
    const target = existingRows[0];
    const body = await readJsonBody(req);
    const assignedFunction = body.assigned_function !== undefined ? String(body.assigned_function).trim() : target.assigned_function;
    const isActive = body.is_active !== undefined ? Boolean(body.is_active) : target.is_active;
    const privileges = Array.isArray(body.privileges)
      ? (target.role === 'super_admin' ? ['*', ...ALL_ADMIN_PRIVILEGES] : body.privileges.filter((p) => ALL_ADMIN_PRIVILEGES.includes(p)))
      : target.privileges;
    const passwordHash = body.password && String(body.password).length >= 6 ? hashPassword(body.password) : target.password_hash;

    if (target.role === 'super_admin' && !isActive) {
      sendJson(res, 400, { error: 'Cannot deactivate the Super Admin account.' }, secHeaders);
      return true;
    }

    const { rows } = await pool.query(
      `UPDATE admin_accounts
       SET assigned_function = $1, privileges = $2::jsonb, is_active = $3, password_hash = $4
       WHERE id = $5
       RETURNING id, username, full_name, role, assigned_function, privileges, is_active, created_by, created_at`,
      [assignedFunction, JSON.stringify(privileges), isActive, passwordHash, targetId]
    );
    await recordAuditLog(adminAccount.username, 'update_admin', 'admin_account', String(targetId), { assignedFunction, isActive, privileges }, req);
    sendJson(res, 200, { admin: rows[0] }, secHeaders);
    return true;
  }

  if (req.method === 'DELETE' && /^\/api\/admin\/admins\/\d+$/.test(url.pathname)) {
    if (adminAccount.role !== 'super_admin') {
      sendJson(res, 403, { error: 'Super Admin role required to delete admin accounts.' }, secHeaders);
      return true;
    }
    const targetId = Number(url.pathname.split('/').pop());
    const { rows: existingRows } = await pool.query('SELECT id, role, username FROM admin_accounts WHERE id = $1', [targetId]);
    if (!existingRows.length) {
      sendJson(res, 404, { error: 'Admin account not found.' }, secHeaders);
      return true;
    }
    if (existingRows[0].role === 'super_admin' || existingRows[0].username === adminAccount.username) {
      sendJson(res, 400, { error: 'Cannot delete a Super Admin or your own active account.' }, secHeaders);
      return true;
    }
    await pool.query('DELETE FROM admin_accounts WHERE id = $1', [targetId]);
    await recordAuditLog(adminAccount.username, 'delete_admin', 'admin_account', String(targetId), { deletedUsername: existingRows[0].username }, req);
    sendJson(res, 200, { deleted: targetId }, secHeaders);
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/audit-logs') {
    if (adminAccount.role !== 'super_admin') {
      sendJson(res, 403, { error: 'Super Admin role required to view audit logs.' }, secHeaders);
      return true;
    }
    const { rows } = await pool.query('SELECT * FROM admin_audit_logs ORDER BY id DESC LIMIT 50');
    sendJson(res, 200, { logs: rows }, secHeaders);
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/admin/satellite-sync') {
    if (!hasPrivilege('view_farms')) {
      sendJson(res, 403, { error: 'Privilege view_farms required.' }, secHeaders);
      return true;
    }
    const result = await syncSatelliteAndCoEngines(pool);
    await recordAuditLog(adminAccount.username, 'satellite_sync', 'satellite_imagery_history', 'all', {
      farms_synced: result.farms_synced,
      measured_passes: result.measured_passes,
    }, req);
    sendJson(res, 200, result, secHeaders);
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/health') {
    const { rows } = await pool.query('SELECT current_database() AS db, version() AS pg_version');
    sendJson(
      res,
      200,
      {
        status: 'ok',
        service: 'tx-limited-admin',
        engine: 'postgresql',
        database: rows[0].db,
        pgVersion: rows[0].pg_version.split(',')[0],
        timestamp: new Date().toISOString(),
      },
      secHeaders
    );
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/divisions') {
    const { rows } = await pool.query('SELECT slug, sys_name, sys_status FROM divisions');
    sendJson(res, 200, { divisions: rows }, secHeaders);
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/summary') {
    const [
      usersCountRes,
      farmsRes,
      obsCountRes,
      satCountRes,
      histCountRes,
      inqCountRes,
      telCountRes,
      depCountRes,
      divCountRes,
    ] = await Promise.all([
      pool.query('SELECT COUNT(*)::int AS count FROM users'),
      pool.query('SELECT id, area_hectares FROM farms ORDER BY id ASC'),
      pool.query("SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status != 'resolved')::int AS open_count FROM farm_observations"),
      pool.query('SELECT COUNT(*)::int AS count FROM satellite_imagery_history'),
      pool.query('SELECT COUNT(*)::int AS count FROM field_historical_records'),
      pool.query('SELECT COUNT(*)::int AS count FROM inquiries'),
      pool.query('SELECT COUNT(*)::int AS count FROM telemetry_logs'),
      pool.query('SELECT COUNT(*)::int AS count FROM deployments'),
      pool.query('SELECT COUNT(*)::int AS count FROM divisions'),
    ]);

    const farms = farmsRes.rows;
    const total_farmland_hectares = Number(
      farms.reduce((sum, f) => sum + Number(f.area_hectares || 0), 0).toFixed(2)
    );

    let accurate_predictions = 0;
    let confidenceSum = 0;
    let total_estimated_yield_tons = 0;

    if (farms.length > 0) {
      const evals = await Promise.all(
        farms.map(async (f) => {
          const [ai, rec] = await Promise.all([
            predictHealthForFarm(pool, f.id),
            recommendCropForFarm(pool, f.id),
          ]);
          return { ai, rec };
        })
      );
      for (const { ai, rec } of evals) {
        const conf = Number(rec?.confidence_score ?? 75);
        confidenceSum += conf;
        if (conf >= 70 && (ai?.predicted_health_score ?? 0) >= 50) {
          accurate_predictions += 1;
        }
        total_estimated_yield_tons += Number(ai?.yield_detection?.estimated_total_tons || 0);
      }
    }

    const prediction_accuracy_pct = farms.length ? Math.round(confidenceSum / farms.length) : 0;

    sendJson(
      res,
      200,
      {
        total_users: usersCountRes.rows[0].count,
        total_farms: farms.length,
        total_farmland_hectares,
        total_predictions: farms.length,
        accurate_predictions,
        prediction_accuracy_pct,
        total_estimated_yield_tons: Number(total_estimated_yield_tons.toFixed(2)),
        total_observations: obsCountRes.rows[0].total,
        open_observations: obsCountRes.rows[0].open_count,
        total_satellite_passes: satCountRes.rows[0].count,
        total_historical_records: histCountRes.rows[0].count,
        total_inquiries: inqCountRes.rows[0].count,
        total_telemetry: telCountRes.rows[0].count,
        total_deployments: depCountRes.rows[0].count,
        total_divisions: divCountRes.rows[0].count,
      },
      secHeaders
    );
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/inquiries') {
    const { rows } = await pool.query('SELECT * FROM inquiries ORDER BY id DESC LIMIT 50');
    sendJson(res, 200, { inquiries: rows }, secHeaders);
    return true;
  }

  if (req.method === 'DELETE' && url.pathname.startsWith('/api/admin/inquiries/')) {
    if (!hasPrivilege('manage_inquiries')) {
      sendJson(res, 403, { error: 'Privilege manage_inquiries required.' }, secHeaders);
      return true;
    }
    const id = Number(url.pathname.split('/').pop());
    if (!Number.isInteger(id) || id <= 0) {
      sendJson(res, 400, { error: 'Invalid inquiry ID.' }, secHeaders);
      return true;
    }
    const { rowCount } = await pool.query('DELETE FROM inquiries WHERE id = $1', [id]);
    if (rowCount === 0) {
      sendJson(res, 404, { error: 'Inquiry not found.' }, secHeaders);
      return true;
    }
    await recordAuditLog(adminAccount.username, 'delete_inquiry', 'inquiry', String(id), {}, req);
    sendJson(res, 200, { deleted: id }, secHeaders);
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/farms') {
    const { rows } = await pool.query('SELECT * FROM farms ORDER BY id DESC LIMIT 50');
    sendJson(res, 200, { farms: rows.map((f) => ({ ...f, id_number: maskIdNumber(f.id_number) })) }, secHeaders);
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/users') {
    if (!hasPrivilege('view_overview')) {
      sendJson(res, 403, { error: 'Privilege view_overview required.' }, secHeaders);
      return true;
    }
    const { rows } = await pool.query('SELECT * FROM users ORDER BY id DESC LIMIT 100');
    const enrichedUsers = await enrichUsersWithAllData(rows);
    sendJson(res, 200, { users: enrichedUsers }, secHeaders);
    return true;
  }

  if (req.method === 'GET' && /^\/api\/admin\/sectors\/[a-zA-Z0-9_-]+$/.test(url.pathname)) {
    const rawSector = url.pathname.split('/')[4];
    const target = SECTOR_MAP[rawSector.toLowerCase()];
    if (!target) {
      sendJson(res, 404, { error: 'Unknown sector.' }, secHeaders);
      return true;
    }
    if (!hasPrivilege(target.priv)) {
      sendJson(res, 403, { error: `Privilege ${target.priv} required to access ${target.name}.` }, secHeaders);
      return true;
    }

    const [divRes, usersRes, inqRes, telRes, depRes] = await Promise.all([
      pool.query('SELECT * FROM divisions WHERE slug = $1', [target.slug]),
      pool.query(
        'SELECT * FROM users WHERE selected_services @> $1::jsonb ORDER BY id DESC LIMIT 100',
        [JSON.stringify([target.name])]
      ),
      pool.query(
        'SELECT * FROM inquiries WHERE LOWER(division) = LOWER($1) ORDER BY id DESC LIMIT 100',
        [target.name]
      ),
      pool.query(
        'SELECT * FROM telemetry_logs WHERE division = $1 ORDER BY id DESC LIMIT 50',
        [target.slug]
      ),
      pool.query(
        'SELECT * FROM deployments WHERE division_slug = $1 OR LOWER(sector) = LOWER($2) ORDER BY id ASC',
        [target.slug, target.name]
      ),
    ]);

    let farms = [];
    let observations = [];
    let historical_records = [];
    let satellite_imagery = [];
    let farm_ai_reports = [];

    if (target.slug === 'agriculture') {
      const [farmsRes, obsRes, histRes, satRes] = await Promise.all([
        pool.query('SELECT * FROM farms ORDER BY id DESC LIMIT 100'),
        pool.query(
          `SELECT o.*, f.farm_name
           FROM farm_observations o
           LEFT JOIN farms f ON f.id = o.farm_id
           ORDER BY o.status ASC, o.id DESC LIMIT 100`
        ),
        pool.query('SELECT * FROM field_historical_records ORDER BY id ASC LIMIT 100'),
        pool.query('SELECT * FROM satellite_imagery_history ORDER BY captured_at DESC LIMIT 100'),
      ]);
      farms = farmsRes.rows;
      observations = obsRes.rows;
      historical_records = histRes.rows;
      satellite_imagery = satRes.rows;

      farm_ai_reports = await Promise.all(
        farms.map(async (f) => {
          const [aiHealth, cropRec] = await Promise.all([
            predictHealthForFarm(pool, f.id),
            recommendCropForFarm(pool, f.id),
          ]);
          return {
            farm_id: f.id,
            farm_name: f.farm_name,
            farmer_name: f.farmer_name,
            location: f.location,
            crop_type: f.crop_type,
            area_hectares: Number(f.area_hectares),
            plan_tier: f.plan_tier,
            ai_health: aiHealth,
            crop_recommendation: cropRec,
          };
        })
      );
    }

    let tlog_dispatches = [];
    if (target.slug === 'logistics') {
      const tlogRes = await pool.query('SELECT * FROM tlog_dispatches ORDER BY id DESC LIMIT 50');
      tlog_dispatches = tlogRes.rows;
    }

    let sector_admins = [];
    if (adminAccount.role === 'super_admin') {
      const admRes = await pool.query(
        `SELECT id, username, full_name, role, assigned_function, privileges, is_active, created_by, created_at
         FROM admin_accounts
         ORDER BY CASE WHEN role = 'super_admin' THEN 0 ELSE 1 END, id ASC`
      );
      sector_admins = admRes.rows;
    }

    sendJson(
      res,
      200,
      {
        sector: {
          name: target.name,
          slug: target.slug,
          division: divRes.rows[0] || null,
        },
        counts: {
          users: usersRes.rows.length,
          inquiries: inqRes.rows.length,
          telemetry_logs: telRes.rows.length,
          deployments: depRes.rows.length,
          farms: farms.length,
          observations: observations.length,
          historical_records: historical_records.length,
          satellite_imagery: satellite_imagery.length,
          ai_reports: farm_ai_reports.length,
          tlog_dispatches: tlog_dispatches.length,
        },
        users: await enrichUsersWithAllData(usersRes.rows),
        inquiries: inqRes.rows,
        telemetry_logs: telRes.rows,
        deployments: depRes.rows,
        farms: farms.map((f) => ({ ...f, id_number: maskIdNumber(f.id_number) })),
        observations,
        historical_records,
        satellite_imagery,
        farm_ai_reports,
        tlog_dispatches,
        sector_admins,
      },
      secHeaders
    );
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/admin/telemetry') {
    const { rows } = await pool.query('SELECT * FROM telemetry_logs ORDER BY id DESC LIMIT 20');
    sendJson(res, 200, { logs: rows }, secHeaders);
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/admin/telemetry') {
    if (!hasPrivilege('push_telemetry')) {
      sendJson(res, 403, { error: 'Privilege push_telemetry required.' }, secHeaders);
      return true;
    }
    const body = await readJsonBody(req);
    const nodeId = String(body.node_id || '').trim();
    const division = String(body.division || '').trim();
    const metricName = String(body.metric_name || '').trim();
    const metricValue = String(body.metric_value || '').trim();

    if (!nodeId || !division || !metricName || !metricValue) {
      sendJson(res, 400, { error: 'All telemetry fields are required.' }, secHeaders);
      return true;
    }
    const { rows } = await pool.query(
      `INSERT INTO telemetry_logs (node_id, division, metric_name, metric_value)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [nodeId, division, metricName, metricValue]
    );
    await recordAuditLog(adminAccount.username, 'push_telemetry', 'telemetry_log', String(rows[0].id), { nodeId, division, metricName }, req);
    sendJson(res, 201, rows[0], secHeaders);
    return true;
  }

  sendJson(res, 404, { error: 'Not found' }, secHeaders);
  return true;
}

export async function handleAdminRoutes(ctx) {
  const { req, res, url, secHeaders, sendJson } = ctx;

  if (await handleAdminStatic(ctx)) return true;

  // CSRF origin check for state-changing admin API requests
  if (['POST', 'DELETE', 'PUT', 'PATCH'].includes(req.method) && !checkCsrfOrigin(req, ADMIN_DOMAIN)) {
    sendJson(res, 403, { error: 'CSRF origin check failed' }, secHeaders);
    return true;
  }

  if (await handleAdminAuth(ctx)) return true;

  const adminAccount = await resolveAdminSession(req);

  ctx.adminAccount = adminAccount;
  ctx.hasPrivilege = (priv) => {
    if (!adminAccount) return false;
    if (adminAccount.role === 'super_admin') return true;
    const privs = Array.isArray(adminAccount.privileges) ? adminAccount.privileges : [];
    return privs.includes('*') || privs.includes(priv);
  };

  return handleAdminApi(ctx);
}
