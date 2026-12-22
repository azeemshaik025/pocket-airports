// Local only, while painting: serves public/ like server.mjs, the painter's lanes from data/<code>/lanes.json, and
// writes each PUT /paint/<code>/tiles/<path> under public/airports/.
// `node paint.mjs`, then open http://localhost:8092/paint.html?airport=del and leave it until the title reads "painted".
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { serveFile } from './server.mjs';
import { AIRPORTS } from './public/airports.js';

const ROOT = resolve('public/airports');
const PORT = process.env.PORT || 8092;

createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://local');
  const code = searchParams.get('airport');
  if (pathname === '/lanes.json' && AIRPORTS[code]) return res.writeHead(200, { 'content-type': 'application/json' }).end(readFileSync(`data/${code}/lanes.json`));
  if (req.method !== 'PUT' || !pathname.startsWith('/paint/')) return serveFile(req, res, decodeURIComponent(pathname));
  const file = resolve(ROOT, decodeURIComponent(pathname.slice('/paint/'.length)));
  if (!file.startsWith(ROOT + sep)) return res.writeHead(403).end();
  const chunks = [];
  for await (const c of req) chunks.push(c);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.concat(chunks));
  res.writeHead(204).end();
}).listen(PORT, '127.0.0.1', () => console.log(`painter on http://localhost:${PORT}/paint.html`));
