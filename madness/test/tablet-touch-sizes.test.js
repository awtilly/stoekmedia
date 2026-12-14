// A tablet is wider than the phone layout's 700px but is still used with a finger. The 44px touch sizes of the
// phone block must also be given to wide touch screens, and only to those (a mouse screen keeps its sizes).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').replace(/\r\n/g, '\n');

// the text between the braces of the first block that starts with `head`
function block(head) {
  const at = html.indexOf(head);
  assert.ok(at >= 0, 'no block ' + head);
  const open = html.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < html.length; i++) {
    if (html[i] === '{') depth++;
    if (html[i] === '}' && --depth === 0) return html.slice(open + 1, i);
  }
  assert.fail('unclosed block ' + head);
}

// selector -> declarations, for the rules of a media block
function rules(body) {
  const out = new Map();
  for (const m of body.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) out.set(m[1].trim(), m[2]);
  return out;
}

const TABLET = '@media (min-width: 701px) and (pointer: coarse)';
const js = fs.readdirSync(path.join(__dirname, '..', 'js')).map(n => fs.readFileSync(path.join(__dirname, '..', 'js', n), 'utf8')).join('\n');

test('every rule that gets a 44px touch size on the phone gets it on a wide touch screen too', () => {
  const phone = rules(block('@media (max-width: 700px)'));
  const tablet = rules(block(TABLET));
  const sized = [...phone].filter(([, decl]) => /min-(height|width):\s*44px/.test(decl));
  assert.ok(sized.length >= 5, 'the phone block has its 44px rules: ' + sized.map(r => r[0]).join(' | '));
  for (const [sel, decl] of sized) {
    // rules restyled to a compact look further down (min-height: 0 !important) are compact on the phone as well
    if (new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{[^}]*min-height:\\s*0\\s*!important').test(html)) continue;
    // a class no page draws any more (leftover css) needs no tablet rule
    if (/^\.[\w-]+$/.test(sel) && !js.includes(sel.slice(1))) continue;
    assert.ok(tablet.has(sel), 'the tablet block has a rule for ' + sel);
    for (const prop of ['min-height', 'min-width']) {
      if (new RegExp(prop + ':\\s*44px').test(decl)) assert.match(tablet.get(sel), new RegExp(prop + ':\\s*44px'), sel + ' ' + prop);
    }
  }
});

test('the buttons and boxes measured too small on an iPad are in the tablet block', () => {
  const tablet = rules(block(TABLET));
  for (const sel of ['.btn', '.btn-sm', 'input, select', '.icon-btn', '.preset-btn']) {
    assert.match(tablet.get(sel) || '', /min-height:\s*44px/, sel);
  }
  assert.match(tablet.get('.icon-btn'), /min-width:\s*44px/);
});

test('the bracket rows a winner is tapped on are as tall on a wide touch screen as on the phone', () => {
  const phone = rules(block('@media (max-width: 700px)'));
  const tablet = rules(block(TABLET));
  for (const sel of ['.bracket .slot', '.ff-slot']) {
    const h = /(?:^|[\s;])height:\s*(\d+)px/.exec(phone.get(sel) || '');
    assert.ok(h, 'the phone block sets a height for ' + sel);
    assert.match(tablet.get(sel) || '', new RegExp('(?:^|[\\s;])height:\\s*' + h[1] + 'px'), sel);
  }
});

test('text boxes on a wide touch screen are 16px, the size below which iOS zooms the page on focus', () => {
  assert.match(rules(block(TABLET)).get('input, select'), /font-size:\s*16px/);
});

test('the tablet block is the only wide-screen rule that asks for a touch pointer, so a mouse screen is unchanged', () => {
  assert.strictEqual(html.split('(pointer: coarse)').length - 1, 1);
  assert.strictEqual(html.split(TABLET).length - 1, 1);
});
