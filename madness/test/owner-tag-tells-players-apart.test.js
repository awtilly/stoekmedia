// The bracket's owner tag when two players' names begin alike. Before this file's change "Joe", "Joey" and "Joel"
// were all tagged JOE and differed only by the tag's colour (eight colours, and the viewer's own tag is always gold).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

let seq = 0;
function pool(app, names) {
  const players = names.map(n => ({ id: 'tp' + (++seq), name: n, teamIds: [] }));
  app.S.players = players;
  return players;
}
function tags(app, names) { const ps = pool(app, names); const m = app.ownerTags(ps); return ps.map(p => m[p.id]); }

test('tags apart: names that begin differently keep the plain tag', () => {
  const app = createApp();
  assert.deepEqual(tags(app, ['Riley', 'Sam', "O'Neil", 'Al']), ['RIL', 'SAM', 'ONE', 'AL']);
});

test('tags apart: the first to join keeps the tag, the later ones take a later letter', () => {
  const app = createApp();
  assert.deepEqual(tags(app, ['Joe', 'Joey', 'Joel']), ['JOE', 'JOY', 'JOL']);
  assert.deepEqual(tags(app, ['Joey', 'Joe', 'Joel']), ['JOE', 'JOE', 'JOL']); // "Joe" has no later letter to offer
  assert.deepEqual(tags(app, ['Mike S', 'Mike T']), ['MIK', 'MIT']);
  assert.deepEqual(tags(app, ['Dan', 'Dana']), ['DAN', 'DAA']);
  assert.deepEqual(tags(app, ['Chris', 'Christine', 'Christopher']), ['CHR', 'CHE', 'CHH']); // r and e are in use: the h before them
});

test('tags apart: a later letter already in use is passed over', () => {
  const app = createApp();
  // Joeye: its last letter gives JOE again (Joe's), so the letter before it is tried: JOY
  assert.deepEqual(tags(app, ['Joe', 'Joeye']), ['JOE', 'JOY']);
  // Jose never shared a tag: its plain tag is JOS
  assert.deepEqual(tags(app, ['Joe', 'Jose']), ['JOE', 'JOS']);
  // Joen: JON is Jon's plain tag, and no other letter is left: the shared tag stays
  assert.deepEqual(tags(app, ['Joe', 'Jon', 'Joen']), ['JOE', 'JON', 'JOE']);
  // two later players may not end up with the same new tag either
  assert.deepEqual(tags(app, ['Matt', 'Matty', 'Mattey']), ['MAT', 'MAY', 'MAE']);
});

test('tags apart: a name with nothing more to offer keeps the shared tag', () => {
  const app = createApp();
  assert.deepEqual(tags(app, ['Di', 'Di.']), ['DI', 'DI']);
  assert.deepEqual(tags(app, ['Bob', 'B.o.b']), ['BOB', 'BOB']);
});

test('tags apart: a player who joins later does not change an earlier tag', () => {
  const app = createApp();
  const ps = pool(app, ['Joe', 'Sam']);
  assert.equal(app.ownerTags(ps)[ps[0].id], 'JOE');
  ps.push({ id: 'late1', name: 'Joey', teamIds: [] });
  const m = app.ownerTags(ps);
  assert.equal(m[ps[0].id], 'JOE');
  assert.equal(m.late1, 'JOY');
});

test('tags apart: other alphabets and wide signs', () => {
  const app = createApp();
  assert.deepEqual(tags(app, ['Дима', 'Димон']), ['ДИМ', 'ДИН']);
  assert.deepEqual(tags(app, ['Éric', 'Érica']), ['ÉRI', 'ÉRA']);
  assert.deepEqual(tags(app, ['李雷雷', '李雷明']), ['李雷', '李明']);
});

test('tags apart: ownerTag reads the pool on this phone', () => {
  const app = createApp();
  const ps = pool(app, ['Joe', 'Joey']);
  assert.equal(app.ownerTag(ps[0]), 'JOE');
  assert.equal(app.ownerTag(ps[1]), 'JOY');
  // a renamed player is seen at once (the kept answer is for these ids AND these names)
  ps[1].name = 'Zed';
  assert.equal(app.ownerTag(ps[1]), 'ZED');
  // a player this pool does not list (an update in between) still gets the plain tag
  assert.equal(app.ownerTag({ id: 'gone', name: 'Joel' }), 'JOE');
  assert.equal(app.ownerTag(null), '');
});

test('tags apart: entries without an id are left out, and an empty pool is fine', () => {
  const app = createApp();
  assert.deepEqual(app.ownerTags([]), {});
  assert.deepEqual(app.ownerTags(null), {});
  assert.deepEqual(app.ownerTags([null, { name: 'Joe' }, { id: 'a1', name: 'Joe' }]), { a1: 'JOE' });
});

test('tags apart: the bracket slot asks for the pool-wide tag', () => {
  const fs = require('fs'); const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8');
  assert.equal(src.split('escapeHtml(ownerTag(ow))').length, 2);
  assert.equal(src.includes('ownerCode(ow.name)'), false);
});
