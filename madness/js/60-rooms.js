/* ── State Persistence ── */
const VIEW_LOCAL = ['phase','bracketRegion','fr','fs','liveScoresDate','liveScoresFilter'];

let _isRemoteUpdate = false;
let _firestoreWriteTimer = null;
// Serialized shared state as last written to, or applied from, Firestore. A snapshot carrying the
// same string has nothing new (it is the echo of our own write, or a metadata-only change), so
// _applyRoomSnapshot skips the JSON.parse + full render for it.
let _lastSyncedState = null;
// The shared part of S, serialised from S itself, as of the last snapshot applied or write sent. A save that
// finds it unchanged (a tab switch, a Live filter: view-only keys) has nothing to send. Writing anyway cost a
// document write plus a snapshot on every phone in the room, and it sent this phone's whole copy of the room:
// a phone that was behind (offline, just woken) rolled everyone back to its old copy by switching tabs.
let _sharedAtSync = null;
function _sharedJson(){
  const shared = {};
  for(const k in S){ if(!VIEW_LOCAL.includes(k)) shared[k] = S[k]; }
  return JSON.stringify(shared);
}
// Newest snapshot that arrived while a pick transaction was in flight ({gen, doc}); see replayDroppedSnapshot.
let _droppedDuringPick = null;
function _debouncedFirestoreWrite(){
  clearTimeout(_firestoreWriteTimer);
  const target = _writeTimerRoom = roomId; // the room this change was made in
  _firestoreWriteTimer = setTimeout(() => {
    _firestoreWriteTimer = null;
    // Only write into the room the change belongs to. roomId is read again here because goHome +
    // rejoin inside the 800 ms window used to push the previous room's (or a stale cached) state
    // into the newly entered room.
    if(!roomId || roomId !== target || _isRemoteUpdate) return;
    _writeSharedState();
  }, 800);
}

/* Write the shared (non-view) part of S to the current room's document now. */
function _writeSharedState(){
  const json = _sharedJson();
  if(json === _sharedAtSync) return; // nothing shared changed since the last sync
  _sharedAtSync = json;
  _lastSyncedState = json;
  db.collection("rooms").doc(roomId).set({
    state: json,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
  }, {merge: true}).catch(e => {
    if(_sharedAtSync === json) _sharedAtSync = null; // not written: the next save sends it again
    console.warn("Firestore write error:", e);
    showToast("Sync error \u2014 changes saved locally");
  });
}

/* Send a pending debounced write right away. Call BEFORE roomId or S change (goHome), so the last
 * edit made in a room reaches that room instead of being dropped or landing in the next one. */
function flushFirestoreWrite(){
  if(_firestoreWriteTimer === null) return;
  clearTimeout(_firestoreWriteTimer);
  _firestoreWriteTimer = null;
  if(roomId && !_isRemoteUpdate) _writeSharedState();
}

function saveState(){
  try { localStorage.setItem(stateKey(), JSON.stringify(S)); } catch(e){}
  if(roomId && !_isRemoteUpdate) _debouncedFirestoreWrite();
}

/* The app goes to the background (another app, the home screen, the screen locked). Timers are paused there, so
 * a change made in the last 800 ms was only sent when the app was opened again, and never when it was closed
 * from the app switcher instead. The waiting save is sent now: the same checks as the timer, just earlier. */
let _writeTimerRoom = null; // the room the waiting save belongs to
function sendWaitingSaveOnHide(){
  if(_firestoreWriteTimer === null) return;
  clearTimeout(_firestoreWriteTimer);
  _firestoreWriteTimer = null;
  if(!roomId || roomId !== _writeTimerRoom || _isRemoteUpdate) return;
  _writeSharedState();
}
document.addEventListener('visibilitychange', () => { if(document.visibilityState === 'hidden') sendWaitingSaveOnHide(); });

/* Replace S with the defaults plus whatever this room (or offline play) last cached locally. */
function loadState(){
  S = defaultState();
  try {
    const s = localStorage.getItem(stateKey());
    if(s) Object.assign(S, JSON.parse(s));
    sanitizeSharedState(S);
    // A day picked on the Live tab is a look back, not a setting. It is stored with the rest of the view state,
    // and restoring it opened the Live tab on that old day in every later session (and this phone then never
    // processed today's finals). A new session starts on today; the filter and the tab are still remembered.
    S.liveScoresDate = '';
    // Reconstruct Firestore Timestamp from serialized JSON
    if(S.ds && S.ds.pickDeadline && typeof S.ds.pickDeadline === 'object' && S.ds.pickDeadline.seconds){
      S.ds.pickDeadline = new firebase.firestore.Timestamp(S.ds.pickDeadline.seconds, S.ds.pickDeadline.nanoseconds || 0);
    }
  } catch(e){}
}

/* ── Room Management ── */
/* One at a time. Create first asks the server whether the name is free, which takes a second or two on a phone
 * with nothing on the screen changing: a second tap (or Enter again) started a second run and a second "Set Admin
 * PIN" prompt under the first. Answering both created the room with the first PIN and then, with the second,
 * blanked this phone's copy, replaced the invite code it remembers and said the name "was just taken". */
let _createInFlight = false;
async function createRoom(){
  if(_createInFlight) return;
  _createInFlight = true;
  try { return await _createRoomNow(); } finally { _createInFlight = false; }
}
async function _createRoomNow(){
  const nameInput = document.getElementById("room-name");
  const raw = nameInput ? nameInput.value.trim() : '';
  if(!raw){ await appAlert("Enter a room name."); return; }
  const code = raw.toUpperCase().replace(/[^A-Z0-9]/g,'');
  if(code.length < 2 || code.length > 20){ await appAlert("Room name must be 2-20 letters/numbers."); return; }
  // Courtesy check only (offline with nothing cached it rejects; the transaction below is the real guard).
  const existing = await db.collection("rooms").doc(code).get().catch(() => ({ exists: false }));
  if(existing.exists){ await appAlert("That room name is already taken. Try another."); return; }
  const pin = await appPrompt("Set a 4-digit admin PIN to protect editing:", { title: 'Set Admin PIN', placeholder: '4-digit PIN' });
  if(pin == null) return; // Cancel (or a tap outside the box) is not a wrong PIN: no alert
  if(!pin || !/^\d{4}$/.test(pin.trim())){ await appAlert("PIN must be exactly 4 digits."); return; }
  const hashedPin = await hashPin(pin.trim());
  roomId = code;
  const url = new URL(window.location);
  url.searchParams.set("room", code);
  window.history.replaceState({}, "", url);
  // A new room starts blank. loadState() brought back whatever this phone had cached under the same code (last
  // year's pool of that name, since removed from the server) and created the "new" room with its players, picks
  // and finished draft.
  S = defaultState();
  if(!S.bracket) S.bracket = {South:Array(15).fill(null), East:Array(15).fill(null), Midwest:Array(15).fill(null), West:Array(15).fill(null), ff:Array(3).fill(null)};
  if(!S.bracketRegion) S.bracketRegion = "South";
  if(!S.games) S.games = [];
  syncGames();
  S.joinKey = newJoinKey();
  rememberJoinKey(code, S.joinKey);
  // Create inside a transaction: the get() above is only a courtesy check. If someone else grabbed the
  // same code in the meantime, their room (and admin PIN) must not be overwritten.
  const ref = db.collection("rooms").doc(code);
  let created = false, failure = null;
  // The new room is this text, whatever is on the screen when the server answers (see below).
  const blankRoom = JSON.stringify(S);
  try {
    created = await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      // Firestore runs this function again when the answer to the save did not come back, even when the save had
      // landed: the room found then is the one this Create made a second ago, and it said "just taken" about it.
      // It is this Create's own when it holds the PIN text made above (salted: no two are alike).
      if(snap.exists){ const d = typeof snap.data === 'function' ? snap.data() : null; return !!(d && d.adminPin) && d.adminPin === hashedPin; }
      tx.set(ref, { adminPin: hashedPin, state: blankRoom, updatedAt: firebase.firestore.FieldValue.serverTimestamp() });
      return true;
    });
  } catch(e){ console.warn("Room create error:", e); failure = e; }
  // The server took a moment and the lobby was still on the screen: the person opened another pool (or the offline
  // one) meanwhile. That pool stays as it is. Before, it was handed the new room's commissioner controls and the
  // new room was created as a copy of it.
  if(roomId !== code){
    if(created){
      try { localStorage.setItem('mm4_admin_' + code, String(Date.now())); } catch(e){}
      saveRecentRoom(code);
      showToast('Room ' + code + ' was created. Find it under "Your Tournaments".');
    } else showToast(failure ? 'Room ' + code + ' could not be created. Try again from the lobby.' : 'The room name ' + code + ' was just taken.');
    return;
  }
  if(!created){
    roomId = null;
    loadState();
    url.searchParams.delete("room");
    window.history.replaceState({}, "", url);
    await appAlert(failure ? "Couldn't create the room (offline?). Check your connection and try again." : "That room name was just taken. Try another.");
    return;
  }
  unlockAdmin();
  connectToRoom(code);
  render();
}

function joinRoom(){
  const code = sanitizeRoomCode(document.getElementById("room-code").value);
  if(!code){ showToast('Room code must be 2-20 letters or numbers'); return; }
  roomId = code;
  _typedRoomCode = code; // (_applyRoomSnapshot: a typed code that is not found goes back into this box)
  const url = new URL(window.location);
  url.searchParams.set("room", code);
  window.history.replaceState({}, "", url);
  loadState();
  checkAdminSession();
  guardEntryTaps(); // the page is drawn at once here too: see there
  connectToRoom(code);
  render();
  startLiveIfShown();
}

function connectToRoom(code){
  if(unsubRoom) unsubRoom();
  saveRecentRoom(code);
  const gen = ++_roomGeneration;
  _awaitingRoom = true;
  _lastSyncedState = null; // never let the previous room's string suppress this room's first snapshot
  // What this phone holds on entering a room is its cached copy of that room (or the state createRoom has just
  // written), not an edit: with no snapshot yet (offline, nothing in Firestore's cache) a tab switch must not send it.
  _sharedAtSync = _sharedJson();
  _droppedDuringPick = null;
  unsubRoom = db.collection("rooms").doc(code).onSnapshot(doc => {
    if(gen !== _roomGeneration) return; // stale listener
    // Calibrate the draft clock against Firestore's clock (defined in 80-pages.js; unit tests load this file alone).
    if(typeof noteServerTime === 'function') noteServerTime(doc);
    // A pick transaction is currently writing — drop this snapshot.
    // Our transaction commit will deliver its own snapshot with the post-pick state shortly.
    if(_pickInFlight){ _droppedDuringPick = { gen, doc }; return; }
    _applyRoomSnapshot(doc);
  }, err => {
    console.warn("Firestore listen error:", err);
    showToast("Connection error \u2014 working offline");
  });
}

/* Apply the newest snapshot dropped while a pick transaction was in flight. pickTeam calls this once the
 * transaction settles. Without it, a failed pick (team just taken, turn moved on) left the UI on the
 * pre-snapshot state until someone else changed the room, and a commit whose watch update arrived before
 * the transaction promise resolved was dropped the same way. The _lastSyncedState guard makes replaying
 * a snapshot we have since applied free. */
function replayDroppedSnapshot(){
  const d = _droppedDuringPick;
  _droppedDuringPick = null;
  if(!d || d.gen !== _roomGeneration || _pickInFlight) return;
  _applyRoomSnapshot(d.doc);
}

let _typedRoomCode = null; // the code joinRoom was last given, until its room answers "not found" (see there)
function _applyRoomSnapshot(doc){
  if(!doc.exists){
    // Offline with nothing cached: wait for the server instead of deciding the room is gone.
    if(doc.metadata && doc.metadata.fromCache) return;
    // Unknown code (typo or deleted room). Never create it from here: that used to upload whatever
    // state was in memory (usually the previous room's players and picks) under the new code.
    const code = roomId;
    forgetRecentRoom(code);
    goHome();
    // The lobby goHome has just drawn has an empty join box: the code goes back in, so a typing mistake is one
    // letter to fix instead of the whole code again. Only a code typed into that box (joinRoom): a pool tapped
    // under "Your Tournaments" that is gone leaves it empty. A box typed into meanwhile is left alone.
    const box = !roomId && _typedRoomCode === code && typeof document !== 'undefined' && document.getElementById('room-code');
    _typedRoomCode = null;
    if(box && !box.value) box.value = code;
    showToast('Room ' + code + ' not found');
    return;
  }
  _awaitingRoom = false;
  const data = doc.data();
  if(!data || !data.state) return;
  // Firestore delivers our own write back twice (latency-compensated, then server-acked with the
  // real updatedAt). Both carry the exact string we wrote, so neither needs a parse or a redraw.
  if(data.state === _lastSyncedState) return;
  _lastSyncedState = data.state;
  _isRemoteUpdate = true; // gates saveState's Firestore write; MUST clear even if the parse or render throws
  try {
    const local = {};
    for(const k of VIEW_LOCAL) local[k] = S[k];
    const remote = JSON.parse(data.state);
    Object.assign(S, remote, local);
    sanitizeSharedState(S);
    if(S.ds && S.ds.pickDeadline && typeof S.ds.pickDeadline === 'object' && S.ds.pickDeadline.seconds){
      S.ds.pickDeadline = new firebase.firestore.Timestamp(S.ds.pickDeadline.seconds, S.ds.pickDeadline.nanoseconds || 0);
    }
    _sharedAtSync = _sharedJson(); // taken from S (after sanitising), so it compares cleanly against S later
    // The offline copy is a convenience; a full storage must not stop the screen from updating.
    try { localStorage.setItem(stateKey(), JSON.stringify(S)); } catch(e){}
    render();
    updateAppBadge();
    if('Notification' in window && Notification.permission === 'granted') initFCM().catch(() => {});
  } finally {
    _isRemoteUpdate = false;
  }
}

function getRecentRooms(){
  try {
    const rooms = JSON.parse(localStorage.getItem('mm4_rooms') || '[]');
    // Codes saved before the URL/Join box were sanitised may be junk; the lobby puts them inside an
    // inline onclick string, so only clean codes get a button (escapeHtml decodes back to a quote there).
    return rooms.filter(r => r && typeof r.code === 'string' && sanitizeRoomCode(r.code) === r.code).slice(0, 5);
  } catch(e){ return []; }
}

function saveRecentRoom(code){
  try {
    let rooms = JSON.parse(localStorage.getItem('mm4_rooms') || '[]');
    _newlyListedRoom = rooms.some(r => r && r.code === code) ? null : code;
    rooms = rooms.filter(r => r.code !== code);
    rooms.unshift({ code, ts: Date.now() });
    localStorage.setItem('mm4_rooms', JSON.stringify(rooms.slice(0, 10)));
  } catch(e){}
}

/* A code typed into "Join a Room" is listed the moment it is entered (connectToRoom), before anybody knows whether
 * the room exists. "Room … not found" takes a mistyped one off again, but only once the server has answered: left
 * before that (a weak signal, "Switch Tournament" on the loading screen) it stayed under "Your Tournaments" as a
 * pool nobody has ever been in. A code that was not on the list before this visit and has not answered by the time
 * the person goes home is taken off again. A pool that was already listed stays, answered or not. */
let _newlyListedRoom = null;
function forgetUnansweredRoom(){
  if(roomId && _awaitingRoom && _newlyListedRoom === roomId) forgetRecentRoom(roomId);
  _newlyListedRoom = null;
}

/* One-time migration from the single "mm4" key. Before per-room keys, "mm4" held the cached copy of
 * whichever room was open last. Move it under that room's key so the user keeps their cache and
 * Play Offline does not open on the old room's players and picks. Leave it alone when there is no
 * recent room (then it really is offline state). */
function migrateLegacyStateKey(){
  try {
    if(localStorage.getItem('mm4_state_migrated')) return;
    const legacy = localStorage.getItem('mm4');
    const rooms = JSON.parse(localStorage.getItem('mm4_rooms') || '[]');
    const last = rooms[0] && rooms[0].code;
    if(legacy && last){
      if(!localStorage.getItem('mm4_state_' + last)) localStorage.setItem('mm4_state_' + last, legacy);
      localStorage.removeItem('mm4');
    }
    localStorage.setItem('mm4_state_migrated', '1');
  } catch(e){}
}
migrateLegacyStateKey(); // runs once at load, before boot reads any cache

/* A pool opened from "Your Tournaments" is drawn at once, from the copy this phone kept, right where the finger is.
 * The second tap of a double tap on the pool's name landed on that page: for an unlocked commissioner whose last tab
 * was the bracket it set a winner, on the draft page it opened a "Draft …?" dialog or switched the region filter.
 * Taps on the page are dropped for the first moment after a pool is opened this way. */
const ENTRY_TAP_GUARD_MS = 350; // longer than a double tap, shorter than anybody finds something to tap
function guardEntryTaps(){
  const app = typeof document !== 'undefined' && document.getElementById ? document.getElementById('app') : null;
  if(!app || typeof app.addEventListener !== 'function') return;
  const until = Date.now() + ENTRY_TAP_GUARD_MS;
  const drop = e => {
    if(Date.now() < until){ e.stopImmediatePropagation(); e.preventDefault(); }
    else app.removeEventListener('click', drop, true);
  };
  app.addEventListener('click', drop, true);
}

function forgetRecentRoom(code){
  try {
    const rooms = JSON.parse(localStorage.getItem('mm4_rooms') || '[]').filter(r => r && r.code !== code);
    localStorage.setItem('mm4_rooms', JSON.stringify(rooms));
  } catch(e){}
}

/* A room entered from the lobby opens on the tab this phone last used in it. When that is the Live tab, start
 * its score updates: navigate() normally does, and entering a room does not go through navigate(). Only once
 * the app shell is up (not behind the join screen), like the same step at page load (90-boot.js). */
function startLiveIfShown(){
  if(S.phase === 'live' && document.getElementById('c')) startLiveRefresh();
}

function rejoinRoom(code){
  code = sanitizeRoomCode(code);
  if(!code) return;
  roomId = code;
  const url = new URL(window.location);
  url.searchParams.set("room", code);
  window.history.replaceState({}, "", url);
  loadState();
  checkAdminSession();
  guardEntryTaps(); // before the page is drawn: see there
  connectToRoom(code);
  render();
  startLiveIfShown();
}

function renderLobby(){
  const recent = getRecentRooms();
  document.getElementById("app").innerHTML = `
    <div class="lobby">
      ${appTitleHTML()}
      <p class="lobby-sub">Create or join a room to sync brackets with friends in real time.</p>
      ${recent.length > 0 ? `
      <div class="lobby-card">
        <h3>Your Tournaments</h3>
        <p>Rejoin a tournament you've been in.</p>
        <div style="display:flex;flex-direction:column;gap:6px">
          ${recent.map(r => `<button class="btn btn-primary" style="width:100%;justify-content:center" onclick="rejoinRoom('${escapeHtml(r.code)}')">${escapeHtml(r.code)}</button>`).join('')}
        </div>
      </div>
      <div class="lobby-or">\u2014 or \u2014</div>` : ''}
      <div class="lobby-card">
        <h3>Create a Room</h3>
        <p>Choose a name for your room and share it with friends.</p>
        <div class="row" style="gap:8px">
          <input id="room-name" placeholder="Room name..." style="flex:1;text-transform:uppercase" onkeydown="if(event.key==='Enter')createRoom()">
          <button class="btn btn-primary" onclick="createRoom()">Create</button>
        </div>
      </div>
      <div class="lobby-or">\u2014 or \u2014</div>
      <div class="lobby-card">
        <h3>Join a Room</h3>
        <p>Enter a room code to join an existing tournament.</p>
        <div class="row" style="gap:8px">
          <input id="room-code" placeholder="Room code..." style="flex:1;text-transform:uppercase" onkeydown="if(event.key==='Enter')joinRoom()">
          <button class="btn btn-primary" onclick="joinRoom()">Join</button>
        </div>
      </div>
      <div style="margin-top:24px;border-top:1px solid var(--g200);padding-top:20px">
        <button class="btn btn-secondary" onclick="startLocal()">Play Offline Instead</button>
      </div>
      ${legalLinksHTML()}
    </div>`;
  repositionInstallBanner();
}

function startLocal(){
  roomId = null;
  const page = document.getElementById("app"); // the lobby goes first: render() leaves a lobby on screen alone
  if(page) page.innerHTML = "";
  const url = new URL(window.location);
  url.searchParams.delete("room");
  window.history.replaceState({}, "", url);
  loadState();
  // No room, no PIN: whoever holds this phone runs the offline pool. Without this the offline pages had no "Add
  // player", no "Start Draft" and no way to unlock them (the PIN question is skipped when there is no room), unless
  // the phone happened to come straight from a pool where the PIN had been entered.
  adminUnlocked = true;
  guardEntryTaps(); // the offline page is drawn at once, under the finger: see there
  render();
}

