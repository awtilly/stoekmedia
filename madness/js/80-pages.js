/* ── Bottom Nav ── */
function bottomNavHTML(_, canT) {
  const tabs = [
    { id: 'draft', label: S.ds && S.ds.complete ? 'My Teams' : 'Draft', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg>' },
    { id: 'bracket', label: 'Bracket', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h6v5H3M3 14h6v5H3M9 7.5h3v9H9M12 12h4M16 12h5"/></svg>' },
    { id: 'leaderboard', label: 'Standings', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V11M10 20V5M16 20v-6M2 20h20"/></svg>' },
    { id: 'live', label: 'Scores', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="1"/><path d="M12 5v14M3 12h18"/></svg>' }
  ];
  const turnDot = isMyDraftTurn() && S.phase !== 'draft';
  return `<nav class="bottom-nav">${tabs.map(t =>
    `<button class="bottom-nav-btn ${S.phase===t.id?'active':''}" ${t.disabled?'disabled':''} onclick="navigate('${t.id}')">${t.id==='draft'&&turnDot?'<span class="turn-dot"></span>':''}${t.icon}<span>${t.label}</span></button>`
  ).join('')}</nav>`;
}

/* ── Draft turn ── */
// True only on the device of the player whose pick it is (an unlocked commissioner can pick for anyone,
// but the gold "your pick" treatment is for the drafter alone).
function isMyDraftTurn(){
  const ds = S.ds, me = getMyPlayerId();
  return !!(ds && ds.started && !ds.complete && me && ds.order[ds.cp] === me);
}
function fmtClock(seconds){ return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'); }
// Medals only once points are on the board; before the first result everyone is tied for first.
function medalHTML(rank, tot){ return rank <= 3 && tot > 0 ? `<span class="medal m${rank}">${rank}</span>` : `<span class="rank-num">${rank}</span>`; }
const ROUND_SHORT = {1:'R64', 2:'R32', 3:'S16', 4:'E8', 5:'F4', 6:'CH'};

/* ── Go Home (back to lobby) ── */
function goHome() {
  stopLiveRefresh();
  // The 250 ms draft tick and the autopick retry belong to the room being left. render() is what normally stops
  // the tick, and the lobby never calls render(), so both kept running (as no-ops against the default state)
  // for as long as the lobby stayed open.
  stopDraftClock();
  if(_autoPickRetry){ clearTimeout(_autoPickRetry); _autoPickRetry = null; }
  flushFirestoreWrite(); // last edit in this room goes to this room, before roomId is cleared
  if(unsubRoom) { unsubRoom(); unsubRoom = null; }
  if(typeof forgetUnansweredRoom === 'function') forgetUnansweredRoom(); // (60-rooms.js; unit tests load goHome alone) a mistyped code that never answered does not stay under "Your Tournaments"
  roomId = null;
  loadState(); // drop the room's state from memory so nothing from it can reach the offline cache
  const url = new URL(window.location);
  url.searchParams.delete("room");
  window.history.replaceState({}, "", url);
  renderLobby();
}

/* A region's bracket is wider than a phone, so the later rounds are reached by scrolling it sideways. Every redraw
 * (a tap on a winner, a score check, a change from another phone) builds the bracket again, which put it back at
 * the first round. The position is read before the redraw and put back after it when the same region is drawn. */
function bracketScrollKeep(wrap){
  if(!wrap || !wrap.scrollLeft || typeof wrap.getAttribute !== 'function') return null;
  return { region: wrap.getAttribute('data-region'), left: wrap.scrollLeft };
}
function bracketScrollRestore(wrap, keep){
  if(!wrap || !keep || !keep.region || typeof wrap.getAttribute !== 'function') return;
  if(wrap.getAttribute('data-region') === keep.region) wrap.scrollLeft = keep.left;
}

/* The team form in Settings (name, seed, region, the bulk list). Every redraw draws it empty again, and a redraw
 * comes with any change from another phone (somebody joins the pool), so a half-filled form or a pasted list was
 * gone, and the seed and region went back to the first choice. What the boxes hold is read before the redraw and
 * put back into the boxes the redraw left untouched. Add and Import empty the box they used themselves.
 * The same goes for the name box of Add Player ('pn'): a name typed there and left for a moment (to ask the
 * person for their PIN) was gone when somebody else joined meanwhile. */
const TEAM_FORM_IDS = ['tn', 'ts', 'tr', 'bt', 'pn'];
function teamFormKeep(byId){
  const kept = [];
  for(const id of TEAM_FORM_IDS){
    const el = byId(id);
    if(el && typeof el.value === 'string' && el.value !== '') kept.push({ id, value: el.value });
  }
  return kept;
}
function teamFormRestore(kept, byId){
  for(const k of kept){
    const el = byId(k.id);
    if(!el || el.value === k.value) continue;
    if(el.tagName === 'SELECT'){
      if(el.selectedIndex > 0) continue; // drawn with a choice of its own
      const drawn = el.value;
      el.value = k.value;
      if(el.value !== k.value) el.value = drawn; // a choice the new list does not have
    } else if(el.value === ''){
      el.value = k.value;
    }
  }
}

/* ── Main Render ── */
function render(){
  // render() draws the pages of a pool, and with no room open that pool is the offline one. About sixty callers end
  // here, some of them after waiting for the network: an answer that arrives once the person is back in the lobby
  // must not replace the lobby with the offline pool's pages. startLocal() takes the lobby down before it draws.
  if(!roomId && document.querySelector('.lobby #room-name')) return; // the page test of lobbyOnScreen() in 30-state.js
  try {
  // Remote snapshots re-render mid-typing; remember the focused input and scroll so they survive.
  const _active = document.activeElement;
  const _keep = _active && _active.id && (_active.tagName === 'INPUT' || _active.tagName === 'TEXTAREA')
    ? { id: _active.id, value: _active.value, typed: _active.value !== _active.defaultValue, start: _active.selectionStart, end: _active.selectionEnd } : null;
  const _scrollEl = document.querySelector('.content-scroll');
  const _scrollTop = _scrollEl ? _scrollEl.scrollTop : 0;
  const _bracketKeep = bracketScrollKeep(document.querySelector('.bracket-wrap'));
  const _formKeep = teamFormKeep(id => document.getElementById(id));
  const _draftKeep = draftListKeep(draftListScroller(_scrollEl));
  if(roomId && !adminUnlocked){
    const myId = getMyPlayerId();
    if(!myId || !S.players.some(p => p.id === myId)){ renderJoinScreen(); return; }
  }
  // Redirect legacy phases to 'draft'
  let phaseChanged = false;
  if(S.phase === 'setup' || S.phase === 'teams'){ S.phase = 'draft'; phaseChanged = true; }
  if(phaseChanged) saveState();
  const canD = S.players.length >= 2 && S.teams.length >= S.players.length;
  const canT = S.ds.started || S.ds.complete;
  const app = document.getElementById("app");
  const turn = isMyDraftTurn();
  const _hMyId = getMyPlayerId();
  const _hMyP = _hMyId ? S.players.find(p => p.id === _hMyId) : null;
  const hasLive = liveNow();
  app.innerHTML = `
    <div class="header${turn ? ' turn' : ''}">
      <button class="settings-gear" onclick="goHome()" title="Back to Lobby"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg></button>
      <div class="header-sub">${roomId ? `<span class="room-badge" onclick="shareRoomLink()" title="Share room link">${roomId}</span>` : `<b>${escapeHtml(APP_NAME)}</b>`} \u00b7 ${_hMyP ? escapeHtml(_hMyP.name) : S.players.length + ' player' + (S.players.length!==1?'s':'')}${hasLive ? '<span class="live-tag">LIVE</span>' : ''}${!isOnline ? ' <span class="offline-badge">Offline</span>' : ''}</div>
      <button class="settings-gear" onclick="openSettings()" title="Settings"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 01-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"/></svg></button>
    </div>
    ${turn && S.phase !== 'draft' ? `<button class="turnbar" onclick="navigate('draft')"><b>Your pick<span class="js-turn-timer"></span></b><span>Go to draft \u2192</span></button>` : ''}
    <nav class="top-nav">
      <button class="${S.phase==='draft'?'active':''}" onclick="navigate('draft')">${S.ds && S.ds.complete ? 'My Teams' : 'Draft'}</button>
      <button class="${S.phase==='bracket'?'active':''}" onclick="navigate('bracket')">Bracket</button>
      <button class="${S.phase==='leaderboard'?'active':''}" onclick="navigate('leaderboard')">Standings</button>
      <button class="${S.phase==='live'?'active':''}" onclick="navigate('live')">Scores</button>
      <button class="${S.phase==='settings'?'active':''}" onclick="openSettings()">Settings</button>
    </nav>
    <div class="content-scroll">
      <div id="c"></div>
    </div>
    ${bottomNavHTML(canD, canT)}`;
  const c = document.getElementById("c");
  ({draft:renderDraft, bracket:renderBracket, leaderboard:renderLeaderboard, live:renderLive, settings:renderSettings})[S.phase]?.(c);
  // Start/stop the draft clock. It runs on EVERY tab, not just Draft: the commissioner's device is the
  // autopick fallback for an absent drafter and is usually on Live or Leaderboard while others pick.
  // updateDraftClock() only writes #draft-timer when that element exists.
  if(draftClockShouldRun(S.ds)){
    startDraftClock();
  } else if(_draftClockInterval){
    stopDraftClock();
  }
  // Show paused time in timer element
  if(S.phase === 'draft' && S.ds.timerPaused && S.ds.pausedRemaining != null){
    const el = document.getElementById('draft-timer');
    if(el){
      el.textContent = fmtClock(Math.ceil(S.ds.pausedRemaining / 1000));
      el.className = 'draft-timer paused';
    }
  }
  repositionInstallBanner();
  if(_keep){
    const el = document.getElementById(_keep.id);
    if(el){
      const _v = focusedBoxValue(_keep, el.value);
      if(_v !== null) el.value = _v;
      el.focus();
      try { if(_keep.start != null) el.setSelectionRange(_keep.start, _keep.end); } catch(e){}
    }
  }
  const _scrollAfter = document.querySelector('.content-scroll');
  if(_scrollAfter && _scrollTop) _scrollAfter.scrollTop = _scrollTop;
  if(_bracketKeep) bracketScrollRestore(document.querySelector('.bracket-wrap'), _bracketKeep);
  if(_formKeep.length) teamFormRestore(_formKeep, id => document.getElementById(id));
  if(_draftKeep) draftListRestore(draftListScroller(document.querySelector('.content-scroll')), _draftKeep);
  if(roomId && getMyPlayerId()) showNotificationPrompt();
  } catch(e) {
    console.error('Render error:', e);
    const app = document.getElementById("app");
    if(app) app.innerHTML = `<div style="padding:40px;text-align:center"><h2 style="color:var(--red,#c00)">Something went wrong</h2><p style="margin:12px 0;color:#666">${escapeHtml(e.message || 'An unexpected error occurred.')}</p><button class="btn btn-primary" onclick="location.reload()">Reload</button></div>`;
  }
}

/* The box with the cursor in it, over a redraw. A box drawn empty gets back what it held (as before). A box drawn
 * WITH a value (points per round, the year) was put back to the stored value while somebody was typing in it,
 * whenever a change from another phone redrew the page. `typed` says the box holds an edit that has not been
 * handed in yet: then what was typed wins. Returns the value to put into the redrawn box, or null to leave it. */
function focusedBoxValue(keep, drawnValue){
  if(!keep) return null;
  if(keep.typed) return drawnValue === keep.value ? null : keep.value;
  return drawnValue === '' && keep.value ? keep.value : null;
}
/* An edit is handed in with the box's change event (Enter, or leaving the box). From then on the page decides
 * what the box shows: the saved value, or the room's value again after a refused or unusable entry. */
function boxEditHandedIn(e){
  const el = e && e.target;
  if(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && typeof el.value === 'string') el.defaultValue = el.value;
}
if(typeof document !== 'undefined' && document.addEventListener) document.addEventListener('change', boxEditHandedIn, true);

async function openSettings(){
  if(!adminUnlocked){
    const ok = await requireAdmin();
    if(!ok) return;
  }
  navigate('settings');
}

function navigate(p){
  if (S.phase === 'live' && p !== 'live') { stopLiveRefresh(); releaseWakeLock(); }
  S.phase = p;
  saveState();
  if (p === 'live') startLiveRefresh(); // startLiveRefresh() requests the wake lock itself
  render();
  // Page transition + scroll to top
  requestAnimationFrame(() => {
    const c = document.getElementById('c');
    if (c) { c.classList.remove('page-enter'); void c.offsetWidth; c.classList.add('page-enter'); }
    const scroll = document.querySelector('.content-scroll');
    if (scroll) scroll.scrollTop = 0;
  });
}

async function _shareRoomLink() {
  const shareUrl = inviteUrl(roomId, S.joinKey);
  const text = 'Join my ' + APP_NAME + ' pool' + (S.year ? ' for the ' + S.year + ' tournament' : '') + '. Room ' + roomId
    + (S.joinKey ? ', invite code ' + S.joinKey : '') + '.\nOn iPhone, get the app: ' + APP_STORE_URL;
  const shareData = { title: APP_NAME, text, url: shareUrl };
  if (await nativeShare(shareData)) return;
  if (navigator.share && navigator.canShare && navigator.canShare(shareData)) {
    try {
      await navigator.share(shareData);
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(shareUrl);
    showToast('Invite link copied!');
  } catch {
    showToast('Link: ' + shareUrl);
  }
}

// Commissioner: issue a fresh invite code (or the first one, for a room created before codes existed).
// Links already sent stop working for new players; everyone already in the room is unaffected.
async function newInviteCode() {
  if (!await requireAdmin()) return;
  if (S.joinKey && !await appConfirm('Links you already sent will stop working for new players. Players already in the pool are not affected.', { title: 'New invite code?', confirmLabel: 'Make new code' })) return;
  S.joinKey = newJoinKey();
  rememberJoinKey(roomId, S.joinKey);
  saveState();
  render();
  showToast('New invite code: ' + S.joinKey);
}

function inviteCardHTML() {
  if (!roomId) return '';
  const key = S.joinKey;
  return `<div class="card" style="margin-bottom:14px"><span class="label">Invite Players</span>
    <p style="font-size:13px;color:var(--g500);margin-bottom:10px">${key
      ? `Anyone with the link can join. People who type the room code also need the invite code <span class="invite-code">${escapeHtml(key)}</span>`
      : 'Anyone who knows the room code can join this pool.'}</p>
    <div class="row" style="gap:8px;flex-wrap:wrap">
      <button class="btn btn-primary" onclick="shareRoomLink()">Share invite link</button>
      ${adminUnlocked ? `<button class="btn btn-secondary" onclick="newInviteCode()">${key ? 'New invite code' : 'Require invite code'}</button>` : ''}
    </div></div>`;
}

async function _shareLeaderboard() {
  const sc = withRanks(scores());
  const medals = ['\u{1F947}', '\u{1F948}', '\u{1F949}'];
  let text = APP_NAME + ' ' + S.year + ' - Leaderboard\n\n';
  sc.forEach(s => {
    // The places of the Standings page: tied players share one (the medals went by position in the list, so of two
    // players level on points one was sent out as gold and the other as silver), and no medal before the first point.
    const prefix = s.rank <= 3 && s.tot > 0 ? medals[s.rank - 1] : s.rank + '.';
    text += prefix + ' ' + s.name + ' - ' + s.tot + ' pts\n';
  });
  const shareData = { title: 'Madness Draft Leaderboard', text: text };
  if (await nativeShare(shareData)) return;
  if (navigator.share && navigator.canShare && navigator.canShare(shareData)) {
    try {
      await navigator.share(shareData);
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    showToast('Leaderboard copied!');
  } catch {
    showToast(text);
  }
}

const RESET_WRITE_TIMEOUT_MS = 5000;

async function resetAll(){
  if(!await requireAdmin()) return;
  if(!await appConfirm("Start a new tournament? This will delete all data.", { title: 'New Tournament', danger: true, confirmLabel: 'Start Fresh' })) return;
  // The wait for the server below leaves the page usable for seconds: after a tap on Home "the pool on screen" is
  // the offline pool, whose only copy is the saved one. What is removed at the end belongs to the pool asked here.
  const savedKey = stateKey(), room = roomId;
  if(roomId){
    if(unsubRoom) unsubRoom();
    const freshState = JSON.parse(JSON.stringify(S));
    // Reset to defaults but keep year
    Object.assign(freshState, {
      phase: 'draft', players: [], teams: [],
      ds: {order:[], cp:0, started:false, complete:false, epoch: ((S.ds && S.ds.epoch) || 0) + 1},
      rp: {1:1, 2:2, 3:4, 4:8, 5:16, 6:32}, ub: true,
      bracket: {South:Array(15).fill(null), East:Array(15).fill(null), Midwest:Array(15).fill(null), West:Array(15).fill(null), ff:Array(3).fill(null)},
      bracketRegion:'South', fr:'All', fs:'All', liveScoresDate:'', liveScoresFilter:'all'
    });
    // A room kept from last March is being reused for the next tournament: move the year on, so the invite text,
    // the join screen and the import button name the tournament people are joining for. A year set ahead stays.
    freshState.year = Math.max(Number(S.year) || 0, tournamentYear());
    const shared = {};
    for(const k in freshState){ if(!VIEW_LOCAL.includes(k)) shared[k] = freshState[k]; }
    // Wait for the reset to reach Firestore before reloading: an unawaited write followed by an
    // immediate reload can be lost, leaving every other device in the old tournament. Bounded so a
    // dead network still reloads (the SDK queues the write and flushes it on reconnect).
    const write = db.collection("rooms").doc(roomId).update({
      state: JSON.stringify(shared),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }).catch(() => {});
    let timer;
    await Promise.race([write, new Promise(r => { timer = setTimeout(r, RESET_WRITE_TIMEOUT_MS); })]);
    clearTimeout(timer);
  }
  // Storage refused altogether (a browser set to block all site data): there is no saved copy to remove, and the
  // reload has to happen all the same. Without it this phone emptied the room for everybody and stayed on the old
  // tournament itself, no longer listening to the room.
  try { localStorage.removeItem(savedKey); if(room) localStorage.removeItem('mm4_me_' + room); } catch(e){}
  location.reload();
}


async function addPlayer(){
  if(!await requireAdmin()) return;
  const el = document.getElementById("pn");
  const n = tidyName(el.value);
  if(!n) return;
  if(S.players.some(p => p.name.toLowerCase() === n.toLowerCase())){
    showToast('That name is already taken');
    return;
  }
  const pin = await appPrompt('Set a 4-digit PIN for ' + n + ':', { title: 'Player PIN', placeholder: '4-digit PIN' });
  if(pin == null) return; // Cancel, Escape or a tap outside the box is not a wrong PIN: nothing to say
  if(!pin || !/^\d{4}$/.test(pin.trim())){ showToast('PIN must be 4 digits'); return; }
  // The draft may have been started on another phone meanwhile. Its order was fixed at the start: a player added
  // now has no turn and no teams, and cannot be removed again without a reset (selfRegister and removePlayer refuse too).
  if(S.ds && S.ds.started){ showToast('The draft has started. Reset the draft before adding a player.'); return; }
  // The PIN box above can stay open for a while, and the person being added may have joined by themselves meanwhile.
  if(S.players.some(p => p.name.toLowerCase() === n.toLowerCase())){ showToast(n + ' has just joined. No second entry was added.'); return; }
  const pinHash = await hashPin(pin.trim());
  S.players.push({id: generateId(), name: n, teamIds: [], pinHash});
  saveState();
  { const box = document.getElementById("pn"); if(box) box.value = ''; } // added: the name is used up (the redraw keeps what the box holds)
  render();
  setTimeout(() => document.getElementById("pn")?.focus(), 0);
}

// Players taken off on THIS phone. Until that save has reached the room, the room's copy still lists them.
let _removedHere = {};

async function removePlayer(id){
  if(!await requireAdmin()) return;
  // ds.order was fixed when the draft started; dropping a player leaves their id in it (a turn nobody can take).
  if(S.ds && S.ds.started){ showToast('The draft has started. Reset the draft before removing a player.'); return; }
  _removedHere[id] = true; // see _startWouldMissLocal
  S.players = S.players.filter(p => p.id !== id);
  saveState();
  render();
}

async function movePlayer(i, d){
  // The row index comes from the button that was tapped. requireAdmin() can be a PIN prompt, and a snapshot
  // that lands meanwhile may reorder or remove players: find the tapped player again afterwards.
  const tapped = S.players[i] && S.players[i].id;
  if(!await requireAdmin()) return;
  i = S.players.findIndex(p => p.id === tapped);
  if(i < 0) return;
  const s = i + d;
  if(s < 0 || s >= S.players.length) return;
  [S.players[i], S.players[s]] = [S.players[s], S.players[i]];
  saveState();
  render();
}

/* The lobby's remove button sits right beside the two "move" arrows and took the player out at one tap: the seat,
 * the PIN that player had set and the place in the draft order were gone, and to come back they had to join again.
 * The button asks first and names the player. The dialog can sit open while things change, so the removal only goes
 * ahead if this pool still has that player; removePlayer() does the rest (its own checks included) and is not changed. */
async function removePlayerAsked(id){
  if(!await requireAdmin()) return;
  const p = (S.players || []).find(q => q && q.id === id);
  if(!p) return;
  if(S.ds && S.ds.started) return removePlayer(id); // refused there, with its own message
  const room = roomId;
  if(!await appConfirm('Remove ' + p.name + ' from this pool? Their place in the draft order and their PIN are deleted. To come back they have to join again.', { title: 'Remove Player', danger: true, confirmLabel: 'Remove' })) return;
  if(roomId !== room){ showToast('Nobody was removed: you left that pool.'); return; }
  if(!(S.players || []).some(q => q && q.id === id)) return; // gone meanwhile (removed on another phone)
  return removePlayer(id);
}

async function addTeam(){
  if(!await requireAdmin()) return;
  const n = document.getElementById("tn").value.trim();
  if(!n) return;
  const held = teamInSlot(document.getElementById("ts").value, document.getElementById("tr").value); // one team per seed and region
  if(held){ showToast(held.region + ' already has a ' + held.seed + ' seed (' + teamDisplayName(held) + '). Choose another seed or region.', 5000); return; }
  S.teams.push({id: generateId(), name: n, seed: Number(document.getElementById("ts").value), region: document.getElementById("tr").value});
  document.getElementById("tn").value = ''; // added: the name is used up (it stayed in the box after Enter, and a second Enter added the team again)
  saveState();
  render();
  if(teamsBeyondDraftNote()) showToast(teamsBeyondDraftNote(), 7000);
  setTimeout(() => document.getElementById("tn")?.focus(), 0);
}

/* A line of the bulk list that added no team stays in the box, so it can be corrected. Before, every line was thrown
 * away with the list, and a line the pattern did not match at all (no commas, e.g. pasted from a spreadsheet) was
 * not even counted: the box emptied, no team appeared and nothing was said. A tab separates as a comma does. */
async function parseBulkImport(){
  if(!await requireAdmin()) return;
  const _bulk = document.getElementById("bt");
  const lines = _bulk.value.split("\n").filter(l => l.trim());
  const left = []; // lines that added no team
  let added = 0;
  for(const l of lines){
    const m = l.match(/^(.+?)\s*[,\t]\s*(\d{1,2})\s*[,\t]\s*(\w[\w\s]*?)\s*$/);
    const seed = m ? Number(m[2]) : 0;
    const reg = m ? REGIONS.find(r => r.toLowerCase() === m[3].trim().toLowerCase()) : null;
    if(!m || seed < 1 || seed > 16 || !reg){ left.push(l.trim()); continue; }
    const name = m[1].trim();
    if(S.teams.some(t => t.name === name && t.seed === seed && t.region === reg)) continue; // already in the list: nothing to correct
    if(teamInSlot(seed, reg)){ left.push(l.trim()); continue; } // the seed is taken in that region (also by an earlier line of this list)
    S.teams.push({id: generateId(), name, seed, region: reg});
    added++;
  }
  const beyond = added ? teamsBeyondDraftNote() : ''; // see there: a draft is on or over, these teams have no pick
  if(beyond && !left.length) showToast(beyond, 7000);
  if(left.length) showToast(left.length + ' line(s) skipped and left in the box. Each needs: Team, Seed (1 to 16), Region (' + REGIONS.join(', ') + '), with a seed that region does not have yet.' + (beyond ? ' ' + beyond : ''), beyond ? 10000 : 7000);
  _bulk.value = left.join("\n"); // what was added is used up
  saveState();
  render();
}

/* ── NCAA.com bracket import ── */
// A bracket download is on its way. The button is disabled while it runs, but only on the element: any redraw
// (somebody joins) draws it enabled again, and a second tap started a second import that replaced the teams of the
// first with new ids a moment after every phone had been given them.
let _importInFlight = false;
async function importFromNCAA(){
  if(_importInFlight){ showToast('Still fetching the bracket from NCAA.com. One moment.'); return; }
  if(!await requireAdmin()) return;
  if(_importInFlight) return; // (the PIN question can be on screen while another import starts)
  const locked = teamEditBlockedReason();
  if(locked){ showToast(locked); return; }
  // Year sanity: if S.year is stale (last tournament's year), offer to bump. The same for a year set AHEAD (a slip
  // in the Year box): no bracket exists for it, and the answer to that reads as if waiting or the connection
  // were the matter ("Try after Selection Sunday").
  const thisYear = tournamentYear();
  if(S.year < thisYear || S.year > thisYear){
    const why = S.year > thisYear ? `Your tournament year is ${S.year}, but this season's tournament is ${thisYear}.` : `Your tournament year is ${S.year}.`;
    const bump = await appConfirm(`${why} Update to ${thisYear} before importing?`, { title: 'Update Tournament Year', confirmLabel: 'Update' });
    if(bump){ S.year = thisYear; saveState(); }
  }
  if(S.teams.length > 0 && !await appConfirm('This will replace all current teams. Continue?', { title: 'Replace Teams', confirmLabel: 'Replace' })) return;

  const btn = document.getElementById('ncaa-import-btn');
  const origText = btn?.textContent;
  if(btn){ btn.textContent = 'Importing...'; btn.disabled = true; }
  showToast('Fetching the bracket from NCAA.com...');
  _importInFlight = true;
  const importRoom = roomId; // the pool this import was asked and confirmed for

  try {
    const bracketData = await ncaa.fetchBracket(S.year);
    if(!bracketData){
      // The request itself failed (offline, relay error, timeout). That is not "no bracket yet".
      showToast('Could not reach NCAA.com. Check your connection and try again.');
      if(btn){ btn.textContent = origText; btn.disabled = false; }
      return;
    }
    const teams = ncaa.tournamentTeams(bracketData);
    if(teams.length === 0){
      // The source answers "no bracket" both before Selection Sunday and when its own request to NCAA fails,
      // so do not tell the commissioner to wait for a day that may already be here.
      showToast('NCAA.com has no ' + Number(S.year) + ' bracket yet. If it was just announced, try again in a few minutes.');
      if(btn){ btn.textContent = origText; btn.disabled = false; }
      return;
    }

    // Sanity check: 4 regions × 16 slots = 64 bracket slots. With play-ins, total team
    // entries should be 64-68. Anything outside that means the bracket feed is partial/stale.
    const slotCount = new Set(teams.map(t => `${escapeHtml(t.seed)}_${escapeHtml(t.region)}`)).size;
    const regionCounts = teams.reduce((acc, t) => { acc[t.region] = (acc[t.region]||0)+1; return acc; }, {});
    const incomplete = slotCount < 64 || Object.values(regionCounts).some(n => n < 16) || REGIONS.some(r => !regionCounts[r]);
    if(incomplete){
      const detail = REGIONS.map(r => `${r}: ${regionCounts[r] || 0}/16`).join(', ');
      const proceed = await appConfirm(`NCAA.com returned an incomplete bracket (${slotCount}/64 slots).\n\n${detail}\n\nImport partial data anyway? (Manual fixup will be needed in Settings.)`, { title: 'Incomplete Bracket', danger: true, confirmLabel: 'Import Anyway' });
      if(!proceed){
        if(btn){ btn.textContent = origText; btn.disabled = false; }
        return;
      }
    }

    // The download has no dialog on screen, so the pool can be left meanwhile (Home, another pool opened). The
    // bracket was asked for, and the PIN checked, in the pool that was on screen then: it goes nowhere else.
    if(roomId !== importRoom) return;
    // The confirm dialogs above and the fetch can stay open for minutes; another admin phone may have started
    // the draft or made picks meanwhile (the room snapshot keeps S current). Check the lock again before replacing.
    const lockedNow = teamEditBlockedReason();
    if(lockedNow){
      showToast(lockedNow);
      if(btn){ btn.textContent = origText; btn.disabled = false; }
      return;
    }
    S.teams = teams.map(t => ({
      id: generateId(),
      name: t.name,
      seed: t.seed,
      region: t.region,
      logo: '',
      abbr: t.abbr || '',
      ncaaId: t.ncaaId || '',
      color: '',
      record: t.record || '',
      ...(t.playIn ? { playIn: true, playInResolved: false, playInTeams: t.playInTeams } : {})
    }));
    // The feed says which regions meet in each national semifinal; it changes every year.
    S.ffPairs = ncaa.finalFourPairs(bracketData) || FF_PAIRINGS[0];

    showToast(`Imported ${S.teams.length} teams from NCAA.com!`);
    saveState();
    render();
  } catch(e) {
    console.error('NCAA.com import failed:', e);
    showToast('Import failed. Check your connection and try again.');
    if(btn){ btn.textContent = origText; btn.disabled = false; }
  } finally { _importInFlight = false; }
}

/* Settles any "A / B" play-in slot whose First Four game is final (also runs on its own from the Live tab, every few minutes while a slot is open). */
async function checkPlayIns(){
  if(!await requireAdmin()) return;
  const unresolved = S.teams.filter(t => t.playIn && !t.playInResolved).length;
  if(!unresolved){ showToast('No play-in games left to settle.'); return; }
  showToast('Checking First Four results...');
  try {
    _lastAutoResolve = 0; // the hourly throttle must not swallow an explicit check
    if(await autoResolvePlayIns() === false){ showToast('Could not reach NCAA.com. Check your connection and try again.'); return; }
    const left = S.teams.filter(t => t.playIn && !t.playInResolved).length;
    showToast(left ? `${left} play-in game${left === 1 ? '' : 's'} not final yet.` : 'Play-in slots settled!');
  } catch(e) {
    showToast('Check failed.');
  }
}

/* ── Live Scores Page ── */
/* The words after "LIVE" on a score card, from the feed's period and clock ("2nd 02:38", "HALFTIME 0:00"). */
function liveStatusText(detail) {
  const s = String(detail == null ? '' : detail).trim();
  const zero = /^(.*\S)\s+0{1,2}:00$/.exec(s);
  if (zero) return /^half/i.test(zero[1]) ? 'Halftime' : zero[1];
  return s.replace(/(^|\s)0(\d:\d\d)$/, '$1$2');
}

function renderLive(c){
  const currentDate = S.liveScoresDate || scoreboardDay();
  // The list on hand was filled from another day (back on today after a look at an earlier day, or the scoreboard
  // day turned over) and the day now shown has not answered: those games are not drawn under this day's date.
  if(liveScores.length > 0 && _liveScoresDay !== null && _liveScoresDay !== currentDate) liveScores = [];
  const hasLive = liveScores.some(g => g.state === 'in');
  const displayDate = new Date(+currentDate.slice(0,4), +currentDate.slice(4,6) - 1, +currentDate.slice(6,8)).toLocaleDateString([], {weekday:'short', month:'short', day:'numeric'});

  let filtered = liveScores.slice(); // copy: the sort below must not reorder the shared liveScores array
  if(S.liveScoresFilter === 'live') filtered = liveScores.filter(g => g.state === 'in');
  else if(S.liveScoresFilter === 'final') filtered = liveScores.filter(g => g.state === 'post');
  else if(S.liveScoresFilter === 'upcoming') filtered = liveScores.filter(g => g.state === 'pre');

  // Sort: live first, then upcoming, then final
  filtered.sort((a,b) => {
    const order = {in:0, pre:1, post:2};
    return (order[a.state] ?? 1) - (order[b.state] ?? 1);
  });

  // Match live games to our drafted teams
  const teamsByNcaa = {};
  const teamsByAbbr = {};
  const teamsByName = {};
  for(const t of S.teams){
    if(t.ncaaId) teamsByNcaa[t.ncaaId] = t;
    if(t.abbr) teamsByAbbr[t.abbr] = t;
    teamsByName[t.name.toLowerCase()] = t;
  }
  function findOurTeam(scoreTeam){
    const direct = teamsByNcaa[scoreTeam.ncaaId] || teamsByAbbr[scoreTeam.abbr] || teamsByName[scoreTeam.name.toLowerCase()];
    if (direct) return direct;
    // Check unresolved play-in teams
    return S.teams.find(t => t.playIn && !t.playInResolved &&
      t.playInTeams.some(pt => (pt.ncaaId && pt.ncaaId === scoreTeam.ncaaId) || (pt.abbr && pt.abbr === scoreTeam.abbr))
    ) || null;
  }

  const counts = {
    all: liveScores.length,
    live: liveScores.filter(g=>g.state==='in').length,
    upcoming: liveScores.filter(g=>g.state==='pre').length,
    final: liveScores.filter(g=>g.state==='post').length
  };
  // No answer yet for the day on screen (a day arrow was just tapped, or the tab was just opened): the list is
  // empty because it is still on its way, which is not "No games found".
  const loading = liveScores.length === 0 && !liveLastError && (_liveScoresDay !== currentDate || _emptyDaysChecking.has(currentDate)); // an empty document still being confirmed through the relay is not an answer yet
  // "Updated <time>" is the time of the answer the list on screen came from. A day that never answered (an arrow
  // tapped during an outage) showed the time of ANOTHER day's last answer beside its "Scores unavailable" card.
  const updatedStr = loading ? 'Loading\u2026' : liveLastRefresh && (liveScores.length > 0 || _liveScoresDay === currentDate) ? 'Updated ' + new Date(liveLastRefresh).toLocaleTimeString() : '';

  // Shell is painted once per visit; later refreshes patch the dynamic bits in place
  // so the 30 s poll does not rebuild every card (and reload every logo).
  if(!c.querySelector('#live-grid')){
    _liveCardCache = new Map();
    c.innerHTML = `
    <div class="page-title">Scores<span class="date-nav"><button onclick="changeLiveDate(-1)" title="Previous day">\u2039</button><span id="live-date"></span><button onclick="changeLiveDate(1)" title="Next day">\u203a</button></span></div>
    <p class="live-meta">
      <span id="live-pulse" class="live-pulse" style="display:none"><span class="dot"></span>LIVE</span>
      <button class="text-btn" onclick="liveGoToday()">Today</button>
      <span id="live-updated"></span>
      <span id="live-error" class="live-error" style="display:none">Scores unavailable, retrying</span>
    </p>
    <div class="live-filter-bar">
      ${['all','live','upcoming','final'].map(k => `<button class="live-filter-btn" data-filter="${k}" onclick="S.liveScoresFilter='${k}';renderLiveInPlace()">${k[0].toUpperCase()+k.slice(1)} (<span id="live-cnt-${k}"></span>)</button>`).join('')}
    </div>
    <div id="live-outage" class="card live-error" style="display:none;text-align:center;padding:40px;color:var(--g400)"><p style="font-size:16px;font-weight:700;margin-bottom:4px">Scores unavailable</p><p style="font-size:13px">Could not reach the scoreboard. Check your connection; this page retries automatically.</p></div>
    <div id="live-empty" class="card" style="display:none;text-align:center;padding:40px;color:var(--g400)"><p style="font-size:16px;font-weight:700;margin-bottom:4px">No games found</p><p style="font-size:13px">Try a different date or check back later.</p></div>
    <div id="live-grid" class="scores-grid"></div>
    <p class="foot">Data from NCAA.com.</p>`;
  }

  c.querySelector('#live-date').textContent = displayDate;
  c.querySelector('#live-pulse').style.display = hasLive ? '' : 'none';
  syncHeaderLiveTag(liveNow());
  c.querySelector('#live-updated').textContent = updatedStr;
  for(const k of Object.keys(counts)){
    c.querySelector('#live-cnt-' + k).textContent = counts[k];
    c.querySelector(`.live-filter-btn[data-filter="${k}"]`).classList.toggle('active', S.liveScoresFilter === k);
  }
  // Outage (live-fetch-error): badge in the header whenever the last poll failed; the outage card replaces
  // 'No games found' only when there is nothing on screen at all (an empty filter is about the filter).
  c.querySelector('#live-error').style.display = liveLastError ? '' : 'none';
  const outage = filtered.length === 0 && liveLastError && liveScores.length === 0;
  c.querySelector('#live-outage').style.display = outage ? '' : 'none';
  c.querySelector('#live-empty').style.display = filtered.length === 0 && !outage && !loading ? '' : 'none';

  const cardHtml = game => {
        const awayOur = findOurTeam(game.away);
        const homeOur = findOurTeam(game.home);
        const awayOwner = awayOur ? ownerOf(awayOur.id) : null;
        const homeOwner = homeOur ? ownerOf(homeOur.id) : null;
        const myId = getMyPlayerId();
        const ownerTag = pl => pl ? `<span class="own${pl.id === myId ? ' me' : ''}">${playerDot(pl.id)}${escapeHtml(pl.name)}</span>` : '';
        const isLive = game.state === 'in';
        const isFinal = game.state === 'post';
        // The feed marks a game that went to overtime ("FINAL (OT)", "FINAL (2OT)"); the card said "Final" for every
        // finished game. Only the digits and "OT" are taken from the feed's text.
        const overtimeMark = isFinal ? ((/\((\d*OT)\)/i.exec(game.shortDetail || '') || [])[1] || '').toUpperCase() : '';
        const isPre = game.state === 'pre';
        // The feed sends a clock with every live game, also when it stands at zero ("HALFTIME 0:00", "2nd 00:00")
        // and with a leading zero ("2nd 02:38"). A clock at zero is left out, the leading zero dropped.
        const liveText = isLive ? liveStatusText(game.shortDetail) : '';

        const awayWon = isFinal && game.away.winner;
        const homeWon = isFinal && game.home.winner;

        const gameTime = isPre && game.date ? new Date(game.date) : null; // only a game that has not started shows its time
        const timeStr = gameTime && !isNaN(gameTime) ? liveTimeText(gameTime) : (game.startTime || 'TBD');

        return `<div class="score-card ${isLive?'live':''} ${isFinal?'final':''}" data-gid="${escapeHtml(game.id)}">
          <div class="score-teams">
            <div class="score-team-row ${awayWon?'winner':''} ${isFinal&&!awayWon?'loser':''}">
              <span class="team-seed">${game.away.seed && game.away.seed <= 16 ? game.away.seed : ''}</span>
              <span class="team-name">${escapeHtml(game.away.name)}</span>${ownerTag(awayOwner)}
              <span class="team-record">${escapeHtml(game.away.record || '')}</span>
              <span class="team-score">${escapeHtml(String(game.away.score || (isPre ? '' : '0')))}</span>
            </div>
            <div class="score-team-row ${homeWon?'winner':''} ${isFinal&&!homeWon?'loser':''}">
              <span class="team-seed">${game.home.seed && game.home.seed <= 16 ? game.home.seed : ''}</span>
              <span class="team-name">${escapeHtml(game.home.name)}</span>${ownerTag(homeOwner)}
              <span class="team-record">${escapeHtml(game.home.record || '')}</span>
              <span class="team-score">${escapeHtml(String(game.home.score || (isPre ? '' : '0')))}</span>
            </div>
          </div>
          <div class="score-meta">
            <div class="score-status">${isLive ? 'LIVE \u00b7 ' + escapeHtml(liveText) : isFinal ? 'Final' + (overtimeMark ? ' (' + overtimeMark + ')' : '') : escapeHtml(timeStr)}</div>
            ${game.note ? `<div class="score-note">${escapeHtml(plainRoundNote(game.note))}</div>` : ''}
            ${game.broadcast ? `<div class="score-broadcast">${escapeHtml(game.broadcast)}</div>` : ''}
            ${game.venue ? `<div class="score-broadcast">${escapeHtml(game.venue)}</div>` : ''}
          </div>
        </div>`;
  };
  patchLiveGrid(c.querySelector('#live-grid'), filtered, cardHtml);
}

/* The tip-off time on the card of a game that has not started. toLocaleTimeString with options builds a new
 * formatter on every call, and it was called for every card on every repaint, live and finished games included,
 * which show no time: on a regular-season Saturday (100 games) that was nine tenths of the repaint's work, every
 * 30 s and on every tap on a filter. One formatter is kept; it is built again when the phone's clock offset
 * changes (travel), so the text stays what toLocaleTimeString gave. */
let _liveTimeFmt = null, _liveTimeFmtOffset = null;
function liveTimeText(d){
  try {
    const off = new Date().getTimezoneOffset();
    if(!_liveTimeFmt || _liveTimeFmtOffset !== off){ _liveTimeFmt = new Intl.DateTimeFormat([], {hour:'numeric', minute:'2-digit'}); _liveTimeFmtOffset = off; }
    return _liveTimeFmt.format(d);
  } catch(e){ return d.toLocaleTimeString([], {hour:'numeric', minute:'2-digit'}); }
}

let _liveCardCache = new Map(); // game.id -> card HTML as last painted

/* Reuse a card's DOM node when its HTML is unchanged; rebuild only changed cards; keep order. */
function patchLiveGrid(grid, games, cardHtml){
  const existing = new Map();
  for(const el of grid.children) existing.set(el.dataset.gid, el);
  const tpl = document.createElement('template');
  const nodes = games.map(game => {
    const html = cardHtml(game);
    const el = existing.get(game.id);
    if(el && _liveCardCache.get(game.id) === html) return el;
    tpl.innerHTML = html;
    _liveCardCache.set(game.id, html);
    return tpl.content.firstElementChild;
  });
  // The list is sorted live games first, then the ones to come, then the finished ones: a game that tips off or
  // ends changes its place, and every card between its old place and its new one moves by one card. For somebody
  // reading further down, the card under their eyes jumped a card up or down at a 30 s refresh. The first cards on
  // screen are noted with where they stand, and afterwards the list is moved so that the first of them still in
  // it stands where it stood. Not at the very top of the list: there a game that goes live is meant to show.
  // On a phone the content box scrolls; on a wide screen (laptop, iPad) the whole page does.
  // Nothing is measured for a list drawn for the first time (render() has just emptied the page): asking the page
  // for a size at that moment makes the browser lay out the empty page, and a wide screen loses its place for it.
  const liveBox = grid.children.length && typeof grid.closest === 'function' ? grid.closest('.content-scroll') : null;
  const liveScroller = !grid.children.length ? null : liveBox && liveBox.scrollHeight > liveBox.clientHeight ? liveBox : (typeof document !== 'undefined' && document.scrollingElement) || null;
  const liveEdge = liveScroller && liveScroller === liveBox ? liveBox.getBoundingClientRect().top : 0;
  const liveKept = [];
  if(liveScroller && liveScroller.scrollTop > 0){
    for(const el of grid.children){
      const y = el.getBoundingClientRect().top - liveEdge;
      if(y < 0) continue;
      liveKept.push({ gid: el.dataset.gid, y });
      if(liveKept.length >= 6) break;
    }
  }
  grid.replaceChildren(...nodes);
  // A noted card may be the very one that changed its place (it is far away now): the list follows what most of
  // the noted cards did; when they disagree evenly (two columns side by side: half change row, half do not), the
  // smaller move, which is none.
  const liveShifts = [];
  for(const k of liveKept){
    const el = nodes.find(n => n.dataset.gid === k.gid);
    if(el) liveShifts.push(Math.round(el.getBoundingClientRect().top - liveEdge - k.y));
  }
  let liveMoved = 0, liveMost = 0;
  for(const s of liveShifts){
    const n = liveShifts.filter(x => x === s).length;
    if(n > liveMost || (n === liveMost && Math.abs(s) < Math.abs(liveMoved))){ liveMost = n; liveMoved = s; }
  }
  if(liveMoved) liveScroller.scrollTop += liveMoved;
}

/* "LIVE" in the header, on every tab. It was read from the score list as last fetched, and scores are only fetched
 * while the Scores tab is open: a game seen live there stayed "LIVE" in the header of the other tabs for as long as
 * the app stayed open, the next morning included. A list older than LIVE_TAG_MAX_AGE_MS no longer counts. */
const LIVE_TAG_MAX_AGE_MS = 10 * 60 * 1000;
function liveNow(now = Date.now()){
  return liveScores.some(g => g.state === 'in') && !!liveLastRefresh && now - liveLastRefresh < LIVE_TAG_MAX_AGE_MS;
}
/* The Scores tab repaints itself in place every 30 s without redrawing the header: a game that tipped off or ended
 * meanwhile showed in the page and not in the header. Put the tag there, or take it away. */
function syncHeaderLiveTag(on){
  const sub = document.querySelector('.header-sub');
  if(!sub) return;
  const tag = sub.querySelector('.live-tag');
  if(on && !tag){
    const el = document.createElement('span');
    el.className = 'live-tag';
    el.textContent = 'LIVE';
    sub.insertBefore(el, sub.querySelector('.offline-badge'));
  } else if(!on && tag) tag.remove();
}

function renderLiveInPlace(){
  const c = document.getElementById('c');
  if(c) renderLive(c);
}

function changeLiveDate(delta){
  const current = S.liveScoresDate || scoreboardDay();
  const y = parseInt(current.slice(0,4));
  const m = parseInt(current.slice(4,6)) - 1;
  const d = parseInt(current.slice(6,8));
  const dt = new Date(Date.UTC(y, m, d + delta));
  _liveShowDay(dt.getUTCFullYear() +
    String(dt.getUTCMonth() + 1).padStart(2,'0') +
    String(dt.getUTCDate()).padStart(2,'0'));
}

/* The picked day is drawn at once: its date over an empty list marked "Loading…". Before, the old day's date and
 * cards stayed until the new day's scores arrived (up to a couple of seconds), so the arrow got a second tap and
 * the tab jumped two days. '' = today. */
function _liveShowDay(day){
  // Back ON today with the arrows (a look at yesterday, then the next-day arrow) is today, not a picked day:
  // stored as a date it stayed on that date when the scoreboard day turned over, and everything that only runs
  // for "today" stayed off until "Today" was tapped.
  S.liveScoresDate = day === scoreboardDay() ? '' : day;
  liveScores = [];
  _liveScoresDay = null;
  liveLastError = false;
  renderLiveInPlace();
  startLiveRefresh();
}

function liveGoToday(){
  if(S.liveScoresDate && S.liveScoresDate !== scoreboardDay()) _liveShowDay('');
  else { S.liveScoresDate = ''; startLiveRefresh(); }
}

/* ── Draft Page ── */
function renderDraft(c){
  const ds = S.ds;
  if(!ds.started){
    const canD = S.players.length >= 2 && S.teams.length >= S.players.length;
    const myId = getMyPlayerId();
    const adminIsPlayer = adminUnlocked && myId && S.players.some(p => p.id === myId);
    const adminNotPlayer = adminUnlocked && (!myId || !S.players.some(p => p.id === myId));
    c.innerHTML = `<div class="section-title">Draft Lobby</div><p class="section-desc">${S.players.length} player${S.players.length!==1?'s':''} joined${S.teams.length ? `, ${S.teams.length} teams loaded` : ''}</p>
    ${inviteCardHTML()}
    <div class="card"><span class="label">Players (${S.players.length})</span>
    ${adminUnlocked ? `<div class="row" style="margin-bottom:12px"><input id="pn" placeholder="Player name..." maxlength="24" style="flex:1" onkeydown="if(event.key==='Enter')addPlayer()"><button class="btn btn-primary" onclick="addPlayer()">Add</button></div>` : ''}
    ${S.players.length === 0 ? '<p style="color:var(--g400);text-align:center;padding:14px;font-size:13px">No players yet. Share the invite link to get people in.</p>' : ''}
    ${S.players.map((p,i) => `<div class="player-row"><span class="player-num">#${i+1}</span><span style="flex:1;font-weight:${p.id === myId ? '800' : '600'}${p.id === myId ? ';color:var(--gold)' : ''}">${escapeHtml(p.name)}</span>${adminUnlocked ? `<button class="icon-btn" onclick="movePlayer(${i},-1)">\u25B2</button><button class="icon-btn" onclick="movePlayer(${i},1)">\u25BC</button><button class="icon-btn icon-btn-danger" onclick="removePlayerAsked('${p.id}')">\u2715</button>` : ''}</div>`).join('')}
    ${S.players.length >= 2 ? `<p style="color:var(--g400);font-size:12px;margin-top:10px">Snake: ${S.players.map(p => escapeHtml(p.name)).join(' \u2192 ')} \u2192 ${[...S.players].reverse().map(p => escapeHtml(p.name)).join(' \u2192 ')} \u2192 ...</p>` : ''}
    ${adminNotPlayer ? `<div style="border-top:1px solid var(--g200);margin-top:14px;padding-top:14px"><button class="btn btn-secondary" onclick="adminJoinAsPlayer()" style="width:100%;justify-content:center">Join as Player (Commissioner)</button></div>` : ''}
    ${adminIsPlayer ? `<p style="color:var(--g400);font-size:12px;margin-top:10px;text-align:center">You're registered as a player in this draft.</p>` : ''}
    ${adminUnlocked ? `<div style="margin-top:14px"><button class="btn btn-primary" onclick="startDraftAsked()" ${canD ? '' : 'disabled'} style="width:100%;justify-content:center">Start Draft${!canD ? ' (need 2+ players & teams)' : ''}</button></div>` : ''}
    </div>`;
    return;
  }
  const myId = getMyPlayerId();
  if(ds.complete){ renderMyTeams(c, myId); return; }
  const per = S.players.length;
  const all = S.players.flatMap(p => p.teamIds);
  const av = S.teams.filter(t => !all.includes(t.id)).filter(t => S.fr === "All" || t.region === S.fr).filter(t => S.fs === "All" || t.seed === Number(S.fs)).sort((a,b) => a.seed - b.seed || a.name.localeCompare(b.name));
  const cid = ds.order[ds.cp], cp = S.players.find(p => p.id === cid);
  const canPick = adminUnlocked || myId === cid;
  const mine = isMyDraftTurn();
  const myP = myId ? S.players.find(p => p.id === myId) : null;
  const myTeams = myP ? S.teams.filter(t => myP.teamIds.includes(t.id)).sort((a,b) => a.seed - b.seed) : [];
  const pickLabel = k => `${Math.floor(k / per) + 1}.${k % per + 1}`;
  const next = S.players.find(p => p.id === ds.order[ds.cp + 1]);
  const myNext = myId ? ds.order.indexOf(myId, ds.cp) : -1;
  const rosterSize = Math.max(rosterTurns(myId), myTeams.length); // this player's own turns, see rosterTurns
  const hasClock = !!(ds.pickDeadline || ds.timerPaused);
  // Every pick so far, oldest first: pick k belongs to order[k], and is that player's n-th team.
  const log = [], seen = {};
  for(let k = 0; k < ds.cp; k++){
    const pl = S.players.find(p => p.id === ds.order[k]);
    const n = seen[ds.order[k]] = (seen[ds.order[k]] || 0) + 1;
    const t = pl && S.teams.find(x => x.id === pl.teamIds[n - 1]);
    if(t) log.push({k, pl, t});
  }
  const head = mine
    ? `<div class="turnhead"><div class="page-title">Your pick<small>Rd ${pickLabel(ds.cp).replace('.', ' \u00b7 Pick ')}</small></div>
        <div class="clock-row"><div id="draft-timer" class="draft-timer"${hasClock ? '' : ' hidden'}></div><div class="clock-lbl">${next ? `Up next<br><b>${next.id === myId ? 'You again' : playerDot(next.id) + escapeHtml(next.name)}</b>` : 'Last pick'}</div></div></div>`
    : `<div class="page-title"><span>${cp ? playerDot(cp.id) + escapeHtml(cp.name) : ''} is picking</span><small>Rd ${pickLabel(ds.cp).replace('.', ' \u00b7 Pick ')}</small></div>
        <div class="clock-row"><div id="draft-timer" class="draft-timer"${hasClock ? '' : ' hidden'}></div><div class="clock-lbl">${myNext > ds.cp ? `You're up<br><b>${myNext - ds.cp === 1 ? 'next' : 'in ' + (myNext - ds.cp) + ' picks'}</b>` : ''}</div></div>`;
  c.innerHTML = `${head}
  ${myP ? `<div class="slots">${Array.from({length: rosterSize}, (_, i) => `<i class="${i < myTeams.length ? 'f' : ''}"></i>`).join('')}</div>
  <div class="slots-lbl">${myTeams.length}/${rosterSize}${myTeams.length ? ' \u00b7 <b>' + myTeams.map(t => escapeHtml(t.seed + ' ' + teamDisplayName(t))).join(', ') + '</b>' : ''}</div>` : ''}

  <div class="kicker">Available<select class="seed-filter" onchange="S.fs=this.value;render()"><option value="All" ${S.fs==='All'?'selected':''}>${av.length} teams \u00b7 all seeds</option>${SEEDS.map(s => `<option value="${s}" ${String(S.fs)===String(s)?'selected':''}>Seed ${s}</option>`).join('')}</select></div>
  <div class="tabs">${['All', ...REGIONS].map(r => `<button class="${S.fr === r ? 'on' : ''}" onclick="S.fr='${r}';render()">${r}${r !== 'All' && myP ? `<sup>${myTeams.filter(t => t.region === r).length}</sup>` : ''}</button>`).join('')}</div>
  <table class="list">${av.map(t => `<tr data-t="${escapeHtml(t.id)}"${canPick ? ` class="tap" onclick="confirmPick('${t.id}')"` : ''}><td class="sd">${escapeHtml(t.seed)}</td><td><div class="tn">${escapeHtml(teamDisplayName(t))}</div><div class="st">${escapeHtml(t.region)}${teamRecordDisplay(t) ? ' \u00b7 ' + escapeHtml(teamRecordDisplay(t)) : ''}</div></td><td class="num">${canPick ? '<span class="pick-link">Draft</span>' : ''}</td></tr>`).join('')}</table>

  ${av.length ? '' : draftFilterEmptyHTML()}
  ${log.length ? `<div class="kicker">Recent picks<span>Snake order</span></div>
  <table class="list log">${log.slice(-6).reverse().map(({k, pl, t}, i) => `<tr class="${i === 0 ? 'new' : ''}"><td class="pk">${pickLabel(k)}</td><td><b>${escapeHtml(t.seed)} ${escapeHtml(teamDisplayName(t))}</b></td><td class="num who">${playerDot(pl.id)}<span class="nm">${escapeHtml(pl.name)}</span></td></tr>`).join('')}</table>` : ''}

  <div class="kicker">Rosters<span>${per} players</span></div>
  <table class="list rosters">${S.players.map(p => { const pt = S.teams.filter(t => p.teamIds.includes(t.id)).sort((a,b) => a.seed - b.seed); return `<tr class="${p.id === cid ? 'onclock' : ''}"><td class="who">${playerDot(p.id)}<b>${escapeHtml(p.name)}</b>${p.id === myId ? ' <span class="you">you</span>' : ''}</td><td class="st">${pt.map(t => escapeHtml(t.seed + ' ' + teamDisplayName(t))).join(', ') || '\u2014'}</td></tr>`; }).join('')}</table>

  <div class="admin-row">${ds.timerDuration > 0 && adminUnlocked ? (ds.timerPaused
      ? '<button onclick="clockButton(\'resume\')">Resume clock</button>'
      : '<button onclick="clockButton(\'pause\')">Pause clock</button>') : ''}<button onclick="undoTapped()" ${ds.cp === 0 ? 'disabled' : ''}>Undo last pick</button><button class="danger" onclick="resetDraft()">Reset draft</button></div>`;
}

/* The list of available teams over a redraw. The page keeps how far it was scrolled, but every pick takes a row out
 * of the list: when that row was above the ones on screen, each team moved up one row under the finger, and a tap
 * aimed at one team asked about its neighbour. The first rows on screen are noted with where they stand, and after
 * the redraw the list is moved so that the first of them still in the list stands where it stood.
 * On a phone the content box scrolls; on a wide screen (laptop, iPad) the whole page does. */
function draftListScroller(box){
  if(box && box.scrollHeight > box.clientHeight) return box;
  return (typeof document !== 'undefined' && document.scrollingElement) || null;
}
function draftListEdge(scroller){ // where the screen starts for the rows: the top of the box, or of the window
  return typeof document !== 'undefined' && scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
}
function draftListKeep(scroller){
  if(!scroller || !scroller.scrollTop || typeof scroller.querySelectorAll !== 'function') return null;
  const top = draftListEdge(scroller);
  const kept = [];
  for(const tr of scroller.querySelectorAll('tr[data-t]')){
    const y = tr.getBoundingClientRect().top - top;
    if(y < 0) continue;
    kept.push({ id: tr.dataset.t, y });
    if(kept.length >= 8) break;
  }
  return kept.length ? kept : null;
}
function draftListRestore(scroller, kept){
  if(!scroller || !kept || typeof scroller.querySelectorAll !== 'function') return;
  const rows = {};
  for(const tr of scroller.querySelectorAll('tr[data-t]')) rows[tr.dataset.t] = tr;
  const top = draftListEdge(scroller);
  for(const k of kept){
    const tr = rows[k.id];
    if(!tr) continue;
    const moved = Math.round(tr.getBoundingClientRect().top - top - k.y);
    if(moved) scroller.scrollTop += moved;
    return;
  }
}

// A pick can't be taken back without the commissioner, so confirm it first.
async function confirmPick(tid){
  const t = S.teams.find(x => x.id === tid);
  if(!t) return;
  if(pickStillSending()) return; // an earlier pick is on its way: say so instead of asking about a team that cannot be sent
  const rec = teamRecordDisplay(t);
  const seenCp = S.ds ? S.ds.cp : null; // the pick this tap is for: see pickTeam
  const seenEpoch = S.ds ? (S.ds.epoch || 0) : null; // and the draft it is for
  // appConfirm escapes its text, so the message is built as plain text.
  // An unlocked commissioner picks for whoever is on the clock, and the dialog named only the team. When that
  // player (or the auto-pick) picked a moment BEFORE the tap, the tap already belongs to the next player's turn and
  // nothing on the dialog said so. A pick made for somebody else now names them.
  const onClock = S.ds && S.ds.order ? S.ds.order[S.ds.cp] : null;
  const forP = onClock && onClock !== getMyPlayerId() ? S.players.find(p => p.id === onClock) : null;
  const ok = await appConfirm(t.seed + ' seed \u00b7 ' + t.region + (rec ? ' \u00b7 ' + rec : ''), { title: teamDisplayName(t) + (forP ? ' for ' + forP.name : ''), confirmLabel: 'Draft ' + teamDisplayName(t) });
  if(ok) pickTeam(tid, seenCp, seenEpoch);
}

/* The seed filter and the region tabs of the Draft tab stay as they were set. Once every team they let through was
 * drafted, the list was simply empty: on your turn, with the clock running, nothing said why, or how to get the
 * other teams back (the filter is a small menu in the list's heading). The empty list now says which filter is on
 * and offers the way out. With no filter on there is nothing to say: the draft is over when the teams run out. */
function draftFilterEmptyHTML(){
  if(S.fr === 'All' && S.fs === 'All') return '';
  const what = (S.fs === 'All' ? '' : 'Seed ' + S.fs + ' ') + 'teams left' + (S.fr === 'All' ? '' : ' in the ' + S.fr);
  return `<p class="empty-note">No ${escapeHtml(what)}. <button class="text-btn" onclick="S.fr='All';S.fs='All';render()">Show all teams</button></p>`;
}

/* ── My Teams (after the draft) ── */
function renderMyTeams(c, myId){
  const myP = myId ? S.players.find(p => p.id === myId) : null;
  const admin = adminUnlocked ? `<div class="admin-row"><button onclick="undoFinishedDraft()" ${S.ds.cp === 0 ? 'disabled' : ''}>Undo last pick</button><button class="danger" onclick="resetDraft()">Reset draft</button></div>` : '';
  if(!myP){
    c.innerHTML = `<div class="page-title">My Teams</div><p class="empty-note">Join as a player to see your teams.</p>${admin}`;
    return;
  }
  const sc = withRanks(scores());
  const me = sc.find(s => s.pid === myId);
  const ahead = sc.filter(s => s.tot > me.tot).pop(); // nearest player above (sc is sorted high to low)
  const behind = sc.find(s => s.tot < me.tot);
  const tied = sc.filter(s => s.tot === me.tot).length > 1;
  const gap = tied ? 'Tied' : ahead ? (ahead.tot - me.tot) + ' back' : behind ? 'Up ' + (me.tot - behind.tot) : '';
  const MEDAL = {1:'Gold', 2:'Silver', 3:'Bronze'};
  const medal = me.rank <= 3 && me.tot > 0;
  const pt = S.teams.filter(t => myP.teamIds.includes(t.id));
  const alive = pt.filter(t => !teamEliminated(t.id));
  const rows = [...alive.sort((a,b) => a.seed - b.seed), ...pt.filter(t => teamEliminated(t.id)).sort((a,b) => a.seed - b.seed)];
  const ord = n => n + (['th','st','nd','rd'][(n % 100 - 20) % 10] || ['th','st','nd','rd'][n % 100] || 'th');
  const mx = Math.max(1, ...Object.values(me.rp));
  const status = t => {
    const lost = (S.games || []).find(g => (g.t1 === t.id || g.t2 === t.id) && g.wid && g.wid !== t.id);
    if(lost) return 'Out \u00b7 ' + ROUND_SHORT[lost.round];
    // Still in: the round of their next game. (S.games only holds decided games, so there is no "next game" to
    // look up; a team that has won n games plays in round n + 1.)
    const w = teamWins(t.id);
    return w >= 6 ? 'Champion' : (RN[w + 1] || 'Alive');
  };
  const dots = w => `<span class="wins">${Array.from({length: 6}, (_, k) => `<i class="${k < w ? 'w' : ''}"></i>`).join('')}</span>`;
  c.innerHTML = `<div class="page-title">My Teams<small>${playerDot(myId)}${escapeHtml(myP.name)}</small></div>
  <div class="figs${medal ? ' m' + me.rank : ''}">
    <div class="fig"><b>${medal ? medalHTML(me.rank, me.tot) : ''}${me.rank}<sup>${ord(me.rank).slice(String(me.rank).length)}</sup></b><span${medal ? ` class="medal-lbl m${me.rank}"` : ''}>${medal ? MEDAL[me.rank] + (gap ? ' \u00b7 ' + gap : '') : (gap || 'Rank')}</span></div>
    <div class="fig"><b>${me.tot}</b><span>Points</span></div>
    <div class="fig"><b class="alive-n">${alive.length}<sup>/${pt.length}</sup></b><span>Alive</span></div>
  </div>
  <div class="chart">${[1,2,3,4,5,6].map(r => `<div>${me.rp[r] || ''}<b class="r${r}${me.rp[r] ? '' : ' z'}" style="height:${me.rp[r] ? Math.max(6, me.rp[r] / mx * 58) : 2}px"></b><span>${ROUND_SHORT[r]}</span></div>`).join('')}</div>
  <div class="kicker">Roster<span>Wins \u00b7 Pts</span></div>
  <table class="list">${rows.map(t => { const out = teamEliminated(t.id); return `<tr class="${out ? 'out' : ''}"><td class="sd">${escapeHtml(t.seed)}</td><td><div class="tn">${escapeHtml(teamDisplayName(t))}</div><div class="st">${escapeHtml(t.region)} \u00b7 ${status(t)}</div></td><td class="num">${dots(teamWins(t.id))}</td><td class="num pts">${teamPoints(t.id) || '\u2014'}</td></tr>`; }).join('')}</table>
  ${admin}`;
}

/* "Undo last pick" on the My Teams page: the draft is finished, perhaps for days. One tap used to take the last pick
 * back at once (during a draft that is the point of the button): the draft was open again, one player a team short,
 * and with no draft clock it stayed so until somebody noticed. After the draft the button asks first and names the
 * pick. The dialog can sit open while things change, so the undo only goes ahead if this pool still shows the same
 * finished draft; undoDraft() does the rest and is not changed. */
async function undoFinishedDraft(){
  const ds = S.ds;
  if(!ds || !ds.complete || !ds.cp) return undoDraft();
  const room = roomId, cp = ds.cp;
  const pl = (S.players || []).find(p => p && p.id === ds.order[cp - 1]);
  const tid = pl && pl.teamIds && pl.teamIds.length ? pl.teamIds[pl.teamIds.length - 1] : null;
  const tm = tid ? (S.teams || []).find(t => t && t.id === tid) : null;
  const what = tm && pl ? 'Take ' + tm.name + ' back from ' + pl.name + '?' : 'Take back the last pick?';
  if(!await appConfirm('The draft is finished. ' + what + ' The draft opens again until that pick is made again.', { title: 'Undo Last Pick', danger: true, confirmLabel: 'Undo pick' })) return;
  if(roomId !== room || !S.ds || !S.ds.complete || S.ds.cp !== cp){ showToast('The draft just changed. Check the last pick, then tap Undo again.'); return; }
  return undoDraft();
}

/* "Start Draft" in the lobby is offered as soon as there is one team per player. A draft has one pick per team
 * loaded when it starts, so a draft started with 60 of the 64 teams (an import that skipped lines, a list still
 * being typed) has 60 picks: teams added later are left over unless the draft is reset (and the NCAA.com import is
 * refused once it has started). With fewer than 64 teams the button asks first; a small pool on purpose is one more
 * tap. startDraft() does the rest and is not changed. */
async function startDraftAsked(){
  const n = (S.teams || []).length;
  if(n >= 64 || (S.ds && S.ds.started)) return startDraft();
  const room = roomId;
  if(!await appConfirm('Only ' + n + ' of 64 teams are loaded. The draft will have one pick per team loaded now: a team added later is left undrafted unless you reset the draft. Start with ' + n + ' teams?', { title: 'Start Draft', confirmLabel: 'Start anyway' })) return;
  if(roomId !== room){ showToast('The draft was not started: you left that pool.'); return; }
  return startDraft();
}

function _freshDraftState(players, teams, duration){
  return {
    order: snakeOrder(players.map(p => p.id), teams.length),
    cp: 0, started: true, complete: false,
    epoch: ((S.ds && S.ds.epoch) || 0) + 1, // draft went backwards: outranks any in-flight stale write
    timerDuration: duration,
    pickDeadline: duration > 0 ? firebase.firestore.Timestamp.fromDate(new Date(serverNow() + duration * 1000)) : null,
    timerPaused: false,
    pausedRemaining: null
  };
}

/* True when this screen shows a player the room's copy does not have, or a different set of teams, or when the room
   still has a player who was removed on this phone a moment ago and is not on this screen: started now, the draft
   would give that player turns, and the removal landing afterwards leaves turns nobody can take. (A removed player
   who is back on this screen, because the removal did not go through, is in the draft like everybody else.) */
function _startWouldMissLocal(players, teams){
  const has = (list, id) => list.some(x => x && x.id === id);
  const mine = S.teams || [];
  // Counted the way this screen got them: a record with an id the app does not accept was never shown here.
  const theirs = teams.filter(t => t && isSafeId(t.id));
  if(players.some(p => p && _removedHere[p.id] && !has(S.players || [], p.id))) return true;
  return (S.players || []).some(p => !has(players, p.id)) || mine.length !== theirs.length || mine.some(t => !has(theirs, t.id));
}

async function startDraft(){
  if(!await requireAdmin()) return;
  if(S.ds && S.ds.started){ showToast('The draft has already started'); return; }
  const duration = S.draftClockDuration || 0;
  let startedOrder = null; // the order this start wrote, once it has been sent (see below)
  // Room: start transactionally against the server copy, like pickTeam(). A second admin device whose
  // lobby is stale must not overwrite a draft that already has picks with a fresh order and empty rosters.
  if(roomId){
    try {
      const room = roomId; // the pool this was asked in (see _askedRoomRef)
      await db.runTransaction(async (tx) => {
        const ref = _askedRoomRef(room);
        const snap = await tx.get(ref);
        if(!snap.exists) throw { code: 'no-room', msg: 'Room not found' };
        const remote = JSON.parse(snap.data().state || '{}');
        // Firestore runs this function again when the answer to the save did not come back, even when the save had
        // landed: the draft found started is then this very start, not "another device".
        if(startedOrder && remote.ds && remote.ds.started && JSON.stringify(remote.ds.order) === startedOrder) return;
        if(remote.ds && remote.ds.started) throw { code: 'started', msg: 'The draft was already started on another device' };
        const players = remote.players || [], teams = remote.teams || [];
        // Everything this screen shows must already be in the room. A player added or a bracket imported here a moment
        // ago may still be on its way: started now, that player has no turn, or the draft is built on the old teams.
        // (Players the room has and this screen does not yet, joined a second ago elsewhere, are in the draft as before.)
        if(_startWouldMissLocal(players, teams)) throw { code: 'unsaved', msg: 'Still saving your last change. Tap Start Draft again in a moment.' };
        if(players.length < 2 || teams.length < players.length) throw { code: 'not-ready', msg: 'Need 2+ players and at least one team per player' };
        const roomEpoch = (remote.ds && remote.ds.epoch) || 0; // the room may be ahead of this screen (a reset or undo not shown here yet)
        remote.ds = _freshDraftState(players, teams, duration);
        if(remote.ds.epoch <= roomEpoch) remote.ds.epoch = roomEpoch + 1;
        players.forEach(p => p.teamIds = []);
        startedOrder = JSON.stringify(remote.ds.order);
        tx.update(ref, {
          state: JSON.stringify(remote),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      _beeped = false; // the snapshot listener applies the started draft and render() starts the clock
    } catch(err){
      if(err && err.code === 'unsaved') flushFirestoreWrite(); // send what is waiting now, not after the pause
      if(err && err.msg) showToast(err.msg);
      else { console.warn('Start draft failed:', err); showToast('Start failed \u2014 try again'); }
    }
    return;
  }
  _beeped = false;
  S.ds = _freshDraftState(S.players, S.teams, duration);
  S.players.forEach(p => p.teamIds = []);
  if(duration > 0) startDraftClock();
  saveState();
  render();
}

/* Firestore runs a transaction's function again whenever the room was changed under it, which on draft night is
 * often. The function used to look up the pool on screen each time it ran: on a slow connection, with Home tapped
 * and another pool opened before the second run, the start, pick or undo was written to that other pool. The
 * pool is now the one the tap was made in, and a run that finds another pool on screen ends without writing. */
function _askedRoomRef(room){
  if(roomId !== room) throw { code: 'left', msg: 'You left that pool before this was saved. Open it and try again.' };
  return db.collection("rooms").doc(room);
}

// Transactional pick: atomic read-modify-write on Firestore.
// Eliminates the "two clients pick at once" race that broke the live draft last year.
// Server-state is the source of truth; local S updates via the snapshot listener.
let _pickInFlight = false;
/* A pick is sent as a transaction and the screen only changes when it has landed. On a slow connection that takes
 * seconds, and nothing said so: the team stayed in the list with its "Draft" link, and tapping it (or another team)
 * and confirming again did nothing at all. Now a pick that takes longer than PICK_SLOW_MS says it is being sent,
 * and a tap on a team meanwhile is answered instead of opening a dialog whose answer is thrown away. */
const PICK_SLOW_MS = 1500;
const PICK_SENDING_TEXT = 'Sending your pick\u2026';
function pickStillSending(){
  if(!_pickInFlight) return false;
  showToast('Your pick is still being sent\u2026');
  return true;
}
function _pickSendingDone(timer){
  clearTimeout(timer);
  // Take the "Sending" line away with the pick; a message about how it went (shown before this runs) stays.
  const toast = typeof document !== 'undefined' && document.getElementById ? document.getElementById('toast') : null;
  if(toast && toast.textContent === PICK_SENDING_TEXT) toast.className = 'toast';
}
async function pickTeam(tid, seenCp, seenEpoch){
  if(_pickInFlight) return; // ignore re-entrant taps while a pick is settling
  const myId = getMyPlayerId();
  // No-room (solo/offline) mode: simple local mutation
  if(!roomId){
    return _pickTeamLocal(tid, myId, seenCp);
  }
  _pickInFlight = true;
  const slow = setTimeout(() => { if(_pickInFlight) showToast(PICK_SENDING_TEXT, 60000); }, PICK_SLOW_MS);
  let sentFor = null; // the player this pick was sent for, once it has been sent (see below)
  try {
    const room = roomId; // the pool this was asked in (see _askedRoomRef)
    await db.runTransaction(async (tx) => {
      const ref = _askedRoomRef(room);
      const snap = await tx.get(ref);
      if(!snap.exists) throw { code: 'no-room', msg: 'Room not found' };
      const remote = JSON.parse(snap.data().state || '{}');
      const ds = remote.ds || {};
      // Firestore runs this function again when the answer to the save did not come back, even when the save had
      // landed. That player then already has this team: done, and not "not your turn" or "that team was just picked".
      if(sentFor != null && (remote.players || []).some(p => p && p.id === sentFor && (p.teamIds || []).includes(tid))) return;
      if(ds.complete) throw { code: 'complete', msg: 'Draft already complete' };
      if(!ds.started) throw { code: 'not-started', msg: 'Draft has not started' };
      // An unlocked commissioner may pick for whoever is on the clock, so the turn check below does not apply. If
      // the draft has moved on since the tap (that player, or the auto-pick, picked at the same moment), this team
      // would go to the NEXT player: refuse, and let the commissioner look again.
      // The tap was made in a draft that has been reset and started again (or a pick was undone) while it was on its
      // way: the same position can be another player's turn now. Nobody chose this team for the draft as it is.
      if(seenEpoch != null && (ds.epoch || 0) !== seenEpoch) throw { code: 'moved', msg: 'The draft was just changed. Check who is on the clock, then pick again.' };
      if(adminUnlocked && seenCp != null && ds.cp !== seenCp) throw { code: 'moved', msg: 'Another pick just came in. Check who is on the clock, then pick again.' };
      if(!adminUnlocked && myId !== ds.order[ds.cp]){
        throw { code: 'not-turn', msg: "It's not your turn anymore" };
      }
      const taken = (remote.players || []).flatMap(p => p.teamIds || []);
      if(taken.includes(tid)){
        throw { code: 'taken', msg: 'That team was just picked \u2014 choose another' };
      }
      const pl = (remote.players || []).find(p => p.id === ds.order[ds.cp]);
      if(!pl) throw { code: 'no-player', msg: 'Drafting player not found' };
      sentFor = pl.id;
      pl.teamIds = pl.teamIds || [];
      pl.teamIds.push(tid);
      ds.cp++;
      if(ds.cp >= ds.order.length){
        ds.complete = true;
        ds.pickDeadline = null;
      } else if(ds.timerDuration && ds.timerDuration > 0){
        ds.pickDeadline = firebase.firestore.Timestamp.fromDate(new Date(serverNow() + ds.timerDuration * 1000));
        ds.timerPaused = false;
        ds.pausedRemaining = null;
      }
      remote.ds = ds;
      tx.update(ref, {
        state: JSON.stringify(remote),
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
      });
    });
    _pickSendingDone(slow);
    _beeped = false;
    updateAppBadge();
  } catch(err){
    _pickSendingDone(slow);
    if(err && err.msg) showToast(err.msg);
    else { console.warn('Pick transaction failed:', err); showToast('Pick failed \u2014 try again'); }
  } finally {
    _pickInFlight = false;
    replayDroppedSnapshot();
  }
}

function _pickTeamLocal(tid, myId, seenCp){
  const ds = S.ds;
  if(ds.complete) return;
  // The pool on this phone has one screen for everybody. When the pick clock ran out while the "Draft …?" dialog
  // was open, the auto-pick gave the player on the clock a team and the answer to the dialog then gave the asked-for
  // team to the NEXT player. Same answer as in a room: look again, then pick.
  if(seenCp != null && ds.cp !== seenCp){ showToast('Another pick just came in. Check who is on the clock, then pick again.'); return; }
  _beeped = false;
  if(!adminUnlocked && myId !== ds.order[ds.cp]){ showToast("It's not your turn!"); return; }
  const taken = S.players.flatMap(p => p.teamIds || []);
  if(taken.includes(tid)){ showToast('Team already picked'); return; }
  const pl = S.players.find(p => p.id === ds.order[ds.cp]);
  if(!pl) return;
  pl.teamIds = pl.teamIds || [];
  pl.teamIds.push(tid);
  ds.cp++;
  if(ds.cp >= ds.order.length){
    ds.complete = true;
    ds.pickDeadline = null;
    stopDraftClock();
  } else if(ds.timerDuration && ds.timerDuration > 0){
    ds.pickDeadline = firebase.firestore.Timestamp.fromDate(new Date(serverNow() + ds.timerDuration * 1000));
    ds.timerPaused = false;
    ds.pausedRemaining = null;
  }
  saveState();
  render();
  updateAppBadge();
}

let _undoInFlight = false; // an undo is being written: a second tap must not take back a second pick
async function undoDraft(){
  if(_undoInFlight) return;
  if(!await requireAdmin()) return;
  // The pick being taken back is the last one this screen shows: if the room is already further on (a pick
  // this phone has not shown yet), the undo is refused instead of taking back a pick nobody here has seen.
  const seenCp = S.ds ? S.ds.cp : null;
  let undoneTo = null; // where this undo left the draft, once it has been sent (see below)
  let undoneTid = null; // the pick it took back
  // Multiplayer: do it transactionally so concurrent picks can't sneak past
  if(roomId){
    _undoInFlight = true;
    try {
      const room = roomId; // the pool this was asked in (see _askedRoomRef)
      await db.runTransaction(async (tx) => {
        const ref = _askedRoomRef(room);
        const snap = await tx.get(ref);
        if(!snap.exists) return;
        const remote = JSON.parse(snap.data().state || '{}');
        const ds = remote.ds || {};
        if(!ds.order || ds.cp === 0) return;
        // Firestore runs this function again when the answer to the save did not come back, even when the save had
        // landed. The draft is then already where this undo put it: done, and not "the draft just moved on".
        if(undoneTo != null && ds.cp === undoneTo) return;
        // Back at the old position with another team as the last pick: this undo landed and a new pick came in since.
        if(undoneTo != null && ds.cp === undoneTo + 1){ const p = (remote.players || []).find(x => x && x.id === ds.order[ds.cp - 1]); const last = p && p.teamIds && p.teamIds.length ? p.teamIds[p.teamIds.length - 1] : null; if(last !== undoneTid) throw { code: 'moved', msg: 'The draft just moved on. Check the last pick, then tap Undo again.' }; }
        if(seenCp != null && ds.cp !== seenCp) throw { code: 'moved', msg: 'The draft just moved on. Check the last pick, then tap Undo again.' };
        { const p = (remote.players || []).find(x => x && x.id === ds.order[ds.cp - 1]); const last = p && p.teamIds && p.teamIds.length ? p.teamIds[p.teamIds.length - 1] : null; undoneTid = last; }
        undoneTo = ds.cp - 1;
        ds.cp--;
        ds.complete = false;
        ds.epoch = (ds.epoch || 0) + 1;
        const pl = (remote.players || []).find(p => p.id === ds.order[ds.cp]);
        if(pl && pl.teamIds && pl.teamIds.length){ pl.teamIds.pop(); }
        if(ds.timerDuration && ds.timerDuration > 0){
          ds.pickDeadline = firebase.firestore.Timestamp.fromDate(new Date(serverNow() + ds.timerDuration * 1000));
          ds.timerPaused = false;
          ds.pausedRemaining = null;
        }
        remote.ds = ds;
        tx.update(ref, {
          state: JSON.stringify(remote),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      _beeped = false;
    } catch(err){ if(err && err.msg) showToast(err.msg); else { console.warn('Undo failed:', err); showToast('Undo failed \u2014 try again'); } }
    finally { _undoInFlight = false; }
    return;
  }
  const ds = S.ds;
  if(ds.cp === 0) return;
  _beeped = false;
  ds.cp--;
  ds.complete = false;
  ds.epoch = (ds.epoch || 0) + 1;
  const pl = S.players.find(p => p.id === ds.order[ds.cp]);
  if(pl) pl.teamIds.pop();
  if(ds.timerDuration && ds.timerDuration > 0){
    ds.pickDeadline = firebase.firestore.Timestamp.fromDate(new Date(serverNow() + ds.timerDuration * 1000));
    ds.timerPaused = false;
    ds.pausedRemaining = null;
  }
  saveState();
  render();
}

let _resetInFlight = false; // a reset is being written: a second tap waits for it
async function resetDraft(){
  if(!await requireAdmin()) return;
  if(!await appConfirm("Reset the entire draft? All picks will be lost.", { title: 'Reset Draft', danger: true, confirmLabel: 'Reset' })) return;
  // Room: reset transactionally against the server copy, like startDraft(), undoDraft() and pickTeam(). The reset
  // used to be a change on this screen, sent a moment later with everything else: an Undo or a run of picks that
  // reached the room in that moment could win over it, and the draft kept running without a word. Now it is
  // numbered one above whatever the room holds when it is written, and it either lands or says so.
  if(roomId){
    // (Not dropped without a word: the first reset may already be in the room and the draft started again since.)
    if(_resetInFlight){ showToast('Still resetting — tap Reset again in a moment'); return; }
    _resetInFlight = true;
    let resetTo = null; // the number this reset gave the draft, once it has been sent (see below)
    try {
      const room = roomId; // the pool this was asked in (see _askedRoomRef)
      await db.runTransaction(async (tx) => {
        const ref = _askedRoomRef(room);
        const snap = await tx.get(ref);
        if(!snap.exists) throw { code: 'no-room', msg: 'Room not found' };
        const remote = JSON.parse(snap.data().state || '{}');
        const roomEpoch = (remote.ds && remote.ds.epoch) || 0;
        // Firestore runs this function again when the answer to the save did not come back, even when the save had
        // landed. A draft found reset at that number or a later one needs nothing more; a draft RUNNING at a later
        // number was started again since (or changed twice by somebody else): not reset without a word.
        if(resetTo != null && roomEpoch >= resetTo && !(remote.ds && remote.ds.started)) return;
        if(resetTo != null && roomEpoch > resetTo) throw { code: 'moved', msg: 'The draft was changed while it was being reset. Check it, then tap Reset again if it is still needed.' };
        remote.ds = {order:[], cp:0, started:false, complete:false, epoch: Math.max(roomEpoch, (S.ds && S.ds.epoch) || 0) + 1};
        resetTo = remote.ds.epoch;
        (remote.players || []).forEach(p => { if(p) p.teamIds = []; });
        tx.update(ref, {
          state: JSON.stringify(remote),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      stopDraftClock(); // the snapshot listener applies the reset draft and render() shows the lobby
    } catch(err){
      if(err && err.msg) showToast(err.msg);
      else { console.warn('Reset draft failed:', err); showToast('Reset failed \u2014 try again'); }
    } finally { _resetInFlight = false; }
    return;
  }
  stopDraftClock();
  S.ds = {order:[], cp:0, started:false, complete:false, epoch: ((S.ds && S.ds.epoch) || 0) + 1};
  S.players.forEach(p => p.teamIds = []);
  saveState();
  render();
}

/* -- Draft Clock Audio & Haptics -- */
let _audioCtx = null;
let _hapticCheckbox = null;
let _beeped = false; // deadline (ms) the 10 s alert last fired for; false = not yet

function warmupAudio(){
  if(!_audioCtx){
    _audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  // iOS Safari parks the context in 'interrupted' (not 'suspended') after a phone call, Siri, or a trip to
  // the home screen; it stays there until resume() is called, so the 10 s beep was silent for the rest of
  // the draft on any iPhone that had switched away. resume() rejects when no gesture has unlocked audio yet.
  if(_audioCtx.state === 'suspended' || _audioCtx.state === 'interrupted'){
    const p = _audioCtx.resume();
    if(p && typeof p.catch === 'function') p.catch(() => {});
  }
}

function playTimerBeep(){
  try {
    warmupAudio();
    const osc = _audioCtx.createOscillator();
    const gain = _audioCtx.createGain();
    osc.connect(gain);
    gain.connect(_audioCtx.destination);
    osc.frequency.value = 880; // A5 note
    osc.type = 'sine';
    gain.gain.value = 0.3;
    osc.start();
    gain.gain.exponentialRampToValueAtTime(0.01, _audioCtx.currentTime + 0.3);
    osc.stop(_audioCtx.currentTime + 0.3);
  } catch(e){
    // Audio silently degrades if AudioContext not available
  }
}

/* Capacitor shell: WKWebView does not expose navigator.share, so the Share plugin opens the iOS share
 * sheet instead. Returns true when the plugin handled it (shared or cancelled), false to use the web path. */
/* Share opens the system's share sheet and waits for it. A second tap while the sheet was coming up asked for a
 * second sheet, which the browser and the app's share plugin refuse; that refusal was taken for "sharing does not
 * work here", so the text was copied over whatever the clipboard held and "copied!" popped up behind the sheet.
 * A tap while an earlier share has not answered yet is now ignored, for one second (some share calls never
 * answer: after that second a tap is a new share). */
const SHARE_TAP_GUARD_MS = 1000;
let _shareAt = 0; // when the share that has not answered yet was started; 0 = none
function shareTappedAgain(){
  const now = Date.now();
  if(_shareAt && now - _shareAt < SHARE_TAP_GUARD_MS) return true;
  _shareAt = now;
  return false;
}
async function shareLeaderboard() {
  if(shareTappedAgain()) return;
  try { return await _shareLeaderboard(); } finally { _shareAt = 0; }
}
async function shareRoomLink() {
  if(shareTappedAgain()) return;
  try { return await _shareRoomLink(); } finally { _shareAt = 0; }
}
async function nativeShare(shareData) {
  const Sh = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Share;
  if (!Sh) return false; // the plugin wins whenever it is present: WKWebView's navigator.share is not dependable
  try {
    await Sh.share({ title: shareData.title, text: shareData.text, url: shareData.url, dialogTitle: shareData.title });
    return true;
  } catch (err) {
    return /cancel/i.test((err && err.message) || ''); // cancelled: done; any other failure falls back to the clipboard
  }
}

function triggerHaptic(){
  // Capacitor shell: the Haptics plugin drives the Taptic Engine (the switch trick below is Safari-only)
  const H = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Haptics;
  if(H){
    H.impact({ style: 'MEDIUM' }).catch(() => {});
    return;
  }
  // Android: standard Vibration API
  if(navigator.vibrate){
    navigator.vibrate(50);
    return;
  }
  // iOS Safari 17.4+: hidden checkbox switch trick
  try {
    if(!_hapticCheckbox){
      _hapticCheckbox = document.createElement('input');
      _hapticCheckbox.type = 'checkbox';
      _hapticCheckbox.setAttribute('switch', '');
      _hapticCheckbox.style.cssText = 'position:fixed;top:-100px;opacity:0;pointer-events:none';
      const label = document.createElement('label');
      label.style.cssText = 'position:fixed;top:-100px;opacity:0;pointer-events:none';
      const id = 'haptic-' + Date.now();
      _hapticCheckbox.id = id;
      label.htmlFor = id;
      _hapticCheckbox._label = label;
      document.body.appendChild(_hapticCheckbox);
      document.body.appendChild(label);
    }
    _hapticCheckbox._label.click();
  } catch(e){
    // Haptics silently degrade if not supported
  }
}

/* -- Draft Clock -- */
// A started, unfinished draft with a live (unpaused) deadline needs the clock, whatever tab is showing.
function draftClockShouldRun(ds){
  return !!(ds && ds.started && !ds.complete && ds.pickDeadline && !ds.timerPaused);
}

/* -- Server clock offset --
   Every device counts the pick clock down against its own Date.now(), so a phone whose clock is 40 s fast
   reaches zero 40 s early (and, as the any-tab autopick fallback, picks for the drafter early). Each room
   write carries updatedAt: serverTimestamp(). When a server snapshot arrives whose updatedAt moved while
   this device was listening, that commit happened on the server a snapshot-latency ago, so
   server-now ~= Date.now() + (updatedAt - Date.now()). The first snapshot of a room only sets the baseline
   (its updatedAt may be hours old); own writes calibrate too, through their server-ack snapshot. */
let _serverOffsetMs = 0;
let _serverOffsetRoom = null;
let _serverLastUpdatedAt = null;
const SERVER_OFFSET_MAX_MS = 5 * 60 * 1000;
/* A reading is only as good as its delivery. An update that reaches this phone late (it was locked, or had no
   signal, when the update was saved) reads low by as long as it was late, and the pick clock then showed that much
   time too much: a full clock to a player who opened the phone some way into their own turn. So the first update
   after the page was hidden or the connection dropped only moves the starting point, and a reading much lower than
   the last one is believed only when the next one agrees with it (a phone whose clock really was set forward).
   A late delivery can never read high, so a higher reading is taken at once. */
const SERVER_OFFSET_JITTER_MS = 2000;
let _serverReadingLate = false;
let _serverOffsetKnown = false;
let _serverOffsetLow = null;
function serverReadingMayBeLate(){ _serverReadingLate = true; }

// Deadlines are written with serverNow() too, so a picker whose own clock is off does not lengthen or shorten their pick.
function serverNow(){ return Date.now() + _serverOffsetMs; }

function noteServerTime(doc){
  if(!doc || !doc.exists || !doc.metadata || doc.metadata.hasPendingWrites || doc.metadata.fromCache) return;
  const data = doc.data();
  const at = data && data.updatedAt && typeof data.updatedAt.toMillis === 'function' ? data.updatedAt.toMillis() : null;
  if(at === null) return;
  if(_serverOffsetRoom !== roomId || _serverLastUpdatedAt === null){
    _serverOffsetRoom = roomId;
    _serverLastUpdatedAt = at;
    _serverReadingLate = false;
    _serverOffsetKnown = false;
    _serverOffsetLow = null;
    return;
  }
  if(at <= _serverLastUpdatedAt) return;
  _serverLastUpdatedAt = at;
  if(_serverReadingLate){ _serverReadingLate = false; return; }
  const offset = at - Date.now();
  /* A difference of more than five minutes used to be thrown away, always (it was the only guard against a late
     update). A phone whose clock really is that far off then counted the pick clock against its own time: set
     ahead, it made the automatic pick the moment a turn began; set back, every deadline it saved had already
     passed on everybody else's phone. Such a reading is now treated like a suddenly low one: believed when the
     next one agrees with it, and from then on readings close to it are taken as they come. */
  const near = _serverOffsetKnown && Math.abs(offset - _serverOffsetMs) <= SERVER_OFFSET_JITTER_MS;
  if(!near && (Math.abs(offset) > SERVER_OFFSET_MAX_MS || (_serverOffsetKnown && offset < _serverOffsetMs))){
    const again = _serverOffsetLow !== null && Math.abs(offset - _serverOffsetLow) <= SERVER_OFFSET_JITTER_MS;
    _serverOffsetLow = offset;
    if(!again) return;
  }
  _serverOffsetLow = null;
  _serverOffsetKnown = true;
  _serverOffsetMs = offset;
}
if(typeof document.addEventListener === 'function') document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'hidden') serverReadingMayBeLate(); });
window.addEventListener('offline', serverReadingMayBeLate);

let _draftClockInterval = null;

function startDraftClock(){
  if(_draftClockInterval) return;
  _draftClockInterval = setInterval(updateDraftClock, 250);
}

function stopDraftClock(){
  if(_draftClockInterval){ clearInterval(_draftClockInterval); _draftClockInterval = null; }
}

// No stop when the page is about to be left: a page that is really closed loses its timers anyway, and a page the
// browser keeps and shows again (Back after a link, a navigation that is called off) must find its clock running.
// A 'beforeunload' stop left the clock standing at the second the page was left, with no automatic pick.

function updateDraftClock(){
  const ds = S.ds;
  if(!ds.pickDeadline || ds.timerPaused || ds.complete){ return; }
  const deadline = ds.pickDeadline.toMillis ? ds.pickDeadline.toMillis() : ds.pickDeadline;
  const remaining = Math.max(0, deadline - serverNow());
  const seconds = Math.ceil(remaining / 1000);

  const el = document.getElementById('draft-timer');
  // The clock ticks 4x a second but the label only changes once a second. Compare against what
  // the element already shows (not a remembered value: render() rebuilds the element empty) so
  // the three in-between ticks touch no DOM and force no style/layout work on phones.
  const text = fmtClock(seconds);
  if(el){
    const cls = 'draft-timer' + (seconds <= 15 ? ' timer-red' : '');
    if(el.textContent !== text) el.textContent = text;
    if(el.className !== cls) el.className = cls;
  }
  const tb = document.querySelector('.js-turn-timer');
  if(tb && tb.textContent !== ' \u00b7 ' + text) tb.textContent = ' \u00b7 ' + text;

  // Audio + haptic alert at 10 seconds, once per pick. Keyed to this pick's deadline rather than a flag:
  // the flag was only cleared by the device that made the pick, so every other device in the room
  // beeped once in the whole draft and then stayed silent.
  if(seconds === 10 && _beeped !== deadline){
    _beeped = deadline;
    playTimerBeep();
    triggerHaptic();
  }

  // Auto-pick on expiry (only active drafter's client, or admin)
  if(remaining === 0){
    stopDraftClock();
    const myId = getMyPlayerId();
    if(myId === ds.order[ds.cp] || adminUnlocked){
      autoPickHighestSeed(ds.pickDeadline && ds.pickDeadline.seconds != null ? ds.pickDeadline.seconds : null);
    }
    // Other clients will receive the pick via Firestore listener
  }
}

/* -- Auto-pick retry --
   updateDraftClock() stops the clock the moment a pick expires and hands off to autoPickHighestSeed(). When that
   transaction throws (phone briefly offline, Firestore contention), nothing on this device ran again until a
   snapshot or a tab change called render(), and no snapshot comes while the pick is unmade: the room stalled.
   Restart the clock after a pause instead. Its next tick sees the deadline still expired and tries the pick
   again; if another device's pick landed meanwhile, render() already moved the deadline and the clock just runs. */
const AUTOPICK_RETRY_MS = 5000;
let _autoPickRetry = null;

function scheduleAutoPickRetry(){
  if(_autoPickRetry) return;
  _autoPickRetry = setTimeout(() => {
    _autoPickRetry = null;
    if(draftClockShouldRun(S.ds)) startDraftClock();
  }, AUTOPICK_RETRY_MS);
}

async function autoPickHighestSeed(expiredDeadlineSeconds){
  _beeped = false;
  const myId = getMyPlayerId();
  // Transactional path for multiplayer: computes highest-available against server state
  if(roomId){
    let pickedName = '', pickedTid = null, pickedFor = null;
    try {
      const room = roomId; // the pool this was asked in (see _askedRoomRef)
      await db.runTransaction(async (tx) => {
        const ref = _askedRoomRef(room);
        const snap = await tx.get(ref);
        if(!snap.exists) return;
        const remote = JSON.parse(snap.data().state || '{}');
        const ds = remote.ds || {};
        // Firestore runs this function again when its save was refused (the player picked by hand in the same second).
        // The team an earlier run chose is only announced if that player has it in the room as it is now.
        if(pickedName && !(remote.players || []).some(p => p && p.id === pickedFor && (p.teamIds || []).includes(pickedTid))) pickedName = '';
        if(ds.complete || !ds.started) return;
        // Another client's auto-pick already landed and reset the clock: stand down.
        if(pickDeadlineMoved(expiredDeadlineSeconds, ds.pickDeadline)) return;
        // Only the active drafter (or admin) drives the auto-pick to avoid duplicate fires
        if(!adminUnlocked && myId !== ds.order[ds.cp]) return;
        const taken = new Set((remote.players || []).flatMap(p => p.teamIds || []));
        const available = (remote.teams || []).filter(t => !taken.has(t.id)).sort((a,b) => a.seed - b.seed);
        if(available.length === 0) return;
        const chosen = available[0];
        const pl = (remote.players || []).find(p => p.id === ds.order[ds.cp]);
        if(!pl) return;
        pl.teamIds = pl.teamIds || [];
        pl.teamIds.push(chosen.id);
        ds.cp++;
        if(ds.cp >= ds.order.length){
          ds.complete = true;
          ds.pickDeadline = null;
        } else if(ds.timerDuration && ds.timerDuration > 0){
          ds.pickDeadline = firebase.firestore.Timestamp.fromDate(new Date(serverNow() + ds.timerDuration * 1000));
          ds.timerPaused = false;
        }
        remote.ds = ds;
        tx.update(ref, {
          state: JSON.stringify(remote),
          updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        pickedName = chosen.name || 'Unknown'; pickedTid = chosen.id; pickedFor = pl.id;
      });
      if(pickedName) showToast('Auto-picked: ' + pickedName);
      updateAppBadge();
    } catch(err){
      console.warn('Auto-pick failed:', err);
      scheduleAutoPickRetry();
    }
    return;
  }
  // Local-only fallback
  const ds = S.ds;
  if(ds.complete) return;
  const all = S.players.flatMap(p => p.teamIds || []);
  const available = S.teams.filter(t => !all.includes(t.id)).sort((a,b) => a.seed - b.seed);
  if(available.length === 0) return;
  const tid = available[0].id;
  const pl = S.players.find(p => p.id === ds.order[ds.cp]);
  if(pl){ pl.teamIds = pl.teamIds || []; pl.teamIds.push(tid); }
  ds.cp++;
  if(ds.cp >= ds.order.length){
    ds.complete = true;
    ds.pickDeadline = null;
  } else if(ds.timerDuration && ds.timerDuration > 0){
    ds.pickDeadline = firebase.firestore.Timestamp.fromDate(new Date(serverNow() + ds.timerDuration * 1000));
    ds.timerPaused = false;
  }
  showToast('Auto-picked: ' + (S.teams.find(t => t.id === tid)?.name || 'Unknown'));
  saveState();
  render();
  updateAppBadge();
}

/* "Pause clock" and "Resume clock" are drawn in the same place. The second tap of a double tap on one landed on
 * the other, which had just been drawn under the finger, and undid it: the clock was running again (or paused
 * again) with nothing to show for it. A tap on the button that replaced the one just used is ignored for a moment. */
const CLOCK_BUTTON_GUARD_MS = 400;
let _clockButtonAt = 0, _clockButtonWas = '';
function clockButton(which){
  const now = Date.now();
  if(which !== _clockButtonWas && now - _clockButtonAt < CLOCK_BUTTON_GUARD_MS) return;
  _clockButtonAt = now;
  _clockButtonWas = which;
  return which === 'pause' ? pauseDraftClock() : resumeDraftClock();
}

/* "Undo last pick" takes back one pick per tap, and the page is redrawn with the button in the same place. Where the
 * undo is done at once (the pool kept on this phone, or a room that answers faster than a finger), the second tap of a
 * double tap took back a second pick. A second tap within a moment of the first is not another undo. */
const UNDO_TAP_GUARD_MS = 400;
let _undoTapAt = 0;
function undoTapped(){
  const now = Date.now();
  if(now - _undoTapAt < UNDO_TAP_GUARD_MS) return;
  _undoTapAt = now;
  return undoDraft();
}

async function pauseDraftClock(){
  if(!await requireAdmin()) return;
  const ds = S.ds;
  if(!ds.pickDeadline) return;
  const deadline = ds.pickDeadline.toMillis ? ds.pickDeadline.toMillis() : ds.pickDeadline;
  const remaining = Math.max(0, deadline - serverNow());
  ds.timerPaused = true;
  ds.pausedRemaining = remaining;
  ds.pickDeadline = null;
  stopDraftClock();
  saveState();
  render();
}

async function resumeDraftClock(){
  if(!await requireAdmin()) return;
  _beeped = false;
  const ds = S.ds;
  if(!ds.timerPaused) return;
  const deadline = new Date(serverNow() + (ds.pausedRemaining || ds.timerDuration * 1000));
  ds.pickDeadline = firebase.firestore.Timestamp.fromDate(deadline);
  ds.timerPaused = false;
  ds.pausedRemaining = null;
  startDraftClock();
  saveState();
  render();
}

/* The clock of a draft in progress is the one it was started with (ds.timerDuration); the buttons in Settings only
 * set what the NEXT draft starts with. The tapped button lit up all the same: "No Limit" tapped during a draft with
 * a clock left the auto-picks running, "60s" tapped during a draft without one started no clock, and nothing said
 * so. Returns the sentence that says it, or '' when no draft is in progress. */
function draftClockNote(){
  const ds = S.ds;
  if(!ds || !ds.started || ds.complete) return '';
  return 'The draft in progress keeps the clock it started with (' + (ds.timerDuration > 0 ? Number(ds.timerDuration) + ' seconds per pick' : 'no time limit') + '). This setting is for the next draft.';
}

async function setDraftClock(seconds){
  if(!await requireAdmin()) return;
  S.draftClockDuration = seconds;
  saveState();
  render();
  const note = draftClockNote();
  if(note) showToast(note + (S.ds.timerDuration > 0 && !S.ds.timerPaused ? ' To stop the clock now, tap "Pause clock" on the Draft tab.' : ''), 7000);
}

/* ── Bracket Page ── */
function renderBracket(c){
  const reg = S.bracketRegion;
  const _myId = getMyPlayerId();
  const _myP = _myId ? S.players.find(p => p.id === _myId) : null;
  c.innerHTML = `
    <div class="page-title">Bracket</div>
    <div class="tabs">
      ${REGIONS.map(r => `<button class="${reg===r?'on':''}" onclick="S.bracketRegion='${r}';render()">${r}${_myP ? `<sup>${S.teams.filter(t => t.region === r && _myP.teamIds.includes(t.id)).length}</sup>` : ''}</button>`).join('')}
      <button class="${reg==='ff'?'on':''}" onclick="S.bracketRegion='ff';render()">Final Four</button>
    </div>
    <div id="bracket-area"></div>`;
  if(reg === 'ff'){ renderFF(); return; }
  renderRegionBracket(reg);
}

function renderRegionBracket(region){
  const area = document.getElementById("bracket-area");
  const rTeams = S.teams.filter(t => t.region === region);
  if(rTeams.length < 16){
    area.innerHTML = `<div class="card"><p style="color:var(--g400);text-align:center;padding:20px">Need 16 teams in ${region} region to display bracket.</p></div>`;
    return;
  }

  const b = S.bracket[region];
  const rounds = [
    {name:'Round of 64', games:[0,1,2,3,4,5,6,7]},
    {name:'Round of 32', games:[8,9,10,11]},
    {name:'Sweet 16', games:[12,13]},
    {name:'Elite 8', games:[14]}
  ];

  let html = `<div class="bracket-wrap" data-region="${region}"><div class="bracket">`;
  for(let ri = 0; ri < rounds.length; ri++){
    const rd = rounds[ri];
    html += `<div class="round"><div class="round-header">${rd.name}</div>`;
    for(const gi of rd.games){
      const t0 = getTeamForSlot(region, gi, 0);
      const t1 = getTeamForSlot(region, gi, 1);
      const wid = b[gi];
      html += `<div class="gw"><div class="game">`;
      html += slotHTML(region, gi, t0, wid);
      html += slotHTML(region, gi, t1, wid);
      html += `</div></div>`;
    }
    html += `</div>`;
    if(ri < rounds.length - 1){
      const nextGames = rounds[ri+1].games;
      html += `<div class="conn">`;
      html += `<div style="height:27px"></div>`;
      for(let ni = 0; ni < nextGames.length; ni++){
        html += `<div class="conn-pair"><div class="conn-top"></div><div class="conn-bot"></div></div>`;
      }
      html += `</div>`;
    }
  }
  const rwId = b[14];
  const rw = rwId ? S.teams.find(t => t.id === rwId) : null;
  const _rwMyId = getMyPlayerId();
  const _rwMyP = _rwMyId ? S.players.find(p => p.id === _rwMyId) : null;
  const _rwMine = rw && _rwMyP && _rwMyP.teamIds.includes(rw.id);
  html += `<div class="round" style="min-width:120px;justify-content:center"><div class="round-header">Region Winner</div>
    <div class="gw ${_rwMine?'region-winner mine':''}"><div style="text-align:center;padding:12px">
      ${rw ? `${teamLogoHTML(rw, 28) ? `<div style="margin-bottom:4px">${teamLogoHTML(rw, 28)}</div>` : ''}<div style="font-size:11px;color:var(--gold);font-weight:800">${escapeHtml(rw.seed)}</div><div style="font-weight:800;font-size:14px">${escapeHtml(teamDisplayName(rw))}</div><div style="font-size:11px;color:var(--g400)">${escapeHtml(owner(rw.id))}</div>` : '<div style="color:var(--g300);font-size:13px">TBD</div>'}
    </div></div></div>`;
  html += `</div></div>`;
  area.innerHTML = html;
}

function slotHTML(region, gi, team, winnerId){
  if(!team) return `<div class="slot empty"><span class="tn">TBD</span></div>`;
  const isWinner = winnerId === team.id;
  const isLoser = winnerId && winnerId !== team.id;
  const ow = ownerOf(team.id);
  const myId = getMyPlayerId();
  const myPlayer = myId ? S.players.find(p => p.id === myId) : null;
  const isMine = myPlayer && myPlayer.teamIds.includes(team.id);
  return `<div class="slot ${isWinner?'winner':''} ${isLoser?'loser':''} ${isMine?'mine':''}"
    onclick="advanceTeam('${region}',${gi},'${team.id}')"
    oncontextmenu="clearBracketGame('${region}',${gi},event)"
    data-lp="r:${region}:${gi}">
    ${teamLogoHTML(team, 16)}<span class="sd">${escapeHtml(team.seed)}</span><span class="tn">${escapeHtml(teamDisplayName(team))}</span>${ow ? `<span class="ow" style="color:${isMine ? 'var(--gold)' : playerColor(ow.id)}">${escapeHtml(ownerCode(ow.name))}</span>` : ''}
  </div>`;
}

function renderFF(){
  const area = document.getElementById("bracket-area");
  const pairs = ffPairs();
  const pairLabels = pairs.map(p => `${p[0]} vs ${p[1]}`);

  const s1t0id = S.bracket[pairs[0][0]][14], s1t1id = S.bracket[pairs[0][1]][14];
  const s2t0id = S.bracket[pairs[1][0]][14], s2t1id = S.bracket[pairs[1][1]][14];
  const s1t0 = s1t0id ? S.teams.find(t => t.id === s1t0id) : null;
  const s1t1 = s1t1id ? S.teams.find(t => t.id === s1t1id) : null;
  const s2t0 = s2t0id ? S.teams.find(t => t.id === s2t0id) : null;
  const s2t1 = s2t1id ? S.teams.find(t => t.id === s2t1id) : null;
  const ff0 = S.bracket.ff[0], ff1 = S.bracket.ff[1], champ = S.bracket.ff[2];

  function ffSlot(team, ffIdx, winnerId){
    if(!team) return `<div class="ff-slot empty">TBD</div>`;
    const isW = winnerId === team.id;
    const isL = winnerId && winnerId !== team.id;
    const _myId = getMyPlayerId();
    const _myP = _myId ? S.players.find(p => p.id === _myId) : null;
    const _isMine = _myP && _myP.teamIds.includes(team.id);
    return `<div class="ff-slot ${isW?'winner':''} ${isL?'loser':''} ${_isMine?'mine':''}"
      onclick="advanceFF(${ffIdx},'${team.id}')"
      oncontextmenu="clearFFGame(${ffIdx},event)"
      data-lp="ff:${ffIdx}">
      ${teamLogoHTML(team, 20)}<span class="sd">${escapeHtml(team.seed)}</span>${escapeHtml(teamDisplayName(team))}<span style="margin-left:auto;font-size:10px;color:var(--g400)">${escapeHtml(owner(team.id))}</span></div>`;
  }

  const ff0t = ff0 ? S.teams.find(t => t.id === ff0) : null;
  const ff1t = ff1 ? S.teams.find(t => t.id === ff1) : null;
  const champt = champ ? S.teams.find(t => t.id === champ) : null;

  area.innerHTML = `
    <div class="ff-bracket">
      <div class="ff-side">
        <div><div style="font-size:11px;font-weight:700;color:var(--g400);margin-bottom:4px;text-transform:uppercase">${pairLabels[0]}</div>
          <div class="ff-game">${ffSlot(s1t0, 0, ff0)}${ffSlot(s1t1, 0, ff0)}</div></div>
        <div><div style="font-size:11px;font-weight:700;color:var(--g400);margin-bottom:4px;text-transform:uppercase">${pairLabels[1]}</div>
          <div class="ff-game">${ffSlot(s2t0, 1, ff1)}${ffSlot(s2t1, 1, ff1)}</div></div>
      </div>
      <div class="ff-conn"></div>
      <div class="ff-center">
        <div style="font-size:11px;font-weight:700;color:var(--g400);text-transform:uppercase;margin-bottom:4px">Championship</div>
        <div class="ff-game" style="min-width:170px">
          ${ffSlot(ff0t, 2, champ)}${ffSlot(ff1t, 2, champ)}
        </div>
        <div class="champ-box">
          <div class="champ-label">Champion</div>
          ${champt ? `${teamLogoHTML(champt, 32) ? `<div style="margin-bottom:4px">${teamLogoHTML(champt, 32)}</div>` : ''}<div class="champ-team">${seedBadge(champt.seed)} ${escapeHtml(teamDisplayName(champt))}</div><div class="champ-owner">${escapeHtml(owner(champt.id))}</div>` : '<div class="champ-team" style="color:var(--g300)">TBD</div>'}
        </div>
      </div>
    </div>
    `;
}

/* 64 teams rarely divide evenly among the players: with six players the first four get 11 teams and the last two
 * get 10 (the draft order simply ends when the teams run out). The roster strip on the Draft tab and the dots in
 * Standings were drawn for the LARGEST roster on every row, so a player with 10 teams was shown "10/11" with an
 * empty slot to the end of the draft, and in Standings a dark dot, the mark of an eliminated team, before a single
 * game was played. Each player's row now has as many places as that player has teams (or turns). */
function rosterTurns(pid){
  return ((S.ds && S.ds.order) || []).filter(id => id === pid).length;
}
/* One dot per team, lit while the team is alive. A roster of more than 16 teams (two or three players) is drawn as
 * 16 dots that show the share still alive; before, they stayed all lit until fewer than 16 teams were left. */
function aliveDotsHTML(alive, n){
  const len = Math.min(n, 16);
  const lit = n > 16 ? Math.ceil(alive / n * 16) : alive;
  return `<span class="alive-dots">${Array.from({length: len}, (_, k) => `<i class="${k < lit ? 'a' : ''}"></i>`).join('')}</span>`;
}

/* ── Standings Page ── */
function renderLeaderboard(c){
  const sc = withRanks(scores());
  const myId = getMyPlayerId();
  const dots = pid => { const p = S.players.find(p => p.id === pid); return p ? aliveDotsHTML(p.teamIds.filter(tid => !teamEliminated(tid)).length, p.teamIds.length) : ''; };
  c.innerHTML = `<div class="page-title">Standings<button class="text-btn" onclick="shareLeaderboard()">Share</button></div>
  <div class="kicker">Points<span>Alive \u00b7 Pts</span></div>
  <table class="list stand">${sc.map(s => `<tr class="${s.pid === myId ? 'me' : ''}"><td class="rk">${medalHTML(s.rank, s.tot)}</td>
    <td class="who">${playerDot(s.pid)}<b>${escapeHtml(s.name)}</b>${s.pid === myId ? ' <span class="you">you</span>' : ''}</td>
    <td class="num">${dots(s.pid)}</td>
    <td class="num tot">${s.tot}</td></tr>`).join('')}</table>
  <div class="kicker">By round<span></span></div>
  <table class="list byround"><tr><th></th><th>Player</th>${[1,2,3,4,5,6].map(r => `<th class="num">${ROUND_SHORT[r]}</th>`).join('')}</tr>
    ${sc.map(s => `<tr class="${s.pid === myId ? 'me' : ''}"><td class="rk">${medalHTML(s.rank, s.tot)}</td><td><b>${escapeHtml(s.name)}</b></td>${[1,2,3,4,5,6].map(r => `<td class="num${s.rp[r] ? '' : ' z'}">${s.rp[r] || '\u2014'}</td>`).join('')}</tr>`).join('')}</table>
  <p class="foot">Scoring: ${[1,2,3,4,5,6].map(r => `${ROUND_SHORT[r]} ${S.rp[r]}`).join(' \u00b7 ')}${S.ub ? ' \u00b7 upset bonus = seed difference' : ''}</p>`;
}

/* ── Settings Page ── */
function renderSettings(c){
  const pr = {doubling:{1:1,2:2,3:4,4:8,5:16,6:32}, linear:{1:1,2:2,3:3,4:4,5:5,6:6}, backLoaded:{1:1,2:2,3:4,4:8,5:20,6:40}, flat:{1:1,2:1,3:1,4:1,5:1,6:1}};
  const isP = k => JSON.stringify(S.rp) === JSON.stringify(pr[k]);
  c.innerHTML = `<div class="section-title">Scoring Settings</div><p class="section-desc">Customize point values. Changes apply immediately.</p>
  <div class="card" style="margin-bottom:14px"><span class="label">Presets</span>
    <div class="row" style="flex-wrap:wrap;margin-bottom:16px;gap:6px">
      <button class="preset-btn ${isP('doubling')?'active':''}" onclick="setPreset('doubling')">Doubling (1,2,4,8,16,32)</button>
      <button class="preset-btn ${isP('linear')?'active':''}" onclick="setPreset('linear')">Linear (1,2,3,4,5,6)</button>
      <button class="preset-btn ${isP('backLoaded')?'active':''}" onclick="setPreset('backLoaded')">Back-loaded (1,2,4,8,20,40)</button>
      <button class="preset-btn ${isP('flat')?'active':''}" onclick="setPreset('flat')">Flat (1 per round)</button></div>
    <span class="label">Points Per Round</span>
    <div class="grid-3">${[1,2,3,4,5,6].map(r => `<div><div style="font-size:12px;color:var(--g500);margin-bottom:4px">${RN[r]}</div><input type="number" id="rp${r}" value="${S.rp[r]}" style="width:100%" onchange="changeScoring(${r},this.value)"></div>`).join('')}</div></div>
  <div class="card" style="margin-bottom:14px"><div class="row" style="justify-content:space-between"><div><div style="font-weight:700;margin-bottom:4px">Upset Bonus</div><div style="font-size:13px;color:var(--g500)">Upsets award bonus = seed difference (e.g. 12 beats 5 = +7).</div></div>
    <button class="toggle ${S.ub?'on':'off'}" onclick="toggleUpsetBonus()"><span class="toggle-knob"></span></button></div></div>
  <div class="card"><span class="label">Preview</span><p style="font-size:13px;color:var(--g500);line-height:1.7">12-seed beats 5-seed in R64: Base <strong style="color:var(--gold)">${S.rp[1]}</strong>${S.ub ? ' + Upset <strong style="color:var(--gold)">7</strong>' : ''} = <strong>${S.rp[1]+(S.ub?7:0)} pts</strong></p></div>
  ${inviteCardHTML()}
  ${roomId ? `<div class="card" style="margin-bottom:14px"><span class="label">Admin Access</span>
    <div class="row" style="justify-content:space-between;align-items:center">
      <div><div style="font-weight:700;margin-bottom:4px">${adminUnlocked?'Unlocked':'Locked'}</div>
        <div style="font-size:13px;color:var(--g500)">${adminUnlocked?'You can edit players, teams, draft, and scoring.':'Enter PIN to make changes.'}</div></div>
      ${adminUnlocked ? `<button class="btn btn-secondary btn-sm" onclick="lockAdmin()">Lock</button>` : `<button class="btn btn-primary btn-sm" onclick="requireAdmin().then(ok=>{if(ok)render()})">Unlock</button>`}
    </div></div>` : ''}
  <div class="card" style="margin-bottom:14px"><span class="label">Draft Clock</span>
    <p style="font-size:13px;color:var(--g500);margin-bottom:10px">Time limit per pick. Auto-picks highest seed when time expires.</p>
    <div class="row" style="flex-wrap:wrap;gap:6px">
      ${[{v:0,l:'No Limit'},{v:60,l:'60s'},{v:90,l:'90s'},{v:120,l:'120s'}].map(o =>
        `<button class="preset-btn ${(S.draftClockDuration||0)===o.v?'active':''}" onclick="setDraftClock(${o.v})">${o.l}</button>`
      ).join('')}
    </div>${draftClockNote() ? `
    <p style="font-size:12px;color:var(--g500);margin-top:10px">${draftClockNote()}</p>` : ''}
  </div>
  <div class="card" style="margin-bottom:14px"><span class="label">Team Management</span>
    <p style="font-size:13px;color:var(--g500);margin-bottom:12px">Import or add tournament teams (${S.teams.length}/64 loaded).</p>
    ${S.teams.length === 0 ? `
      <div class="import-card" onclick="importFromNCAA()" id="ncaa-import">
        <h3>Import from NCAA.com</h3>
        <p>Auto-import all 64 tournament teams with seeds and regions from the official NCAA.com bracket.</p>
        <button class="btn btn-primary" id="ncaa-import-btn">Import ${S.year} Tournament Teams</button>
      </div>` : `
      <div style="margin-bottom:14px;display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-secondary btn-sm" id="ncaa-import-btn" onclick="importFromNCAA()">Re-Import from NCAA.com</button>
        <button class="btn btn-secondary btn-sm" onclick="checkPlayIns()">Check Play-in Results</button>
      </div>
      <div class="row" style="align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:14px">
        <div style="flex:1;min-width:160px"><div style="font-weight:700;font-size:13px">Final Four pairing</div><div style="font-size:12px;color:var(--g500)">Set from the NCAA.com bracket on import; it changes every year.</div></div>
        <select style="width:190px" onchange="setFinalFourPairing(this.value)">${FF_PAIRINGS.map((p, i) => `<option value="${i}" ${ffPairingIndex()===i?'selected':''}>${p[0][0]}–${p[0][1]} / ${p[1][0]}–${p[1][1]}</option>`).join('')}</select>
      </div>`}
    <div style="margin-bottom:14px"><span class="label">Bulk Import (Team, Seed, Region per line)</span>
      <textarea id="bt" rows="4" placeholder="Duke, 1, East\nAuburn, 1, South" style="width:100%"></textarea>
      <button class="btn btn-primary btn-sm" style="margin-top:8px" onclick="parseBulkImport()">Import</button></div>
    <div style="border-top:1px solid var(--g200);padding-top:14px"><span class="label">Add Single Team</span>
      <div class="row" style="align-items:end;gap:8px;flex-wrap:wrap">
        <div style="flex:1;min-width:140px"><span class="label" style="font-size:11px">Team Name</span><input id="tn" placeholder="e.g. Duke" maxlength="40" style="width:100%" onkeydown="if(event.key==='Enter')addTeam()"></div>
        <div style="width:75px"><span class="label" style="font-size:11px">Seed</span><select id="ts" style="width:100%">${SEEDS.map(s => `<option value="${s}">#${s}</option>`).join('')}</select></div>
        <div style="width:110px"><span class="label" style="font-size:11px">Region</span><select id="tr" style="width:100%">${REGIONS.map(r => `<option value="${r}">${r}</option>`).join('')}</select></div>
        <button class="btn btn-primary" onclick="addTeam()">Add</button></div></div>
    ${S.teams.length > 0 ? `<div style="border-top:1px solid var(--g200);margin-top:14px;padding-top:14px;text-align:right"><button class="btn btn-danger btn-sm" onclick="clearAllTeams()">Clear All Teams</button></div>` : ''}</div>
  <div class="card" style="margin-bottom:14px"><div class="row" style="justify-content:space-between;align-items:center"><div><div style="font-weight:700;margin-bottom:4px">Year</div><div style="font-size:13px;color:var(--g500)">Auto-detected: ${S.year}</div></div>
    <input type="number" id="yr" value="${S.year}" style="width:90px" onchange="changeYear(this.value)"></div></div>
  <div class="card" style="border-color:var(--red)"><span class="label" style="color:var(--red)">Danger Zone</span>
    <div class="row" style="justify-content:space-between;align-items:center">
      <div><div style="font-weight:700;margin-bottom:4px">New Tournament</div><div style="font-size:13px;color:var(--g500)">Delete this room and start fresh.</div></div>
      <button class="btn btn-danger btn-sm" onclick="resetAll()">New Tournament</button>
    </div></div>`;
}

async function changeYear(v){
  if(!await requireAdmin()){ render(); return; } // redraw so the field shows the value the room has again, not the refused edit
  S.year = Number(v) || tournamentYear();
  saveState();
  await tapThrough(); // see there
  render();
}

async function clearAllTeams(){
  if(!await requireAdmin()) return;
  const locked = teamEditBlockedReason();
  if(locked){ showToast(locked); return; }
  if(!await appConfirm('Clear all teams?', { title: 'Clear Teams', danger: true, confirmLabel: 'Clear All' })) return;
  const lockedNow = teamEditBlockedReason(); // the dialog may have sat open while the draft started elsewhere
  if(lockedNow){ showToast(lockedNow); return; }
  S.teams = [];
  saveState();
  render();
}

/* A points box or the year box saves when it is left, and it is usually left by tapping the next thing: the next
 * box, a preset, another tab. The save redrew the page in the middle of that tap, so the thing tapped was replaced
 * under the finger: the next box did not get the cursor and the keyboard closed. The value is still saved at once;
 * only the redraw waits until the tap is through. The boxes have ids, so the redraw gives the focus back to the box
 * that was tapped (render() keeps the focused box by its id). */
function tapThrough(){
  return new Promise(resolve => setTimeout(resolve, 0));
}

async function changeScoring(r, v){
  if(!await requireAdmin()){ render(); return; } // redraw so the field shows the value the room has again, not the refused edit
  S.rp[r] = Number(v) || 0;
  saveState();
  await tapThrough(); // see there
  render();
}

async function toggleUpsetBonus(){
  if(!await requireAdmin()) return;
  S.ub = !S.ub;
  saveState();
  render();
}

async function setPreset(k){
  if(!await requireAdmin()) return;
  const pr = {doubling:{1:1,2:2,3:4,4:8,5:16,6:32}, linear:{1:1,2:2,3:3,4:4,5:5,6:6}, backLoaded:{1:1,2:2,3:4,4:8,5:20,6:40}, flat:{1:1,2:1,3:1,4:1,5:1,6:1}};
  S.rp = {...pr[k]};
  saveState();
  render();
}

