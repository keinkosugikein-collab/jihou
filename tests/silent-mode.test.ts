import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { isAppleMobile, silentWav } from '../src/shared/silent-mode.ts';

const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const setNavigator = (userAgent: string, maxTouchPoints = 0) =>
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent, maxTouchPoints }, configurable: true });
afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'navigator', original);
});

test('無音の WAV：ヘッダーが正しく、中身はすべて無音（128）', () => {
  const wav = silentWav(0.5, 8000);
  const view = new DataView(wav.buffer);
  const text = (at: number, n: number) => String.fromCharCode(...wav.slice(at, at + n));
  assert.equal(wav.length, 44 + 4000);
  assert.equal(text(0, 4), 'RIFF');
  assert.equal(view.getUint32(4, true), wav.length - 8);
  assert.equal(text(8, 8), 'WAVEfmt ');
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint32(24, true), 8000);
  assert.equal(view.getUint16(34, true), 8);
  assert.equal(text(36, 4), 'data');
  assert.equal(view.getUint32(40, true), 4000);
  assert.ok(wav.slice(44).every((b) => b === 128));
});

test('iPhone・iPad だけを見分ける（iPadOS はパソコンの名乗りでもタッチで見分ける）', () => {
  setNavigator('Mozilla/5.0 (iPhone; CPU iPhone OS 16_7_10 like Mac OS X) AppleWebKit/605.1.15 Version/16.6 Mobile/15E148 Safari/604.1', 5);
  assert.equal(isAppleMobile(), true);
  setNavigator('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15', 5);
  assert.equal(isAppleMobile(), true, 'iPadOS');
  setNavigator('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15', 0);
  assert.equal(isAppleMobile(), false, 'Mac');
  setNavigator('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36', 5);
  assert.equal(isAppleMobile(), false, 'Android');
  setNavigator('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36', 0);
  assert.equal(isAppleMobile(), false, 'Windows');
});
