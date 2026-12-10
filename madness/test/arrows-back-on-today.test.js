const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* The Scores tab keeps "today" as an empty picked day: the day shown then follows the scoreboard day when it turns
 * over, and the checks that only make sense for today run. A look at yesterday and one tap on the next-day arrow
 * brought the tab back to today's date, but stored as a PICKED day: the tab looked the same and behaved like a day
 * chosen by hand until "Today" was tapped. Stepping back onto today with the arrows now is today. */
let pagesLoaded = false;

function liveApp(day) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  const real = { day: app.scoreboardDay, start: app.startLiveRefresh };
  app.scoreboardDay = () => day.now;
  app.startLiveRefresh = () => {};
  app.S.liveScoresDate = '';
  return { app, restore() { app.scoreboardDay = real.day; app.startLiveRefresh = real.start; app.S.liveScoresDate = ''; } };
}

test('previous day, then next day: back on today, not on a picked day', () => {
  const { app, restore } = liveApp({ now: '20270319' });
  try {
    app.changeLiveDate(-1);
    assert.equal(app.S.liveScoresDate, '20270318');
    app.changeLiveDate(1);
    assert.equal(app.S.liveScoresDate, '');
  } finally { restore(); }
});

test('next day, then previous day: back on today as well', () => {
  const { app, restore } = liveApp({ now: '20270319' });
  try {
    app.changeLiveDate(1);
    assert.equal(app.S.liveScoresDate, '20270320');
    app.changeLiveDate(-1);
    assert.equal(app.S.liveScoresDate, '');
  } finally { restore(); }
});

test('any other day reached with the arrows stays a picked day', () => {
  const { app, restore } = liveApp({ now: '20270319' });
  try {
    app.changeLiveDate(-1);
    app.changeLiveDate(-1);
    assert.equal(app.S.liveScoresDate, '20270317');
    app.changeLiveDate(1);
    assert.equal(app.S.liveScoresDate, '20270318');
    app.changeLiveDate(1);
    app.changeLiveDate(1);
    assert.equal(app.S.liveScoresDate, '20270320', 'through today and on to tomorrow');
  } finally { restore(); }
});

test('after a look at yesterday and back, the day shown follows the scoreboard day when it turns over', () => {
  const day = { now: '20270319' };
  const { app, restore } = liveApp(day);
  try {
    app.changeLiveDate(-1);
    app.changeLiveDate(1);
    day.now = '20270320'; // 4 am ET: the scoreboard day turns over with the tab still open
    assert.equal(app.S.liveScoresDate || app.eval('scoreboardDay()'), '20270320');
    app.changeLiveDate(-1);
    assert.equal(app.S.liveScoresDate, '20270319', 'and the arrows step from the new day');
  } finally { restore(); }
});
