// The unit tests do not load js/30-state.js: the harness (_harness.js) has its own
// freshState() and uses it as the app's defaultState(). If the two drift apart, a test
// can pass on a state the app never has. This file reads the app's real defaultState()
// out of js/30-state.js and compares it with the harness's.
//
// Known differences, on purpose:
//   games  the harness starts with an empty list; the app's default state has NO
//          `games` key (createRoom and the boot code add it with `if(!S.games)`).
//   teams  the harness starts with 64 teams; the app starts with none.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { freshState } = require('./_harness.js');

const YEAR = 2027;

function appDefaultState() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '30-state.js'), 'utf8').replace(/\r\n/g, '\n');
  const start = src.indexOf('function defaultState()');
  assert.ok(start >= 0, 'defaultState() not found in js/30-state.js');
  const end = src.indexOf('\n}; }', start);
  assert.ok(end > start, 'the end of defaultState() not found in js/30-state.js');
  const fn = src.slice(start, end + '\n}; }'.length);
  const made = vm.runInNewContext(
    '(function(){ function tournamentYear(){ return ' + YEAR + '; } ' + fn + ' return JSON.stringify(defaultState()); })()'
  );
  return JSON.parse(made);
}

const plain = (v) => JSON.parse(JSON.stringify(v));

test('the harness state has the keys of the app\'s default state, plus `games` only', () => {
  const real = appDefaultState();
  const harness = plain(freshState({ year: YEAR }));
  const realKeys = Object.keys(real).sort();
  const harnessKeys = Object.keys(harness).sort();
  assert.deepStrictEqual(
    realKeys.filter((k) => !harnessKeys.includes(k)), [],
    'js/30-state.js has a state key the test harness does not: add it to freshState() in test/_harness.js'
  );
  assert.deepStrictEqual(
    harnessKeys.filter((k) => !realKeys.includes(k)), ['games'],
    'the test harness has a state key the app does not start with'
  );
});

test('every shared key starts with the same value, except the team list', () => {
  const real = appDefaultState();
  const harness = plain(freshState({ year: YEAR }));
  for (const k of Object.keys(real)) {
    if (k === 'teams') continue;
    assert.deepStrictEqual(harness[k], real[k], 'state key `' + k + '` starts differently in the harness and in the app');
  }
  assert.deepStrictEqual(real.teams, [], 'the app starts without teams');
  assert.strictEqual(harness.teams.length, 64, 'the harness starts with 64 teams');
});

test('the app\'s default state has no `games` list: the `if(!S.games)` lines are needed', () => {
  const real = appDefaultState();
  assert.strictEqual('games' in real, false);
  const dir = path.join(__dirname, '..', 'js');
  const guard = /if\s*\(\s*!S\.games\s*\)\s*S\.games\s*=\s*\[\]/;
  for (const f of ['60-rooms.js', '90-boot.js']) {
    assert.ok(guard.test(fs.readFileSync(path.join(dir, f), 'utf8')), f + ' no longer adds the missing `games` list');
  }
});
