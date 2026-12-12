/*
 * PROPOSED COPY, not deployed. This is functions/scoreboard.js with section 11 of
 * docs/proposed-joe-only-changes.md applied (built by a script from the file on main, nothing else changed).
 * To apply: copy this file over functions/scoreboard.js (this note can stay or go), then
 *   firebase deploy --only functions:pollScoreboard --project march-madness-snake-draft
 * test/functions-proposed.test.js runs this copy; it must be rebuilt if functions/scoreboard.js changes.
 */
/*
 * pollScoreboard: scheduled Cloud Function that polls the NCAA.com scoreboard (via ncaa-api,
 * see scoreboard-logic.js) once a minute during the tournament and writes the parsed result
 * to scoreboard/{YYYYMMDD}. Clients listen to that document instead of each polling every
 * 30 seconds (see js/20-live.js). This is the single place to swap the data provider.
 *
 * Manual override: create scoreboard/_config with { enabled: true|false }.
 *
 * Requires: Blaze plan (Cloud Scheduler), firestore.rules read access on /scoreboard/{doc}.
 */
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { parseScoreboard } = require('./ncaa-parse');
const { TZ, FETCH_HEADERS, shouldPoll, datesToPoll, scoreboardUrl, buildDoc } = require('./scoreboard-logic');

exports.pollScoreboard = onSchedule({
  schedule: 'every 1 minutes',
  timeZone: TZ,
  retryCount: 0,
  memory: '256MiB',
  timeoutSeconds: 30
}, async () => {
  const db = getFirestore();
  const cfgSnap = await db.doc('scoreboard/_config').get();
  const cfg = cfgSnap.exists ? cfgSnap.data() : null;
  const now = new Date();
  if (!shouldPoll(now, cfg)) return;

  for (const ymd of datesToPoll(now)) {
    let data;
    try {
      const r = await fetch(scoreboardUrl(ymd), { headers: FETCH_HEADERS, signal: AbortSignal.timeout(10000) });
      if (r.status === 404 || r.status === 403) {
        // A day without games is a 200 with an empty list. 403/404 is ncaa-api failing to reach the NCAA feed
        // (or, on the old feed, a date with no page): never let it replace games that are already cached.
        const prev = await db.doc(`scoreboard/${ymd}`).get();
        if (prev.exists && (prev.data().eventCount || 0) > 0) {
          console.warn(`NCAA ${ymd} responded ${r.status}; keeping the ${prev.data().eventCount} games already cached`);
          continue;
        }
        data = { games: [] };
      } else if (!r.ok) {
        console.warn(`NCAA ${ymd} responded ${r.status}`);
        continue;
      } else {
        data = await r.json();
      }
    } catch (err) {
      console.warn(`NCAA ${ymd} fetch failed:`, err.message || err);
      continue;
    }
    const events = parseScoreboard(data);
    await db.doc(`scoreboard/${ymd}`).set(buildDoc(ymd, events, FieldValue.serverTimestamp()));
  }
});
