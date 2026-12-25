import { pool } from '../db/index.js';
import { calculateTRideQuote, assignTRideDriver } from '../services/tlogEngine.js';
import { resolveUserSession } from '../http/session.js';

export async function handleTlogRoutes(ctx) {
  const { req, res, url, secHeaders, readJsonBody, sendJson } = ctx;

  if (req.method === 'GET' && url.pathname === '/api/tlog/dispatches') {
    const { rows } = await pool.query('SELECT * FROM tlog_dispatches ORDER BY id DESC LIMIT 50');
    sendJson(res, 200, { dispatches: rows }, secHeaders);
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/tlog/quote') {
    const body = await readJsonBody(req);
    const quote = calculateTRideQuote({
      pickupLat: body.pickup_lat,
      pickupLng: body.pickup_lng,
      dropoffLat: body.dropoff_lat,
      dropoffLng: body.dropoff_lng,
      rideType: body.ride_type,
    });
    sendJson(res, 200, quote, secHeaders);
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/tlog/dispatches') {
    const body = await readJsonBody(req);
    const riderName = String(body.rider_name || '').trim();
    const phoneNumber = String(body.phone_number || '').trim();
    const pickupLocation = String(body.pickup_location || '').trim();
    const dropoffLocation = String(body.dropoff_location || '').trim();
    const rideType = String(body.ride_type || 'tlog-passenger').trim();

    if (!riderName || !pickupLocation || !dropoffLocation) {
      sendJson(res, 400, { error: 'rider_name, pickup_location, and dropoff_location are required.' }, secHeaders);
      return true;
    }

    const pickupLat = Number.isFinite(Number(body.pickup_lat)) ? Number(body.pickup_lat) : 11.9964;
    const pickupLng = Number.isFinite(Number(body.pickup_lng)) ? Number(body.pickup_lng) : 8.5167;
    const dropoffLat = Number.isFinite(Number(body.dropoff_lat)) ? Number(body.dropoff_lat) : 12.0215;
    const dropoffLng = Number.isFinite(Number(body.dropoff_lng)) ? Number(body.dropoff_lng) : 8.5542;

    const quote = calculateTRideQuote({ pickupLat, pickupLng, dropoffLat, dropoffLng, rideType });
    const { rows: countRows } = await pool.query('SELECT COUNT(*)::int AS count FROM tlog_dispatches');
    const driver = assignTRideDriver(quote.ride_type, countRows[0].count);

    const { rows } = await pool.query(
      `INSERT INTO tlog_dispatches
        (ride_type, rider_name, phone_number, pickup_location, dropoff_location, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng, distance_km, eta_minutes, estimated_fare_ngn, driver_name, vehicle_plate, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'dispatched')
       RETURNING *`,
      [
        quote.ride_type,
        riderName,
        phoneNumber,
        pickupLocation,
        dropoffLocation,
        pickupLat,
        pickupLng,
        dropoffLat,
        dropoffLng,
        quote.distance_km,
        quote.eta_minutes,
        quote.estimated_fare_ngn,
        driver.driver_name,
        driver.vehicle_plate,
      ]
    );
    sendJson(res, 201, { dispatch: rows[0], quote }, secHeaders);
    return true;
  }

  if (req.method === 'POST' && /^\/api\/tlog\/dispatches\/\d+\/status$/.test(url.pathname)) {
    const dispatchId = Number(url.pathname.split('/')[4]);
    const body = await readJsonBody(req);
    const nextStatus = ['dispatched', 'en_route', 'completed'].includes(body.status) ? body.status : 'completed';

    // A dispatch can only be advanced by the account that booked it.
    const user = await resolveUserSession(req);
    if (!user) {
      sendJson(res, 401, { error: 'Sign in to update this dispatch.' }, secHeaders);
      return true;
    }
    const { rows: dispatchRows } = await pool.query(
      'SELECT id, rider_name FROM tlog_dispatches WHERE id = $1',
      [dispatchId]
    );
    if (!dispatchRows.length) {
      sendJson(res, 404, { error: 'Tlog dispatch not found.' }, secHeaders);
      return true;
    }
    if (dispatchRows[0].rider_name !== user.full_name) {
      sendJson(res, 403, { error: 'This dispatch belongs to another account.' }, secHeaders);
      return true;
    }

    const { rows } = await pool.query(
      'UPDATE tlog_dispatches SET status = $1 WHERE id = $2 RETURNING *',
      [nextStatus, dispatchId]
    );
    if (!rows.length) {
      sendJson(res, 404, { error: 'Tlog dispatch not found.' }, secHeaders);
      return true;
    }
    sendJson(res, 200, { dispatch: rows[0] }, secHeaders);
    return true;
  }

  return false;
}
