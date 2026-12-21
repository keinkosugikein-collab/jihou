import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AD_SLOTS, adsReady } from '../src/data/ads.ts';

test('広告の枠は3か所（時計の下・説明の途中・相互リンクの上）', () => {
  assert.deepEqual(Object.keys(AD_SLOTS), ['after-tool', 'mid-content', 'before-links']);
});

test('広告はオンで、番号がすべて数字で入っているときだけ出せる', () => {
  const ids = { a: '1234567890', b: '2345678901', c: '3456789012' };
  assert.equal(adsReady(true, ids), true);
  assert.equal(adsReady(false, ids), false);
  assert.equal(adsReady(true, { ...ids, b: '' }), false);
  assert.equal(adsReady(true, { ...ids, c: 'ca-pub-1' }), false);
});
