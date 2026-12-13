import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DRIFT_PER_MS, SERVER_RESOLUTION_MS, bestSync, deviceOffsetAt, errorAt, fromDateHeader, fromDeviceOffset, fromSample,
  hasJumped, preferSync, trueNow, type Sample,
} from '../src/shared/time-sync.ts';

const TRUE_START = Date.UTC(2026, 11, 20, 1, 0, 0); // 2026-12-20 10:00:00 日本時間

/**
 * 通信をまねて Sample を作る。
 * 端末の時計は skew だけずれている。performance.now() は 0 から始まり、本当の時刻 TRUE_START + perf
 * up: 行きの時間、down: 帰りの時間（ミリ秒）
 */
function simulate(sentPerf: number, up: number, down: number, skew: number): Sample {
  const server = TRUE_START + sentPerf + up;
  const received = sentPerf + up + down;
  return { sent: sentPerf, received, server: Math.floor(server), wall: TRUE_START + received + skew };
}

test('行きと帰りが同じ時間なら、ずれと時刻を正確に求める', () => {
  const sync = fromSample(simulate(1000, 20, 20, 1200));
  assert.equal(sync.deviceOffset, 1200);
  assert.equal(trueNow(sync, 5000), TRUE_START + 5000);
  assert.equal(sync.error, 20 + SERVER_RESOLUTION_MS);
});

test('端末の時計が遅れていても、マイナスのずれとして求める', () => {
  const sync = fromSample(simulate(0, 15, 15, -3500));
  assert.equal(sync.deviceOffset, -3500);
  assert.equal(trueNow(sync, 100), TRUE_START + 100);
});

test('行きと帰りの時間が違っても、本当の時刻との差は誤差（往復の半分）の範囲に収まる', () => {
  for (const [up, down] of [[5, 95], [95, 5], [0, 60], [60, 0], [33, 7]] as const) {
    const sync = fromSample(simulate(2000, up, down, 800));
    const actual = trueNow(sync, 10_000) - (TRUE_START + 10_000);
    assert.ok(Math.abs(actual) <= sync.error, `up=${up} down=${down}: 差${actual} 誤差${sync.error}`);
    assert.ok(Math.abs(sync.deviceOffset - 800) <= sync.error);
  }
});

test('往復が一番短い回を使う', () => {
  const samples = [simulate(0, 150, 50, 2000), simulate(500, 8, 9, 2000), simulate(900, 40, 40, 2000)];
  const sync = bestSync(samples)!;
  assert.equal(sync.perf, 500 + 17 / 2);
  assert.ok(sync.error < 10);
});

test('使える記録がなければ null。おかしな記録は捨てる', () => {
  assert.equal(bestSync([]), null);
  const broken: Sample = { sent: 10, received: 5, server: TRUE_START, wall: TRUE_START };
  const noNumber: Sample = { sent: 0, received: 5, server: Number.NaN, wall: TRUE_START };
  assert.equal(bestSync([broken, noNumber]), null);
  const good = simulate(0, 30, 30, 0);
  assert.deepEqual(bestSync([broken, good, noNumber]), fromSample(good));
});

test('時間がたつほど誤差を大きく見積もる（端末のずれの積もり分）', () => {
  const sync = fromSample(simulate(0, 10, 10, 0));
  assert.equal(errorAt(sync, sync.perf), sync.error);
  assert.equal(errorAt(sync, sync.perf + 300_000), sync.error + 300_000 * DRIFT_PER_MS);
});

test('測り直しでは、今の時点で誤差が小さい方を使う', () => {
  const old = fromSample(simulate(0, 5, 5, 0)); // 誤差 6ms
  const worse = fromSample(simulate(60_000, 100, 100, 0)); // 誤差 101ms
  assert.equal(preferSync(old, worse, 60_200), old);
  // 30分たつと前の基準の誤差は 6 + 90 = 96ms。往復 80ms（誤差41ms）の新しい基準の方が良い
  const later = fromSample(simulate(1_800_000, 40, 40, 0));
  assert.equal(preferSync(old, later, 1_800_080), later);
  assert.equal(preferSync(null, later, 0), later);
  assert.equal(preferSync(old, null, 0), old);
});

test('端末の時計のずれは、その時点の端末の時計から求める', () => {
  const sync = fromSample(simulate(0, 10, 10, 1500));
  // 途中で端末の時計が5秒戻された
  const perf = 20_000;
  const wall = TRUE_START + perf + 1500 - 5000;
  assert.equal(deviceOffsetAt(sync, perf, wall), -3500);
  // 正しい時刻は端末の時計に左右されない
  assert.equal(trueNow(sync, perf), TRUE_START + perf);
  assert.equal(hasJumped(sync, perf, wall), true);
  assert.equal(hasJumped(sync, perf, TRUE_START + perf + 1500 + 100), false);
});

test('Date ヘッダー（秒単位）からのおおまかな補正は、誤差の範囲に本当の時刻が入る', () => {
  // サーバーが時刻を読んだのは 10:00:00.730。Date ヘッダーは秒未満を切り捨てる
  const serverTrue = TRUE_START + 730;
  const header = new Date(Math.floor(serverTrue / 1000) * 1000).toUTCString();
  const sent = 1000;
  const received = 1040;
  const wall = serverTrue + 20 + 2000; // 端末は2秒進んでいる
  const sync = fromDateHeader(header, sent, received, wall)!;
  assert.equal(sync.source, 'date-header');
  assert.equal(sync.error, 520);
  const actual = trueNow(sync, 1020) - serverTrue;
  assert.ok(Math.abs(actual) <= sync.error, `差${actual}`);
  assert.ok(Math.abs(sync.deviceOffset - 2000) <= sync.error);
  assert.equal(fromDateHeader(null, 0, 1, 0), null);
  assert.equal(fromDateHeader('not a date', 0, 1, 0), null);
});

test('保存したずれから基準を作り直せる', () => {
  const sync = fromDeviceOffset(1200, 500, TRUE_START + 1200, 1000);
  assert.equal(trueNow(sync, 500), TRUE_START);
  assert.equal(deviceOffsetAt(sync, 1500, TRUE_START + 1000 + 1200), 0 + 1200);
  assert.equal(sync.source, 'saved');
});
