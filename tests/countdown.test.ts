import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countdown, formatReleaseHash, parseReleaseHash } from '../src/shared/countdown.ts';
import { fromJst, jstParts, nextJstTime, parseJstInput, toJstInput } from '../src/shared/jst.ts';

const release = fromJst(2026, 12, 20, 10, 0, 0);

test('日本時間への変換（端末のタイムゾーンに関係なく UTC+9）', () => {
  assert.equal(release, Date.UTC(2026, 11, 20, 1, 0, 0));
  const p = jstParts(release + 123);
  assert.deepEqual(
    [p.year, p.month, p.day, p.weekday, p.hour, p.minute, p.second, p.tenth],
    [2026, 12, 20, 0, 10, 0, 0, 1],
  );
  // UTC では前の日でも、日本時間では翌日
  assert.equal(jstParts(Date.UTC(2026, 11, 31, 15, 0, 0)).year, 2027);
});

test('入力欄の値の読み書き', () => {
  assert.equal(parseJstInput('2026-12-20', '10:00'), release);
  assert.equal(parseJstInput('2026-12-20', '10:00:30'), release + 30_000);
  assert.equal(parseJstInput('2026-02-30', '10:00'), null);
  assert.equal(parseJstInput('', '10:00'), null);
  assert.equal(parseJstInput('2026-12-20', '25:00'), null);
  assert.deepEqual(toJstInput(release + 5000), { date: '2026-12-20', time: '10:00:05' });
});

test('残り時間は秒単位で切り上げ、0秒になる瞬間が発売時刻ちょうど', () => {
  assert.deepEqual(countdown(release, release - (3 * 60 + 12) * 1000), {
    phase: 'waiting', days: 0, hours: 0, minutes: 3, seconds: 12, total: 192,
  });
  // 3分11.5秒前は「3分12秒」と表示する（切り上げ）
  assert.equal((countdown(release, release - 191_500) as { total: number }).total, 192);
  const long = countdown(release, release - (2 * 86400 + 3 * 3600 + 4 * 60 + 5) * 1000);
  assert.deepEqual(long, { phase: 'waiting', days: 2, hours: 3, minutes: 4, seconds: 5, total: 183845 });
});

test('最後の10秒は final（大きく表示）', () => {
  assert.equal(countdown(release, release - 10_001).phase, 'waiting');
  assert.deepEqual(countdown(release, release - 10_000), { phase: 'final', total: 10, tenths: 100 });
  assert.deepEqual(countdown(release, release - 2_300), { phase: 'final', total: 3, tenths: 23 });
  assert.deepEqual(countdown(release, release - 1), { phase: 'final', total: 1, tenths: 1 });
});

test('発売時刻ちょうどから done になり、経過秒数を数える', () => {
  assert.deepEqual(countdown(release, release), { phase: 'done', elapsed: 0 });
  assert.deepEqual(countdown(release, release + 12_900), { phase: 'done', elapsed: 12 });
  assert.deepEqual(countdown(null, release), { phase: 'none' });
});

test('共有URL（#t=）の読み書き', () => {
  assert.equal(formatReleaseHash(release + 30_000), 't=2026-12-20T10:00:30');
  assert.equal(parseReleaseHash('#t=2026-12-20T10:00:30'), release + 30_000);
  assert.equal(parseReleaseHash('t=2026-12-20T10:00'), release);
  assert.equal(parseReleaseHash('#t=2026-12-20T10:00:30&x=1'), release + 30_000);
  for (const bad of ['', '#', '#t=', '#t=2026-13-01T10:00', '#t=2026-02-30T10:00', '#t=abc', '#d=2026-12-20T10:00']) {
    assert.equal(parseReleaseHash(bad), null, bad);
  }
});

test('よくある発売時刻のボタンは、次に来るその時刻を選ぶ', () => {
  const morning = fromJst(2026, 12, 13, 9, 30, 0);
  assert.equal(nextJstTime(morning, 10, 0), fromJst(2026, 12, 13, 10, 0, 0));
  const after = fromJst(2026, 12, 13, 10, 0, 0);
  assert.equal(nextJstTime(after, 10, 0), fromJst(2026, 12, 14, 10, 0, 0), 'ちょうどの時刻なら翌日');
  const lateNight = fromJst(2026, 12, 31, 23, 0, 0);
  assert.equal(nextJstTime(lateNight, 10, 0), fromJst(2027, 1, 1, 10, 0, 0), '年をまたぐ');
});
