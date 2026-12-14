// Every control that switches the browser's own focus outline off must draw a mark of its own, so somebody
// moving through the page with a keyboard (an iPad keyboard, a desktop) can see where they are.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const pages = fs.readFileSync(path.join(__dirname, '..', 'js', '80-pages.js'), 'utf8');
const css = (html.match(/<style[^>]*>[\s\S]*?<\/style>/g) || []).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');

const rules = [];
for (const m of css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) rules.push({ sels: m[1].split(',').map(s => s.trim()), decl: m[2] });
// the declarations of every rule whose selector list names `sel` exactly
const decls = (sel) => rules.filter(r => r.sels.includes(sel)).map(r => r.decl).join(';');

test('the paste box in Settings shows the focus like the other text boxes', () => {
  assert.match(decls('textarea'), /outline:\s*none/, 'the box still switches the outline off');
  assert.match(decls('textarea:focus'), /border-color:\s*var\(--gold\)/);
  assert.match(decls('input:focus'), /border-color:\s*var\(--gold\)/, 'the same mark as the text boxes');
});

test('the seed filter on the Draft tab shows the keyboard focus', () => {
  // its own rule removes the border the general select rule would recolour, so it needs an outline
  assert.match(decls('.kicker .seed-filter'), /border:\s*0/);
  const d = decls('.kicker .seed-filter:focus-visible');
  assert.match(d, /outline:\s*2px solid var\(--gold\)/);
  // :focus-visible, not :focus: a tap or a click on the list must look as it does today
  assert.strictEqual(decls('.kicker .seed-filter:focus'), '');
});

test('the seed filter is still the element the css points at', () => {
  assert.match(pages, /<div class="kicker">Available<select class="seed-filter"/);
});

test('no rule switches the outline off without a focus rule for the same control', () => {
  const off = rules.filter(r => /outline:\s*(none|0)\b/.test(r.decl) && !r.sels.some(s => /:focus/.test(s)));
  assert.ok(off.length >= 3, 'found the rules that switch the outline off');
  const focusSels = rules.flatMap(r => r.sels).filter(s => /:focus(-visible)?$/.test(s));
  // the seed filter is a select with its border removed: the select rule's border colour does not show there
  const covered = (sel) => focusSels.includes(sel + ':focus') || focusSels.includes(sel + ':focus-visible');
  for (const r of off) for (const sel of r.sels) assert.ok(covered(sel), sel + ' has outline: none and no :focus rule');
  assert.ok(focusSels.includes('.kicker .seed-filter:focus-visible'));
});
