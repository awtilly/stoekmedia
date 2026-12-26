const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

/* generateId() without crypto.randomUUID() (Safari / WKWebView 15.0 to 15.3): the two marker places of the id
 * (the "4" and the 8 / 9 / a / b) are made from the random byte that stands THERE. The other tests feed sixteen
 * equal bytes, or real random ones and only look at the shape, so a marker made from the neighbouring byte passed:
 * the id still looked right but carried one random byte twice. Sixteen different bytes show which one was used. */

function withCrypto(fake, fn) {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { value: fake, configurable: true, writable: true });
  try { return fn(); } finally { Object.defineProperty(globalThis, 'crypto', desc); }
}

test('every place of the id comes from its own random byte, the two marker places too', () => {
  const app = createApp();
  const counting = { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = i; return a; } };
  assert.equal(withCrypto(counting, () => app.generateId()), '00010203-0405-4607-8809-0a0b0c0d0e0f');
  const high = { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = 0xf0 + i; return a; } };
  assert.equal(withCrypto(high, () => app.generateId()), 'f0f1f2f3-f4f5-46f7-b8f9-fafbfcfdfeff');
});

test('a byte of 15 gets its leading zero, a byte of 16 gets none', () => {
  const app = createApp();
  const edge = { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = i % 2 ? 16 : 15; return a; } };
  assert.equal(withCrypto(edge, () => app.generateId()), '0f100f10-0f10-4f10-8f10-0f100f100f10');
});
