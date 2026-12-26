import { pool } from './pool.js';

let postgisAvailable = null;

/**
 * Whether the connected database has PostGIS.
 *
 * The farm registration path writes both the legacy JSONB ring and the
 * canonical PostGIS geometry. On a database without PostGIS the geometry
 * column does not exist, so the insert falls back to the legacy form.
 */
export async function hasPostGIS() {
  if (postgisAvailable === null) {
    try {
      const { rows } = await pool.query("SELECT 1 FROM pg_extension WHERE extname = 'postgis'");
      postgisAvailable = rows.length > 0;
    } catch {
      postgisAvailable = false;
    }
  }
  return postgisAvailable;
}

/**
 * Build a WKT polygon from a list of `{lat, lng}` points.
 *
 * The ring is closed explicitly, because PostGIS rejects an open ring and
 * the legacy data does not repeat its first point.
 */
export function coordinatesToWkt(coordinates) {
  if (!Array.isArray(coordinates) || coordinates.length < 3) return null;

  const points = coordinates
    .map((c) => ({ lat: Number(c?.lat), lng: Number(c?.lng) }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (points.length < 3) return null;

  const first = points[0];
  const last = points[points.length - 1];
  const closed = first.lat === last.lat && first.lng === last.lng ? points : [...points, first];

  const ring = closed.map((p) => `${p.lng} ${p.lat}`).join(', ');
  return `POLYGON((${ring}))`;
}
