import test from 'node:test';
import assert from 'node:assert/strict';
import { latLngToUtm, utmToLatLng, utmZoneForLongitude, centralMeridianForZone } from '../../src/shared/utm.js';

test('utmZoneForLongitude assigns the standard 6 degree zones', () => {
  assert.equal(utmZoneForLongitude(8.522), 32);
  assert.equal(utmZoneForLongitude(3.3515), 31);
  assert.equal(utmZoneForLongitude(7.4799), 32);
  assert.equal(utmZoneForLongitude(-74.006), 18);
  assert.equal(utmZoneForLongitude(-0.1276), 30);
});

test('centralMeridianForZone matches the zone centre', () => {
  assert.equal(centralMeridianForZone(32), 9);
  assert.equal(centralMeridianForZone(31), 3);
  assert.equal(centralMeridianForZone(18), -75);
  assert.equal(centralMeridianForZone(19), -69);
});

test('latLngToUtm places known Nigerian farmland inside its Sentinel-2 tile', () => {
  // Sentinel-2 tile 32PMU covers roughly 399960-509760 E, 1290240-1400040 N.
  const kano = latLngToUtm(11.982, 8.522);
  assert.equal(kano.zone, 32);
  assert.ok(kano.easting > 399960 && kano.easting < 509760, `easting ${kano.easting} outside tile`);
  assert.ok(kano.northing > 1290240 && kano.northing < 1400040, `northing ${kano.northing} outside tile`);
  assert.ok(kano.northern);
});

test('latLngToUtm handles the southern hemisphere', () => {
  const johannesburg = latLngToUtm(-26.2041, 28.0473);
  assert.equal(johannesburg.zone, 35);
  assert.ok(!johannesburg.northern);
  // Southern hemisphere UTM northing carries the 10,000,000 m false northing offset.
  assert.ok(johannesburg.northing > 6000000, `northing ${johannesburg.northing} unexpected`);
  const back = utmToLatLng(johannesburg.easting, johannesburg.northing, johannesburg.zone, false);
  assert.ok(Math.abs(back.lat - -26.2041) < 1e-6);
});

test('utmToLatLng round-trips to sub-metre accuracy', () => {
  for (const [lat, lng] of [
    [11.982, 8.522],
    [12.0215, 8.5542],
    [6.6018, 3.3515],
    [9.0765, 7.4799],
    [-26.2041, 28.0473],
  ]) {
    const zone = utmZoneForLongitude(lng);
    const utm = latLngToUtm(lat, lng, zone);
    const back = utmToLatLng(utm.easting, utm.northing, zone, utm.northern);
    assert.ok(Math.abs(back.lat - lat) < 1e-6, `lat drift ${back.lat - lat} at ${lat}`);
    assert.ok(Math.abs(back.lng - lng) < 1e-6, `lng drift ${back.lng - lng} at ${lng}`);
  }
});
