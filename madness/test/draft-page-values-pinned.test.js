const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createApp } = require('./_harness');

/* Draft tab during a draft: what the page works out before it draws. Nothing read these from the drawn page:
 * the order of the available teams (seed first, then name), whose name stands in "… is picking", who may tap a
 * team (the player on the clock, or the commissioner for anybody), the order of "my teams" under the slots, the
 * name behind "Up next", and when the clock is shown (a deadline is running, or the clock is paused). */
let pagesLoaded = false;
function draftApp(me, cp) {
  const app = createApp();
  app.window = { addEventListener() {} };
  app.document = { addEventListener() {}, querySelector() { return null; }, getElementById() { return null; } };
  if (!pagesLoaded) {
    vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8'), { filename: '80-pages.js' });
    pagesLoaded = true;
  }
  app.getMyPlayerId = () => me;
  app.inviteCardHTML = () => '';
  vm.runInThisContext('adminUnlocked = false'); // a top-level let of the app: set where the app reads it
  // Three players, twelve teams. The teams are stored high seed number first and Z before A, so a page that
  // forgot to sort would show them the wrong way round.
  app.S.teams = [];
  for (const seed of [9, 5, 3]) for (const [region, name] of [['West', 'Zeta'], ['South', 'Yale'], ['East', 'Bama'], ['Midwest', 'Akron']]) {
    app.S.teams.push({ id: 't' + seed + name, name: name + ' ' + seed, seed, region });
  }
  // The first three picks are made: Ann took a 9 seed, Bo a 3 seed, Cy a 5 seed.
  app.S.players = [
    { id: 'p1', name: 'Ann', teamIds: ['t9Zeta'] },
    { id: 'p2', name: 'Bo', teamIds: ['t3Yale'] },
    { id: 'p3', name: 'Cy', teamIds: ['t5Bama'] },
  ];
  // Snake of three: p1 p2 p3, p3 p2 p1, p1 p2 p3, p3 p2 p1.
  app.S.ds = { order: ['p1', 'p2', 'p3', 'p3', 'p2', 'p1', 'p1', 'p2', 'p3', 'p3', 'p2', 'p1'], cp: 3, started: true, complete: false, timerDuration: 0 };
  app.S.games = [];
  app.S.fr = 'All'; app.S.fs = 'All';
  // Bring the draft to pick `cp`: each pick before it takes the first team still free, in stored order.
  for (let k = 3; k < cp; k++) {
    const taken = app.S.players.flatMap(p => p.teamIds);
    const t = app.S.teams.find(x => !taken.includes(x.id));
    app.S.players.find(p => p.id === app.S.ds.order[k]).teamIds.push(t.id);
  }
  app.S.ds.cp = cp;
  return app;
}
function draw(app) {
  const c = { innerHTML: '' };
  app.renderDraft(c);
  return c.innerHTML;
}
// The Available table: from its heading to the next heading.
function available(html) {
  const from = html.indexOf('<div class="kicker">Available');
  let to = html.indexOf('<div class="kicker">Recent picks');
  if (to < 0) to = html.indexOf('<div class="kicker">Rosters');
  assert.ok(from >= 0 && to > from, 'the Available section is drawn');
  return html.slice(from, to);
}
const names = html => [...html.matchAll(/<div class="tn">([^<]*)<\/div>/g)].map(m => m[1]);
const text = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

test('available teams: lowest seed number first, the same seed by name', () => {
  const app = draftApp('p1', 3);
  assert.deepEqual(names(available(draw(app))), [
    'Akron 3', 'Bama 3', 'Zeta 3',            // Yale 3 is Bo's
    'Akron 5', 'Yale 5', 'Zeta 5',            // Bama 5 is Cy's
    'Akron 9', 'Bama 9', 'Yale 9',            // Zeta 9 is Ann's
  ]);
});

test('available teams: the seed decides before the name does', () => {
  const app = draftApp('p1', 3);
  // "Aaa" would be first by name; as a 16 seed it comes last.
  app.S.teams.unshift({ id: 't16Aaa', name: 'Aaa 16', seed: 16, region: 'West' });
  const list = names(available(draw(app)));
  assert.equal(list[list.length - 1], 'Aaa 16');
  assert.equal(list[0], 'Akron 3');
});

test('"… is picking" names the player on the clock, for every pick of the snake', () => {
  const who = { p1: 'Ann', p2: 'Bo', p3: 'Cy' };
  for (let cp = 3; cp < 12; cp++) {
    const onClock = draftApp('p1', cp).S.ds.order[cp];
    const viewer = onClock === 'p1' ? 'p2' : 'p1'; // somebody who is not on the clock
    const html = draw(draftApp(viewer, cp));
    const m = html.match(/<div class="page-title"><span>(.*?) is picking<\/span>/);
    assert.ok(m, 'pick ' + cp + ': the heading of somebody else\'s turn');
    assert.equal(text(m[1]).trim(), who[onClock], 'pick ' + cp);
  }
});

test('who may tap a team: the player on the clock', () => {
  const html = available(draw(draftApp('p3', 3))); // pick 3 is Cy's
  assert.equal((html.match(/onclick="confirmPick\(/g) || []).length, 9, 'every available team can be tapped');
  assert.equal((html.match(/<span class="pick-link">Draft<\/span>/g) || []).length, 9);
});

test('who may tap a team: nobody else, as long as the commissioner lock is on', () => {
  for (const me of ['p1', 'p2', null]) {
    const html = available(draw(draftApp(me, 3)));
    assert.equal(names(html).length, 9, 'the teams are listed for ' + me);
    assert.doesNotMatch(html, /confirmPick\(/, 'no team can be tapped by ' + me);
    assert.doesNotMatch(html, /pick-link/);
  }
});

test('who may tap a team: the unlocked commissioner, on anybody\'s turn and on their own', () => {
  for (const me of ['p1', 'p3', null]) {
    const app = draftApp(me, 3);
    vm.runInThisContext('adminUnlocked = true');
    let html;
    try { html = available(draw(app)); } finally { vm.runInThisContext('adminUnlocked = false'); }
    assert.equal((html.match(/onclick="confirmPick\(/g) || []).length, 9, 'as ' + me);
  }
});

test('my teams under the slots: lowest seed number first, whatever order they were drafted in', () => {
  // By pick 9 Ann has drafted a 9 seed, then (picks 5 and 6) two more 9 seeds; give her a 3 and a 5 as well.
  const app = draftApp('p1', 7);
  app.S.players[0].teamIds = ['t9Zeta', 't3Akron', 't5Zeta'];
  app.S.players[1].teamIds = ['t3Yale'];
  app.S.players[2].teamIds = ['t5Bama'];
  const m = draw(app).match(/<div class="slots-lbl">(.*?)<\/div>/);
  assert.ok(m, 'the line under the slots');
  assert.match(text(m[1]), /3 Akron 3, 5 Zeta 5, 9 Zeta 9/);
  // The other way round in the room: the line reads the same.
  app.S.players[0].teamIds = ['t5Zeta', 't9Zeta', 't3Akron'];
  assert.match(text(draw(app).match(/<div class="slots-lbl">(.*?)<\/div>/)[1]), /3 Akron 3, 5 Zeta 5, 9 Zeta 9/);
});

test('"Up next" on my turn names the player of the pick after mine', () => {
  // Pick 4 is Bo's; pick 3 was Cy's, pick 5 is Ann's, pick 6 Ann's again: three different answers for a page that
  // looked one pick back, one ahead or two ahead.
  const html = draw(draftApp('p2', 4));
  const m = html.match(/<div class="clock-lbl">(.*?)<\/div>/);
  assert.match(html, /<div class="page-title">Your pick/);
  assert.equal(text(m[1]).trim(), 'Up next Ann');
  // Pick 7 is Bo's again, and the next one is Cy's.
  assert.equal(text(draw(draftApp('p2', 7)).match(/<div class="clock-lbl">(.*?)<\/div>/)[1]).trim(), 'Up next Cy');
});

test('"Up next" at a turn of the snake says "You again", on the last pick "Last pick"', () => {
  assert.equal(text(draw(draftApp('p3', 2 + 1)).match(/<div class="clock-lbl">(.*?)<\/div>/)[1]).trim(), 'Up next Bo'); // pick 3 Cy, pick 4 Bo
  const turn = draftApp('p1', 5); // picks 5 and 6 are both Ann's
  assert.equal(text(draw(turn).match(/<div class="clock-lbl">(.*?)<\/div>/)[1]).trim(), 'Up next You again');
  const last = draftApp('p1', 11);
  assert.equal(text(draw(last).match(/<div class="clock-lbl">(.*?)<\/div>/)[1]).trim(), 'Last pick');
});

test('the clock is drawn hidden with no deadline and no pause, shown with either', () => {
  const timer = html => html.match(/<div id="draft-timer" class="draft-timer"( hidden)?><\/div>/);
  for (const me of ['p3', 'p1']) { // on my turn and on somebody else's: the two headings each carry the clock
    const app = draftApp(me, 3);
    let m = timer(draw(app));
    assert.ok(m, 'the clock element is on the page for ' + me);
    assert.equal(m[1], ' hidden', 'no clock set: hidden');
    app.S.ds.pickDeadline = 1800000000000;
    assert.equal(timer(draw(app))[1], undefined, 'a deadline: shown');
    delete app.S.ds.pickDeadline;
    app.S.ds.timerPaused = true;
    assert.equal(timer(draw(app))[1], undefined, 'paused: shown');
    app.S.ds.pickDeadline = 1800000000000;
    assert.equal(timer(draw(app))[1], undefined, 'both: shown');
    app.S.ds.pickDeadline = null; app.S.ds.timerPaused = false;
    assert.equal(timer(draw(app))[1], ' hidden', 'both cleared again: hidden');
  }
});

test('"Recent picks" lists the picks made so far, not the pick that is on the clock', () => {
  const picks = html => {
    const from = html.indexOf('<div class="kicker">Recent picks'), to = html.indexOf('<div class="kicker">Rosters');
    assert.ok(from >= 0 && to > from, 'the Recent picks section is drawn');
    return [...html.slice(from, to).matchAll(/<td class="pk">([^<]*)<\/td>/g)].map(m => m[1]);
  };
  const app = draftApp('p1', 3);
  assert.deepEqual(picks(draw(app)), ['1.3', '1.2', '1.1'], 'three picks made, newest first');
  // Cy is on the clock for pick 2.1 and holds one team more than Cy has picked (a roster ahead of the pick count,
  // as a pool can be for a moment between two saves): that team is not shown as pick 2.1 already made.
  app.S.players[2].teamIds.push('t9Akron');
  assert.deepEqual(picks(draw(app)), ['1.3', '1.2', '1.1']);
});
