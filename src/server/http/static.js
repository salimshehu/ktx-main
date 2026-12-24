import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { ROOT_DIR } from '../config.js';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

const PUBLIC_STATIC = [
  { pattern: /^\/(?:index\.html)?$/, file: 'src/web/pages/index.html' },
  { pattern: /^\/register(?:\.html)?$/, file: 'src/web/pages/register.html' },
  { pattern: /^\/(farms|tlog|biotx|techx|vmines)(?:\.html)?$/, file: 'src/web/pages/$1.html' },
  { pattern: /^\/index\.css$/, file: 'src/web/styles/index.css' },
  { pattern: /^\/main\.js$/, file: 'src/web/js/main.js' },
  { pattern: /^\/src\/shared\/([A-Za-z0-9_.-]+)\.js$/, file: 'src/shared/$1.js' },
  { pattern: /^\/src\/web\/js\/([A-Za-z0-9_/-]+)\.js$/, file: 'src/web/js/$1.js' },
  { pattern: /^\/sw\.js$/, file: 'sw.js' },
  { pattern: /^\/manifest\.webmanifest$/, file: 'manifest.webmanifest' },
  {
    pattern: /^\/assets\/([A-Za-z0-9_.-]+\.(?:jpg|jpeg|png|svg|gif|webp))$/,
    file: 'assets/$1',
  },
];

const ADMIN_STATIC = [
  { pattern: /^\/(?:admin(?:\.html)?)?$/, file: 'src/web/pages/admin.html' },
  { pattern: /^\/index\.css$/, file: 'src/web/styles/index.css' },
  { pattern: /^\/admin\.js$/, file: 'src/web/js/admin.js' },
  { pattern: /^\/src\/web\/js\/([A-Za-z0-9_/-]+)\.js$/, file: 'src/web/js/$1.js' },
  { pattern: /^\/assets\/([A-Za-z0-9_.-]+\.(?:svg|gif))$/, file: 'assets/$1' },
];

export function resolveStatic(pathname, hostType) {
  const table = hostType === 'admin' ? ADMIN_STATIC : PUBLIC_STATIC;
  for (const entry of table) {
    const match = pathname.match(entry.pattern);
    if (!match) continue;
    return match.length > 1 ? entry.file.replace('$1', match[1]) : entry.file;
  }
  return null;
}

function resolveWithinRoot(relativePath) {
  const root = resolve(ROOT_DIR);
  const full = resolve(root, relativePath);
  if (full !== root && !full.startsWith(root + sep)) {
    throw new Error('Invalid static path');
  }
  return full;
}

export async function sendStaticFile(res, relativePath, statusCode = 200, extraHeaders = {}) {
  const fullPath = resolveWithinRoot(relativePath);
  const ext = extname(fullPath).toLowerCase();
  let content;
  try {
    content = await readFile(fullPath);
  } catch (err) {
    if (err.code === 'ENOENT') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...extraHeaders });
      res.end('Not found');
      return;
    }
    throw err;
  }
  res.writeHead(statusCode, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    ...extraHeaders,
  });
  res.end(content);
}
