import { pool } from '../db/index.js';

export async function handleMiscRoutes(ctx) {
  const { req, res, url, secHeaders, readJsonBody, sendJson } = ctx;

  if (req.method === 'GET' && url.pathname === '/api/health') {
    const { rows } = await pool.query('SELECT current_database() AS db');
    sendJson(res, 200, { status: 'ok', service: 'farms-gateway', database: rows[0].db }, secHeaders);
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/divisions') {
    const { rows } = await pool.query('SELECT * FROM divisions');
    const result = {};
    for (const r of rows) {
      result[r.slug] = {
        eyebrow: r.eyebrow,
        title: r.title,
        desc: r.description,
        bullets: r.bullets,
        sysName: r.sys_name,
        sysStatus: r.sys_status,
        kpis: r.kpis,
        stack: r.stack,
        leadRole: r.lead_role,
      };
    }
    sendJson(res, 200, result, secHeaders);
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/deployments') {
    const { rows } = await pool.query('SELECT * FROM deployments ORDER BY id ASC');
    sendJson(res, 200, { deployments: rows }, secHeaders);
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/mobile/links') {
    sendJson(
      res,
      200,
      {
        google_play_url: process.env.GOOGLE_PLAY_URL || '',
        app_store_url: process.env.APP_STORE_URL || '',
        pwa_manifest: '/manifest.webmanifest',
      },
      secHeaders
    );
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/inquiries') {
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim();
    const organization = String(body.organization || '').trim();
    const division = String(body.division || '').trim();
    const message = String(body.message || '').trim();

    if (!name || !email || !organization || !division || !message) {
      sendJson(res, 400, { error: 'All fields are required.' }, secHeaders);
      return true;
    }

    const { rows } = await pool.query(
      `INSERT INTO inquiries (name, email, organization, division, message)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, division, created_at`,
      [name, email, organization, division, message]
    );
    sendJson(res, 201, { ...rows[0], status: 'logged' }, secHeaders);
    return true;
  }

  return false;
}
