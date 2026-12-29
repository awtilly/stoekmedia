/*
 * The Help page and the privacy page say that repeated wrong PIN tries are slowed down. That was true for the admin
 * PIN only: the player PIN question ("tap your name") could be answered wrong again and again without any wait.
 * claimPlayer() now makes the next try wait after wrong entries in a row: one slip is free, then 1 s, 2, 4, at most
 * 8; a correct PIN clears it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

const realNow = Date.now;
let clock = 1800000000000;

async function seat() {
  const app = createApp();
  app.eval('_playerPinFails = 0; _playerPinWaitUntil = 0'); // module-level, kept across createApp() in one file
  Date.now = () => clock;
  app.roomId = 'R';
  app.S.players = [{ id: 'p1', name: 'Ann', teamIds: [], pinHash: await app.hashPin('1234') }];
  const asked = [];
  let answer = '0000';
  app.appPrompt = async (msg) => { asked.push(msg); return answer; };
  return { app, asked, answers: (a) => { answer = a; } };
}
test.afterEach(() => { Date.now = realNow; });

test('one wrong player PIN costs nothing: the right PIN straight after takes the seat', async () => {
  const { app, asked, answers } = await seat();
  await app.claimPlayer('p1');
  assert.deepEqual(app.__calls.alerts, ['Incorrect PIN.']);
  answers('1234');
  await app.claimPlayer('p1');
  assert.equal(asked.length, 2);
  assert.equal(app.getMyPlayerId(), 'p1');
  assert.deepEqual(app.__calls.toasts, []);
});

test('a second wrong PIN in a row makes the next tap wait: no PIN box, a message with the seconds', async () => {
  const { app, asked } = await seat();
  await app.claimPlayer('p1');
  await app.claimPlayer('p1');
  assert.equal(asked.length, 2);
  clock += 200;
  await app.claimPlayer('p1');
  assert.equal(asked.length, 2, 'no third PIN box inside the wait');
  assert.deepEqual(app.__calls.toasts, ['Wrong PIN. Try again in 1 second.']);
  assert.equal(app.getMyPlayerId(), null);
});

test('after the wait the PIN is asked again, and the right PIN takes the seat and clears the count', async () => {
  const { app, asked, answers } = await seat();
  await app.claimPlayer('p1');
  await app.claimPlayer('p1');
  clock += 1000;
  answers('1234');
  await app.claimPlayer('p1');
  assert.equal(asked.length, 3);
  assert.equal(app.getMyPlayerId(), 'p1');
  assert.deepEqual(app.__calls.toasts, []);
  // the count starts over: one slip is free again
  answers('0000');
  await app.claimPlayer('p1');
  await app.claimPlayer('p1');
  assert.equal(asked.length, 5, 'no wait after the first wrong try that follows a correct PIN');
});

test('the wait doubles with every further wrong try and stops growing at eight seconds', async () => {
  const { app, asked } = await seat();
  await app.claimPlayer('p1'); // the free slip
  for (const [i, ms] of [1000, 2000, 4000, 8000, 8000, 8000].entries()) {
    await app.claimPlayer('p1'); // wrong
    assert.equal(asked.length, i + 2, 'wrong try ' + (i + 2) + ' was asked');
    clock += ms - 1;
    await app.claimPlayer('p1'); // one millisecond early
    assert.equal(asked.length, i + 2, 'still waiting 1 ms before ' + ms + ' ms are over');
    clock += 1;
  }
  assert.equal(app.__calls.toasts.length, 6);
  assert.equal(app.__calls.toasts[3], 'Wrong PIN. Try again in 1 second.');
  assert.equal(app.getMyPlayerId(), null);
});

test('a first tap, a right PIN and a cancelled PIN box never wait', async () => {
  const { app, asked, answers } = await seat();
  answers(null); // Cancel
  await app.claimPlayer('p1');
  await app.claimPlayer('p1');
  await app.claimPlayer('p1');
  assert.equal(asked.length, 3, 'Cancel is not a wrong try');
  assert.deepEqual(app.__calls.alerts, []);
  answers('1234');
  await app.claimPlayer('p1');
  assert.equal(app.getMyPlayerId(), 'p1');
  assert.deepEqual(app.__calls.toasts, []);
});

test('a phone clock set back does not turn the wait into hours', async () => {
  const { app, asked } = await seat();
  await app.claimPlayer('p1');
  await app.claimPlayer('p1'); // second wrong try: wait until clock + 1 s
  clock -= 3600000; // the clock jumps back an hour
  await app.claimPlayer('p1');
  assert.equal(asked.length, 3, 'the PIN is asked: an hour-long wait is not a wait the app set');
});
