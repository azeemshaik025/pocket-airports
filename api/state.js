// The live feed for /api/state?airport=<code>, refreshed by server.mjs when more than 2 s old; the CDN shares each
// answer for 2 s. Parked aircraft outlive a cold function in Vercel Blob; keeper.mjs decides when to write.
import { get, put } from '@vercel/blob';
import { fresh, site, parkedByAirport } from '../server.mjs';
import { AIRPORTS } from '../public/airports.js';
import { keeper } from '../keeper.mjs';

const FILE = 'parked.json';
const kept = process.env.BLOB_READ_WRITE_TOKEN && keeper({
  read: async () => new Response((await get(FILE, { access: 'public' })).stream).json(),
  write: body => put(FILE, body, { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json' }),
});

export async function GET(request) {
  if (kept) await kept.restore(code => AIRPORTS[code] && site(code).gates.parked);
  const body = await fresh(new URL(request.url).searchParams.get('airport'));
  if (kept) await kept.save(parkedByAirport(), Date.now());
  return Response.json(body, { headers: { 'cache-control': 'public, max-age=0, s-maxage=2, stale-while-revalidate=2' } });
}
