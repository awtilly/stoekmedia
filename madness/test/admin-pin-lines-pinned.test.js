const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* Lines of js/50-auth.js that no test looked at. Found by changing the file one operator at a time: each rule
 * below could be turned around and the whole suite stayed green. No app code changes with this file. */

function fakeDb(roomData) {
  const writes = [];
  const docRef = {
    async get() { return { exists: roomData !== null, data: () => roomData }; },
    async set(data, opts) { writes.push({ data, opts }); Object.assign(roomData || (roomData = {}), data); }
  };
  const db = { collection: () => ({ doc: () => docRef }),
    async runTransaction(fn) { await fn({ get: () => docRef.get(), set: (ref, data, opts) => docRef.set(data, opts) }); } };
  return { db, writes };
}

function adminApp(roomData, prompts) {
  const app = createApp();
  app.requireAdmin = app.__real.requireAdmin;
  app.roomId = 'ROOM1';
  const { db, writes } = fakeDb(roomData);
  app.db = db;
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TS' } } };
  const queue = prompts.slice();
  app.prompts = 0;
  app.appPrompt = async () => { app.prompts++; return queue.shift(); };
  return { app, writes };
}

/* ── an upgraded PIN is added to the room document, it does not replace it ── */

test('requireAdmin: upgrading an old plain-text PIN writes into the room document without replacing it', async () => {
  const { app, writes } = adminApp({ adminPin: '4321', state: '{"players":[]}' }, ['4321']);
  assert.equal(await app.requireAdmin(), true);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].opts, { merge: true });
  assert.deepEqual(Object.keys(writes[0].data).sort(), ['adminPin', 'updatedAt']);
});

test('requireAdmin: upgrading an old unsalted PIN writes into the room document without replacing it', async () => {
  const legacy = await createApp().rawHash('7777');
  const { app, writes } = adminApp({ adminPin: legacy, state: '{"players":[]}' }, ['7777']);
  assert.equal(await app.requireAdmin(), true);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].opts, { merge: true });
  assert.deepEqual(Object.keys(writes[0].data).sort(), ['adminPin', 'updatedAt']);
});

test('requireAdmin: a correct old plain-text PIN after a wrong try clears the wrong-try count', async () => {
  const { app } = adminApp({ adminPin: '4321' }, ['4321']);
  const realTimeout = globalThis.setTimeout;
  app.eval('_pinFailCount = 1');
  globalThis.setTimeout = (fn) => realTimeout(fn, 0); // the wait after a wrong try, without the wait
  try {
    assert.equal(await app.requireAdmin(), true);
  } finally { globalThis.setTimeout = realTimeout; }
  assert.equal(app.eval('_pinFailCount'), 0);
});

/* ── the four-hour admin session ── */

test('adminSessionExpired: a session of a minute ago has not run out, one of five hours ago has', () => {
  const app = createApp();
  app.roomId = 'R';
  app.localStorage.setItem('mm4_admin_R', String(Date.now() - 60_000));
  assert.equal(app.adminSessionExpired(), false);
  app.localStorage.setItem('mm4_admin_R', String(Date.now() - 5 * 3600_000));
  assert.equal(app.adminSessionExpired(), true);
});

test('adminSessionExpired: no room, or a browser that refuses storage, is "nothing has run out"', () => {
  const app = createApp();
  assert.equal(app.adminSessionExpired(), false, 'no room open');
  app.roomId = 'R';
  app.localStorage = { getItem() { throw new Error('storage refused'); } };
  assert.equal(app.adminSessionExpired(), false, 'storage refused');
});

test('checkAdminSession: a browser that refuses storage leaves the room locked', () => {
  const app = createApp();
  app.roomId = 'R';
  app.eval('adminUnlocked = true');
  app.localStorage = { getItem() { throw new Error('storage refused'); } };
  app.checkAdminSession();
  assert.equal(app.eval('adminUnlocked'), false);
});

/* ── a seat that still has a 2026 passphrase ── */

async function passphraseSeat(newPinAnswer) {
  const app = createApp();
  app.roomId = 'R';
  const player = { id: 'p1', name: 'Ann', passphraseHash: await app.hashPin('open sesame'), teamIds: [] };
  app.S.players = [player];
  const answers = ['open sesame', newPinAnswer];
  app.appPrompt = async () => answers.shift();
  await app.claimPlayer('p1');
  return { app, player };
}

test('claimPlayer: a passphrase seat is upgraded only by a new PIN of exactly four digits', async () => {
  for (const bad of ['abc', '12345', '']) {
    const { player } = await passphraseSeat(bad);
    assert.equal(player.pinHash, undefined, JSON.stringify(bad) + ' is not stored as a PIN');
    assert.ok(player.passphraseHash, 'the passphrase stays');
  }
  const { app, player } = await passphraseSeat('2468');
  assert.equal(await app.verifyPin('2468', player.pinHash), true);
  assert.equal(player.passphraseHash, undefined);
});

test('claimPlayer: closing the new-PIN question on a passphrase seat is not an error and keeps the passphrase', async () => {
  await assert.doesNotReject(passphraseSeat(null));
  const { player } = await passphraseSeat(null);
  assert.equal(player.pinHash, undefined);
  assert.ok(player.passphraseHash);
});

/* ── Settings: the commissioner adds themselves as a player ── */

function joinApp(prompts) {
  const app = createApp();
  app.roomId = 'R';
  app.S.players = [{ id: 'p1', name: 'Ann', pinHash: 'x:y', teamIds: [] }];
  const queue = prompts.slice();
  app.prompts = 0;
  app.appPrompt = async () => { app.prompts++; return queue.shift(); };
  return app;
}

test('adminJoinAsPlayer: does nothing while the room is locked', async () => {
  const app = joinApp(['Bob', '1234']);
  await app.adminJoinAsPlayer();
  assert.equal(app.prompts, 0);
  assert.equal(app.S.players.length, 1);
});

test('adminJoinAsPlayer: a new name with a four-digit PIN is added, becomes this phone\'s player and is saved', async () => {
  const app = joinApp(['  Bob ', '1234']);
  app.eval('adminUnlocked = true');
  await app.adminJoinAsPlayer();
  assert.equal(app.S.players.length, 2);
  const bob = app.S.players[1];
  assert.equal(bob.name, 'Bob');
  assert.equal(await app.verifyPin('1234', bob.pinHash), true);
  assert.equal(app.getMyPlayerId(), bob.id);
  assert.equal(app.__calls.saveState, 1);
  assert.deepEqual(app.__calls.toasts, []);
});

test('adminJoinAsPlayer: no name, or only spaces, ends without asking for a PIN', async () => {
  for (const blank of [null, '', '   ']) {
    const app = joinApp([blank, '1234']);
    app.eval('adminUnlocked = true');
    await app.adminJoinAsPlayer();
    assert.equal(app.prompts, 1, JSON.stringify(blank));
    assert.equal(app.S.players.length, 1);
  }
});

test('adminJoinAsPlayer: a name somebody already has is refused, whatever its capitals', async () => {
  const app = joinApp(['ANN', '1234']);
  app.eval('adminUnlocked = true');
  await app.adminJoinAsPlayer();
  assert.deepEqual(app.__calls.toasts, ['That name is already taken']);
  assert.equal(app.prompts, 1);
  assert.equal(app.S.players.length, 1);
});

test('adminJoinAsPlayer: a PIN that is not four digits is refused with a message', async () => {
  for (const bad of ['12', 'abcd', '12345']) {
    const app = joinApp(['Bob', bad]);
    app.eval('adminUnlocked = true');
    await app.adminJoinAsPlayer();
    assert.deepEqual(app.__calls.toasts, ['PIN must be 4 digits'], bad);
    assert.equal(app.S.players.length, 1);
    assert.equal(app.__calls.saveState, 0);
  }
});
