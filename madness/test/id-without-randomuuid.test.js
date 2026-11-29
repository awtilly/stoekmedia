const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('./_harness');

// Safari / WKWebView before 15.4 (the iOS app installs from iOS 15.0) has crypto.getRandomValues() but no
// crypto.randomUUID(). generateId() is behind Join, Add player, Add team and the bracket import.

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function withCrypto(fake, fn) {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { value: fake, configurable: true, writable: true });
  try { return fn(); } finally { Object.defineProperty(globalThis, 'crypto', desc); }
}

test('generateId still uses crypto.randomUUID() where the browser has it', () => {
  const app = createApp();
  const id = withCrypto({ randomUUID: () => 'from-the-browser', getRandomValues: () => { throw new Error('not needed'); } },
    () => app.generateId());
  assert.equal(id, 'from-the-browser');
});

test('generateId builds a version 4 UUID from getRandomValues() when randomUUID() is missing', () => {
  const app = createApp();
  const real = require('node:crypto').webcrypto;
  const old = { getRandomValues: (a) => real.getRandomValues(a) }; // Safari 15.0: no randomUUID
  const ids = withCrypto(old, () => Array.from({ length: 200 }, () => app.generateId()));
  for (const id of ids) {
    assert.match(id, UUID_V4);
    assert.equal(app.isSafeId(id), true, 'the id passes the app\'s own id check');
  }
  assert.equal(new Set(ids).size, ids.length, 'no two ids alike');
});

test('generateId keeps every byte, also the small ones (leading zeros)', () => {
  const app = createApp();
  const zeros = { getRandomValues: (a) => a.fill(0) };
  assert.equal(withCrypto(zeros, () => app.generateId()), '00000000-0000-4000-8000-000000000000');
  const ones = { getRandomValues: (a) => a.fill(255) };
  assert.equal(withCrypto(ones, () => app.generateId()), 'ffffffff-ffff-4fff-bfff-ffffffffffff');
});
