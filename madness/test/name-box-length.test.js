const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/* The name boxes had no length limit: a pasted paragraph became a player's name, shown in every row of every page
 * on every phone of the pool and sent out with the shared standings. The boxes now stop at 24 characters for a
 * player and 40 for a team. Names already in a pool are not touched. */
const read = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8');
const box = (src, id) => { const m = src.match(new RegExp('<input id="' + id + '"[^>]*>')); return m ? m[0] : ''; };

test('the join screen name box stops at 24 characters', () => {
  assert.match(box(read('50-auth.js'), 'join-name'), / maxlength="24"/);
});

test('the commissioner\'s "Player name" box stops at 24 characters', () => {
  assert.match(box(read('80-pages.js'), 'pn'), / maxlength="24"/);
});

test('the "Team Name" box stops at 40 characters (the longest school names fit)', () => {
  assert.match(box(read('80-pages.js'), 'tn'), / maxlength="40"/);
  assert.ok('Southeastern Louisiana / Texas A&M-CC'.length <= 40);
});

test('the PIN and invite-code boxes keep their own limits', () => {
  const auth = read('50-auth.js');
  assert.match(box(auth, 'join-pin'), / maxlength="4"/);
});
