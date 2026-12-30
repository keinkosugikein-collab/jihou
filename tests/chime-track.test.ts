import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planChimes } from '../src/shared/chime.ts';
import { TRACK_RATE, chimeTrack, trackDrift, trackWindow } from '../src/shared/chime-track.ts';

const START = Date.UTC(2026, 11, 30, 0, 58, 0, 0);
const RELEASE = START + 120_000;
const make = (release: 3 | 10, minute = false) => {
  const end = RELEASE + 2000;
  const events = planChimes(START, end, { minute, release }, RELEASE);
  return { events, wav: chimeTrack(events, START, end) };
};
const samplesOf = (wav: Uint8Array) => new Int16Array(wav.buffer, 44);
/** 音が鳴り始める位置（ミリ秒）。20ms 以上の無音のあとに出た音を数える */
const onsets = (wav: Uint8Array) => {
  const out: number[] = [];
  let quiet = Infinity;
  samplesOf(wav).forEach((v, i) => {
    if (Math.abs(v) > 100) {
      if (quiet > TRACK_RATE * 0.02) out.push(Math.round((i / TRACK_RATE) * 1000));
      quiet = 0;
    } else quiet++;
  });
  return out;
};

test('WAV の形と長さが正しい（8kHz・16bit・モノラル）', () => {
  const { wav } = make(3);
  const view = new DataView(wav.buffer);
  assert.equal(Buffer.from(wav.slice(0, 4)).toString(), 'RIFF');
  assert.equal(Buffer.from(wav.slice(8, 16)).toString(), 'WAVEfmt ');
  assert.equal(view.getUint32(24, true), 8000);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), wav.length - 44);
  assert.equal(samplesOf(wav).length / TRACK_RATE, 122);
});

test('音の位置：3秒前から ピッ・ピッ・ピッ・ポーン', () => {
  const got = onsets(make(3).wav);
  assert.equal(got.length, 4);
  got.forEach((ms, i) => assert.ok(Math.abs(ms - (117_000 + i * 1000)) <= 2, `${ms}`));
});

test('10秒前からと毎分0秒の設定が入る', () => {
  assert.equal(onsets(make(10).wav).length, 11);
  // 始まりの0秒ちょうどのポーン＋1分後（4つ）＋発売時刻（11個）
  assert.equal(onsets(make(10, true).wav).length, 16);
});

test('範囲の外の音は書き込まない', () => {
  assert.doesNotThrow(() => chimeTrack([{ at: START - 50, kind: 'pip' }, { at: START + 990, kind: 'long' }], START, START + 1000));
});

test('再生位置のずれ：正なら進み、負なら遅れ', () => {
  assert.equal(trackDrift(10, START, START + 10_000), 0);
  assert.equal(trackDrift(9.8, START, START + 10_000), -200);
  assert.equal(trackDrift(10.1, START, START + 10_000), 100);
});

test('音声を作る時期：30分前から、最初の音の10秒前まで', () => {
  const at = (before: number, release: 0 | 3 | 10 = 10) => trackWindow(RELEASE - before, { minute: false, release }, RELEASE);
  assert.equal(at(30 * 60_000 + 1), 'early');
  assert.equal(at(30 * 60_000), 'open');
  assert.equal(at(20_000), 'open');
  assert.equal(at(19_999), 'near');
  assert.equal(at(19_999, 3), 'open', '3秒前からなら、まだ間に合う');
  assert.equal(at(0), 'none', '発売時刻を過ぎた');
  assert.equal(at(60_000, 0), 'none', '発売時刻の前に鳴らさない設定');
  assert.equal(trackWindow(START, { minute: true, release: 10 }, null), 'none', '発売時刻が空');
});
