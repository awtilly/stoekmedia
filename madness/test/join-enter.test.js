const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* Enter in the join form did nothing: a name and a PIN typed with Enter between them ended up in one box, and
 * nobody had joined (seen with real key presses in headless Chrome). Enter now goes to the first box still empty,
 * and joins when none is, or when the empty one is the box the cursor is in (Join then says what is missing). */
function formApp(boxes) {
  const app = createApp();
  const focused = [];
  const els = {};
  for (const id of Object.keys(boxes)) els[id] = { id, value: boxes[id], focus() { focused.push(id); } };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById: (id) => els[id] || null };
  let joins = 0;
  app.selfRegister = async () => { joins++; };
  const press = (id, extra) => { let stopped = false; app.onJoinFormKey(Object.assign({ key: 'Enter', target: els[id] || { id }, preventDefault() { stopped = true; } }, extra)); return stopped; };
  return { app, els, focused, press, joins: () => joins };
}

test('where Enter goes: the first empty box, else Join', () => {
  const { app } = formApp({});
  const t = app.joinFormEnterTarget;
  assert.equal(t('join-name', { 'join-name': 'Ann', 'join-pin': '' }), 'join-pin');
  assert.equal(t('join-pin', { 'join-name': 'Ann', 'join-pin': '1234' }), 'join');
  assert.equal(t('join-pin', { 'join-name': 'Ann', 'join-pin': '1234', 'join-key': '' }), 'join-key', 'a room with an invite code');
  assert.equal(t('join-key', { 'join-name': 'Ann', 'join-pin': '1234', 'join-key': 'ABC123' }), 'join');
  assert.equal(t('join-pin', { 'join-name': '  ', 'join-pin': '1234' }), 'join-name', 'the PIN typed first: back to the name');
  assert.equal(t('join-name', { 'join-name': '', 'join-pin': '' }), 'join', 'Enter in the empty box itself: Join says what is missing');
  assert.equal(t('pn', { 'join-name': '', 'join-pin': '' }), null, 'another box is none of its business');
});

test('Enter after the name puts the cursor in the PIN box and joins nobody', () => {
  const f = formApp({ 'join-name': 'Ann', 'join-pin': '' });
  assert.equal(f.press('join-name'), true, 'the key is used up');
  assert.deepEqual(f.focused, ['join-pin']);
  assert.equal(f.joins(), 0);
});

test('Enter after the PIN joins', () => {
  const f = formApp({ 'join-name': 'Ann', 'join-pin': '1234' });
  f.press('join-pin');
  assert.equal(f.joins(), 1);
  assert.deepEqual(f.focused, []);
});

test('with an invite code box: PIN, then the code, then Join', () => {
  const f = formApp({ 'join-name': 'Ann', 'join-pin': '1234', 'join-key': '' });
  f.press('join-pin');
  assert.deepEqual(f.focused, ['join-key']);
  assert.equal(f.joins(), 0);
  f.els['join-key'].value = 'ABC123';
  f.press('join-key');
  assert.equal(f.joins(), 1);
});

test('other keys, other boxes and a key of a text-composing keyboard are left alone', () => {
  const f = formApp({ 'join-name': 'Ann', 'join-pin': '1234' });
  assert.equal(f.press('join-pin', { key: 'a' }), false);
  assert.equal(f.press('room-code'), false);
  assert.equal(f.press('join-pin', { isComposing: true }), false);
  assert.equal(f.joins(), 0);
  assert.deepEqual(f.focused, []);
});
