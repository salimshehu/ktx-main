/**
 * WGS84 <-> UTM conversion (Snyder, "Map Projections - A Working Manual", USGS PP 1395).
 *
 * Satellite band rasters are delivered in UTM, so a farm's lat/lng has to be
 * projected into the tile's grid before its pixel can be sampled.
 */

const A = 6378137.0;
const ECC_SQUARED = 0.00669438;
const K0 = 0.9996;
const DEG = Math.PI / 180;

export function utmZoneForLongitude(lng) {
  return Math.floor((Number(lng) + 180) / 6) + 1;
}

export function centralMeridianForZone(zone) {
  return (Number(zone) - 1) * 6 - 180 + 3;
}

/** Project a WGS84 lat/lng into UTM metres for the given zone. */
export function latLngToUtm(lat, lng, zone = utmZoneForLongitude(lng)) {
  const latRad = Number(lat) * DEG;
  const longTemp = (Number(lng) - centralMeridianForZone(zone)) * DEG;

  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const tanLat = Math.tan(latRad);

  const e1 = (1 - Math.sqrt(1 - ECC_SQUARED)) / (1 + Math.sqrt(1 - ECC_SQUARED));
  const n = A / Math.sqrt(1 - ECC_SQUARED * sinLat * sinLat);
  const t = tanLat * tanLat;
  const c = ECC_SQUARED * cosLat * cosLat;
  const a = cosLat * longTemp;

  const m =
    A *
    ((1 - ECC_SQUARED / 4 - (3 * ECC_SQUARED ** 2) / 64 - (5 * ECC_SQUARED ** 3) / 256) * latRad -
      ((3 * ECC_SQUARED) / 8 + (3 * ECC_SQUARED ** 2) / 32 + (45 * ECC_SQUARED ** 3) / 1024) *
        Math.sin(2 * latRad) +
      ((15 * ECC_SQUARED ** 2) / 256 + (45 * ECC_SQUARED ** 3) / 1024) * Math.sin(4 * latRad) -
      ((35 * ECC_SQUARED ** 3) / 3072) * Math.sin(6 * latRad));

  const easting =
    K0 *
      n *
      (a +
        ((1 - t + c) * a ** 3) / 6 +
        ((5 - 18 * t + t * t + 72 * c - 58 * ECC_SQUARED) * a ** 5) / 120) +
    500000;

  let northing =
    K0 *
    (m +
      n * tanLat * (a * a * 0.5 + ((5 - t + 9 * c + 4 * c * c) * a ** 4) / 24 +
        ((61 - 58 * t + t * t + 600 * c - 330 * ECC_SQUARED) * a ** 6) / 720));

  if (Number(lat) < 0) northing += 10000000;

  return { easting, northing, zone, northern: Number(lat) >= 0 };
}

/** Convert UTM metres back to WGS84 lat/lng. */
export function utmToLatLng(easting, northing, zone, northern = true) {
  const x = Number(easting) - 500000;
  const y = northern ? Number(northing) : Number(northing) - 10000000;

  const e1 = (1 - Math.sqrt(1 - ECC_SQUARED)) / (1 + Math.sqrt(1 - ECC_SQUARED));
  const m = y / K0;
  const mu =
    m /
    (A * (1 - ECC_SQUARED / 4 - (3 * ECC_SQUARED ** 2) / 64 - (5 * ECC_SQUARED ** 3) / 256));

  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) +
    ((21 * e1 ** 2) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) +
    ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) +
    ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const tanPhi1 = Math.tan(phi1);

  const c1 = ECC_SQUARED * cosPhi1 * cosPhi1;
  const t1 = tanPhi1 * tanPhi1;
  const n1 = A / Math.sqrt(1 - ECC_SQUARED * sinPhi1 * sinPhi1);
  const r1 = (A * (1 - ECC_SQUARED)) / (1 - ECC_SQUARED * sinPhi1 * sinPhi1) ** 1.5;
  const d = x / (n1 * K0);

  const lat =
    phi1 -
    ((n1 * tanPhi1) / r1) *
      (d * d * 0.5 -
        ((5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * ECC_SQUARED) * d ** 4) / 24 +
        ((61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * ECC_SQUARED - 3 * c1 * c1) * d ** 6) / 720);

  const lng =
    (d - ((1 + 2 * t1 + c1) * d ** 3) / 6 +
      ((5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * ECC_SQUARED + 24 * t1 * t1) * d ** 5) / 120) /
    cosPhi1;

  return { lat: lat / DEG, lng: lng / DEG + centralMeridianForZone(zone) };
}
