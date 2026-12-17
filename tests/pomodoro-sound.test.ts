import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALARM_KINDS, alarmNotes, noiseSamples } from '../src/tools/pomodoro/sound.ts';

/** 毎回同じ乱数（結果を比べられるように） */
function seeded(seed = 1) {
  let x = seed;
  return () => {
    x = (x * 1664525 + 1013904223) % 4294967296;
    return x / 4294967296;
  };
}

test('終わりの音：どの種類も、主な音が終わる時刻ちょうど（0秒）に鳴り始める', () => {
  for (const kind of ALARM_KINDS) {
    const notes = alarmNotes(kind);
    assert.ok(notes.length > 0, kind);
    assert.ok(notes.some((n) => n.offset === 0), `${kind}: 0秒の音がある`);
    for (const n of notes) {
      assert.ok(n.gain > 0 && n.gain <= 0.4, `${kind}: 音量の上限`);
      assert.ok(n.frequency >= 200 && n.frequency <= 2000, `${kind}: 聞きやすい高さ`);
    }
  }
  // 時報と同じ形：3秒前から1秒おきにピッ、0秒にポーン
  assert.deepEqual(alarmNotes('jihou').map((n) => [n.offset, n.frequency]), [[-3, 440], [-2, 440], [-1, 440], [0, 880]]);
});

const SR = 48_000;
const stats = (s: Float32Array) => {
  let sum = 0, peak = 0, diff = 0, energy = 0;
  for (let i = 0; i < s.length; i++) {
    sum += s[i]!;
    peak = Math.max(peak, Math.abs(s[i]!));
    energy += s[i]! ** 2;
    if (i > 0) diff += (s[i]! - s[i - 1]!) ** 2;
  }
  return { mean: sum / s.length, peak, rms: Math.sqrt(energy / s.length), roughness: diff / energy };
};

test('環境音：音の大きさが範囲内で、偏りがない', () => {
  for (const kind of ['white', 'brown'] as const) {
    const s = noiseSamples(kind, SR * 8, seeded(7));
    const { mean, peak, rms } = stats(s);
    assert.equal(s.length, SR * 8);
    assert.ok(peak <= 0.98, `${kind}: 音が割れない (${peak})`);
    assert.ok(rms > 0.05, `${kind}: 聞こえる大きさ (${rms})`);
    assert.ok(Math.abs(mean) < 0.05, `${kind}: 0のまわりにある (${mean})`);
  }
});

test('環境音：ブラウンノイズはホワイトノイズより低い音が中心', () => {
  const white = stats(noiseSamples('white', SR * 2, seeded(3)));
  const brown = stats(noiseSamples('brown', SR * 2, seeded(3)));
  // となりの値との差が小さい＝高い音が少ない
  assert.ok(brown.roughness < white.roughness / 20, `${brown.roughness} < ${white.roughness}/20`);
});

test('環境音：くり返しのつなぎ目で値が跳ばない（プツッと鳴らない）', () => {
  const s = noiseSamples('brown', SR * 8, seeded(11));
  const jump = Math.abs(s[0]! - s[s.length - 1]!);
  let typical = 0;
  for (let i = 1; i < s.length; i++) typical = Math.max(typical, Math.abs(s[i]! - s[i - 1]!));
  assert.ok(jump <= typical, `つなぎ目 ${jump} ≤ ふだんの最大の変化 ${typical}`);
});
