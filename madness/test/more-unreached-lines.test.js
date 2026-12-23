const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* More lines no test reached (found by listing the lines the whole suite never runs): the commissioner's "Join as
 * Player", the title game when a semifinal winner is changed to the other team of its pair, and the scoreboard day
 * on a device without time-zone data. No app code changes with this file. */

/* ── the commissioner's "Join as Player" (js/50-auth.js) ── */

function commissionerApp(answers, unlocked) {
  const app = createApp();
  app.roomId = 'POOL';
  app.S.players = [{ id: 'p1', name: 'Ann', pinHash: 'x:y', teamIds: [] }];
  app.eval('adminUnlocked = ' + (unlocked === false ? 'false' : 'true'));
  app.asked = [];
  app.toasts = [];
  const queue = answers.slice();
  app.appPrompt = async text => { app.asked.push(text); return queue.shift(); };
  app.showToast = text => { app.toasts.push(text); };
  return app;
}

test('Join as Player: not asked at all while the commissioner is locked', async () => {
  const app = commissionerApp(['Bob', '1234'], false);
  await app.adminJoinAsPlayer();
  assert.equal(app.asked.length, 0);
  assert.equal(app.S.players.length, 1);
});

test('Join as Player: a name and a 4-digit PIN add the player and seat this phone', async () => {
  const app = commissionerApp(['  Bob ', ' 1234 ']);
  await app.adminJoinAsPlayer();
  assert.deepEqual(app.S.players.map(p => p.name), ['Ann', 'Bob']);
  const bob = app.S.players[1];
  assert.equal(await app.verifyPin('1234', bob.pinHash), true);
  assert.deepEqual(bob.teamIds, []);
  assert.equal(app.getMyPlayerId(), bob.id);
});

test('Join as Player: a name already in the pool is refused before any PIN is asked for', async () => {
  const app = commissionerApp(['ANN', '1234']);
  await app.adminJoinAsPlayer();
  assert.equal(app.asked.length, 1, 'only the name question');
  assert.equal(app.toasts.length, 1);
  assert.match(app.toasts[0], /taken/);
  assert.equal(app.S.players.length, 1);
  assert.equal(app.getMyPlayerId(), null);
});

test('Join as Player: a PIN that is not 4 digits adds nobody', async () => {
  for (const pin of ['123', '12345', 'abcd', '', null]) {
    const app = commissionerApp(['Bob', pin]);
    await app.adminJoinAsPlayer();
    assert.equal(app.S.players.length, 1, 'PIN ' + JSON.stringify(pin));
    assert.equal(app.getMyPlayerId(), null);
  }
});

test('Join as Player: no name (cancelled, empty or only spaces) asks nothing more', async () => {
  for (const name of [null, '', '   ']) {
    const app = commissionerApp([name, '1234']);
    await app.adminJoinAsPlayer();
    assert.equal(app.asked.length, 1, 'name ' + JSON.stringify(name));
    assert.equal(app.S.players.length, 1);
  }
});

/* ── the title game after a semifinal winner changes (js/70-logic.js, cascadeFF) ── */

function finalFourApp() {
  const app = createApp();
  const pairs = app.eval('ffPairs()');
  const empty = () => Array(15).fill(null);
  app.S.bracket = { South: empty(), East: empty(), Midwest: empty(), West: empty(), ff: [null, null, null] };
  // the four regional champions, named after their regions
  for (const region of ['South', 'East', 'Midwest', 'West']) app.S.bracket[region][14] = 'champ-' + region;
  const [a, b] = pairs[0], [c] = pairs[1];
  return { app, a: 'champ-' + a, b: 'champ-' + b, c: 'champ-' + c };
}

test('the champion is cleared when its semifinal now has the other team as winner', () => {
  const { app, a, b, c } = finalFourApp();
  app.S.bracket.ff = [b, c, a];                        // the first semifinal was changed from a to b; a is still champion
  app.eval('cascadeFF()');
  assert.deepEqual(app.S.bracket.ff.slice(), [b, c, null]);
});

test('the champion stays when it is still one of the two semifinal winners', () => {
  const { app, b, c } = finalFourApp();
  app.S.bracket.ff = [b, c, c];
  app.eval('cascadeFF()');
  assert.deepEqual(app.S.bracket.ff.slice(), [b, c, c]);
});

/* ── the scoreboard day without time-zone data (js/20-live.js, scoreboardDay) ── */

test('without time-zone data the scoreboard day is the device\'s date four hours ago', () => {
  const app = createApp();
  const real = Intl.DateTimeFormat;
  Intl.DateTimeFormat = function () { throw new RangeError('no time-zone data'); };
  try {
    assert.equal(app.eval('scoreboardDay')(new Date(2027, 2, 20, 3, 59)), '20270319', 'before 4 am: still yesterday');
    assert.equal(app.eval('scoreboardDay')(new Date(2027, 2, 20, 4, 0)), '20270320');
    assert.equal(app.eval('scoreboardDay')(new Date(2027, 0, 1, 1, 0)), '20261231', 'over a year end');
    assert.equal(app.eval('scoreboardDay')(new Date(2027, 2, 5, 12, 0)), '20270305', 'month and day keep two digits');
  } finally { Intl.DateTimeFormat = real; }
});
