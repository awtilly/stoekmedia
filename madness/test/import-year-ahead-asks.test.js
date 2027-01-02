const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* "Import <year> Tournament Teams" asked about the year only when the pool was on an OLDER one. A year set ahead
 * (2028 typed into the Year box for 2027) went straight to NCAA.com, which has no such bracket (the relay answered
 * 502 for 2028 on 2026-12-31), and the commissioner was told "Tournament bracket not available yet. Try after
 * Selection Sunday.": on Selection Sunday evening that leaves nothing to try. The import now offers to correct a
 * year that is ahead as well. */
let pagesLoaded = false;
function pagesApp() {
  const stubs = { window: { addEventListener() {} }, document: { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } } };
  if (!pagesLoaded) {
    Object.assign(globalThis, stubs);
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  const app = createApp();
  Object.assign(app, stubs);
  app.requireAdmin = async () => true;
  app.S.teams = []; // no "Replace Teams" question
  const seen = { asked: [], fetched: [], answer: false };
  app.appConfirm = async (message, opts) => { seen.asked.push({ message, title: opts && opts.title }); return seen.answer; };
  const realFetch = app.ncaa.fetchBracket;
  app.ncaa.fetchBracket = async year => { seen.fetched.push(year); return null; };
  seen.restore = () => { app.ncaa.fetchBracket = realFetch; };
  return { app, seen };
}

test('a year set ahead: the import offers this season\'s year, and "Update" imports that one', async () => {
  const { app, seen } = pagesApp();
  const thisYear = app.tournamentYear();
  app.S.year = thisYear + 1;
  seen.answer = true;
  await app.importFromNCAA();
  seen.restore();
  assert.equal(seen.asked.length, 1);
  assert.equal(seen.asked[0].title, 'Update Tournament Year');
  assert.ok(seen.asked[0].message.includes(String(thisYear + 1)), 'the question names the year the pool is on');
  assert.ok(seen.asked[0].message.includes('Update to ' + thisYear), 'and the year it offers');
  assert.match(seen.asked[0].message, /this season's tournament is/);
  assert.equal(app.S.year, thisYear);
  assert.equal(app.__calls.saveState, 1);
  assert.deepEqual(seen.fetched, [thisYear], 'the bracket asked for is this season\'s');
});

test('a year set ahead, answered No: the year stays and the import goes on with it', async () => {
  const { app, seen } = pagesApp();
  const thisYear = app.tournamentYear();
  app.S.year = thisYear + 1;
  await app.importFromNCAA();
  seen.restore();
  assert.equal(seen.asked.length, 1);
  assert.equal(app.S.year, thisYear + 1);
  assert.equal(app.__calls.saveState, 0);
  assert.deepEqual(seen.fetched, [thisYear + 1]);
});

test('a slip of the keys far ahead (20270) is offered for correction too', async () => {
  const { app, seen } = pagesApp();
  const thisYear = app.tournamentYear();
  app.S.year = thisYear * 10;
  seen.answer = true;
  await app.importFromNCAA();
  seen.restore();
  assert.equal(app.S.year, thisYear);
  assert.deepEqual(seen.fetched, [thisYear]);
});

test('this season\'s year: no question; an older year: the question as it was', async () => {
  const { app, seen } = pagesApp();
  const thisYear = app.tournamentYear();
  app.S.year = thisYear;
  await app.importFromNCAA();
  assert.equal(seen.asked.length, 0);
  assert.deepEqual(seen.fetched, [thisYear]);
  app.S.year = thisYear - 1;
  await app.importFromNCAA();
  seen.restore();
  assert.equal(seen.asked.length, 1);
  assert.equal(seen.asked[0].message, `Your tournament year is ${thisYear - 1}. Update to ${thisYear} before importing?`);
  assert.equal(app.S.year, thisYear - 1, 'answered No');
});

test('a year stored as text is compared as a number; a pool with no year is not asked', async () => {
  const { app, seen } = pagesApp();
  const thisYear = app.tournamentYear();
  app.S.year = String(thisYear);
  await app.importFromNCAA();
  assert.equal(seen.asked.length, 0, 'the same year as text: no question');
  app.S.year = String(thisYear + 1);
  await app.importFromNCAA();
  assert.equal(seen.asked.length, 1, 'a later year as text: asked');
  delete app.S.year;
  await app.importFromNCAA();
  seen.restore();
  assert.equal(seen.asked.length, 1, 'no year at all: not asked, as before');
});
