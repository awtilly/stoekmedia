/* ── Utility Functions ── */
function seedClass(s){ return s <= 4 ? "seed-top" : s <= 8 ? "seed-mid" : "seed-low"; }
function seedBadge(s){ return `<span class="seed-badge ${seedClass(s)}">${escapeHtml(s == null ? '' : s)}</span>`; }
function escapeHtml(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
// Room codes are Firestore doc ids rendered into HTML and URLs: letters/digits only, 2-20 chars.
// Returns '' for anything that does not qualify. Same rule createRoom() has always enforced.
function sanitizeRoomCode(raw){ const c = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,20); return c.length >= 2 ? c : ''; }
function owner(tid){ const pl = S.players.find(p => p.teamIds.includes(tid)); return pl ? pl.name : ""; }
// One color per player (by join order) for the dots and owner codes on every screen. Gold is left out:
// it marks "you". Rooms with more than eight players reuse colors.
const PLAYER_COLORS = ['#1F5FAD','#7A4EAB','#2E8B57','#D1495B','#E07B24','#1B9AAA','#6B7A8F','#8C6D46'];
function playerColor(pid){ const i = S.players.findIndex(p => p.id === pid); return PLAYER_COLORS[Math.max(i, 0) % PLAYER_COLORS.length]; }
function playerDot(pid){ return `<span class="pdot" style="background:${playerColor(pid)}"></span>`; }
// Three-letter owner tag for bracket slots, where a full name does not fit.
function ownerCode(name){ return String(name || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase(); }
function ownerOf(tid){ return S.players.find(p => (p.teamIds || []).includes(tid)) || null; }

function teamDisplayName(t) {
  if (t.playIn && !t.playInResolved) return t.playInTeams.map(pt => pt.name).join(' / ');
  return t.name;
}
/* Picks and bracket winners store team ids, so replacing or clearing the team list while any exist
 * leaves every one of them dangling (blank draft rows, bracket slots that never resolve). Returns the
 * reason to show the admin, or '' when the team list may be edited freely. */
function teamEditBlockedReason(){
  const picks = (S.players || []).reduce((n, p) => n + ((p.teamIds || []).length), 0);
  const winners = Object.values(S.bracket || {}).reduce((n, arr) => n + (Array.isArray(arr) ? arr.filter(Boolean).length : 0), 0);
  const started = !!(S.ds && S.ds.started);
  if(!picks && !winners && !started) return '';
  const what = [picks ? picks + ' pick' + (picks === 1 ? '' : 's') : '', winners ? winners + ' bracket result' + (winners === 1 ? '' : 's') : ''].filter(Boolean).join(' and ');
  return 'Teams are locked: ' + (what || 'the draft has started') + (what ? ' point at them' : '') + '. Reset the draft or start a new tournament first.';
}
/* Team logos are the schools' marks, not ours to ship; the app renders none (seed badge + name instead).
 * Rooms imported before the NCAA.com switch still carry ESPN logo URLs in state; they are ignored. */
function teamLogoHTML(t, size) { // eslint-disable-line no-unused-vars
  return '';
}
function teamRecordDisplay(t) {
  if (t.playIn && !t.playInResolved) return t.playInTeams.map(pt => pt.record).filter(Boolean).join(' / ');
  return t.record || '';
}

async function resolvePlayIn(teamId, winnerIdx) {
  const team = S.teams.find(t => t.id === teamId);
  if (!team || !team.playIn) return;
  const winner = team.playInTeams && team.playInTeams[winnerIdx];
  if (!winner) return; // bad index or a slot with no play-in pair: leave it for the admin
  team.name = winner.name;
  team.logo = '';
  team.abbr = winner.abbr || '';
  team.ncaaId = winner.ncaaId;
  team.color = '';
  team.record = winner.record || '';
  team.playInResolved = true;
  saveState();
  render();
}

let _lastAutoResolve = 0;
let _autoResolveFetching = false; // a bracket fetch is in flight: a second call must not start another
/* The throttle only spaces out the bracket requests while a slot is waiting for its First Four game. It used to
 * be an hour for the whole session: a game that ended ten minutes after a check left its "A / B" slot open for
 * the rest of that hour, and a second pool opened in that hour was not checked at all. */
const PLAYIN_RECHECK_MS = 5 * 60 * 1000;
let _autoResolveRoom = null; // the room the throttle was armed in: another pool has its own slots
let _playInRecheck = null;   // timer: the Live tab is open and a slot is still waiting for its game
async function autoResolvePlayIns() {
  const now = Date.now();
  const room = roomId || '';
  if ((now - _lastAutoResolve < PLAYIN_RECHECK_MS && _autoResolveRoom === room) || _autoResolveFetching) return; // every few minutes at most, one fetch at a time
  const unresolved = S.teams.filter(t => t.playIn && !t.playInResolved);
  if (unresolved.length === 0) return;
  // One bracket fetch: the First Four games there carry isWinner once they are final.
  let data;
  _autoResolveFetching = true;
  try { data = await ncaa.fetchBracket(S.year); } finally { _autoResolveFetching = false; }
  // Only arm the hourly throttle once the bracket actually answered; a dead network on First Four
  // night must not lock auto-resolve out for an hour.
  // The relay answers 200 { championships: [], upstreamStatus } when NCAA.com refused the bracket request. A pool with
  // an open First Four slot HAS a bracket, so that is a failed fetch too: it used to count as "the bracket answered,
  // no game is final", armed the throttle and made the manual check say "not final yet".
  if (!data || data.upstreamStatus) return false; // the request failed: the manual check says so instead of "not final yet"
  if ((roomId || '') !== room) return; // another pool was opened while the request was out: its own check settles its slots
  _lastAutoResolve = now;
  _autoResolveRoom = room;
  const decided = ncaa.firstFourWinners(data);
  for (const ff of decided) {
    for (const ut of unresolved) {
      if (ut.playInResolved) continue;
      const ids = ut.playInTeams.map(pt => pt.ncaaId);
      if (!ff.ncaaIds.every(id => ids.includes(id))) continue;
      const winnerIdx = ids.indexOf(ff.winner);
      if (winnerIdx >= 0) await resolvePlayIn(ut.id, winnerIdx);
    }
  }
  // A slot is still open: its game is not final yet. The Live tab only asks when it is opened or the app comes
  // to the front, so while it stays open, look again in a few minutes.
  if (!_playInRecheck && liveRefreshTimer && S.teams.some(t => t.playIn && !t.playInResolved)) {
    _playInRecheck = setTimeout(() => { _playInRecheck = null; if (liveRefreshTimer) autoResolvePlayIns(); }, PLAYIN_RECHECK_MS);
  }
}

function snakeOrder(pids, tot){
  const o = [];
  let r = 0;
  while(o.length < tot){
    const ids = r % 2 === 1 ? [...pids].reverse() : [...pids];
    for(const id of ids){ if(o.length < tot) o.push(id); }
    r++;
  }
  return o;
}

/* ── Bracket Logic ── */
/* True when the room's pick deadline is no longer the one this client watched expire. On expiry the
 * active drafter's client AND every admin-unlocked client call autoPickHighestSeed(); whichever
 * transaction commits first resets the deadline, and the others must stand down instead of taking
 * the NEXT player's turn. expectedSeconds is the local deadline's Timestamp.seconds; remoteDeadline
 * is the deadline as parsed from the room document ({seconds, nanoseconds} or null). */
function pickDeadlineMoved(expectedSeconds, remoteDeadline){
  if(expectedSeconds == null) return false; // no reference deadline: keep the old behaviour
  const rs = remoteDeadline && typeof remoteDeadline === 'object' ? remoteDeadline.seconds : null;
  return rs !== expectedSeconds;
}

function getTeamForSlot(region, gameIdx, slotIdx){
  const rTeams = S.teams.filter(t => t.region === region);
  if(gameIdx < 8){
    const seedNeeded = R1_SEEDS[gameIdx][slotIdx];
    return rTeams.find(t => t.seed === seedNeeded) || null;
  }
  const feeder = FEEDERS[gameIdx][slotIdx];
  const winnerId = S.bracket[region][feeder];
  return winnerId ? S.teams.find(t => t.id === winnerId) : null;
}

async function advanceTeam(region, gameIdx, teamId){
  if(!await requireAdmin()) return;
  const b = S.bracket[region];
  const oldWinner = b[gameIdx];
  if(oldWinner === teamId) return; // no-op, skip Firestore write
  b[gameIdx] = teamId;
  if(oldWinner) clearDownstream(region, gameIdx);
  cascadeFF();
  syncGames();
  saveState();
  render();
}

function clearDownstream(region, changedGame){
  for(let gi = changedGame+1; gi < 15; gi++){
    if(!FEEDERS[gi]) continue;
    const t0 = getTeamForSlot(region, gi, 0);
    const t1 = getTeamForSlot(region, gi, 1);
    const w = S.bracket[region][gi];
    if(w && (!t0 || t0.id !== w) && (!t1 || t1.id !== w)){
      S.bracket[region][gi] = null;
    }
  }
}

async function advanceFF(ffIdx, teamId){
  if(!await requireAdmin()) return;
  if(S.bracket.ff[ffIdx] === teamId) return;
  S.bracket.ff[ffIdx] = teamId;
  if(ffIdx < 2){
    const cw = S.bracket.ff[2];
    if(cw && cw !== S.bracket.ff[0] && cw !== S.bracket.ff[1]) S.bracket.ff[2] = null;
  }
  syncGames();
  saveState();
  render();
}

/* ── Bracket Clear (right-click / long-press) ── */
let _longPressTimer = null;
let _longPressTriggered = false;

function startLongPress(fn){
  _longPressTriggered = false;
  _longPressTimer = setTimeout(() => { _longPressTriggered = true; fn(); }, 500);
}
function endLongPress(event){
  clearTimeout(_longPressTimer);
  if(_longPressTriggered){ event.preventDefault(); _longPressTriggered = false; }
}
function cancelLongPress(){
  clearTimeout(_longPressTimer);
  _longPressTriggered = false;
}

async function clearBracketGame(region, gameIdx, event){
  if(event) event.preventDefault();
  if(!await requireAdmin()) return;
  const b = S.bracket[region];
  if(!b[gameIdx]) return;
  b[gameIdx] = null;
  clearDownstream(region, gameIdx);
  cascadeFF();
  syncGames();
  saveState();
  render();
}

async function clearFFGame(ffIdx, event){
  if(event) event.preventDefault();
  if(!await requireAdmin()) return;
  if(S.bracket.ff[ffIdx] == null && (ffIdx >= 2 || S.bracket.ff[2] == null)) return;
  S.bracket.ff[ffIdx] = null;
  if(ffIdx < 2){ S.bracket.ff[2] = null; }
  syncGames();
  saveState();
  render();
}

function cascadeFF(){
  const ffPairs = [[0,1],[2,3]];
  for(let fi = 0; fi < 2; fi++){
    const rw0 = S.bracket[REGIONS[ffPairs[fi][0]]][14];
    const rw1 = S.bracket[REGIONS[ffPairs[fi][1]]][14];
    const ffWinner = S.bracket.ff[fi];
    if(ffWinner && ffWinner !== rw0 && ffWinner !== rw1){
      S.bracket.ff[fi] = null;
      S.bracket.ff[2] = null; // semifinal undecided again, so the title game is too
    }
  }
  if(S.bracket.ff[2]){
    if(S.bracket.ff[2] !== S.bracket.ff[0] && S.bracket.ff[2] !== S.bracket.ff[1]){
      S.bracket.ff[2] = null;
    }
  }
}

/* ── Game Sync & Scoring ── */
function syncGames(){
  const games = [];
  for(const region of REGIONS){
    for(let gi = 0; gi < 15; gi++){
      const wid = S.bracket[region][gi];
      if(!wid) continue;
      const t0 = getTeamForSlot(region, gi, 0);
      const t1 = getTeamForSlot(region, gi, 1);
      if(!t0 || !t1) continue;
      const round = gi < 8 ? 1 : gi < 12 ? 2 : gi < 14 ? 3 : 4;
      games.push({id:`${region}_${gi}`, round, t1:t0.id, t2:t1.id, wid});
    }
  }
  const ffPairs = [[0,1],[2,3]];
  for(let fi = 0; fi < 2; fi++){
    const wid = S.bracket.ff[fi];
    if(!wid) continue;
    const t0id = S.bracket[REGIONS[ffPairs[fi][0]]][14];
    const t1id = S.bracket[REGIONS[ffPairs[fi][1]]][14];
    if(t0id && t1id) games.push({id:`ff_${fi}`, round:5, t1:t0id, t2:t1id, wid});
  }
  if(S.bracket.ff[2]){
    const t0 = S.bracket.ff[0], t1 = S.bracket.ff[1];
    if(t0 && t1) games.push({id:'champ', round:6, t1:t0, t2:t1, wid:S.bracket.ff[2]});
  }
  S.games = games;
}

/* ── Invite codes ──
 * A room created since 2026-11 has S.joinKey: new players need it to join, so guessing a room name is not
 * enough. Invite links carry it (?room=CODE&key=KEY) and each device remembers the key per room. Players
 * already in the room can rejoin with their PIN alone. Rooms without a key stay open to anyone with the code. */
const JOIN_KEY_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I/L, so a code read aloud is typed right
function newJoinKey(){
  const a = new Uint32Array(6);
  crypto.getRandomValues(a);
  return Array.from(a, n => JOIN_KEY_CHARS[n % JOIN_KEY_CHARS.length]).join('');
}
function sanitizeJoinKey(raw){ const k = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g,''); return /^[A-Z0-9]{4,12}$/.test(k) ? k : ''; }
function rememberJoinKey(code, key){ key = sanitizeJoinKey(key); if(code && key) try { localStorage.setItem('mm4_key_' + code, key); } catch(e){} }
function knownJoinKey(code){ try { return localStorage.getItem('mm4_key_' + code) || ''; } catch(e){ return ''; } }
function inviteUrl(code, key){ return SITE_URL + '?room=' + encodeURIComponent(code) + (key ? '&key=' + encodeURIComponent(key) : ''); }

/* ── Shared-state hardening ──
 * Record ids are interpolated into inline onclick handlers (pickTeam('<id>') etc.). Every client can
 * write the whole room state, so a hostile participant could plant an id that breaks out of that
 * string and runs script in everyone else's browser. Legitimate ids are always generateId() UUIDs,
 * so anything outside [A-Za-z0-9_-] is dropped at the data boundary (snapshot apply + local load). */
const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
function isSafeId(id){ return typeof id === 'string' && SAFE_ID_RE.test(id); }
function sanitizeSharedState(s){
  if(!s || typeof s !== 'object') return s;
  if(Array.isArray(s.players)) s.players = s.players.filter(p => p && isSafeId(p.id));
  if(Array.isArray(s.teams)) s.teams = s.teams.filter(t => t && isSafeId(t.id));
  for(const t of (s.teams || [])) if(t.seed != null && typeof t.seed !== 'number'){ const n = Number(t.seed); t.seed = Number.isFinite(n) ? n : 0; }
  for(const p of (s.players || [])) p.teamIds = (Array.isArray(p.teamIds) ? p.teamIds : []).filter(isSafeId);
  if(s.ds && Array.isArray(s.ds.order)) s.ds.order = s.ds.order.filter(isSafeId);
  if(s.joinKey != null){ const k = sanitizeJoinKey(s.joinKey); if(k) s.joinKey = k; else delete s.joinKey; }
  if(s.bracket && typeof s.bracket === 'object'){
    for(const k of Object.keys(s.bracket)){
      if(Array.isArray(s.bracket[k])) s.bracket[k] = s.bracket[k].map(id => (id == null || isSafeId(id)) ? id : null);
    }
  }
  return s;
}

// Points a game earns whoever owns its winner: the round value, plus the seed gap when an underdog wins.
function gamePoints(g){
  let pts = S.rp[g.round] || 0;
  if(S.ub){
    const w = S.teams.find(t => t.id === g.wid);
    const lid = g.t1 === g.wid ? g.t2 : g.t1;
    const l = S.teams.find(t => t.id === lid);
    if(w && l && w.seed > l.seed) pts += (w.seed - l.seed);
  }
  return pts;
}

function teamWins(tid){ return (S.games || []).filter(g => g.wid === tid).length; }
function teamPoints(tid){ return (S.games || []).filter(g => g.wid === tid).reduce((n, g) => n + gamePoints(g), 0); }
function teamEliminated(tid){ return (S.games || []).some(g => (g.t1 === tid || g.t2 === tid) && g.wid && g.wid !== tid); }

function scores(){
  return S.players.map(p => {
    let tot = 0;
    const rp = {1:0, 2:0, 3:0, 4:0, 5:0, 6:0};
    for(const g of (S.games || [])){
      if(!g.wid || !p.teamIds.includes(g.wid)) continue;
      const pts = gamePoints(g);
      rp[g.round] += pts;
      tot += pts;
    }
    return {pid:p.id, name:p.name, tot, rp};
  }).sort((a,b) => b.tot - a.tot);
}

// Standard competition ranking over scores(): players level on points share a rank (and a medal),
// and the next rank skips (1, 2, 2, 4).
function withRanks(sc){ return sc.map(s => ({...s, rank: 1 + sc.filter(o => o.tot > s.tot).length})); }

