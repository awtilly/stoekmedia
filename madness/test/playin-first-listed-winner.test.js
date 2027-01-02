const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('./_harness');

/* Every other test of the First Four auto-resolve uses a slot whose SECOND listed team won ("UMBC / Howard", Howard
 * won). Found by changing the code one operator at a time: with `winnerIdx >= 0` turned into `winnerIdx > 0` the whole
 * suite still passed, although that change leaves every slot whose FIRST listed team won open for good. These tests
 * pin that half. */

const bracket2026 = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ncaa-bracket-2026.json'), 'utf8'));

function appWithSlot(playInTeams) {
  const app = createApp();
  app.S.year = 2026;
  app.S.teams = [{ id: 'mw16', name: playInTeams.map(t => t.name).join(' / '), seed: 16, region: 'Midwest', ncaaId: '', abbr: '', logo: '', record: '',
    playIn: true, playInResolved: false, playInTeams }];
  app.fetch = async () => ({ ok: true, json: async () => bracket2026() });
  app.eval('_lastAutoResolve = 0');
  return app;
}

test('autoResolvePlayIns: a slot whose FIRST listed team won its First Four game is settled too', async () => {
  const app = appWithSlot([{ name: 'Howard', ncaaId: 'howard', abbr: 'HOW' }, { name: 'UMBC', ncaaId: 'umbc', abbr: 'UMBC' }]);
  await app.autoResolvePlayIns();
  const t = app.S.teams[0];
  assert.equal(t.playInResolved, true, 'the winner is listed first: the slot must still be settled');
  assert.equal(t.name, 'Howard');
  assert.equal(t.ncaaId, 'howard');
  assert.equal(t.abbr, 'HOW');
});

test('resolvePlayIn: index 0 and index 1 each put that team in the slot', async () => {
  const pair = () => [{ name: 'Howard', ncaaId: 'howard', abbr: 'HOW' }, { name: 'UMBC', ncaaId: 'umbc', abbr: 'UMBC' }];
  let app = appWithSlot(pair());
  await app.resolvePlayIn('mw16', 0);
  assert.equal(app.S.teams[0].name, 'Howard');
  assert.equal(app.S.teams[0].playInResolved, true);
  app = appWithSlot(pair());
  await app.resolvePlayIn('mw16', 1);
  assert.equal(app.S.teams[0].name, 'UMBC');
  assert.equal(app.S.teams[0].ncaaId, 'umbc');
});
