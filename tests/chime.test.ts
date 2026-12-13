import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planChimes, sanitizeChime } from '../src/shared/chime.ts';
import { fromJst } from '../src/shared/jst.ts';

const t = (h: number, m: number, s: number, ms = 0) => fromJst(2026, 12, 20, h, m, s) + ms;
const show = (events: { at: number; kind: string }[]) =>
  events.map((e) => `${new Date(e.at + 9 * 3600_000).toISOString().slice(11, 19)} ${e.kind}`);

test('毎分：57・58・59秒にピッ、0秒にポーン', () => {
  const events = planChimes(t(9, 59, 50), t(10, 0, 10), { minute: true, release: 0 }, null);
  assert.deepEqual(show(events), ['09:59:57 pip', '09:59:58 pip', '09:59:59 pip', '10:00:00 long']);
});

test('範囲の途中から：from 以上 to 未満だけ', () => {
  const events = planChimes(t(9, 59, 58), t(10, 0, 0), { minute: true, release: 0 }, null);
  assert.deepEqual(show(events), ['09:59:58 pip', '09:59:59 pip']);
  // 0秒は to に入らないが、次の分のピッは入る
  const next = planChimes(t(10, 0, 30), t(10, 0, 58), { minute: true, release: 0 }, null);
  assert.deepEqual(show(next), ['10:00:57 pip']);
});

test('長い範囲（タブが裏にあるときの先の予約）でも漏れなく並ぶ', () => {
  const events = planChimes(t(10, 0, 0, 1), t(10, 15, 0, 1), { minute: true, release: 0 }, null);
  assert.equal(events.length, 15 * 4);
  assert.ok(events.every((e, i) => i === 0 || e.at > events[i - 1]!.at));
});

test('発売時刻の10秒前・3秒前から', () => {
  const release = t(10, 0, 0);
  const ten = planChimes(t(9, 59, 0), t(10, 1, 0), { minute: false, release: 10 }, release);
  assert.equal(ten.length, 11);
  assert.deepEqual(show(ten).slice(0, 1), ['09:59:50 pip']);
  assert.deepEqual(show(ten).slice(-2), ['09:59:59 pip', '10:00:00 long']);
  const three = planChimes(t(9, 59, 0), t(10, 1, 0), { minute: false, release: 3 }, release);
  assert.deepEqual(show(three), ['09:59:57 pip', '09:59:58 pip', '09:59:59 pip', '10:00:00 long']);
});

test('毎分と発売時刻が重なっても、同じ時刻に2回鳴らさない。重なったら長い音', () => {
  const release = t(10, 0, 57); // 毎分の「57秒のピッ」と、発売時刻のポーンが同じ時刻
  const events = planChimes(t(10, 0, 50), t(10, 1, 1), { minute: true, release: 3 }, release);
  assert.deepEqual(show(events), [
    '10:00:54 pip', '10:00:55 pip', '10:00:56 pip', '10:00:57 long', '10:00:58 pip', '10:00:59 pip', '10:01:00 long',
  ]);
});

test('OFF・発売時刻なしなら鳴らさない', () => {
  assert.deepEqual(planChimes(t(9, 0, 0), t(11, 0, 0), { minute: false, release: 0 }, t(10, 0, 0)), []);
  assert.deepEqual(planChimes(t(9, 59, 0), t(10, 1, 0), { minute: false, release: 10 }, null), []);
});

test('保存値がおかしければ初期値を使う', () => {
  const fallback = { minute: true, release: 10 } as const;
  assert.deepEqual(sanitizeChime(null, fallback), fallback);
  assert.deepEqual(sanitizeChime({ minute: 'yes', release: 7 }, fallback), fallback);
  assert.deepEqual(sanitizeChime({ minute: false, release: 3 }, fallback), { minute: false, release: 3 });
});
