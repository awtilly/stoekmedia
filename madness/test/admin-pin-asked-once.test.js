const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* requireAdmin() reads the room before it shows the PIN prompt, and after a wrong PIN it first waits (1 s, 2 s, ...
 * up to 8 s). Nothing on the screen changes in that time, so the control gets tapped again, and every tap started
 * its own question: the prompts piled up, and each one ran its action when it was answered (two taps on "move
 * player up" and two PINs typed = moved twice). Only one question is open at a time now; a tap meanwhile is
 * answered like a cancelled prompt. */

function adminApp({ slowGet = false, pin = 'salt:1234', noPin = false } = {}) {
  const app = createApp();
  app.requireAdmin = app.__real.requireAdmin;
  app.roomId = 'ROOM1';
  const gets = [];
  const room = noPin ? { state: '{}' } : { state: '{}', adminPin: pin };
  const snap = () => ({ exists: true, data: () => room });
  const writes = [];
  app.db = {
    collection: () => ({ doc: () => ({
      get: () => slowGet ? new Promise(r => gets.push(() => r(snap()))) : Promise.resolve(snap()),
      set: async d => { writes.push(d); Object.assign(room, d); }
    }) }),
    runTransaction: async fn => fn({ get: async () => snap(), set: (ref, d) => { writes.push(d); Object.assign(room, d); } })
  };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'TS' } } };
  const prompts = [];
  app.appPrompt = () => new Promise(r => prompts.push(r));
  const alerts = [];
  app.appAlert = async m => { alerts.push(m); };
  app.verifyPin = async (entry, stored) => stored === 'salt:' + entry;
  app.hashPin = async entry => 'salt:' + entry;
  return { app, prompts, alerts, gets, writes };
}
const tick = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };

test('two taps while the room is being read: one PIN prompt, and only the first tap goes ahead', async () => {
  const { app, prompts, gets } = adminApp({ slowGet: true });
  const first = app.requireAdmin();
  const second = app.requireAdmin();        // the second tap: the room has not answered yet
  assert.equal(await second, false, 'the second tap is answered at once, like a cancelled prompt');
  await tick();
  assert.equal(gets.length, 1, 'the room is read once');
  gets[0]();
  await tick();
  assert.equal(prompts.length, 1, 'one PIN prompt, not two');
  prompts[0]('1234');
  assert.equal(await first, true);
  assert.equal(app.eval('adminUnlocked'), true);
});

test('a tap while the PIN prompt is open does not put a second prompt under it', async () => {
  const { app, prompts } = adminApp();
  const first = app.requireAdmin();
  await tick();
  assert.equal(prompts.length, 1);
  assert.equal(await app.requireAdmin(), false);
  await tick();
  assert.equal(prompts.length, 1);
  prompts[0]('1234');
  assert.equal(await first, true);
});

test('the PIN is asked again after a cancelled prompt, a wrong PIN and a failed read', async () => {
  const { app, prompts, alerts } = adminApp();
  const a = app.requireAdmin();
  await tick();
  prompts[0](null);                         // Cancel
  assert.equal(await a, false);
  const b = app.requireAdmin();
  await tick();
  assert.equal(prompts.length, 2, 'asked again after Cancel');
  prompts[1]('9999');                       // wrong
  assert.equal(await b, false);
  assert.equal(alerts.length, 1);
  app.eval('_pinFailCount = 0');            // skip the pause after a wrong PIN: this test is about the guard
  const realDb = app.db;
  app.db = { collection: () => ({ doc: () => ({ get: async () => { throw new Error('offline'); } }) }) };
  assert.equal(await app.requireAdmin(), false, 'the room cannot be read');
  app.db = realDb;
  const c = app.requireAdmin();
  await tick();
  assert.equal(prompts.length, 3, 'asked again after the failed read');
  prompts[2]('1234');
  assert.equal(await c, true);
});

test('once unlocked, every tap goes ahead at once, also while nothing is being asked', async () => {
  const { app, prompts } = adminApp();
  app.eval('unlockAdmin()');
  assert.equal(await app.requireAdmin(), true);
  assert.equal(await app.requireAdmin(), true);
  assert.equal(prompts.length, 0);
  app.roomId = null;                        // no room (offline play): no PIN at all
  app.eval('adminUnlocked = false');
  assert.equal(await app.requireAdmin(), true);
});

test('"someone else just set the PIN": the same question goes on to ask for that PIN', async () => {
  const { app, prompts, alerts } = adminApp({ noPin: true });
  const realTx = app.db.runTransaction;
  // Another phone sets the PIN between this phone's read and its transaction.
  app.db.runTransaction = async fn => fn({ get: async () => ({ exists: true, data: () => ({ adminPin: 'salt:7777' }) }), set: () => { throw new Error('must not write'); } });
  const p = app.requireAdmin();
  await tick();
  assert.equal(prompts.length, 1, 'asked to set a PIN');
  app.db.collection = () => ({ doc: () => ({ get: async () => ({ exists: true, data: () => ({ adminPin: 'salt:7777' }) }) }) });
  prompts[0]('1234');
  await tick();
  assert.match(alerts[0], /Someone else just set/);
  assert.equal(prompts.length, 2, 'then asked for the PIN that was set (not refused as a second question)');
  prompts[1]('7777');
  assert.equal(await p, true);
  app.db.runTransaction = realTx;
});
