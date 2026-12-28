// The lobby on a phone is centred while it fits. When it is taller than the screen (saved pools under "Your
// Tournaments", a small phone, a phone held sideways) its top must still be reachable: a column flex box with
// `justify-content: center` overflows above its top as well, and no scrolling gets there.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const rooms = fs.readFileSync(path.join(__dirname, '..', 'js', '60-rooms.js'), 'utf8');
const auth = fs.readFileSync(path.join(__dirname, '..', 'js', '50-auth.js'), 'utf8');
const css = (html.match(/<style[^>]*>[\s\S]*?<\/style>/g) || []).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');

// the text of every `@media (max-width: 700px) { ... }` block, braces matched
function phoneBlocks() {
  const out = [];
  const re = /@media\s*\(max-width:\s*700px\)\s*\{/g;
  let m;
  while ((m = re.exec(css))) {
    let depth = 1, i = re.lastIndex;
    for (; i < css.length && depth; i++) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; }
    out.push(css.slice(re.lastIndex, i - 1));
  }
  return out.join('\n');
}
// the declarations of every rule in `text` whose selector list names `sel` exactly
function decls(text, sel) {
  const out = [];
  for (const m of text.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
    if (m[1].split(',').map(s => s.trim()).includes(sel)) out.push(m[2]);
  }
  return out.join(';');
}

test('the phone lobby scrolls inside a box of the screen height', () => {
  const d = decls(phoneBlocks(), '.lobby');
  assert.match(d, /display:\s*flex/);
  assert.match(d, /flex-direction:\s*column/);
  assert.match(d, /overflow-y:\s*auto/);
});

test('the phone lobby is not centred by justify-content (its top would be out of reach when it overflows)', () => {
  const everywhere = decls(css, '.lobby') + ';' + decls(phoneBlocks(), '.lobby');
  assert.doesNotMatch(everywhere, /justify-content:\s*center/);
  assert.doesNotMatch(everywhere, /align-content:\s*center/);
});

test('the phone lobby is centred by auto margins on its first and last line', () => {
  const phone = phoneBlocks();
  assert.match(decls(phone, '.lobby > :first-child'), /margin-top:\s*auto/);
  assert.match(decls(phone, '.lobby > :last-child'), /margin-bottom:\s*auto/);
});

test('the lobby and the join screen are still drawn as direct children of one .lobby box', () => {
  assert.match(rooms, /getElementById\("app"\)\.innerHTML = `\s*<div class="lobby">\s*\$\{appTitleHTML\(\)\}/);
  assert.match(auth, /<div class="lobby">\s*\$\{appTitleHTML\(\)\}/);
});
