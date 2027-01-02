/*
 * Which player a phone is, and the pools under "Your Tournaments", are kept on the device (localStorage), not in the
 * pool. A browser can clear that: Safari drops a site's stored data after about a week without a visit, and so does
 * clearing browsing data. The player then meets the join screen again, and the Help page said only "you only do this
 * once per device". These tests keep the page's answer in step with the app: where the two things are kept, and the
 * names of the three places the answer sends the player to.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const page = fs.readFileSync(path.join(ROOT, 'support.html'), 'utf8').replace(/\r\n/g, '\n');
const app = fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js')).sort()
  .map(f => fs.readFileSync(path.join(ROOT, 'js', f), 'utf8')).join('\n');
const section = page.slice(page.indexOf('<h2>7. Something looks wrong</h2>'), page.indexOf('<h2>8. '));
const item = (section.match(/<li>[^\n]*<\/li>/g) || []).find(li => li.includes('Your Tournaments')) || '';

test('section 7 of the help page has an answer for a pool that is no longer listed', () => {
  assert.ok(section.length > 500, 'section 7 of support.html not found');
  assert.ok(item, 'no item of section 7 names Your Tournaments');
  assert.match(item, /player PIN/);
});

test('the answer names the places of the app by their own headings', () => {
  const named = [...item.matchAll(/<strong>([^<]+)<\/strong>/g)].map(m => m[1]).slice(1); // the first bold text is the item's own title
  assert.deepEqual(named, ['Your Tournaments', 'Join a Room', 'Already in this pool?']);
  for (const n of named) assert.ok(app.includes('<h3>' + n + '</h3>'), '"' + n + '" is not a heading of the app');
});

test('what the answer says is kept on the device is kept on the device', () => {
  assert.match(item, /kept on your device/);
  assert.ok(app.includes("localStorage.setItem('mm4_me_' + roomId"), 'the seat is no longer written to localStorage under mm4_me_');
  assert.ok(app.includes("'mm4_rooms'"), 'the list of pools is no longer kept under mm4_rooms');
});
