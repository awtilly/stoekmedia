const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* A pick is a transaction, and Firestore runs a transaction's function again when the answer to the save did not
 * come back, even when the save had landed. The second run then found the draft one pick further on and the team
 * taken, and said "It's not your turn anymore" or "That team was just picked — choose another" about the pick it
 * had just made. A player with two picks in a row would then tap another team: their second pick. */
let pagesLoaded = false;
function pickApp(cp, opts) {
  const o = opts || {};
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.roomId = 'R';
  vm.runInThisContext('_pickInFlight = false; adminUnlocked = ' + (o.admin ? 'true' : 'false') + ';');
  const toasts = [];
  app.showToast = m => { toasts.push(m); };
  app.updateAppBadge = () => {};
  app.replayDroppedSnapshot = () => {};
  const order = o.order || ['a', 'b', 'b', 'a', 'a', 'b'];
  app.getMyPlayerId = () => (o.admin ? 'z' : order[cp]);
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'TS' }, Timestamp: { fromDate: d => d.getTime() } } };
  const made = ['k1', 'k2', 'k3', 'k4', 'k5'];
  const teams = [1, 2, 3, 4, 5, 6, 7].map(i => ({ id: 'k' + i, name: 'T' + i, seed: i, region: 'South' }));
  const players = ['a', 'b'].map(id => ({ id, name: id, teamIds: made.filter((t, i) => i < cp && order[i] === id) }));
  const ds = { started: true, complete: false, cp, epoch: 1, order };
  app.S.teams = teams; app.S.players = JSON.parse(JSON.stringify(players)); app.S.ds = JSON.parse(JSON.stringify(ds));
  const srv = { state: JSON.stringify({ players, teams, ds }), writes: 0 };
  const tx = {
    get: async () => ({ exists: true, data: () => ({ state: srv.state }) }),
    update: (ref, data) => { srv.writes++; srv.state = data.state; }
  };
  // The save lands, its answer is lost, the function is run again (o.between = what others did meanwhile).
  app.db = {
    runTransaction: async fn => {
      await fn(tx);
      if (o.between) { const r = JSON.parse(srv.state); o.between(r); srv.state = JSON.stringify(r); }
      return fn(tx);
    },
    collection: () => ({ doc: () => ({}) })
  };
  return { app, toasts, srv, room: () => JSON.parse(srv.state) };
}

test('a pick whose answer was lost is made once and says nothing (next turn is another player)', async () => {
  const { app, toasts, srv, room } = pickApp(0);
  await app.pickTeam('k6', 0, 1);
  assert.equal(srv.writes, 1);
  assert.deepEqual(room().players.map(p => p.teamIds), [['k6'], []]);
  assert.deepEqual(toasts, [], 'not "It\'s not your turn anymore"');
});

test('with two picks in a row the repeated save does not say the team was just picked', async () => {
  const { app, toasts, srv, room } = pickApp(1);
  await app.pickTeam('k6', 1, 1);
  assert.equal(srv.writes, 1);
  assert.equal(room().ds.cp, 2);
  assert.deepEqual(room().players[1].teamIds, ['k6']);
  assert.deepEqual(toasts, [], 'a "choose another" here would be answered with the second pick');
});

test('a commissioner pick whose answer was lost says nothing either', async () => {
  const { app, toasts, srv, room } = pickApp(1, { admin: true });
  await app.pickTeam('k6', 1, 1);
  assert.equal(srv.writes, 1);
  assert.deepEqual(room().players[1].teamIds, ['k6']);
  assert.deepEqual(toasts, []);
});

test('the last pick of the draft, answer lost, does not say "Draft already complete"', async () => {
  const { app, toasts, srv, room } = pickApp(5);
  await app.pickTeam('k6', 5, 1);
  assert.equal(srv.writes, 1);
  assert.equal(room().ds.complete, true);
  assert.deepEqual(toasts, []);
});

test('a pick by the next player in between does not change that: still once, still quiet', async () => {
  const { app, toasts, srv, room } = pickApp(0, { between: r => { r.players[1].teamIds.push('k7'); r.ds.cp++; } });
  await app.pickTeam('k6', 0, 1);
  assert.equal(srv.writes, 1);
  assert.deepEqual(room().players.map(p => p.teamIds), [['k6'], ['k7']]);
  assert.deepEqual(toasts, []);
});

test('the pick was taken back in between: the repeated save is refused, it is not made a second time', async () => {
  const undo = r => { r.players[0].teamIds.pop(); r.ds.cp--; r.ds.epoch++; };
  const { app, toasts, srv, room } = pickApp(0, { between: undo });
  await app.pickTeam('k6', 0, 1);
  assert.equal(srv.writes, 1, 'the undo stands');
  assert.deepEqual(room().players.map(p => p.teamIds), [[], []]);
  assert.match(toasts.join('|'), /The draft was just changed/);
});

test('a first run that is refused still gets its message, and a team somebody else took is still "just picked"', async () => {
  const { app, toasts, srv } = pickApp(1);
  await app.pickTeam('k1', 1, 1); // k1 is the other player's
  assert.equal(srv.writes, 0);
  assert.match(toasts.join('|'), /That team was just picked/);
});
