/* ── Live Scores State ── */
let liveScores = [];
// liveScoresDate and liveScoresFilter are on S (persisted via VIEW_LOCAL)
let liveRefreshTimer = null;
let liveLastRefresh = 0;
let liveLastError = false; // the last direct scoreboard poll failed (offline, blocked, HTTP error); the Live tab says so instead of 'No games found'

/* ── Cached scoreboard ──
 * The pollScoreboard Cloud Function (functions/scoreboard.js) writes the parsed NCAA.com
 * scoreboard to Firestore doc scoreboard/{YYYYMMDD} once a minute during the tournament.
 * Clients listen to that doc instead of each polling every 30s. If the doc is
 * missing, stale, or unreadable (function not deployed, off-season, rules not updated),
 * we fall back to polling through the ncaa proxy function (js/10-ncaa.js), so nothing breaks either way. */
const SCOREBOARD_COLLECTION = 'scoreboard';
const SCOREBOARD_MAX_AGE_MS = 3 * 60 * 1000; // doc older than this => poll the scoreboard directly
let _scoreboardUnsub = null;
let _scoreboardFresh = false; // true while the cached doc is current; direct polling pauses
let _scoreboardSeenAt = 0;    // local clock when the last usable snapshot arrived (freshness is measured from here, so a wrong phone clock cannot defeat the cache)
let _scoreboardDate = null;   // the scoreboard/{date} doc the listener is on (null = not listening)
let _liveFallbackTimer = null; // startLiveRefresh's one-shot "cached doc did not arrive" poll
let _liveScoresDay = null;     // the scoreboard day liveScores was last filled from (null = unknown)

/* NCAA.com files every game under its Eastern-time date, and the pollScoreboard function writes the Eastern day
 * (plus the day before until 4 am ET, see functions/scoreboard-logic.js datesToPoll). The phone's own calendar
 * date is the wrong key: on an East-coast phone it turned over at midnight while the late West-coast game was
 * still playing, so the Live tab went blank and that game's final was never seen by this device. */
const SCOREBOARD_TZ = 'America/New_York';
const SCOREBOARD_ROLLOVER_HOUR = 4; // the scoreboard day ends at 4 am ET, after the last final of the night

/** YYYYMMDD of the scoreboard day the instant `d` (default now) belongs to. Same rule as the function's
 * datesToPoll: the Eastern date, or the Eastern date of 24 h earlier while the Eastern hour is before 4. (Not
 * "now minus four hours": on the March clock-change Sunday that day is 23 hours long and the two rules disagree
 * for an hour.) */
function scoreboardDay(d) {
  const now = d || new Date();
  try {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: SCOREBOARD_TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false });
    const read = (t) => { const p = {}; for (const x of fmt.formatToParts(t)) p[x.type] = x.value; return p; };
    let p = read(now);
    if (Number(p.hour) % 24 < SCOREBOARD_ROLLOVER_HOUR) p = read(new Date(now.getTime() - 86400000)); // some engines print midnight as "24"
    if (/^\d{4}$/.test(p.year) && /^\d{2}$/.test(p.month) && /^\d{2}$/.test(p.day)) return p.year + p.month + p.day;
  } catch (e) { /* no time-zone data: fall through to the device clock */ }
  const n = new Date(now.getTime() - SCOREBOARD_ROLLOVER_HOUR * 3600000);
  return n.getFullYear() + String(n.getMonth()+1).padStart(2,'0') + String(n.getDate()).padStart(2,'0');
}

function scoreboardDocValid(data) {
  return !!(data && Array.isArray(data.events) && data.fetchedAt && data.fetchedAt.toMillis && data.fetchedAt.toMillis() > 0);
}

function scoreboardIsFresh(data, now) {
  if (!scoreboardDocValid(data)) return false;
  return ((now || Date.now()) - data.fetchedAt.toMillis()) < SCOREBOARD_MAX_AGE_MS;
}

/* fromCache: the snapshot was replayed from Firestore's on-device persistence rather than delivered
 * by the server. A server-delivered doc is current by definition; a replayed one is judged by fetchedAt. */
function applyCachedScoreboard(data, fromCache) {
  const usable = fromCache ? scoreboardIsFresh(data) : scoreboardDocValid(data);
  if (!usable) { _scoreboardFresh = false; _quietGames = null; return false; }
  // A day's games do not all vanish. An empty doc for the day already on screen is the function having been told
  // "nothing" by a failing upstream (ncaa-api answers 404 when its own fetch fails, and the function writes that
  // as an empty day): keep the scores we have and say so. The function is alive (this document just arrived) and
  // the relay would ask the same upstream, so a direct poll could not do better and every phone polling it would
  // only add load while the source is struggling: stay on the cache and wait for the next good document.
  if (data.events.length === 0 && liveScores.length > 0 && _liveScoresDay !== null && _liveScoresDay === _scoreboardDate) {
    _scoreboardFresh = true;
    _scoreboardSeenAt = Date.now();
    liveLastError = true;
    if (S.phase === 'live') {
      const c = document.getElementById('c');
      if (c) renderLive(c);
    }
    return true;
  }
  const empty = data.events.length === 0;
  _scoreboardFresh = true;
  _scoreboardSeenAt = Date.now();
  if (!empty && _emptyDayUnconfirmed === _scoreboardDate) _emptyDayUnconfirmed = null;
  liveLastError = empty && _emptyDayUnconfirmed === _scoreboardDate; // an empty day the relay could not confirm stays "unavailable"
  liveScores = data.events;
  _liveScoresDay = _scoreboardDate;
  liveLastRefresh = data.fetchedAt.toMillis();
  checkGameFinals();
  if (empty) confirmEmptyDay(_scoreboardDate);
  if (S.phase === 'live') {
    const c = document.getElementById('c');
    if (c) renderLive(c);
  }
  return true;
}

/* ── Empty-day confirmation ──
 * The guard above only protects a phone that already has the day's games. A phone that opens the Live tab while
 * the source is failing gets the empty document FIRST and showed "No games found" in the middle of a game day.
 * The first empty document for a day is therefore confirmed once through the relay:
 *   - the relay says "no games" (a plain 200): a real off day, remembered for the session, nothing changes;
 *   - the relay has games: they are shown (later empty documents then run into the guard above);
 *   - the relay reports the upstream failing, or cannot be reached: "Scores unavailable" instead of "No games
 *     found", and it is asked again at most every two minutes while empty documents keep arriving.
 * Cost: one relay request per session for each real off day the Live tab is opened on. */
const EMPTY_DAY_RECHECK_MS = 2 * 60 * 1000;
const _emptyDaysConfirmed = new Set(); // days the relay confirmed as having no games
let _emptyDayUnconfirmed = null;       // the day whose empty document the relay could not confirm
let _emptyDayCheckedAt = 0;
const _emptyDaysChecking = new Set(); // days with a relay request in flight

async function confirmEmptyDay(day) {
  if (!day || _emptyDaysChecking.has(day) || _emptyDaysConfirmed.has(day)) return;
  if (_emptyDayUnconfirmed === day && Date.now() - _emptyDayCheckedAt < EMPTY_DAY_RECHECK_MS) return;
  _emptyDaysChecking.add(day);
  _emptyDayCheckedAt = Date.now();
  let games = null;
  try {
    const data = await ncaa.fetchScoreboard(day); // null on any failure, incl. the relay's "upstream answered 404"
    if (data) games = ncaa.parseScoreboard(data);
  } catch (e) {
    games = null;
  } finally {
    _emptyDaysChecking.delete(day);
  }
  if (games && games.length === 0) _emptyDaysConfirmed.add(day); // true whichever screen is showing by now
  if (day !== _scoreboardDate) return;                            // left the Live tab or moved to another day meanwhile
  if (liveScores.length > 0) return;                              // a good document landed while the request was out
  if (games && games.length > 0) {
    _emptyDayUnconfirmed = null;
    liveLastError = false;
    liveScores = games;
    _liveScoresDay = day;
    liveLastRefresh = Date.now();
    checkGameFinals();
  } else if (games) {
    if (_emptyDayUnconfirmed === day) _emptyDayUnconfirmed = null;
    liveLastError = false;
  } else {
    _emptyDayUnconfirmed = day;
    liveLastError = true;
  }
  if (S.phase === 'live') {
    const c = document.getElementById('c');
    if (c) renderLive(c);
  }
}

function subscribeScoreboard(dateStr) {
  unsubscribeScoreboard();
  if (typeof db === 'undefined' || !db) return;
  _scoreboardDate = dateStr;
  _scoreboardUnsub = db.collection(SCOREBOARD_COLLECTION).doc(dateStr).onSnapshot(doc => {
    if (!doc.exists || !applyCachedScoreboard(doc.data(), !!(doc.metadata && doc.metadata.fromCache))) {
      _scoreboardFresh = false;
      _cancelLiveFallback(); // this poll is the one the fallback timer was waiting to make
      refreshLiveScores();
    }
  }, err => {
    console.warn('Scoreboard cache unavailable, polling the scoreboard directly:', err && err.code || err);
    _scoreboardFresh = false;
    _cancelLiveFallback();
    refreshLiveScores();
  });
}

function _cancelLiveFallback() {
  if (_liveFallbackTimer) { clearTimeout(_liveFallbackTimer); _liveFallbackTimer = null; }
}

function unsubscribeScoreboard() {
  if (_scoreboardUnsub) { _scoreboardUnsub(); _scoreboardUnsub = null; }
  _scoreboardDate = null;
  _scoreboardFresh = false;
  _quietGames = null;
}

/* With no scoreboard document to listen to (the function is off, or the day is outside its window) each phone asks
 * the relay itself, every 30 s, for as long as the Live tab is open. A day with no game being played and none about
 * to start (the evening after the last final, a past or a later day, a day without games, the hours before the first
 * tip-off) cannot change that fast: the relay's last answer is kept for five minutes. Only while that answer is
 * still what is on screen (_quietGames), never after a failed check, never for a game without a start time; opening
 * the tab, "Today", coming back to the app and a change of day ask at once (unsubscribeScoreboard drops the mark). */
const QUIET_DAY_POLL_MS = 5 * 60 * 1000;
const QUIET_DAY_TIPOFF_MS = 10 * 60 * 1000;
let _quietGames = null; // the games of the relay's last good answer (null = ask)
function liveDayIsQuiet(dateStr, now) {
  if (!_quietGames || liveScores !== _quietGames || liveLastError || _liveScoresDay !== dateStr) return false;
  if (now < liveLastRefresh || now - liveLastRefresh >= QUIET_DAY_POLL_MS) return false;
  return liveScores.every(g => g.state === 'post' || (g.state === 'pre' && Date.parse(g.date || '') - now > QUIET_DAY_TIPOFF_MS));
}

async function refreshLiveScores() {
  // Cached doc is current: the Cloud Function is doing the polling for everyone.
  if (_scoreboardFresh && (Date.now() - _scoreboardSeenAt) < SCOREBOARD_MAX_AGE_MS) return;
  const dateStr = S.liveScoresDate || scoreboardDay();
  // "Today" rolled over while the tab stayed open: the function stops writing yesterday's doc, so without this
  // the device would sit on direct polling for the rest of the day. Move the listener to the new day's doc.
  // This comes BEFORE the finished-day check below: yesterday's games are all final by then, and a screen left
  // on the Live tab overnight (the wake lock keeps it visible) would otherwise stay quiet on yesterday for good.
  if (_scoreboardUnsub && dateStr !== _scoreboardDate) subscribeScoreboard(dateStr); // clears _scoreboardFresh
  // The cached doc showed every game of the shown day final (a past day in the picker, or tonight after the last
  // game): polling the relay every 30 s for the rest of the day would find nothing new. The listener stays on
  // the doc, so a correction or a late-added game still arrives.
  if (_scoreboardFresh && liveScores.length > 0 && liveScores.every(g => g.state === 'post')) return;
  // Nothing being played and nothing about to start: keep the last answer (see liveDayIsQuiet). The finals on
  // screen are still looked at, as after every answer: a winner that waits for the pool's update is not held up.
  if (liveDayIsQuiet(S.liveScoresDate || scoreboardDay(), Date.now())) { checkGameFinals(); return; }
  _scoreboardFresh = false;
  const data = await ncaa.fetchScoreboard(dateStr);
  // The day on screen changed while the request was out (the day arrows tapped again, or the scoreboard day
  // turned over): this answer is for a day no longer shown. Whichever request answered last used to win, so an
  // earlier day's games could sit under the later day's date. The request for the day now shown brings its own.
  if ((S.liveScoresDate || scoreboardDay()) !== dateStr) return;
  liveLastError = !data; // fetchScoreboard returns null on any failure
  if (data) {
    liveScores = ncaa.parseScoreboard(data);
    _quietGames = liveScores;
    _liveScoresDay = dateStr;
    liveLastRefresh = Date.now();
    checkGameFinals();
  }
  // Only re-render if we're on the live tab (on failure too, so the "unavailable" notice shows)
  if (S.phase === 'live') {
    const c = document.getElementById('c');
    if (c) renderLive(c);
  }
}

/* ── Game Final Detection ── */
const _reportedFinals = new Set();

/* Finals whose gameResult is reported but whose bracket slot could not be decided yet (a feeder slot was
 * still empty, e.g. the scoreboard arrived before the room snapshot carrying yesterday's winners, or the
 * Live date picker was on a later day). Retried on every poll; the device that finally advances it saves. */
const _pendingAdvance = new Map(); // game.id -> parsed game
const _advancedFinals = new Set(); // game ids that already filled a slot (autoAdvanceBracket is false for those too)

/* Advances this device made as a NON-first reporter. Only the first reporter saves the bracket to Firestore; if its
 * save never lands (tab closed inside the debounce, or before its own pending retry) the next room snapshot wipes our
 * local advance and, with the gameResult already written, no device is ever "first" again. Each poll re-applies
 * these locally; 30 s after the final this device reads the room document once and, if the winner is missing from
 * the remote bracket, saves the slot itself (the same idempotent saveState() every edit uses). */
const _unsyncedAdvances = new Map(); // game.id -> { game, teamId, since }
const UNSYNCED_ADVANCE_GRACE_MS = 30000;

function bracketCount(bracket, teamId) {
  let n = 0;
  for (const arr of Object.values(bracket || {})) for (const v of arr) if (v === teamId) n++;
  return n;
}

async function retryUnsyncedAdvances(verify) {
  let r = 0; // 0 nothing, 1 re-applied locally, 2 save to Firestore
  const now = Date.now();
  const unverified = []; // re-added after the loop: a key set during Map iteration is visited again
  for (const [id, entry] of _unsyncedAdvances) {
    if (!roomId) { _unsyncedAdvances.delete(id); continue; } // left the room: nothing to sync
    if (autoAdvanceBracket(entry.game)) r = Math.max(r, 1); // a snapshot without the slot wiped our local copy
    if (!verify || now - entry.since < UNSYNCED_ADVANCE_GRACE_MS) continue;
    _unsyncedAdvances.delete(id);
    try {
      const doc = await db.collection('rooms').doc(roomId).get();
      const data = doc.exists ? doc.data() : null;
      const remote = data && data.state ? JSON.parse(data.state) : null;
      if (!remote || bracketCount(remote.bracket, entry.teamId) < bracketCount(S.bracket, entry.teamId)) r = 2;
    } catch (err) {
      unverified.push([id, entry]); // could not read the room: check again next poll
      console.warn('Could not verify bracket advance:', id, err);
    }
  }
  for (const [id, entry] of unverified) _unsyncedAdvances.set(id, entry);
  return r;
}

/* The four lists above say what THIS room has had reported and advanced. The page is not reloaded between rooms
 * (Home, then another pool), so a final seen in one pool was skipped in the next one: no bracket advance and no
 * report from this phone until the app was restarted. They start empty for every room. */
let _finalsRoom; // the room the lists belong to (undefined until the first check)
function _finalsForRoom(room) {
  if (_finalsRoom !== undefined && _finalsRoom !== room) {
    _reportedFinals.clear(); _advancedFinals.clear(); _pendingAdvance.clear(); _unsyncedAdvances.clear();
  }
  _finalsRoom = room;
}

function retryPendingAdvances() {
  let any = false;
  for (const [id, g] of _pendingAdvance) {
    if (autoAdvanceBracket(g)) { _pendingAdvance.delete(id); _advancedFinals.add(id); any = true; }
  }
  return any;
}

/* Runs are serialised. The scoreboard listener delivers Firestore's cached copy and then the server's back to back,
 * and the 30 s poll can land while a run is inside its Firestore reads below. Two runs over the same new final
 * (not yet in _reportedFinals when the second started) both wrote the gameResult, the second with the post-game
 * order as rankingsBefore, and whichever finished first could park the game in _pendingAdvance for good. */
let _checkFinalsChain = Promise.resolve();
function checkGameFinals(games, quiet) {
  const run = _checkFinalsChain.then(() => _checkGameFinalsNow(games, quiet));
  _checkFinalsChain = run.catch(() => {}); // one failed run must not block the next
  return run;
}

/* games: the list to walk (default: the day on screen). quiet: the overnight catch-up; a final nobody reported
 * is advanced and saved like a first report but no gameResult is written, so no push goes out hours late. */
async function _checkGameFinalsNow(games, quiet) {
  if (!S.teams || S.teams.length === 0) return;

  // Counted while it runs (see _pendingLocalEdits): the slots below are filled one by one, the save comes at the end.
  _scoreChecks++;
  try {
  // Build a set of NCAA.com team slugs (ncaaId) for teams in this room
  const roomNcaaIds = new Set(S.teams.map(t => t.ncaaId).filter(Boolean));
  let advanced = false;
  let shouldSync = false;
  // The room has not loaded yet (just entered, or Home and back): the screen is this phone's cached copy. Finals filled
  // and saved from it emptied what other phones had saved meanwhile. The next poll runs on the loaded room.
  // (_awaitingRoom: 50-auth.js, set by connectToRoom until the visit's first update.)
  if (roomId && typeof _awaitingRoom !== 'undefined' && _awaitingRoom) return;
  const room = roomId || '';
  const visit = _roomGeneration; // Home and back into the same room is another visit: see the check after the report
  _finalsForRoom(room);

  if (retryPendingAdvances()) { advanced = true; shouldSync = true; }
  { const r = await retryUnsyncedAdvances(true); if ((roomId || '') !== room || visit !== _roomGeneration) return; if (r) advanced = true; if (r === 2) shouldSync = true; } // (Home alone does not count a visit)

  for (const game of (games || liveScores)) {
    if (game.state !== 'post' || !game.completed) continue;
    // Only NCAA tournament games count: ncaa.com tags those (and only those) with a bracketId, which the parser
    // turns into `tournament`. A conference final between two bracket teams on Selection Sunday, or an NIT game,
    // must not become a gameResult (push alert, upset flag, bracket advance).
    if (!game.tournament) continue;
    if (_reportedFinals.has(game.id)) continue;

    // Check if either team in this game belongs to this room
    const awayInRoom = roomNcaaIds.has(game.away.ncaaId);
    const homeInRoom = roomNcaaIds.has(game.home.ncaaId);
    if (!awayInRoom && !homeInRoom) continue;

    // Determine winner/loser
    const winner = game.away.winner ? game.away : game.home;
    const loser = game.away.winner ? game.home : game.away;
    const isUpset = winner.seed && loser.seed && winner.seed > loser.seed;

    // Compute current leaderboard rankings BEFORE this result
    const rankingsBefore = scores().map(s => s.pid);

    // Advance the bracket locally FIRST so the report below can carry the post-game rankings. The
    // notifyGameFinal Cloud Function used to recompute them from the room document, but that document
    // only changes when the debounced saveState() write lands (800 ms after this report), so it always
    // saw the pre-game state and the "Leaderboard Shake-up" push never fired.
    const didAdvance = autoAdvanceBracket(game);
    if (didAdvance) { advanced = true; syncGames(); }
    const rankingsAfter = scores().map(s => s.pid);

    // Write to gameResults subcollection -- Cloud Function will trigger
    // Check-before-write: only the first client to report triggers Firestore sync
    let isFirstReporter = false;
    let reported = !roomId; // solo/offline rooms have nowhere to report; they already auto-advanced above
    if (roomId) {
      try {
        const resultRef = db.collection('rooms').doc(roomId)
          .collection('gameResults').doc(game.id);
        const existing = await resultRef.get();
        if (!existing.exists) {
          if (!quiet) await resultRef.set({
            awayName: game.away.name,
            awayScore: game.away.score,
            awaySeed: game.away.seed || null,
            homeName: game.home.name,
            homeScore: game.home.score,
            homeSeed: game.home.seed || null,
            winnerName: winner.name,
            winnerSeed: winner.seed || null,
            loserName: loser.name,
            loserSeed: loser.seed || null,
            isUpset,
            rankingsBefore,
            rankingsAfter,
            reportedAt: firebase.firestore.FieldValue.serverTimestamp(),
            reportedBy: getMyPlayerId() || 'unknown'
          });
          isFirstReporter = true;
        }
        reported = true;
      } catch (err) {
        // Left out of _reportedFinals so the next poll retries the report (the bracket advance above re-runs then; it is idempotent).
        console.warn('Failed to report game final:', game.id, err);
      }
    }
    // The room was left while the report was out: nothing here is about the room on screen. That includes Home and
    // straight back into the same room: the screen is then the new visit's, perhaps before the room has loaded, and a
    // save from here sent that unloaded copy and emptied finals other phones had saved. The new visit runs its own check.
    if ((roomId || '') !== room || visit !== _roomGeneration) return;
    if (reported) _reportedFinals.add(game.id);
    if (didAdvance) {
      _advancedFinals.add(game.id);
      if (isFirstReporter) shouldSync = true;
      // A quiet catch-up fill is re-checked too: no gameResult was written, so every phone that walks the day is a
      // "first reporter" and none would look again if another phone's save emptied the slot.
      if (roomId && reported && (!isFirstReporter || quiet)) {
        const winnerTeam = S.teams.find(t => t.ncaaId === winner.ncaaId);
        _unsyncedAdvances.set(game.id, { game, teamId: winnerTeam && winnerTeam.id, since: Date.now() });
      }
    } else if (isFirstReporter && _advancedFinals.has(game.id)) {
      // This device filled the slot on an earlier poll whose report threw (the advance only reached localStorage) and
      // the retry made it the first reporter after all. Save now: nothing else on this device would, and the other
      // devices only repair the room through their 30 s unsynced-advance check.
      advanced = true; shouldSync = true;
    } else if (reported && awayInRoom && homeInRoom && !_advancedFinals.has(game.id)) {
      // Both teams are ours but no slot matched: a feeder is still undecided. Keep it for the next poll.
      _pendingAdvance.set(game.id, game);
    }
  }
  if (retryPendingAdvances()) { advanced = true; shouldSync = true; }
  { const r = await retryUnsyncedAdvances(false); if (r) advanced = true; } // re-apply only: the room read happens once per poll

  if (advanced) {
    syncGames();
    // Only the first reporter writes bracket state to Firestore;
    // other clients get it via the onSnapshot listener
    if (shouldSync) {
      saveState();
    } else {
      try { localStorage.setItem(stateKey(), JSON.stringify(S)); } catch(e){}
    }
    render();
  }
  } finally { _scoreChecks--; }
}

function autoAdvanceBracket(game) {
  const winner = game.away.winner ? game.away : game.home;
  const winnerTeam = S.teams.find(t => t.ncaaId === winner.ncaaId);
  if (!winnerTeam) return false;

  // Check regional bracket slots (indices 0-14 per region)
  for (const region of REGIONS) {
    for (let gi = 0; gi < 15; gi++) {
      if (S.bracket[region][gi]) continue; // already filled
      const t0 = getTeamForSlot(region, gi, 0);
      const t1 = getTeamForSlot(region, gi, 1);
      if (!t0 || !t1) continue;
      if ((t0.ncaaId === game.away.ncaaId && t1.ncaaId === game.home.ncaaId) ||
          (t0.ncaaId === game.home.ncaaId && t1.ncaaId === game.away.ncaaId)) {
        S.bracket[region][gi] = winnerTeam.id;
        return true;
      }
    }
  }

  // Check Final Four semis (ff[0], ff[1]); the pairing is the room's (ffPairs), not a fixed South-East / Midwest-West
  const pairs = ffPairs();
  for (let fi = 0; fi < 2; fi++) {
    if (S.bracket.ff[fi]) continue;
    const t0id = S.bracket[pairs[fi][0]][14];
    const t1id = S.bracket[pairs[fi][1]][14];
    if (!t0id || !t1id) continue;
    const t0 = S.teams.find(t => t.id === t0id);
    const t1 = S.teams.find(t => t.id === t1id);
    if (!t0 || !t1) continue;
    if ((t0.ncaaId === game.away.ncaaId && t1.ncaaId === game.home.ncaaId) ||
        (t0.ncaaId === game.home.ncaaId && t1.ncaaId === game.away.ncaaId)) {
      S.bracket.ff[fi] = winnerTeam.id;
      return true;
    }
  }

  // Check Championship (ff[2])
  if (!S.bracket.ff[2] && S.bracket.ff[0] && S.bracket.ff[1]) {
    const t0 = S.teams.find(t => t.id === S.bracket.ff[0]);
    const t1 = S.teams.find(t => t.id === S.bracket.ff[1]);
    if (t0 && t1 &&
        ((t0.ncaaId === game.away.ncaaId && t1.ncaaId === game.home.ncaaId) ||
         (t0.ncaaId === game.home.ncaaId && t1.ncaaId === game.away.ncaaId))) {
      S.bracket.ff[2] = winnerTeam.id;
      return true;
    }
  }

  return false;
}

/* ── Overnight catch-up ──
 * checkGameFinals only walks the day on screen. A game that went final after every phone in the room was closed
 * (the late West-coast game ends around 12:30 am ET) was therefore never processed: by morning the Live tab
 * opens on the new day and the bracket slot stayed empty until somebody tapped back a day. With no day picked,
 * the Live tab now also reads the day before once per room and session and runs the same check over it. */
let _catchUpDone = null;  // roomId + '|' + day already walked this session
/* The catch-up and the two walks below each read the days before for themselves: on one morning the same day was
 * asked for two or three times (about a third of a season's day reads). A day that is over does not change, so a
 * list read from the server or the relay is kept for the session and shared. Kept only when it cannot get better:
 * a day before today's scoreboard day, not from the on-device copy, not empty (those are _emptyDaysConfirmed's),
 * and every tournament game on it final. */
const _pastDays = new Map(); // day -> games
const PAST_DAYS_MAX = 24;    // the walks reach 21 days back
function keepPastDay(day, games, fromCache) {
  if (fromCache || !games || games.length === 0 || _pastDays.has(day)) return;
  if (!(day < scoreboardDay())) return;
  if (games.some(g => g.tournament && !(g.state === 'post' && g.completed))) return;
  if (_pastDays.size >= PAST_DAYS_MAX) _pastDays.delete(_pastDays.keys().next().value);
  _pastDays.set(day, games);
}
/* A day before today for the two walks: the kept list, else the day's document, else (no document, or an empty one
 * nobody confirmed) the relay. games is null when nothing was readable. */
async function readPastDay(day) {
  let games = _pastDays.get(day) || null;
  if (games) return { games, fromCache: false };
  let fromCache = false;
  try {
    if (typeof db !== 'undefined' && db) {
      const doc = await db.collection(SCOREBOARD_COLLECTION).doc(day).get();
      const data = doc.exists ? doc.data() : null;
      if (scoreboardDocValid(data)) { games = data.events; fromCache = !!(doc.metadata && doc.metadata.fromCache); }
    }
  } catch (e) { /* unreadable (rules, offline): ask the relay below */ }
  if (!games || games.length === 0) {
    const data = await ncaa.fetchScoreboard(day);
    games = data ? ncaa.parseScoreboard(data) : null;
    if (games && games.length === 0) _emptyDaysConfirmed.add(day);
    if (games) fromCache = false;
  }
  keepPastDay(day, games, fromCache);
  return { games, fromCache };
}
let _catchUpBusy = false;
let _catchUpRelayAt = 0;  // when the relay last could not say whether an empty day-before document is real
// The day before can be an off day (Monday to Wednesday after each weekend, five days before the Final Four, the
// Sunday before the title game). A final nobody had open on the last game day was then only caught if somebody opened
// the Live tab on the very next day. A day with no tournament game is stepped over, this many days at most
// (Elite Eight Sunday is the sixth day before Final Four Saturday), once the bracket has a winner in it: before the
// first game there is nothing further back to find.
const CATCHUP_MAX_DAYS = 6;
function bracketHasWinner() {
  return Object.values(S.bracket || {}).some(a => Array.isArray(a) && a.some(Boolean));
}

function dayBefore(dateStr) {
  const d = new Date(Date.UTC(Number(dateStr.slice(0, 4)), Number(dateStr.slice(4, 6)) - 1, Number(dateStr.slice(6, 8))) - 86400000);
  return d.getUTCFullYear() + String(d.getUTCMonth() + 1).padStart(2, '0') + String(d.getUTCDate()).padStart(2, '0');
}

async function catchUpYesterdaysFinals() {
  if (S.liveScoresDate) return;                         // a picked day is walked by the normal check
  if (!S.teams || S.teams.length === 0) return;
  if (S.bracket && S.bracket.ff && S.bracket.ff[2]) return; // champion crowned: nothing left to catch up
  // The room document has not arrived yet: advancing and saving now would write this phone's stored copy of
  // the room. The 30 s tick comes back.
  if (roomId && typeof _lastSyncedState !== 'undefined' && _lastSyncedState === null) return;
  let day = dayBefore(scoreboardDay());
  const room = roomId || '';
  const key = room + '|' + day; // the day the walk STARTS from; day moves back over off days below
  if (_catchUpDone === key || _catchUpBusy) return;
  _catchUpBusy = true;
  try {
    let games = null;
    let settled = true; // false = read from the on-device copy, which may predate the final: look again later
    for (let back = 1; ; back++, day = dayBefore(day)) {
    games = null;
    if (back > 1 && back < CATCHUP_MAX_DAYS && _emptyDaysConfirmed.has(day)) continue; // an off day the relay already confirmed this session
    let fromCache = false;
    games = _pastDays.get(day) || null; // read earlier this session (by this walk for another room, or by one of the two below)
    if (games) await null;              // a kept day answers like a read does, after the caller is done: startLiveRefresh sets its timer AFTER calling this
    try {
      if (!games && typeof db !== 'undefined' && db) {
        const doc = await db.collection(SCOREBOARD_COLLECTION).doc(day).get();
        const data = doc.exists ? doc.data() : null;
        if (scoreboardDocValid(data)) { games = data.events; fromCache = !!(doc.metadata && doc.metadata.fromCache); }
      }
    } catch (e) { /* unreadable (rules, offline): ask the relay below */ }
    // An empty document for the day before can be the function's last poll of that night having been told "nothing"
    // by a failing upstream; nothing rewrites it afterwards. Like the Live tab's own day (confirmEmptyDay), it is
    // confirmed once through the relay, and a relay that cannot say is asked again every two minutes at most.
    const unconfirmedEmpty = !!games && games.length === 0 && !_emptyDaysConfirmed.has(day);
    if (unconfirmedEmpty) {
      if (Date.now() - _catchUpRelayAt < EMPTY_DAY_RECHECK_MS) return;
      _catchUpRelayAt = Date.now();
    }
    if (!games || unconfirmedEmpty) {
      const data = await ncaa.fetchScoreboard(day);
      games = data ? ncaa.parseScoreboard(data) : null;
      if (games && games.length === 0) _emptyDaysConfirmed.add(day);
      if (games && unconfirmedEmpty) { fromCache = false; _catchUpRelayAt = 0; } // the relay's answer is current, whatever the document's age; the wait is for a relay that could not say
    }
    keepPastDay(day, games, fromCache);
    if (!games) return;                                  // nothing readable: the next tick tries again
    if (fromCache) settled = false;
    if ((roomId || '') !== room) return;                 // the room changed while the read was out
    if (!liveRefreshTimer || S.liveScoresDate) return;   // left the Live tab, or picked a day, meanwhile: next visit
    if (back >= CATCHUP_MAX_DAYS || games.some(g => g.tournament) || !bracketHasWinner()) break;
    if (!/^0[34]$/.test(day.slice(4, 6))) break;         // the tournament is played in March and April: a pool left unfinished is not walked six days back all year
    }
    await checkGameFinals(games, true);
    if (settled) _catchUpDone = key;
  } catch (e) {
    console.warn('Overnight catch-up failed:', e);
  } finally {
    _catchUpBusy = false;
  }
}

/* ── Finals waiting on an earlier game ──
 * The walk above ends at the last day with tournament games. When that day and the one before it were both game
 * days and nobody had the earlier one open (Thursday's finals unwatched, no Live tab on Friday morning), the
 * earlier day is never read: its slots stay empty and every later final for them waits in _pendingAdvance. While
 * such a final waits, the days before are read once per session and waiting set, newest first, and only the
 * finals WON by a team of a waiting game are checked (the game that fills the empty feeder is one of those). It
 * costs nothing while no final waits. The walk goes back as far as the tournament is long: from the morning after
 * the title game to the first-round Thursday is 19 days, and a chain of missed games can reach that far (ten days
 * stopped at Elite Eight Saturday, so a missed Sweet 16 game left the title game waiting for good). It ends as
 * soon as nothing waits, and only March and April days are read. */
const FEEDER_MAX_DAYS = 21;
let _feederWalkDone = null; // room + day + the waiting game ids already walked for this session
let _feederWalkBusy = false;
let _feederWalkAt = 0;      // when a walk last ended without an answer (unreadable day, on-device copy)

/* A final in _pendingAdvance whose own slot is already decided is only a leftover of this session (every placed
 * final seen again lands there); one whose slot cannot be found, or is found empty, waits on a feeder. */
function finalWaitsOnFeeder(g) {
  const w = S.teams.find(t => t.ncaaId === (g.away.winner ? g.away : g.home).ncaaId);
  const l = S.teams.find(t => t.ncaaId === (g.away.winner ? g.home : g.away).ncaaId);
  if (!w || !l) return false;
  for (const region of REGIONS) {
    for (let gi = 0; gi < 15; gi++) {
      if (!S.bracket[region][gi]) continue;
      const t0 = getTeamForSlot(region, gi, 0), t1 = getTeamForSlot(region, gi, 1);
      if (t0 && t1 && ((t0.id === w.id && t1.id === l.id) || (t0.id === l.id && t1.id === w.id))) return false;
    }
  }
  const ff = S.bracket.ff || [];
  const champs = REGIONS.map(r => S.bracket[r][14]);
  if (champs.includes(w.id) && champs.includes(l.id)) {
    const wIn = ff[0] === w.id || ff[1] === w.id, lIn = ff[0] === l.id || ff[1] === l.id;
    if (wIn && lIn) return false;                      // the title game with both semifinals in
    if (wIn) return !(ff[0] && ff[1]);                 // a decided semifinal, unless the other one is missing (it may be the title game)
  }
  return true;
}
/* The round two teams can meet in is fixed by their regions and seeds: 0 = a play-in between two teams of one seed,
 * 1 = first round ... 4 = regional final, 5 = Final Four (semifinal or title game). null = a team is not in the pool
 * or has no bracket seed. */
function meetRound(g) {
  const a = S.teams.find(t => t.ncaaId === g.away.ncaaId), b = S.teams.find(t => t.ncaaId === g.home.ncaaId);
  if (!a || !b) return null;
  if (a.region !== b.region) return 5;
  const order = R1_SEEDS.flat();
  const i = order.indexOf(Number(a.seed)), j = order.indexOf(Number(b.seed));
  if (i < 0 || j < 0) return null;
  let r = 0;
  for (let x = i ^ j; x; x >>= 1) r++;
  return r;
}
/* The earlier game is in today's list (a slot emptied again after it was filled, or a final of this afternoon not
 * placed yet): the poll owns that one, and no day before has it. Only a game of an EARLIER round is a feeder: a later
 * final won by the same team (the Elite Eight winner's semifinal, with the regional final still waiting) is itself
 * waiting on this one, and counting it left this one out of the walk. */
function feederIsToday(w) {
  const wr = meetRound(w);
  return (liveScores || []).some(g => {
    if (g.id === w.id || !g.tournament || g.state !== 'post' || !g.completed) return false;
    if (![w.away.ncaaId, w.home.ncaaId].includes((g.away.winner ? g.away : g.home).ncaaId)) return false;
    const gr = meetRound(g);
    if (wr !== null && gr !== null && gr >= wr) return false; // the same round or a later one: not a feeder of w
    return finalWaitsOnFeeder(g);
  });
}
function waitingFinals() {
  const out = [];
  for (const g of _pendingAdvance.values()) if (finalWaitsOnFeeder(g) && !feederIsToday(g)) out.push(g);
  return out;
}

async function catchUpWaitingFeeders() {
  if (_pendingAdvance.size === 0 || _feederWalkBusy || _catchUpBusy) return;
  if (S.liveScoresDate || !liveRefreshTimer) return;
  if (!S.teams || S.teams.length === 0) return;
  if (roomId && typeof _lastSyncedState !== 'undefined' && _lastSyncedState === null) return;
  let waits = waitingFinals();
  if (!waits.length) return;
  const room = roomId || '';
  let day = scoreboardDay();
  const keyOf = () => room + '|' + scoreboardDay() + '|' + waits.map(g => g.id).sort().join(',');
  if (_feederWalkDone === keyOf()) return;
  if (Date.now() - _feederWalkAt < EMPTY_DAY_RECHECK_MS) return;
  _feederWalkBusy = true;
  let settled = true;
  try {
    for (let back = 1; back <= FEEDER_MAX_DAYS && waits.length > 0; back++) {
      day = dayBefore(day);
      if (!/^0[34]$/.test(day.slice(4, 6))) break;       // the tournament is played in March and April
      if (_emptyDaysConfirmed.has(day)) continue;        // an off day the relay already confirmed this session
      const { games, fromCache } = await readPastDay(day);
      if ((roomId || '') !== room) return;               // the room changed while the read was out
      if (!liveRefreshTimer || S.liveScoresDate) return; // left the Live tab, or picked a day, meanwhile: next visit
      if (!games) { settled = false; break; }            // nothing readable: asked again in two minutes
      if (fromCache) settled = false;
      const waiting = new Set();
      for (const g of waits) { waiting.add(g.away.ncaaId); waiting.add(g.home.ncaaId); }
      const feeders = games.filter(g => g.tournament && g.state === 'post' && g.completed &&
        waiting.has((g.away.winner ? g.away : g.home).ncaaId) && !_pendingAdvance.has(g.id) && !_advancedFinals.has(g.id) && finalWaitsOnFeeder(g));
      if (!feeders.length) continue;
      await checkGameFinals(feeders, true);
      // one filled feeder can free a chain (first round, then the second-round game that waited on it)
      for (let n = _pendingAdvance.size + 1; _pendingAdvance.size > 0 && _pendingAdvance.size < n; ) {
        n = _pendingAdvance.size;
        await checkGameFinals([], true);
      }
      if ((roomId || '') !== room) return;
      waits = waitingFinals();
    }
    if (settled) _feederWalkDone = keyOf();
    else _feederWalkAt = Date.now();
  } catch (e) {
    console.warn('Feeder catch-up failed:', e);
    _feederWalkAt = Date.now();
  } finally {
    _feederWalkBusy = false;
  }
}

/* ── Missed games nothing waits on yet ──
 * The two walks above find a missed game only through a later one: yesterday's finals, and the earlier games a
 * waiting final needs. A missed game whose NEXT game has not been played stayed missing until then (Friday's
 * sixteen first-round winners, with the app opened on Sunday morning only, until Sunday's games ended in front of
 * somebody), and the standings were short of those points all that time. Once per room, day and session the tick
 * now reads the days before for every EMPTY slot whose two teams are known and checks the final between exactly
 * those two. A slot is given up on the day one of its teams won a game the bracket already holds (its previous
 * game: the missed one cannot be older); a first-round slot on the day before the first-round days; the walk on its sixth day in a row without a
 * tournament game. On a morning with nothing missed that is two to seven reads. A filled slot can make the next
 * one known (second round, then Sweet 16), so the walk is repeated over the days it already holds while it fills.
 * A slot emptied by hand later in the session is not refilled by this walk (once per session, like the catch-up). */
let _openWalkDone = null; // room + day already walked this session
let _openWalkBusy = false;
let _openWalkAt = 0;      // when a walk last ended without an answer (unreadable day, on-device copy)

function openSlotPairs() {
  const out = [];
  const add = (t0, t1, first) => { if (t0 && t1 && t0.ncaaId && t1.ncaaId) out.push({ a: t0.ncaaId, b: t1.ncaaId, first }); };
  const byId = id => id ? S.teams.find(t => t.id === id) : null;
  for (const region of REGIONS) {
    for (let gi = 0; gi < 15; gi++) {
      if (!S.bracket[region] || S.bracket[region][gi]) continue;
      add(getTeamForSlot(region, gi, 0), getTeamForSlot(region, gi, 1), gi < 8);
    }
  }
  const ff = S.bracket.ff || [];
  if (!ff[2] && ff[0] && ff[1]) add(byId(ff[0]), byId(ff[1]), false);
  if (!ff[0] || !ff[1]) { // a semifinal: any two regional champions not through yet (the pairing is autoAdvanceBracket's business)
    const champs = REGIONS.map(r => S.bracket[r] && S.bracket[r][14]).filter(id => id && id !== ff[0] && id !== ff[1]).map(byId);
    for (let i = 0; i < champs.length; i++) for (let j = i + 1; j < champs.length; j++) add(champs[i], champs[j], false);
  }
  return out;
}
function isFirstRoundGame(g) {
  const a = S.teams.find(t => t.ncaaId === g.away.ncaaId), b = S.teams.find(t => t.ncaaId === g.home.ncaaId);
  return !!a && !!b && a.region === b.region && Number(a.seed) + Number(b.seed) === 17;
}
function bracketWinnerCount() {
  let n = 0;
  for (const a of Object.values(S.bracket || {})) if (Array.isArray(a)) for (const v of a) if (v) n++;
  return n;
}

async function catchUpOpenSlots() {
  if (_openWalkBusy || _feederWalkBusy || _catchUpBusy) return;
  if (S.liveScoresDate || !liveRefreshTimer) return;
  if (!S.teams || S.teams.length === 0 || !bracketHasWinner()) return; // before the first winner nothing was missed
  if (S.bracket.ff && S.bracket.ff[2]) return;
  if (roomId && typeof _lastSyncedState !== 'undefined' && _lastSyncedState === null) return;
  const room = roomId || '';
  const key = room + '|' + scoreboardDay();
  if (_openWalkDone === key) return;
  if (Date.now() - _openWalkAt < EMPTY_DAY_RECHECK_MS) return;
  if (!openSlotPairs().length) return;
  _openWalkBusy = true;
  let settled = true;
  const held = new Map(); // day -> games, for the repeated walk
  try {
    for (let pass = 0; pass < 6 && settled; pass++) {
      let open = openSlotPairs();
      let seenFirst = (liveScores || []).some(g => g.tournament && isFirstRoundGame(g));
      let quiet = 0, filled = false;
      let day = scoreboardDay();
      for (let back = 1; back <= FEEDER_MAX_DAYS && open.length > 0 && quiet < CATCHUP_MAX_DAYS; back++) {
        day = dayBefore(day);
        if (!/^0[34]$/.test(day.slice(4, 6))) break;       // the tournament is played in March and April
        if (_emptyDaysConfirmed.has(day)) { quiet++; continue; }
        let games = held.get(day) || null;
        if (!games) {
          const read = await readPastDay(day);
          games = read.games;
          const fromCache = read.fromCache;
          if ((roomId || '') !== room) return;             // the room changed while the read was out
          if (!liveRefreshTimer || S.liveScoresDate) return; // left the Live tab, or picked a day, meanwhile: next visit
          if (!games) { settled = false; break; }          // nothing readable: asked again in two minutes
          if (fromCache) settled = false;
          held.set(day, games);
        }
        if (!games.some(g => g.tournament)) { quiet++; continue; }
        quiet = 0;
        const finals = games.filter(g => g.tournament && g.state === 'post' && g.completed);
        const hasFirst = finals.some(isFirstRoundGame);
        const found = [];
        open = open.filter(sl => {
          const g = finals.find(x => (x.away.ncaaId === sl.a && x.home.ncaaId === sl.b) || (x.away.ncaaId === sl.b && x.home.ncaaId === sl.a));
          if (g) { if (!_pendingAdvance.has(g.id) && !_advancedFinals.has(g.id)) found.push(g); return false; }
          if (finals.some(x => { const w = (x.away.winner ? x.away : x.home).ncaaId; return (w === sl.a || w === sl.b) && !finalWaitsOnFeeder(x); })) return false;
          return !(sl.first && seenFirst && !hasFirst);
        });
        if (hasFirst) seenFirst = true;
        if (!found.length) continue;
        const before = bracketWinnerCount();
        await checkGameFinals(found, true);
        if ((roomId || '') !== room) return;
        if (bracketWinnerCount() > before) filled = true;
      }
      if (!filled) break;
    }
    if (settled) _openWalkDone = key;
    else _openWalkAt = Date.now();
  } catch (e) {
    console.warn('Open-slot catch-up failed:', e);
    _openWalkAt = Date.now();
  } finally {
    _openWalkBusy = false;
  }
}

function startLiveRefresh() {
  stopLiveRefresh();
  autoResolvePlayIns();
  catchUpYesterdaysFinals();
  subscribeScoreboard(S.liveScoresDate || scoreboardDay());
  // Give the cached doc a moment to arrive; if it hasn't, poll the scoreboard directly.
  _liveFallbackTimer = setTimeout(() => { _liveFallbackTimer = null; if (!_scoreboardFresh) refreshLiveScores(); }, 1500);
  liveRefreshTimer = setInterval(() => { refreshLiveScores(); catchUpYesterdaysFinals(); catchUpWaitingFeeders(); catchUpOpenSlots(); }, 30000); // every 30s (all three are no-ops once current)
  requestWakeLock();
}

function stopLiveRefresh() {
  if (liveRefreshTimer) {
    clearInterval(liveRefreshTimer);
    liveRefreshTimer = null;
  }
  if (_liveFallbackTimer) { clearTimeout(_liveFallbackTimer); _liveFallbackTimer = null; } // leaving Live within 1.5 s no longer fires a stray poll
  unsubscribeScoreboard();
  releaseWakeLock();
}

let wakeLock = null;

// Bumped by every releaseWakeLock(). A request that resolves after a newer release (or after a
// second request) lets its lock go again, so at most one screen lock is ever held and leaving the
// Live tab while the request is still pending does not leave the screen pinned awake.
let _wakeLockReq = 0;

async function requestWakeLock() {
  if (!('wakeLock' in navigator) || wakeLock) return;
  const req = ++_wakeLockReq;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (req !== _wakeLockReq || wakeLock) { lock.release(); return; }
    wakeLock = lock;
    lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
  } catch (err) {
    console.warn('Wake Lock failed:', err.message);
  }
}

function releaseWakeLock() {
  _wakeLockReq++;
  if (wakeLock) {
    wakeLock.release();
    wakeLock = null;
  }
}

/* An installed app is rarely reloaded: it comes back from the background with its state intact, so a day picked
 * on the Live tab last night would still be picked this morning. After this long away, show today again. */
const LIVE_PICKED_DAY_MAX_AWAY_MS = 4 * 60 * 60 * 1000;
let _liveHiddenAt = 0; // when the app last went to the background (0 = it has not)

function liveVisibilityChanged(visible) {
  if (visible) {
    if (S.liveScoresDate && _liveHiddenAt && Date.now() - _liveHiddenAt > LIVE_PICKED_DAY_MAX_AWAY_MS) S.liveScoresDate = '';
    // Only with the Live tab on screen. The remembered tab can be Live at the lobby and behind the join screen
    // too, and coming back to the app there restarted the score requests, the finals check and the screen lock.
    if (S.phase === 'live' && document.getElementById('c')) startLiveRefresh();
  } else {
    _liveHiddenAt = Date.now();
    stopLiveRefresh();
  }
}

document.addEventListener('visibilitychange', () => liveVisibilityChanged(document.visibilityState === 'visible'));

