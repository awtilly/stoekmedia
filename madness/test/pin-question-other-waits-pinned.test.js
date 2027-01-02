const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* The admin PIN question belongs to the pool it was asked in (pin-question-stays-with-pool.test.js). Three more of
 * its waits, each with another pool on screen by the time the wait is over: the save of a first PIN, the notice
 * that somebody else set the PIN first, and the pause after a wrong PIN. In each the question ends as if it had
 * been cancelled: the answer is `false` (the action that asked does not run in the other pool), nothing unlocks. */
function poolA({ adminPin, entry, inTransaction, onAlert, pinInTransaction }) {
  const app = createApp();
  app.requireAdmin = app.__real.requireAdmin;
  app.roomId = 'POOLA';
  app.eval('adminUnlocked = false; _pinFailCount = 0; _adminAskInFlight = false');
  const seen = { prompts: [], alerts: [], reads: 0, sets: [] };
  const ref = code => ({
    code,
    get: async () => { seen.reads++; return { exists: true, data: () => (adminPin ? { adminPin } : {}) }; },
    set: () => Promise.resolve()
  });
  app.db = {
    collection: () => ({ doc: ref }),
    runTransaction: async fn => {
      await fn({
        get: async () => ({ exists: true, data: () => (pinInTransaction ? { adminPin: pinInTransaction } : {}) }),
        set: (r, data) => { seen.sets.push({ code: r.code, data }); }
      });
      if (inTransaction) inTransaction(app);
    }
  };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TS' } } };
  app.appPrompt = async (...a) => { seen.prompts.push(a[0]); return typeof entry === 'function' ? entry(app) : entry; };
  app.appAlert = async (...a) => { seen.alerts.push(a[0]); if (onAlert) onAlert(app); };
  return { app, seen };
}
const openPoolB = app => { app.roomId = 'POOLB'; app.eval('adminUnlocked = false'); };
const lockedB = app => {
  assert.equal(app.eval('adminUnlocked'), false);
  assert.equal(app.localStorage.getItem('mm4_admin_POOLB'), null);
};

test('control: a first PIN set with nothing else opened unlocks the pool it was set in', async () => {
  const { app, seen } = poolA({ entry: '1234' });
  assert.equal(await app.requireAdmin(), true);
  assert.equal(app.eval('adminUnlocked'), true);
  assert.deepEqual(seen.sets.map(s => s.code), ['POOLA']);
});

test('another pool opened while a first PIN was being saved: the answer is no, and that pool stays locked', async () => {
  const { app, seen } = poolA({ entry: '1234', inTransaction: openPoolB });
  assert.equal(await app.requireAdmin(), false);
  lockedB(app);
  assert.deepEqual(seen.sets.map(s => s.code), ['POOLA']);
});

test('another pool opened under the "someone else just set the PIN" notice: the answer is no, no PIN box there', async () => {
  const other = await createApp().hashPin('9999');
  const { app, seen } = poolA({ entry: '1234', pinInTransaction: other, onAlert: openPoolB });
  assert.equal(await app.requireAdmin(), false);
  lockedB(app);
  assert.equal(seen.alerts.length, 1);
  assert.equal(seen.prompts.length, 1); // only the "set a PIN" box of the first pool
  assert.equal(seen.reads, 1);          // the other pool is not read for a second question
  assert.deepEqual(seen.sets, []);
});

test('another pool opened in the pause after a wrong PIN: the answer is no, no PIN box there', async () => {
  const stored = await createApp().hashPin('7777');
  const { app, seen } = poolA({ adminPin: stored, entry: '0000' });
  assert.equal(await app.requireAdmin(), false); // a wrong PIN: the next question waits a second first
  assert.equal(seen.prompts.length, 1);
  const asked = app.requireAdmin();
  await new Promise(r => setTimeout(r, 200));
  openPoolB(app);
  assert.equal(await asked, false);
  assert.equal(seen.prompts.length, 1);
  lockedB(app);
  app.eval('_pinFailCount = 0');
});
