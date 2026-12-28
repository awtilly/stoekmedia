const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* The lobby, read from the drawn page: "Your Tournaments" only for a phone that has been in a room, one button per
 * room in the order kept, each rejoining its own room, the code written out safely; then Create a Room, Join a
 * Room and Play Offline, always. */
function lobby(recent) {
  const app = createApp();
  const page = { innerHTML: '' };
  const kept = { getRecentRooms: app.getRecentRooms, repositionInstallBanner: app.repositionInstallBanner, document: app.document };
  let moved = 0;
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById(id) { return id === 'app' ? page : null; } };
  app.getRecentRooms = () => recent;
  app.repositionInstallBanner = () => { moved++; };
  try { app.renderLobby(); } finally { app.getRecentRooms = kept.getRecentRooms; app.repositionInstallBanner = kept.repositionInstallBanner; app.document = kept.document; }
  return { html: page.innerHTML, moved, app };
}
const headings = html => [...html.matchAll(/<h3>([^<]*)<\/h3>/g)].map(m => m[1]);
const rejoin = html => [...html.matchAll(/<button class="btn btn-primary" style="width:100%;justify-content:center" onclick="rejoinRoom\('([^']*)'\)">([^<]*)<\/button>/g)].map(m => [m[1], m[2]]);
const ors = html => (html.match(/<div class="lobby-or">— or —<\/div>/g) || []).length;

test('a phone that has been in no room: Create, Join and Play Offline, no "Your Tournaments"', () => {
  const { html } = lobby([]);
  assert.deepEqual(headings(html), ['Create a Room', 'Join a Room']);
  assert.deepEqual(rejoin(html), []);
  assert.doesNotMatch(html, /Your Tournaments|rejoinRoom/);
  assert.equal(ors(html), 1);
});

test('a phone that has been in rooms: "Your Tournaments" first, one button per room in the order kept', () => {
  const { html } = lobby([{ code: 'POOL2', ts: 2 }, { code: 'FAMILY', ts: 1 }, { code: 'WORK', ts: 0 }]);
  assert.deepEqual(headings(html), ['Your Tournaments', 'Create a Room', 'Join a Room']);
  assert.deepEqual(rejoin(html), [['POOL2', 'POOL2'], ['FAMILY', 'FAMILY'], ['WORK', 'WORK']]);
  assert.equal(ors(html), 2);
  assert.deepEqual(rejoin(lobby([{ code: 'ONE', ts: 1 }]).html), [['ONE', 'ONE']]);
  assert.deepEqual(headings(lobby([{ code: 'ONE', ts: 1 }]).html)[0], 'Your Tournaments');
});

test('a room code is written out safely, on the button and in what the button does', () => {
  const { html, app } = lobby([{ code: 'A\'<b>&', ts: 1 }]);
  const safe = app.escapeHtml('A\'<b>&');
  assert.notEqual(safe, 'A\'<b>&');
  assert.deepEqual(rejoin(html), [[safe, safe]]);
});

test('Create and Join: each box with its button, Enter in a box does the same as the button', () => {
  for (const recent of [[], [{ code: 'POOL2', ts: 2 }]]) {
    const { html } = lobby(recent);
    assert.match(html, /<input id="room-name" placeholder="Room name\.\.\."[^>]* onkeydown="if\(event\.key==='Enter'\)createRoom\(\)">\s*<button class="btn btn-primary" onclick="createRoom\(\)">Create<\/button>/);
    assert.match(html, /<input id="room-code" placeholder="Room code\.\.\."[^>]* onkeydown="if\(event\.key==='Enter'\)joinRoom\(\)">\s*<button class="btn btn-primary" onclick="joinRoom\(\)">Join<\/button>/);
    assert.match(html, /<button class="btn btn-secondary" onclick="startLocal\(\)">Play Offline Instead<\/button>/);
    assert.ok(html.indexOf('id="room-name"') < html.indexOf('id="room-code"') && html.indexOf('id="room-code"') < html.indexOf('startLocal()'), 'Create, then Join, then Offline');
    assert.match(html, /^\s*<div class="lobby">/);
  }
});

test('after drawing, the install banner is put back in its place', () => {
  assert.equal(lobby([]).moved, 1);
  assert.equal(lobby([{ code: 'POOL2', ts: 2 }]).moved, 1);
});
