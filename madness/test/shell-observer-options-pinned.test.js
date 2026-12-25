const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* startLiveWhenShellAppears() (js/90-boot.js) waits for the app shell with a MutationObserver. What it asks the
 * browser to watch decides whether it ever hears of the shell: the shell (#c) is drawn INSIDE #app, which is a child
 * of <body>, so the watch must be on <body> with `subtree`, and a browser refuses a watch that names nothing to
 * watch (`childList`). The other test file fires the observer by hand and cannot see either; this one pins them. */
const dir = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(dir, 'js', '90-boot.js'), 'utf8');
const m = src.match(/function startLiveWhenShellAppears\(\)\{[\s\S]*?\r?\n\}/);

function page() {
  const sb = {
    watched: [], started: 0,
    roomId: 'POOL1', S: { phase: 'live' }, liveRefreshTimer: null,
    document: { body: { tag: 'body' }, getElementById: () => null },
    /* As a browser does: a watch with none of childList / attributes / characterData is an error. */
    MutationObserver: class {
      constructor(cb) { this.cb = cb; }
      observe(target, o) {
        if (!o || !(o.childList || o.attributes || o.characterData)) throw new TypeError('nothing to observe');
        sb.watched.push({ target, o });
      }
      disconnect() {}
    },
    startLiveRefresh: () => { sb.started++; }
  };
  vm.createContext(sb);
  vm.runInContext(m[0], sb);
  return sb;
}

test('the wait for the app shell watches the whole page: <body>, added elements, at any depth', () => {
  assert.ok(m, 'the function is in js/90-boot.js');
  const p = page();
  vm.runInContext('startLiveWhenShellAppears()', p);
  assert.equal(p.watched.length, 1);
  assert.equal(p.watched[0].target, p.document.body);
  assert.equal(p.watched[0].o.childList, true);
  assert.equal(p.watched[0].o.subtree, true);
  assert.equal(p.started, 0);
});

test('the app shell is drawn inside #app, not straight into <body>: why the watch needs the depth', () => {
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const pages = fs.readFileSync(path.join(dir, 'js', '80-pages.js'), 'utf8');
  assert.match(html, /<div class="container" id="app"><\/div>/);
  assert.match(pages, /<div id="c"><\/div>/);
  assert.doesNotMatch(html, /id="c"/);
});
