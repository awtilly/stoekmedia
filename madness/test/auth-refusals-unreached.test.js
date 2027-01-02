const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* Two refusals in js/50-auth.js that no test reached (found by listing the lines the whole suite never runs):
 * a wrong answer to the old passphrase question, and Join with a name somebody in the pool already has.
 * No app code changes with this file. */

async function passphraseApp(answers) {
  const app = createApp();
  app.roomId = 'R';
  app.S.players = [{ id: 'p1', name: 'Ann', passphraseHash: await app.rawHash('open sesame'), teamIds: [] }];
  app.asked = [];
  app.alerts = [];
  const queue = answers.slice();
  app.appPrompt = async text => { app.asked.push(text); return queue.shift(); };
  app.appAlert = async text => { app.alerts.push(text); };
  return app;
}

test('claimPlayer: a wrong passphrase is refused, the seat is not taken and no PIN is asked for', async () => {
  const app = await passphraseApp(['open says me', '3333']);
  const before = app.S.players[0].passphraseHash;
  await app.claimPlayer('p1');
  assert.deepEqual(app.alerts, ['Incorrect passphrase.']);
  assert.equal(app.asked.length, 1, 'only the passphrase question');
  assert.equal(app.getMyPlayerId(), null);
  assert.equal(app.S.players[0].passphraseHash, before);
  assert.equal(app.S.players[0].pinHash, undefined);
  assert.equal(app.__calls.render, 0);
});

test('claimPlayer: the passphrase question cancelled says nothing and takes no seat', async () => {
  const app = await passphraseApp([null]);
  await app.claimPlayer('p1');
  assert.deepEqual(app.alerts, []);
  assert.equal(app.asked.length, 1);
  assert.equal(app.getMyPlayerId(), null);
  assert.equal(app.S.players[0].pinHash, undefined);
});

test('claimPlayer: the right passphrase with surrounding spaces is accepted', async () => {
  const app = await passphraseApp(['  open sesame ', '3333']);
  await app.claimPlayer('p1');
  assert.deepEqual(app.alerts, []);
  assert.equal(app.getMyPlayerId(), 'p1');
  assert.equal(await app.verifyPin('3333', app.S.players[0].pinHash), true);
});

test('claimPlayer: the right passphrase and a new PIN that is not 4 digits: signed in, the passphrase stays', async () => {
  const app = await passphraseApp(['open sesame', '12']);
  const before = app.S.players[0].passphraseHash;
  await app.claimPlayer('p1');
  assert.equal(app.getMyPlayerId(), 'p1');
  assert.equal(app.S.players[0].passphraseHash, before, 'still the way in next time');
  assert.equal(app.S.players[0].pinHash, undefined);
});

function joinApp(fields, players) {
  const app = createApp();
  app.roomId = 'POOL';
  app.S.players = players;
  app.toasts = [];
  app.showToast = text => { app.toasts.push(text); };
  app.document = { getElementById: id => (id in fields ? { value: fields[id] } : null), addEventListener(){}, querySelector(){ return null; } };
  return app;
}
const ANN = () => [{ id: 'p1', name: 'Ann', pinHash: 'x:y', teamIds: [] }];

test('Join with a name already in the pool is refused, whatever the capitals', async () => {
  const app = joinApp({ 'join-name': 'ANN', 'join-pin': '1234' }, ANN());
  await app.selfRegister();
  assert.deepEqual(app.toasts, ['That name is taken. Tap your name below to rejoin.']);
  assert.deepEqual(app.S.players.map(p => p.name), ['Ann']);
  assert.equal(app.S.players[0].pinHash, 'x:y', 'the seat keeps its own PIN');
  assert.equal(app.getMyPlayerId(), null, 'and this phone is not seated in it');
});

test('Join with that name and spaces around it is refused too', async () => {
  const app = joinApp({ 'join-name': '  ann ', 'join-pin': '1234' }, ANN());
  await app.selfRegister();
  assert.deepEqual(app.toasts, ['That name is taken. Tap your name below to rejoin.']);
  assert.equal(app.S.players.length, 1);
  assert.equal(app.getMyPlayerId(), null);
});

test('Join with another name in the same pool still works', async () => {
  const app = joinApp({ 'join-name': 'Anna', 'join-pin': '1234' }, ANN());
  await app.selfRegister();
  assert.deepEqual(app.S.players.map(p => p.name), ['Ann', 'Anna']);
  assert.equal(app.getMyPlayerId(), app.S.players[1].id);
});
