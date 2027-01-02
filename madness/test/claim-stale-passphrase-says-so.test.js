const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* A seat from before PINs is opened with its passphrase and then asked for a new PIN. If the seat changes on
 * another phone while that second question is open (it got a PIN there), the PIN typed here is not written over it:
 * the player is told "Your new PIN was not saved", and what the other phone stored stays. No test reached that
 * line (found by listing the lines the whole suite never runs). No app code changes with this file. */
async function passphraseSeat() {
  const app = createApp();
  app.roomId = 'R';
  app.S.players = [{ id: 'p1', name: 'Ann', passphraseHash: await app.rawHash('open sesame'), teamIds: [] }];
  app.toasts = [];
  app.showToast = text => { app.toasts.push(text); };
  return app;
}
/** What a room snapshot does to the roster: the same players as new objects, changed by fn. */
function roomUpdate(app, fn) {
  const next = JSON.parse(JSON.stringify(app.S.players));
  app.S.players = fn(next) || next;
}

test('a passphrase seat that got a PIN on another phone while the new-PIN question was open keeps that PIN', async () => {
  const app = await passphraseSeat();
  const answers = ['open sesame', () => { roomUpdate(app, list => { list[0].pinHash = 'other:phone'; delete list[0].passphraseHash; }); return '3333'; }];
  app.appPrompt = async () => { const a = answers.shift(); return typeof a === 'function' ? a() : a; };
  await app.claimPlayer('p1');
  assert.deepEqual(app.toasts, ['Your new PIN was not saved. You can set it the next time you sign in.']);
  assert.equal(app.S.players[0].pinHash, 'other:phone', 'not written over');
  assert.equal(app.__calls.saveState, 0);
});

test('with the seat unchanged meanwhile nothing is said and the new PIN is stored', async () => {
  const app = await passphraseSeat();
  const answers = ['open sesame', () => { roomUpdate(app, () => {}); return '3333'; }];
  app.appPrompt = async () => { const a = answers.shift(); return typeof a === 'function' ? a() : a; };
  await app.claimPlayer('p1');
  assert.deepEqual(app.toasts, []);
  assert.equal(await app.verifyPin('3333', app.S.players[0].pinHash), true);
  assert.equal(app.S.players[0].passphraseHash, undefined);
});
