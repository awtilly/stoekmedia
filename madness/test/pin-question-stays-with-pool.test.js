const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* The admin PIN question waits with nothing on the screen (a read of the pool, a pause after a wrong PIN). It
 * belongs to the pool it was asked in: when another pool is on screen by the time it finishes, that pool is not
 * unlocked, no PIN box comes up there, and nothing is saved to it. */
function twoPools({ pinOfA, entry }) {
  const app = createApp();
  app.requireAdmin = app.__real.requireAdmin;
  app.roomId = 'POOLA';
  const writes = [], prompts = [];
  let release;
  const gate = new Promise(r => { release = r; });
  app.db = { collection: () => ({ doc: code => ({
    get: async () => { await gate; return { exists: true, data: () => ({ adminPin: pinOfA }) }; },
    set: data => { writes.push({ code, data }); return Promise.resolve(); }
  }) }) };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TS' } } };
  app.appPrompt = async (...a) => { prompts.push(a[0]); return typeof entry === 'function' ? entry(app) : entry; };
  return { app, writes, prompts, release };
}
const tick = () => new Promise(r => setTimeout(r, 5));
const openPoolB = app => { app.roomId = 'POOLB'; app.eval('adminUnlocked = false'); };

test('nothing else opened: a correct PIN unlocks the pool it was asked in, as before', async () => {
  const stored = await createApp().hashPin('7777');
  const { app, release } = twoPools({ pinOfA: stored, entry: '7777' });
  const asked = app.requireAdmin();
  await tick(); release();
  assert.equal(await asked, true);
  assert.equal(app.eval('adminUnlocked'), true);
  assert.ok(app.localStorage.getItem('mm4_admin_POOLA'));
});

test('another pool opened while the pool was being read: no PIN box comes up there', async () => {
  const stored = await createApp().hashPin('7777');
  const { app, prompts, release } = twoPools({ pinOfA: stored, entry: '7777' });
  const asked = app.requireAdmin();
  await tick(); openPoolB(app); release();
  assert.equal(await asked, false);
  assert.deepEqual(prompts, []);
  assert.equal(app.eval('adminUnlocked'), false);
  assert.equal(app.localStorage.getItem('mm4_admin_POOLB'), null);
});

test('another pool on screen when the PIN is answered: the first pool\'s PIN does not unlock it', async () => {
  const stored = await createApp().hashPin('7777');
  const { app, release } = twoPools({ pinOfA: stored, entry: a => { openPoolB(a); return '7777'; } });
  const asked = app.requireAdmin();
  await tick(); release();
  assert.equal(await asked, false);
  assert.equal(app.eval('adminUnlocked'), false);
  assert.equal(app.localStorage.getItem('mm4_admin_POOLB'), null);
});

test('a PIN kept in an older format is never saved to the other pool', async () => {
  for (const pinOfA of ['4444', await createApp().rawHash('4444')]) {
    const { app, writes, release } = twoPools({ pinOfA, entry: '4444' });
    // the other pool is opened in the middle of the answer being checked
    const realHash = app.hashPin, realMigrate = app.migratePin;
    app.hashPin = async p => { const h = await realHash(p); openPoolB(app); return h; };
    app.migratePin = async p => { const h = await realMigrate(p); openPoolB(app); return h; };
    const asked = app.requireAdmin();
    await tick(); release();
    assert.equal(await asked, false);
    assert.equal(app.eval('adminUnlocked'), false);
    assert.ok(writes.every(w => w.code === 'POOLA'), 'writes went to ' + writes.map(w => w.code).join(','));
    app.hashPin = realHash; app.migratePin = realMigrate;
  }
});
