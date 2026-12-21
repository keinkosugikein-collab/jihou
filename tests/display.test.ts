import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ANALOG_FIELDS, DIGITAL_FIELDS, HOUR_MARKS, MINUTE_MARKS, defaultsOf, digitalAt, digitalText, formatHash, handAngles,
  msIntoMinute, msUntilNextSecond, parseHash, pointAt, sanitize,
} from '../src/tools/display/engine.ts';
import { fromSample, trueNow } from '../src/shared/time-sync.ts';
import { fromJst } from '../src/shared/jst.ts';

/** 日本時間 2026-12-21 hh:mm:ss.ms */
const jst = (h: number, m = 0, s = 0, ms = 0) => fromJst(2026, 12, 21, h, m, s) + ms;

test('時刻の補正：端末の時計が5秒進んでいても、正しい時刻で表示する', () => {
  const correct = jst(14, 5, 37, 200);
  // 問い合わせた瞬間（往復20ミリ秒）の記録。端末の時計（wall）は5秒進んでいる
  const sync = fromSample({ sent: 1000, received: 1020, server: correct - 10, wall: correct + 5000 });
  assert.ok(Math.abs(sync.deviceOffset - 5000) < 1, '端末の時計のずれ');
  // 0.5秒後の表示は 14:05:37（端末の時計どおりなら 14:05:42）
  const now = trueNow(sync, 1010 + 500);
  assert.deepEqual(digitalAt(now, '24'), { ampm: '', h: '14', m: '05', s: '37' });
  assert.deepEqual(digitalAt(now + 5000, '24').s, '42');
});

test('24時間表示は2けたにそろえる', () => {
  assert.deepEqual(digitalText({ hour: 9, minute: 5, second: 7 }, '24'), { ampm: '', h: '09', m: '05', s: '07' });
  assert.deepEqual(digitalText({ hour: 0, minute: 0, second: 0 }, '24'), { ampm: '', h: '00', m: '00', s: '00' });
  assert.deepEqual(digitalText({ hour: 23, minute: 59, second: 59 }, '24'), { ampm: '', h: '23', m: '59', s: '59' });
});

test('12時間表示は「午後 2:05:37」の形（午前0〜11時・午後0〜11時）', () => {
  assert.deepEqual(digitalText({ hour: 14, minute: 5, second: 37 }, '12'), { ampm: 'pm', h: '2', m: '05', s: '37' });
  assert.deepEqual(digitalText({ hour: 0, minute: 30, second: 0 }, '12'), { ampm: 'am', h: '0', m: '30', s: '00' });
  assert.deepEqual(digitalText({ hour: 11, minute: 59, second: 59 }, '12'), { ampm: 'am', h: '11', m: '59', s: '59' });
  assert.deepEqual(digitalText({ hour: 12, minute: 0, second: 0 }, '12'), { ampm: 'pm', h: '0', m: '00', s: '00' });
  assert.deepEqual(digitalText({ hour: 23, minute: 0, second: 5 }, '12'), { ampm: 'pm', h: '11', m: '00', s: '05' });
});

test('表示は端末の地域にかかわらず日本時間', () => {
  // UTC 2026-12-21 05:05:37 は 日本時間 14:05:37
  assert.equal(digitalAt(Date.UTC(2026, 11, 21, 5, 5, 37), '24').h, '14');
});

test('秒針：カチカチは1秒ごとに6度、なめらかは1秒未満も進む', () => {
  const t = jst(3, 0, 15, 500);
  assert.deepEqual(handAngles(t, 'tick'), { h: 90 + 0.125, m: 1.5, s: 90 });
  const smooth = handAngles(t, 'smooth');
  assert.equal(smooth.s, 93);
  assert.equal(smooth.m, 15.5 / 60 * 6);
  // 0秒ちょうどは真上、59.999秒は真上の手前
  assert.equal(handAngles(jst(12, 0, 0), 'tick').s, 0);
  assert.equal(handAngles(jst(12, 0, 0), 'tick').h, 0);
  assert.equal(handAngles(jst(12, 0, 59, 999), 'tick').s, 354);
  assert.ok(handAngles(jst(12, 0, 59, 999), 'smooth').s > 359.9);
});

test('時針と分針', () => {
  assert.deepEqual(handAngles(jst(9, 30, 0), 'tick'), { h: 285, m: 180, s: 0 });
  assert.deepEqual(handAngles(jst(18, 45, 30), 'tick'), { h: 180 + 22.75, m: 273, s: 180 });
});

test('秒の切り替わりと、1分の中の位置', () => {
  assert.equal(msUntilNextSecond(jst(10, 0, 0, 0)), 1002);
  assert.equal(msUntilNextSecond(jst(10, 0, 0, 999)), 3);
  assert.equal(msIntoMinute(jst(10, 0, 42, 250)), 42_250);
});

test('文字盤の数字の位置', () => {
  assert.deepEqual(HOUR_MARKS.map((x) => x.label).join(','), '1,2,3,4,5,6,7,8,9,10,11,12');
  assert.deepEqual(MINUTE_MARKS.map((x) => x.label).join(','), '0,5,10,15,20,25,30,35,40,45,50,55');
  assert.deepEqual(pointAt(0, 80), { x: 0, y: -80 });
  assert.deepEqual(pointAt(90, 80), { x: 80, y: 0 });
  assert.deepEqual(pointAt(180, 80), { x: 0, y: 80 });
});

test('設定の初期値と保存した値の確認', () => {
  assert.deepEqual(defaultsOf(DIGITAL_FIELDS), { hour: '24', theme: 'white', seconds: 'sec', date: 'date', weight: 'normal' });
  assert.deepEqual(defaultsOf(ANALOG_FIELDS), { theme: 'white', dial: 'num', motion: 'tick', minutes: 'nomin', date: 'date' });
  // 壊れた値・知らない値は初期値に戻す
  assert.deepEqual(sanitize(DIGITAL_FIELDS, { hour: '13', theme: 'led', seconds: 1, extra: 'x' }),
    { hour: '24', theme: 'led', seconds: 'sec', date: 'date', weight: 'normal' });
  assert.deepEqual(sanitize(ANALOG_FIELDS, null), defaultsOf(ANALOG_FIELDS));
  assert.deepEqual(sanitize(ANALOG_FIELDS, 'navy'), defaultsOf(ANALOG_FIELDS));
});

test('設定のURL共有（#c=）：書いて読むと同じ', () => {
  const d = { hour: '12', theme: 'led', seconds: 'nosec', date: 'nodate', weight: 'bold' };
  assert.equal(formatHash(DIGITAL_FIELDS, d), 'c=12-led-nosec-nodate-bold');
  assert.deepEqual(parseHash(DIGITAL_FIELDS, '#c=12-led-nosec-nodate-bold'), d);
  const a = { theme: 'navy', dial: 'plain', motion: 'smooth', minutes: 'min', date: 'nodate' };
  assert.equal(formatHash(ANALOG_FIELDS, a), 'c=navy-plain-smooth-min-nodate');
  assert.deepEqual(parseHash(ANALOG_FIELDS, '#c=navy-plain-smooth-min-nodate'), a);
  // すべての組み合わせで往復できる
  for (const hour of ['24', '12']) for (const theme of ['white', 'dark', 'led']) for (const seconds of ['sec', 'nosec']) {
    const s = { hour, theme, seconds, date: 'date', weight: 'normal' };
    assert.deepEqual(parseHash(DIGITAL_FIELDS, `#${formatHash(DIGITAL_FIELDS, s)}`), s);
  }
});

test('設定のURL共有：短い形・順番違い・知らない言葉', () => {
  assert.deepEqual(parseHash(DIGITAL_FIELDS, '#c=24-dark-sec'), { hour: '24', theme: 'dark', seconds: 'sec', date: 'date', weight: 'normal' });
  assert.deepEqual(parseHash(DIGITAL_FIELDS, '#c=bold-12'), { hour: '12', theme: 'white', seconds: 'sec', date: 'date', weight: 'bold' });
  assert.deepEqual(parseHash(ANALOG_FIELDS, '#c=dark-xyz-min'), { theme: 'dark', dial: 'num', motion: 'tick', minutes: 'min', date: 'date' });
  // 読めないものは null（ほかのページの共有URLや壊れたURL）
  assert.equal(parseHash(DIGITAL_FIELDS, '#c=navy-smooth'), null);
  assert.equal(parseHash(ANALOG_FIELDS, '#c=led-12'), null);
  assert.equal(parseHash(DIGITAL_FIELDS, '#t=20261221T1000'), null);
  assert.equal(parseHash(DIGITAL_FIELDS, ''), null);
  assert.equal(parseHash(DIGITAL_FIELDS, '#c=<script>'), null);
});
