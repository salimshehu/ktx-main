import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WEB_JS = join(ROOT, 'src', 'web', 'js');
const PAGES = join(ROOT, 'src', 'web', 'pages');

function readAll(dir, filter) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && filter(e.name))
    .map((e) => ({ name: e.name, text: readFileSync(join(dir, e.name), 'utf8') }));
}

function walkJs(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walkJs(join(dir, e.name)) : e.name.endsWith('.js') ? [join(dir, e.name)] : []
  );
}

const PAGE_TEXT = readAll(PAGES, (n) => n.endsWith('.html'))
  .map((p) => p.text)
  .join('\n');

/** Every element id a module reaches for with getElementById('x') or querySelector('#x'). */
function referencedIds(source) {
  const ids = new Set();
  for (const m of source.matchAll(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)) ids.add(m[1]);
  for (const m of source.matchAll(/querySelector(?:All)?\(\s*['"]#([A-Za-z0-9_-]+)['"]/g)) ids.add(m[1]);
  for (const m of source.matchAll(/querySelector(?:All)?\(\s*['"]#([A-Za-z0-9_-]+)\s/g)) ids.add(m[1]);
  return ids;
}

const MODULES = walkJs(WEB_JS).filter((f) => !f.endsWith(`${'admin'}.js`));

test('every DOM id referenced by the public JS exists in some page', () => {
  const missing = [];
  for (const file of MODULES) {
    const source = readFileSync(file, 'utf8');
    for (const id of referencedIds(source)) {
      if (!PAGE_TEXT.includes(`id="${id}"`)) {
        missing.push(`${file.replace(/\\/g, '/')} -> #${id}`);
      }
    }
  }
  assert.deepEqual(missing, [], `missing DOM ids:\n${missing.join('\n')}`);
});

test('the farmS workspace is reachable without a ?launch= parameter', () => {
  const indexHtml = readFileSync(join(PAGES, 'index.html'), 'utf8');
  const triggers = indexHtml.match(/data-open-sector="/g) || [];
  assert.ok(triggers.length >= 8, `expected 8 sector triggers, found ${triggers.length}`);
  for (const workspace of ['farms-workspace', 'tlog-workspace', 'biotx-workspace', 'techx-workspace']) {
    assert.ok(indexHtml.includes(`id="${workspace}"`), `missing workspace ${workspace}`);
    assert.ok(
      indexHtml.includes(`data-open-sector="${workspace}"`),
      `no trigger opens ${workspace}`
    );
  }
});

test('the hero telemetry canvas and partnership form are wired up', () => {
  const indexHtml = readFileSync(join(PAGES, 'index.html'), 'utf8');
  assert.ok(indexHtml.includes('id="hero-telemetry-canvas"'), 'hero canvas missing');
  assert.ok(indexHtml.includes('id="partnership-form"'), 'partnership form missing');
  assert.ok(indexHtml.includes('id="form-feedback"'), 'form feedback missing');

  const main = readFileSync(join(WEB_JS, 'main.js'), 'utf8');
  assert.match(main, /initHeroTelemetryCanvas\(\)/, 'hero canvas never initialised');
  assert.match(main, /initContactForm\(\)/, 'contact form never initialised');
});

test('the admin console does not hard-hide panels it populates', () => {
  const adminJs = readFileSync(join(WEB_JS, 'admin.js'), 'utf8');
  const adminHtml = readFileSync(join(PAGES, 'admin.html'), 'utf8');

  // The super-admin panel must be gated on the role, not hidden outright.
  assert.match(
    adminJs,
    /superPanel\.style\.display\s*=\s*isSuperAdmin\(\)\s*\?\s*'block'\s*:\s*'none'/,
    'super-admin panel is not privilege gated'
  );
  assert.match(
    adminJs,
    /usersPanel\.style\.display\s*=\s*hasPriv\('view_overview'\)\s*\?\s*'block'\s*:\s*'none'/,
    'overview users panel is not privilege gated'
  );
  assert.match(
    adminJs,
    /statusGrid\.style\.display\s*=\s*hasPriv\('view_overview'\)\s*\?\s*'grid'\s*:\s*'none'/,
    'system metrics grid is not privilege gated'
  );

  // Visibility must be owned by JS, so no panel may still carry a static display:none.
  for (const id of ['overview-users-panel', 'super-admin-panel', 'admin-partition-bar']) {
    const tag = adminHtml.match(new RegExp(`id="${id}"[^>]*`))?.[0] || '';
    assert.ok(!/style="[^"]*display:\s*none/.test(tag), `${id} is still hard-hidden in markup`);
  }
});
