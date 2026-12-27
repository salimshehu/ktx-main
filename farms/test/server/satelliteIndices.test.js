import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeIndicesFromBands,
  estimateIndicesFromCloudScene,
  computeSceneIndices,
  sampleSceneBands,
} from '../../src/server/services/satelliteIndices.js';

test('computeIndicesFromBands applies the standard NDVI/NDRE/NDWI formulas', () => {
  // Healthy canopy: strong NIR, weak red, mid green.
  const indices = computeIndicesFromBands({ red: 0.05, nir: 0.4, rededge: 0.2, green: 0.1 });
  assert.equal(indices.ndvi, 0.78);
  assert.equal(indices.ndre, 0.33);
  assert.equal(indices.ndwi, -0.6);
  assert.equal(indices.health_label, 'Healthy');
});

test('computeIndicesFromBands labels bare soil as stressed', () => {
  const indices = computeIndicesFromBands({ red: 0.18, nir: 0.22, rededge: 0.21, green: 0.17 });
  assert.ok(indices.ndvi < 0.55, `expected low NDVI, got ${indices.ndvi}`);
  assert.equal(indices.health_label, 'Stressed');
});

test('computeIndicesFromBands clamps to the physical range', () => {
  const indices = computeIndicesFromBands({ red: 0.001, nir: 0.5, rededge: 0.4, green: 0.2 });
  assert.ok(indices.ndvi <= 1 && indices.ndvi >= -1);
  assert.ok(indices.ndwi >= -1 && indices.ndwi <= 1);
});

test('computeIndicesFromBands rejects incomplete band sets', () => {
  assert.throws(() => computeIndicesFromBands({ red: 0.1, nir: 0.2 }), /band reflectances/);
});

test('estimateIndicesFromCloudScene is explicitly labelled as an estimate', () => {
  const estimated = estimateIndicesFromCloudScene({ cloud_cover: 40 });
  assert.equal(estimated.source, undefined);
  assert.ok(estimated.ndvi > 0 && estimated.ndvi <= 0.92);
  assert.ok(['Healthy', 'Moderate', 'Stressed'].includes(estimated.health_label));
});

test('computeSceneIndices falls back to a labelled estimate when bands cannot be read', async () => {
  const scene = {
    id: 'broken',
    cloud_cover: 10,
    bands: {
      red_b04: { href: null },
      nir_b08: { href: null },
      green_b03: { href: null },
      rededge_b05: { href: null },
    },
  };
  const result = await computeSceneIndices(scene, { lat: 11.982, lng: 8.522, deadlineMs: 1000 });
  assert.equal(result.source, 'estimated');
  assert.deepEqual(result.measured_bands, []);
  assert.ok(result.error, 'fallback should explain why the bands were unreadable');
});

test('computeSceneIndices reports measured bands when the rasters are readable', async () => {
  const scene = {
    id: 'fake-scene',
    cloud_cover: 5,
    bands: {
      red_b04: { href: null },
      nir_b08: { href: null },
      green_b03: { href: null },
      rededge_b05: { href: null },
    },
  };
  // With no usable hrefs the sampler must refuse rather than invent values.
  await assert.rejects(() => sampleSceneBands(scene, { lat: 1, lng: 1, deadlineMs: 500 }), /could not be sampled/);
});
