const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* Create asks the server whether the room name is free before it shows the "Set Admin PIN" prompt. On a phone that
 * takes a second or two with nothing changing on the screen, so the button gets a second tap. Each tap started its
 * own run: two PIN prompts, one under the other. Answering both created the room with the first PIN and then, on
 * the second run, reset this phone's copy of the new room, replaced the invite code it remembers for it and ended
 * with "That room name was just taken". createRoom() now runs once at a time. */

function creatorApp({ slowGet = false, taken = false } = {}) {
  const app = createApp();
  const writes = [];
  let exists = taken;
  const gets = [];   // release functions of the courtesy get()s still waiting
  app.db = {
    collection: () => ({ doc: () => ({ id: 'ref', get: () => slowGet ? new Promise(r => gets.push(() => r({ exists }))) : Promise.resolve({ exists }) }) }),
    runTransaction: async fn => fn({
      get: async () => ({ exists }),
      set: (r, data) => { writes.push(data); exists = true; }
    })
  };
  app.firebase = { firestore: { FieldValue: { serverTimestamp: () => 'TS' } } };
  app.document = { getElementById: id => (id === 'room-name' ? { value: 'Pool 27' } : null), addEventListener() {}, querySelector() { return null; } };
  app.window = { location: 'https://stoekmedia.com/madness/', history: { replaceState() {} } };
  const prompts = [];  // resolve functions of the PIN prompts on the screen
  app.appPrompt = () => new Promise(r => prompts.push(r));
  const alerts = [];
  app.appAlert = async m => { alerts.push(m); };
  app.hashPin = async pin => 'salt:' + pin;
  const connected = [];
  app.unlockAdmin = () => {};
  app.connectToRoom = code => { connected.push(code); };
  app.roomId = null;
  return { app, writes, alerts, prompts, gets, connected };
}
const tick = () => new Promise(r => setImmediate(r));

test('a second tap on Create while the name is being checked does not start a second run', async () => {
  const { app, writes, alerts, prompts, gets, connected } = creatorApp({ slowGet: true });
  const first = app.createRoom();
  const second = app.createRoom();          // the double tap: the server has not answered yet
  await tick();
  assert.equal(gets.length, 1, 'the server is asked once');
  gets.forEach(g => g());
  await tick();
  assert.equal(prompts.length, 1, 'one PIN prompt, not two');
  prompts[0]('1234');
  await first; await second;
  assert.equal(writes.length, 1);
  assert.equal(writes[0].adminPin, 'salt:1234');
  assert.deepEqual(alerts, [], 'no "was just taken" for a room this phone has just created');
  assert.equal(app.roomId, 'POOL27');
  assert.deepEqual(connected, ['POOL27']);
  assert.equal(app.S.joinKey, JSON.parse(writes[0].state).joinKey, 'the invite code on this phone is the one in the room');
});

test('a second tap while the PIN prompt is open is ignored too', async () => {
  const { app, writes, prompts, alerts } = creatorApp();
  const first = app.createRoom();
  await tick();
  assert.equal(prompts.length, 1);
  await app.createRoom();                   // returns at once
  await tick();
  assert.equal(prompts.length, 1, 'still one prompt');
  prompts[0]('4321');
  await first;
  assert.equal(writes.length, 1);
  assert.deepEqual(alerts, []);
});

test('Create works again after a run has ended: cancelled prompt, refused name, and a created room', async () => {
  const { app, writes, prompts, alerts } = creatorApp();
  const a = app.createRoom();
  await tick();
  prompts[0](null);                         // Cancel
  await a;
  assert.equal(writes.length, 0);
  const b = app.createRoom();
  await tick();
  assert.equal(prompts.length, 2, 'a new run after Cancel asks again');
  prompts[1]('12');                         // not four digits: alert, nothing created
  await b;
  assert.equal(writes.length, 0);
  assert.ok(alerts.length >= 1, "the four-digit alert");
  const c = app.createRoom();
  await tick();
  assert.equal(prompts.length, 3, 'and again after the alert');
  prompts[2]('1234');
  await c;
  assert.equal(writes.length, 1);
});

test('Create works again after a run that threw', async () => {
  const { app, prompts } = creatorApp();
  app.hashPin = async () => { throw new Error('no crypto'); };
  const a = app.createRoom();
  await tick();
  prompts[0]('1234');
  await assert.rejects(a, /no crypto/);
  const b = app.createRoom();
  await tick();
  assert.equal(prompts.length, 2, 'the guard was released by the failed run');
  prompts[1](null);
  await b;
});
