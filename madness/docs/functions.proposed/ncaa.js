/*
 * PROPOSED COPY, not deployed. This is functions/ncaa.js with section 9 of
 * docs/proposed-joe-only-changes.md applied (built by a script from the file on main, nothing else changed).
 * To apply: copy this file over functions/ncaa.js (this note can stay or go), then
 *   firebase deploy --only functions:ncaa --project march-madness-snake-draft
 * test/functions-proposed.test.js runs this copy; it must be rebuilt if functions/ncaa.js changes.
 */
/*
 * ncaa: HTTPS proxy in front of ncaa-api for the web/iOS clients.
 *
 * Why: the public ncaa-api instance sends no CORS headers, so a browser (or the Capacitor shell,
 * origin capacitor://localhost) cannot call it directly. The clients only need two things from it,
 * the Live tab's fallback poll when the scoreboard/{date} cache is missing or stale, and the
 * once-a-year tournament bracket import, so this forwards exactly those two routes
 * (scoreboard-logic.allowedPath) and nothing else. Responses are cached at the edge for 30 s.
 *
 * URL: https://us-central1-march-madness-snake-draft.cloudfunctions.net/ncaa/<route>
 */
const { onRequest } = require('firebase-functions/v2/https');
const { NCAA_API_BASE, FETCH_HEADERS, allowedPath } = require('./scoreboard-logic');

// Per-instance response cache. cloudfunctions.net URLs have no CDN, so the Cache-Control header below only helps
// the browser; this keeps N phones in fallback from becoming N upstream calls (ncaa-api allows ~3 req/s per IP).
const CACHE_TTL_MS = 30 * 1000;
const STALE_MAX_MS = 10 * 60 * 1000; // how old a body may be and still be served when the upstream is in trouble
const CACHE_MAX = 64;                // entries; phones only ask for today, yesterday and a picked day
const _cache = new Map(); // path -> { body, at, checked }, oldest first

function sendStale(res, hit) {
  if (!hit || Date.now() - hit.at > STALE_MAX_MS) return false;
  hit.checked = Date.now();            // do not ask a struggling upstream again for this route for 30 s
  res.set('X-Cache', 'stale');
  res.type('application/json').status(200).send(hit.body);
  return true;
}

const ALLOWED_ORIGINS = [
  /^https:\/\/([a-z0-9-]+\.)?stoekmedia\.com$/,
  /^capacitor:\/\/localhost$/,
  /^ionic:\/\/localhost$/,
  /^https?:\/\/localhost(:\d+)?$/,
  /^https?:\/\/127\.0\.0\.1(:\d+)?$/
];

exports.ncaa = onRequest({
  region: 'us-central1',
  memory: '256MiB',
  timeoutSeconds: 20,
  maxInstances: 5,
  cors: ALLOWED_ORIGINS
}, async (req, res) => {
  if (req.method !== 'GET') { res.status(405).json({ error: 'GET only' }); return; }
  const p = String(req.path || '').replace(/\/+$/, '');
  if (!allowedPath(p)) { res.status(404).json({ error: 'route not available' }); return; }
  const hit = _cache.get(p);
  if (hit && Date.now() - hit.checked < CACHE_TTL_MS) {
    res.set('Cache-Control', 'public, max-age=30');
    res.set('X-Cache', hit.checked === hit.at ? 'hit' : 'stale');
    res.type('application/json').status(200).send(hit.body);
    return;
  }
  try {
    const r = await fetch(NCAA_API_BASE + p, { headers: FETCH_HEADERS });
    if (r.status === 404 || r.status === 403) {
      // This route answered 200 a moment ago, so this 404 is the upstream failing to reach NCAA.com, not an off day.
      if (sendStale(res, hit)) return;
      // ncaa.com: no page for that date/year yet (off day, or the bracket is not published). Empty, not an error.
      res.set('Cache-Control', 'public, max-age=60');
      res.status(200).json(p.startsWith('/brackets') ? { championships: [], upstreamStatus: r.status } : { games: [], upstreamStatus: r.status });
      return;
    }
    if (!r.ok) {
      // Rate-limited or upstream trouble: a slightly stale scoreboard beats an empty Live tab.
      if (sendStale(res, hit)) return;
      res.status(502).json({ error: 'upstream ' + r.status }); return;
    }
    const body = await r.text();
    _cache.delete(p);                                  // re-insert = most recent
    const t = Date.now();
    _cache.set(p, { body, at: t, checked: t });
    if (_cache.size > CACHE_MAX) _cache.delete(_cache.keys().next().value); // drop the oldest; memory stays bounded
    res.set('Cache-Control', 'public, max-age=30');
    res.type('application/json').status(200).send(body);
  } catch (err) {
    if (sendStale(res, hit)) return;
    res.status(502).json({ error: String(err && err.message || err) });
  }
});
