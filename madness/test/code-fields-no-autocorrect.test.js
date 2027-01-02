// The three fields that take a code (room name, room code, invite code) must tell the phone keyboard to leave
// the typed text alone. A room code is not a word: with autocorrect on, an iPhone can replace it with a word it
// knows when the player taps "Join", and the app then looks for a room that does not exist. The PIN box already
// says so (promptInputAttrs in js/40-ui.js). The fields are read from the source the page is drawn from.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'js');
function fieldTag(file, id) {
  const src = fs.readFileSync(path.join(dir, file), 'utf8');
  const tags = src.match(new RegExp('<input id="' + id + '"[^>]*>', 'g')) || [];
  assert.equal(tags.length, 1, 'one <input id="' + id + '"> in ' + file);
  return tags[0];
}
const FIELDS = [['60-rooms.js', 'room-name'], ['60-rooms.js', 'room-code'], ['50-auth.js', 'join-key']];

for (const [file, id] of FIELDS) {
  test(id + ': the keyboard does not correct or complete the code', () => {
    const tag = fieldTag(file, id);
    assert.match(tag, / autocorrect="off"[ >]/);
    assert.match(tag, / autocomplete="off"[ >]/);
    assert.match(tag, / spellcheck="false"[ >]/);
  });
  test(id + ': the keyboard starts in capitals, as the field shows them', () => {
    const tag = fieldTag(file, id);
    assert.match(tag, / autocapitalize="characters"[ >]/);
    assert.match(tag, /text-transform:uppercase/);
  });
}

test('code fields: Enter still creates or joins', () => {
  assert.match(fieldTag('60-rooms.js', 'room-name'), /onkeydown="if\(event\.key==='Enter'\)createRoom\(\)"/);
  assert.match(fieldTag('60-rooms.js', 'room-code'), /onkeydown="if\(event\.key==='Enter'\)joinRoom\(\)"/);
});

test('code fields: no attribute is written twice', () => {
  for (const [file, id] of FIELDS) {
    const names = (fieldTag(file, id).match(/ [a-z-]+=/g) || []).map(s => s.trim());
    assert.equal(new Set(names).size, names.length, id + ': ' + names.join(' '));
  }
});
