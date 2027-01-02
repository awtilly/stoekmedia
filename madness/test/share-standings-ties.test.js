const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* "Share" on the Standings page sends the leaderboard as text. Its medals went by position in the list: of two
 * players level on points one was sent out as gold and the other as silver, and before the first game everybody in
 * the top three had a medal for 0 points. The page itself shows shared places and no medal without points. */
let pagesLoaded = false;
async function sharedText(rows) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.S.year = '2027';
  const realScores = globalThis.scores, realShare = globalThis.nativeShare;
  let sent = null;
  globalThis.scores = () => rows.map(([name, tot], i) => ({ pid: 'p' + i, name, tot, rp: {} }));
  globalThis.nativeShare = async d => { sent = d; return true; };
  try { await app.shareLeaderboard(); } finally { globalThis.scores = realScores; globalThis.nativeShare = realShare; }
  return sent.text.split('\n').slice(2).filter(Boolean);
}
const GOLD = '\u{1F947}', SILVER = '\u{1F948}', BRONZE = '\u{1F949}';

test('no ties: gold, silver, bronze, then 4. as before', async () => {
  const lines = await sharedText([['Ann', 40], ['Bob', 30], ['Cat', 20], ['Dee', 10]]);
  assert.deepEqual(lines, [GOLD + ' Ann - 40 pts', SILVER + ' Bob - 30 pts', BRONZE + ' Cat - 20 pts', '4. Dee - 10 pts']);
});

test('two players level at the top both get gold; the next one is third', async () => {
  const lines = await sharedText([['Ann', 40], ['Bob', 40], ['Cat', 20], ['Dee', 10]]);
  assert.deepEqual(lines, [GOLD + ' Ann - 40 pts', GOLD + ' Bob - 40 pts', BRONZE + ' Cat - 20 pts', '4. Dee - 10 pts']);
});

test('level in third place: both bronze, and no fourth place is handed out', async () => {
  const lines = await sharedText([['Ann', 40], ['Bob', 30], ['Cat', 20], ['Dee', 20], ['Eve', 5]]);
  assert.deepEqual(lines.slice(2), [BRONZE + ' Cat - 20 pts', BRONZE + ' Dee - 20 pts', '5. Eve - 5 pts']);
});

test('before the first game nobody has a medal: everybody is 1. with 0 pts', async () => {
  const lines = await sharedText([['Ann', 0], ['Bob', 0], ['Cat', 0]]);
  assert.deepEqual(lines, ['1. Ann - 0 pts', '1. Bob - 0 pts', '1. Cat - 0 pts']);
});

test('players still on 0 behind others get their place, not a medal', async () => {
  const lines = await sharedText([['Ann', 4], ['Bob', 0], ['Cat', 0]]);
  assert.deepEqual(lines, [GOLD + ' Ann - 4 pts', '2. Bob - 0 pts', '2. Cat - 0 pts']);
});
