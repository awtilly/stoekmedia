/*
 * manifest.json gives an installed copy of the site three home-screen shortcuts (long press on the icon). Each one
 * opens a tab of the app, and nothing kept their names in step when the tabs were renamed: the shortcuts still said
 * "Live Scores" and "Leaderboard" for the tabs the app calls Scores and Standings. These tests read the manifest
 * beside the app's own navigation and start-up code.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const pages = fs.readFileSync(path.join(ROOT, 'js', '80-pages.js'), 'utf8');
const boot = fs.readFileSync(path.join(ROOT, 'js', '90-boot.js'), 'utf8');

// The bottom navigation: { id: 'live', label: 'Scores', ... }. Only labels that are plain text are read.
const labels = {};
for (const m of pages.matchAll(/\{ id: '([a-z]+)', label: '([^']+)',/g)) labels[m[1]] = m[2];
const tabOf = (s) => new URLSearchParams(String(s.url).split('?')[1] || '').get('tab');

test('the manifest has shortcuts and the navigation was found', () => {
  assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length > 0, 'no shortcuts in manifest.json');
  assert.equal(labels.live, 'Scores');
  assert.equal(labels.leaderboard, 'Standings');
  assert.equal(labels.bracket, 'Bracket');
});

test('every shortcut is called what the tab it opens is called', () => {
  for (const s of manifest.shortcuts) {
    const tab = tabOf(s);
    assert.ok(labels[tab], 'shortcut "' + s.name + '" opens "' + tab + '", which has no plain label in the navigation');
    assert.equal(s.name, labels[tab], 'the name of the shortcut to the ' + tab + ' tab');
    assert.equal(s.short_name, labels[tab], 'the short name of the shortcut to the ' + tab + ' tab');
  }
});

test('every shortcut opens a tab the start-up code accepts, with no room in the address', () => {
  const accepted = /\[([^\]]+)\]\.includes\(tabParam\)/.exec(boot);
  assert.ok(accepted, 'the list of accepted tabs was not found in 90-boot.js');
  const tabs = [...accepted[1].matchAll(/'([a-z]+)'/g)].map(m => m[1]);
  for (const s of manifest.shortcuts) {
    assert.ok(tabs.includes(tabOf(s)), s.url + ' is not a tab the start-up code accepts');
    assert.match(s.url, /^\.\/\?tab=[a-z]+$/);
  }
});

test('every picture the manifest names is in the folder', () => {
  const named = manifest.icons.concat(...manifest.shortcuts.map(s => s.icons || []));
  assert.ok(named.length >= 4);
  for (const i of named) assert.ok(fs.existsSync(path.join(ROOT, i.src)), i.src + ' is missing');
});
