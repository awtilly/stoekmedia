// The bracket's owner tag (ownerCode) for player names outside A to Z. Before this file's fix the tag was built
// from A-to-Z letters and digits only: an accented first letter was dropped, and a name in another alphabet got
// an empty tag, which slotHTML draws as no tag at all (the team looks undrafted in the bracket).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

test('owner tag: plain names are unchanged', () => {
  const app = createApp();
  assert.equal(app.ownerCode('Riley'), 'RIL');
  assert.equal(app.ownerCode("O'Neil"), 'ONE');
  assert.equal(app.ownerCode('Al'), 'AL');
  assert.equal(app.ownerCode('J.R. Smith'), 'JRS');
  assert.equal(app.ownerCode('mike 2'), 'MIK');
  assert.equal(app.ownerCode('7up'), '7UP');
  assert.equal(app.ownerCode(''), '');
  assert.equal(app.ownerCode(null), '');
  assert.equal(app.ownerCode(undefined), '');
});

test('owner tag: an accented letter counts as a letter', () => {
  const app = createApp();
  assert.equal(app.ownerCode('Éric'), 'ÉRI');
  assert.equal(app.ownerCode('Åsa'), 'ÅSA');
  assert.equal(app.ownerCode('Zoë'), 'ZOË');
  assert.equal(app.ownerCode('José'), 'JOS');
  assert.equal(app.ownerCode('Özil'), 'ÖZI');
  assert.equal(app.ownerCode('Ñu'), 'ÑU');
});

test('owner tag: a letter typed as letter + separate accent gives the same tag', () => {
  const app = createApp();
  const split = 'Éric'; // E followed by a combining acute accent
  assert.equal(app.ownerCode(split), 'ÉRI');
  assert.equal(app.ownerCode(split), app.ownerCode('Éric'));
});

test('owner tag: other alphabets get a tag', () => {
  const app = createApp();
  assert.equal(app.ownerCode('Дима'), 'ДИМ');
  assert.equal(app.ownerCode('Νίκος'), 'ΝΊΚ');
  assert.equal(app.ownerCode('דני'), 'דני');
  // a vowel sign belongs to its letter: three signs here are five code points, and none is dropped
  assert.equal(app.ownerCode('राजेश'), 'राजेश');
  for (const name of ['Дима', 'Νίκος', 'דני', 'علي', 'राज', '李雷', 'たろう', '민준']) {
    assert.ok(app.ownerCode(name).length > 0, name + ' has a tag');
  }
});

test('owner tag: wide signs get two, not three', () => {
  const app = createApp();
  assert.equal(app.ownerCode('李雷雷'), '李雷');
  assert.equal(app.ownerCode('たろうくん'), 'たろ');
  assert.equal(app.ownerCode('민준이'), '민준');
  assert.equal(app.ownerCode('Li 雷雷'), 'LI');   // the third sign decides too: L, I, 雷
  assert.equal(app.ownerCode('Lee 雷'), 'LEE');
});

test('owner tag: a name with no letter or digit keeps its first two signs', () => {
  const app = createApp();
  assert.equal(app.ownerCode('🏀🏀🏀'), '🏀🏀');
  assert.equal(app.ownerCode('🏀'), '🏀');
  assert.equal(app.ownerCode(':-)'), ':-');
  assert.equal(app.ownerCode('  !!  '), '!!');
  // a flag is two code points and one sign: it is not cut in half
  const flag = '\u{1F1FA}\u{1F1F8}';
  assert.equal(app.ownerCode(flag + flag + flag), flag + flag);
});

test('owner tag: an emoji beside letters is left out, as punctuation is', () => {
  const app = createApp();
  assert.equal(app.ownerCode('🏀 Mike'), 'MIK');
  assert.equal(app.ownerCode('Jo 🏀'), 'JO');
});

test('owner tag: a letter without a one-sign capital is kept as typed', () => {
  const app = createApp();
  assert.equal(app.ownerCode('Aßmann'), 'AßM');
  assert.equal(app.ownerCode('ßeta'), 'ßET');
});
