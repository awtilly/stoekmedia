/*
 * The Help page (support.html) is what a stuck player and App Review read. It names the app's tabs, buttons and
 * messages word for word, and nothing kept it in step when one of them was renamed: it said "Leaderboard" for the
 * Standings tab, quoted a pick message the app never shows in a room, and described the player PIN the other way
 * round (the commissioner sets it when adding a name; the page said the player does). These tests read the page
 * and the app's own source side by side.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const page = fs.readFileSync(path.join(ROOT, 'support.html'), 'utf8').replace(/\r\n/g, '\n');
const body = page.slice(page.indexOf('<h2>1. Getting started</h2>'), page.indexOf('<h2>9. Contact</h2>'));
// The app's text as a phone shows it: "—" in the source is a dash on screen.
const app = fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js')).sort()
  .map(f => fs.readFileSync(path.join(ROOT, 'js', f), 'utf8')).join('\n')
  .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const text = (html) => html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&');

test('the help page has the sections these tests read', () => {
  assert.ok(body.length > 5000, 'sections 1 to 8 of support.html not found');
  assert.ok(app.includes("label: 'Scores'"), 'the bottom navigation was not found in js/');
});

test('every tab the help page names is a tab of the app', () => {
  const labels = [...app.matchAll(/id: '[a-z]+', label: ([^,]+),/g)].map(m => m[1]).join(' ');
  const named = [...body.matchAll(/<strong>([^<]+)<\/strong> tab\b/g)].map(m => m[1]);
  const plain = [...text(body).matchAll(/\b(?:the|The) ([A-Z][a-z]+) tab\b/g)].map(m => m[1]);
  const all = [...new Set(named.concat(plain))];
  assert.ok(all.length >= 4, 'expected the page to name at least four tabs, found ' + all.join(', '));
  for (const name of all) assert.ok(labels.includes("'" + name + "'"), 'the help page names a "' + name + '" tab; the app\'s tabs are ' + labels);
});

test('every button the help page prints in bold exists in the app with the same wording', () => {
  // Bold text that is not a control: terms, and the two bold lead-in sentences without a full stop.
  const NOT_A_CONTROL = ['admin PIN', 'player PIN', 'invite code', 'Results reach the bracket automatically', "The commissioner's unlock lasts four hours"];
  const index = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const bold = [...new Set([...body.matchAll(/<strong>([^<]+)<\/strong>/g)].map(m => text(m[1])))]
    .filter(s => !/[.?]$/.test(s) && !/^"/.test(s) && !NOT_A_CONTROL.includes(s));
  assert.ok(bold.length >= 20, 'expected at least 20 bold labels, found ' + bold.length);
  for (const label of bold) assert.ok(app.includes(label) || index.includes(label), 'the help page names "' + label + '"; the app has no text with that wording');
});

test('every message the help page quotes is a message of the app', () => {
  const quoted = [...new Set([...text(body).matchAll(/"([^"]{6,90})"/g)].map(m => m[1].replace(/\.$/, '')))];
  assert.ok(quoted.length >= 3, 'expected at least three quoted messages, found ' + quoted.length);
  for (const q of quoted) assert.ok(app.includes(q), 'the help page quotes "' + q + '"; the app never says that');
});

test('the player PIN is described the way the app handles it', () => {
  // The commissioner sets the PIN of a name they add; a spot cannot be removed once the draft has started.
  assert.ok(app.includes("'Set a 4-digit PIN for ' + n"), 'addPlayer no longer asks the commissioner for the PIN: re-read sections 1.1, 1.2 and 6 of the help page');
  assert.ok(app.includes('Reset the draft before removing a player'), 'removePlayer no longer refuses after the draft has started: re-read section 6 of the help page');
  const t = text(body);
  assert.match(t, /PIN the commissioner chose when adding your name/);
  assert.match(t, /Once the draft has started a spot can no longer be removed/);
  assert.doesNotMatch(t, /set your PIN there|Your picks stay with the spot/);
  // A pick is a server transaction: nothing is queued on the phone.
  assert.doesNotMatch(t, /saved on the phone and sent/);
});
