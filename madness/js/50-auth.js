/* ── Security: SHA-256 Hashing (salted) ── */
function generateSalt(len = 16) {
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
}

async function rawHash(input) {
  const data = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer), b => b.toString(16).padStart(2, '0')).join('');
}

async function hashPin(pin) {
  const salt = generateSalt();
  const hash = await rawHash(salt + pin);
  return salt + ':' + hash;
}

async function verifyPin(pin, stored) {
  // New salted format: "salt:hash"
  if (stored.includes(':')) {
    const [salt, hash] = stored.split(':');
    return (await rawHash(salt + pin)) === hash;
  }
  // Legacy unsalted 64-char hex hash — verify then migrate
  return (await rawHash(pin)) === stored;
}

async function migratePin(pin) {
  return await hashPin(pin);
}

/* ── Admin PIN Protection ── */
let adminUnlocked = false;

const ADMIN_SESSION_HOURS = 4;
function adminSessionKey(){ return roomId ? 'mm4_admin_' + roomId : null; }

/* Another window of this browser changed the stored admin session of the pool on screen ("Lock" there, the PIN
 * entered there, or the site's stored data cleared). Each window keeps its own unlocked mark, so until now a
 * second window stayed unlocked after "Lock" until it was reloaded. The stored session is read again, as a
 * reload would. With no pool open there is nothing to do: the offline pool has no PIN. */
function adminSessionChangedElsewhere(e){
  if(!roomId || !e) return;
  if(e.key !== null && e.key !== adminSessionKey()) return;
  const was = adminUnlocked;
  checkAdminSession();
  if(adminUnlocked !== was) render();
}
if(typeof window !== 'undefined' && window && typeof window.addEventListener === 'function'){
  window.addEventListener('storage', adminSessionChangedElsewhere);
}

function checkAdminSession(){
  if(!roomId){ adminUnlocked = false; return; }
  const k = adminSessionKey();
  if(!k){ adminUnlocked = false; return; }
  try {
    const raw = localStorage.getItem(k);
    if(!raw){ adminUnlocked = false; return; }
    const ts = Number(raw);
    if(Date.now() - ts > ADMIN_SESSION_HOURS * 3600 * 1000){
      localStorage.removeItem(k);
      adminUnlocked = false;
    } else {
      adminUnlocked = true;
    }
  } catch(e){ adminUnlocked = false; }
}

function unlockAdmin(){
  adminUnlocked = true;
  const k = adminSessionKey();
  // Storage full: stay unlocked in memory for this page; the PIN is simply asked again after a reload.
  if(k){ try { localStorage.setItem(k, String(Date.now())); } catch(e){} }
}

function lockAdmin(){
  adminUnlocked = !roomId; // offline there is no PIN to lock behind: see startLocal
  const k = adminSessionKey();
  // Storage refused altogether (a browser set to block all site data): nothing was stored, the page still locks.
  if(k){ try { localStorage.removeItem(k); } catch(e){} }
  render();
}

let _pinFailCount = 0;

/* Store a room PIN from an older format in the current one. Not awaited: with no connection set() only settles
 * once the server has the write, so waiting for it left a correct PIN hanging on a spinner-less screen, and a
 * refused write threw away a correct entry. The old format keeps working until the upgrade lands. */
function _upgradeStoredPin(room, hashed){
  db.collection("rooms").doc(room).set({ adminPin: hashed, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true })
    .catch(e => console.warn('requireAdmin: PIN format upgrade not saved', e));
}

/* True only when a stored session exists and is older than the 4 h window. */
function adminSessionExpired(){
  const k = adminSessionKey();
  if(!k) return false;
  try {
    const raw = localStorage.getItem(k);
    if(!raw) return false;
    return Date.now() - Number(raw) > ADMIN_SESSION_HOURS * 3600 * 1000;
  } catch(e){ return false; }
}

async function requireAdmin(){
  if(!roomId) return true;
  // A tab left open past the 4 h window stays unlocked in memory; drop it so the PIN is asked again.
  if(adminUnlocked && adminSessionExpired()) checkAdminSession();
  if(adminUnlocked) return true;
  // One PIN question at a time. Before the prompt shows, the room is read (a second or two on a phone) and, after
  // a wrong PIN, there is a pause of up to 8 s, all with nothing on the screen: every further tap in that time
  // started its own question and the prompts piled up, each one running its action when answered. A tap while a
  // question is open is answered like a cancelled prompt.
  if(_adminAskInFlight) return false;
  _adminAskInFlight = true;
  try { return await _askAdminPin(); } finally { _adminAskInFlight = false; }
}
let _adminAskInFlight = false;
async function _askAdminPin(){
  // The question belongs to the pool it was asked in. It waits with nothing on the screen (the read below, the
  // pause after a wrong PIN): when the person had gone Home and opened another pool by the time it finished, that
  // pool was unlocked by this pool's PIN, and a PIN kept in an older format was saved again to that pool. Once
  // the pool on screen is another one, the question ends as if it had been cancelled.
  const asked = roomId;
  let doc;
  try {
    doc = await db.collection("rooms").doc(asked).get();
  } catch(e){
    console.warn('requireAdmin: could not read the room', e);
    showToast("Can't verify the PIN right now. Check your connection and try again.");
    return false;
  }
  if(roomId !== asked) return false;
  const data = doc.exists ? doc.data() : null;
  if(!data || !data.adminPin){
    const pin = await appPrompt("This room has no admin PIN yet.\nSet a 4-digit PIN to protect editing:", { title: 'Set Admin PIN', placeholder: '4-digit PIN' });
    if(pin == null) return false; // Cancel (or a tap outside the box) is not a wrong PIN: no alert
    if(!pin || !/^\d{4}$/.test(pin.trim())){ await appAlert("PIN must be exactly 4 digits."); return false; }
    const hashed = await hashPin(pin.trim());
    // Two devices can both see "no PIN yet". The first PIN written wins; the other device is told and asked for it,
    // instead of silently replacing the commissioner's PIN with its own.
    const ref = db.collection("rooms").doc(asked);
    let alreadySet = false;
    try {
      await db.runTransaction(async (tx) => {
        const cur = await tx.get(ref);
        const d = cur.exists ? cur.data() : null;
        // (Run again by Firestore after a lost answer, this finds the PIN it saved itself a second ago: salted, so
        // only this very save can have written the same text. That is not "someone else".)
        if(d && d.adminPin){ alreadySet = d.adminPin !== hashed; return; }
        tx.set(ref, { adminPin: hashed, updatedAt: firebase.firestore.FieldValue.serverTimestamp() }, { merge: true });
      });
    } catch(e){
      console.warn('requireAdmin: could not save the PIN', e);
      showToast("Couldn't save the PIN. Check your connection and try again.");
      return false;
    }
    if(alreadySet){
      await appAlert("Someone else just set this room's admin PIN. Enter that PIN to continue.");
      if(roomId !== asked) return false;
      return _askAdminPin();
    }
    if(roomId !== asked) return false;
    unlockAdmin();
    return true;
  }

  // Rate-limit: exponential backoff after failures
  if (_pinFailCount > 0) {
    const delay = Math.min(1000 * Math.pow(2, _pinFailCount - 1), 8000);
    await new Promise(r => setTimeout(r, delay));
    if(roomId !== asked) return false;
  }

  const entry = await appPrompt("Enter 4-digit admin PIN:", { title: 'Admin PIN' });
  if(!entry) return false;
  if(roomId !== asked) return false;

  /* Legacy plaintext PIN migration (no colon, not 64 hex chars) */
  if(!data.adminPin.includes(':') && data.adminPin.length !== 64){
    if(entry.trim() === data.adminPin){
      _upgradeStoredPin(asked, await hashPin(entry.trim()));
      _pinFailCount = 0;
      if(roomId !== asked) return false;
      unlockAdmin();
      return true;
    }
    _pinFailCount++;
    await appAlert("Incorrect PIN.");
    return false;
  }

  const ok = await verifyPin(entry.trim(), data.adminPin);
  if(ok){
    // Migrate unsalted hash to salted on successful verify
    if(!data.adminPin.includes(':')){
      _upgradeStoredPin(asked, await migratePin(entry.trim()));
    }
    _pinFailCount = 0;
    if(roomId !== asked) return false;
    unlockAdmin();
    return true;
  }
  _pinFailCount++;
  await appAlert("Incorrect PIN.");
  return false;
}

/* ── Player Identity ── */
// Seat remembered for this page when localStorage refuses the write (storage full): without it the next render
// found no id, showed the join screen again, and the person claimed the same seat in a loop.
let _myIdFallback = {}; // room -> player id
function getMyPlayerId(){
  if(!roomId) return null;
  try { return localStorage.getItem('mm4_me_' + roomId) || _myIdFallback[roomId] || null; } catch(e){ return _myIdFallback[roomId] || null; }
}
function setMyPlayerId(id){
  if(!roomId) return;
  try { localStorage.setItem('mm4_me_' + roomId, id); } catch(e){ _myIdFallback[roomId] = id; }
}

/* The seat `id` as the room has it now, or null when it is gone or its PIN / passphrase is no longer the one `was`
 * had. claimPlayer waits on prompts, and every room update replaces S.players with new objects: the player it
 * looked up before a prompt is by then usually a copy that is no longer part of S. */
function _seatNow(id, was){
  const now = (S.players || []).find(p => p && p.id === id);
  return now && now.pinHash === was.pinHash && now.passphraseHash === was.passphraseHash ? now : null;
}

/* Wrong player PINs in a row make the next try wait, much as a wrong admin PIN does: one slip is free, then 1 s,
   2, 4, at most 8. The wait is looked at when a name is tapped, so nothing sits waiting with a page on screen.
   A correct PIN clears it. */
const PLAYER_PIN_WAIT_MAX_MS = 8000;
let _playerPinFails = 0;
let _playerPinWaitUntil = 0;

async function claimPlayer(id){
  const player = S.players.find(p => p.id === id);
  if(!player) return;
  // If player has a PIN hash, require PIN entry
  if(player.pinHash){
    const waitMs = _playerPinWaitUntil - Date.now();
    if(waitMs > 0 && waitMs <= PLAYER_PIN_WAIT_MAX_MS){ // a longer wait is a clock that was set back, not a wait
      const s = Math.ceil(waitMs / 1000);
      showToast('Wrong PIN. Try again in ' + s + (s === 1 ? ' second.' : ' seconds.'));
      return;
    }
    const pin = await appPrompt('Enter your 4-digit PIN:', { title: 'Verify Identity' });
    if(!pin) return;
    const ok = await verifyPin(pin.trim(), player.pinHash);
    if(!ok){
      _playerPinFails++;
      _playerPinWaitUntil = _playerPinFails < 2 ? 0 : Date.now() + Math.min(1000 * Math.pow(2, _playerPinFails - 2), PLAYER_PIN_WAIT_MAX_MS);
      await appAlert('Incorrect PIN.');
      return;
    }
    _playerPinFails = 0; _playerPinWaitUntil = 0;
    // Migrate unsalted to salted
    if(!player.pinHash.includes(':')){
      const upgraded = await migratePin(pin.trim());
      const now = _seatNow(id, player);
      if(now){ now.pinHash = upgraded; saveState(); }
    }
  } else if(player.passphraseHash){
    // Legacy passphrase support: prompt, verify, then migrate to PIN
    const pass = await appPrompt('Enter your passphrase:', { title: 'Verify Identity' });
    if(!pass) return;
    const ok = await verifyPin(pass.trim(), player.passphraseHash);
    if(!ok){
      await appAlert('Incorrect passphrase.');
      return;
    }
    // Migrate: prompt for new PIN
    const newPin = await appPrompt('Set a 4-digit PIN to replace your passphrase:', { title: 'Upgrade to PIN', placeholder: '4-digit PIN' });
    if(newPin && /^\d{4}$/.test(newPin.trim())){
      const hashed = await hashPin(newPin.trim());
      const now = _seatNow(id, player);
      if(now){ now.pinHash = hashed; delete now.passphraseHash; saveState(); }
      else if((S.players || []).some(p => p && p.id === id)) showToast('Your new PIN was not saved. You can set it the next time you sign in.');
    }
  } else {
    // No credential at all (a 2026 room from before PINs, or a state edited by hand). Every
    // creation path sets a PIN, so instead of letting any tap take the seat, lock it now.
    const newPin = await appPrompt('This seat has no PIN yet. Set a 4-digit PIN to claim it:', { title: 'Set your PIN', placeholder: '4-digit PIN' });
    if(newPin == null) return; // Cancel, Escape or a tap outside the box is not a wrong PIN: nothing to say
    if(!newPin || !/^\d{4}$/.test(newPin.trim())){ showToast('PIN must be 4 digits'); return; }
    const hashed = await hashPin(newPin.trim());
    // The seat as it is now: a PIN set on another phone while this prompt was open stands, and is asked for.
    const now = _seatNow(id, player);
    if(!now && (S.players || []).some(p => p && p.id === id)){ showToast('This seat just got a PIN on another phone. Tap your name again and enter it.'); return; }
    if(now){ now.pinHash = hashed; saveState(); }
  }
  // Removed from the pool while a prompt was open: there is no seat to take.
  if(!(S.players || []).some(p => p && p.id === id)){ showToast('That player is no longer in this pool.'); return; }
  setMyPlayerId(id);
  render();
}

// True from entering a room (connectToRoom) until its document has arrived, from the server or from Firestore's
// own cache (_applyRoomSnapshot). Until then S is only this device's blank default. Declared here, with the join
// screen that reads it; 60-rooms.js sets it.
let _awaitingRoom = false;

async function selfRegister(){
  // The room has not loaded yet (slow or no connection on a first visit): S is a blank default, and joining now
  // would save a room with one player and no teams over everybody else's.
  if(roomId && _awaitingRoom){ showToast('Still loading the room. Check your connection and try again in a moment.'); return; }
  // ds.order was fixed when the draft started; a player added now has no turn and no teams (removePlayer has the same guard).
  if(S.ds && S.ds.started){ showToast('The draft has started. Ask the commissioner to reset it before new players join.'); return; }
  const name = tidyName(document.getElementById('join-name').value);
  const pin = document.getElementById('join-pin').value.trim();
  if(!name){ showToast('Enter your name'); return; }
  if(!/^\d{4}$/.test(pin)){ showToast('PIN must be 4 digits'); return; }
  if(S.joinKey){
    const keyInput = document.getElementById('join-key');
    const key = sanitizeJoinKey(keyInput ? keyInput.value : knownJoinKey(roomId));
    if(key !== S.joinKey){ showToast(keyInput && keyInput.value.trim() ? 'Wrong invite code' : 'Enter the invite code from the commissioner'); return; }
    rememberJoinKey(roomId, key);
  }
  if(S.players.some(p => p.name.toLowerCase() === name.toLowerCase())){
    showToast('That name is taken. Tap your name below to rejoin.');
    return;
  }
  if(_joinInFlight) return; // a second tap while the first is being handled
  let pinHash;
  _joinInFlight = true;
  try { pinHash = await hashPin(pin); } finally { _joinInFlight = false; }
  const player = { id: generateId(), name, pinHash, teamIds: [] };
  S.players.push(player);
  setMyPlayerId(player.id);
  saveState();
  render();
}

// A Join tap is being handled (selfRegister). Hashing the PIN takes a moment, and a second tap in that moment
// passed the "name taken" check too: the same person was in the room twice, and this phone held the second seat.
let _joinInFlight = false;

async function adminJoinAsPlayer(){
  if(!adminUnlocked) return;
  const name = await appPrompt('Enter your player name:', { title: 'Join as Player' });
  if(!name || !name.trim()) return;
  const n = tidyName(name);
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
  const player = { id: generateId(), name: n, pinHash, teamIds: [] };
  S.players.push(player);
  setMyPlayerId(player.id);
  saveState();
  render();
}

/* The "Already in this pool?" card: the only part of the join screen that depends on who else has joined. */
function _joinReturningHTML(players, started){
  return players.length > 0 ? `
        ${started ? '' : '<div class="lobby-or">or</div>'}
        <div class="lobby-card">
          <h3>Already in this pool?</h3>
          <p>Tap your name and enter your PIN.</p>
          <div style="display:flex;flex-direction:column;gap:6px">
            ${players.map(p => `<button class="btn btn-secondary" style="width:100%;justify-content:center" onclick="claimPlayer('${p.id}')">${escapeHtml(p.name)}</button>`).join('')}
          </div>
        </div>
      ` : '';
}

/* Enter in the join form. Every other text box in the app acts on Enter (room name, room code, player name, team
 * name, the PIN dialogs); here it did nothing, so a name and a PIN typed with Enter between them ended up in one
 * box. Enter now goes to the first box that is still empty, and joins when none is (or when that box is the one
 * the cursor is in: Join then says what is missing). One listener on the page, the form itself is unchanged. */
const JOIN_FORM_IDS = ['join-name', 'join-pin', 'join-key'];
function joinFormEnterTarget(id, values){
  if(!JOIN_FORM_IDS.includes(id)) return null;
  const empty = JOIN_FORM_IDS.find(k => typeof values[k] === 'string' && values[k].trim() === '');
  return empty && empty !== id ? empty : 'join';
}
function onJoinFormKey(e){
  if(!e || e.key !== 'Enter' || e.isComposing) return;
  const id = e.target && e.target.id;
  if(!JOIN_FORM_IDS.includes(id)) return;
  const values = {};
  for(const k of JOIN_FORM_IDS){ const el = document.getElementById(k); if(el) values[k] = el.value; }
  const to = joinFormEnterTarget(id, values);
  if(typeof e.preventDefault === 'function') e.preventDefault();
  if(to === 'join') selfRegister();
  else { const el = document.getElementById(to); if(el) el.focus(); }
}
if(typeof document !== 'undefined' && document && typeof document.addEventListener === 'function'){
  document.addEventListener('keydown', onJoinFormKey);
}

let _joinScreenKey = null; // room and form variant (draft started? invite code needed?) whose join form is on the page

function renderJoinScreen(){
  const loading = !!roomId && _awaitingRoom; // no join form until the room is here: see selfRegister
  const players = S.players || [];
  const started = !!(S.ds && S.ds.started);
  const needKey = !!S.joinKey && knownJoinKey(roomId) !== S.joinKey;
  const status = !started ? 'Draft not started' : S.ds.complete ? 'Draft complete' : 'Draft in progress';
  const meta = loading ? 'Loading the room\u2026' : `${players.length} player${players.length !== 1 ? 's' : ''} \u00b7 ${status}${S.year ? ' \u00b7 ' + escapeHtml(S.year) + ' tournament' : ''}`;
  // Every room update redraws this screen (somebody else has just joined). When this room's form is already on
  // the page only the list of names is refreshed: rebuilding the form wiped the name and PIN being typed and
  // closed the keyboard, and on join night an update arrives every few seconds. A change to the form itself
  // (the draft started, an invite code is now needed) still rebuilds it.
  const screenKey = roomId + '|' + started + '|' + needKey;
  const list = document.getElementById('join-returning');
  if(list && _joinScreenKey === screenKey && document.getElementById('join-name')){
    list.innerHTML = _joinReturningHTML(players, started);
    // The "3 players" line above the form belongs to the same update: it kept the number of the first draw while
    // the names below it grew.
    const metaEl = document.getElementById('join-meta');
    if(metaEl) metaEl.innerHTML = meta;
    return;
  }
  _joinScreenKey = screenKey;
  document.getElementById("app").innerHTML = `
    <div class="lobby">
      ${appTitleHTML()}
      <p class="lobby-sub">You're invited to <strong>${escapeHtml(roomId)}</strong></p>
      <p class="join-meta" id="join-meta">${meta}</p>
      ${loading ? `<div class="lobby-card">
        <p>Getting the players and settings. If this takes more than a few seconds, check your connection.</p>
      </div>` : started ? `<div class="lobby-card">
        <h3>${S.ds.complete ? "This draft is finished" : "The draft has started"}</h3>
        <p>New players can't join now. If you're already in this pool, tap your name below. Otherwise ask the commissioner to add you before the next draft.</p>
      </div>` : `<div class="lobby-card">
        <h3>Join as New Player</h3>
        <p>Pick a name and a 4-digit PIN. You'll use the PIN to get back in on another device.</p>
        <div style="display:flex;flex-direction:column;gap:10px">
          <input id="join-name" type="text" placeholder="Your name" maxlength="24" style="width:100%" autocomplete="off">
          <input id="join-pin" type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" placeholder="4-digit PIN" style="width:100%" autocomplete="off">
          ${needKey ? `<input id="join-key" type="text" placeholder="Invite code" maxlength="12" style="width:100%;text-transform:uppercase" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false">` : ''}
          <button class="btn btn-primary" style="width:100%;justify-content:center" onclick="selfRegister()">Join</button>
        </div>
      </div>`}
      <div id="join-returning">${_joinReturningHTML(players, started)}</div>
      ${!isNativeShell ? `<p class="join-meta" style="margin-top:16px">On iPhone? <a href="${APP_STORE_URL}" target="_blank" rel="noopener">Get the app</a> for draft alerts.</p>` : ''}
      <div style="margin-top:16px;display:flex;gap:8px;justify-content:center">
        <button class="btn btn-secondary btn-sm" onclick="goHome()">Switch Tournament</button>
      </div>
      ${legalLinksHTML()}
    </div>`;
}

