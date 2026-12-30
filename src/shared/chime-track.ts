// 無音と時報音を1本につないだ音声（WAV）を、端末の中で作る。
//
// iPhone の Safari は、ページが裏に回ると Web Audio を止めるが、<audio> 要素の再生は続ける（音楽と同じ扱い）。
// そこで、始める時刻から鳴らす時刻までの無音も含めた音声を作り、最初から最後まで流しっぱなしにする。
import type { ChimeEvent, ChimeSettings } from './chime.ts';
import { TONES } from './tones.ts';

/** 時報音は 440Hz と 880Hz なので、8kHz で足りる。16bit・モノラルで1分あたり 0.96MB */
export const TRACK_RATE = 8000;
const HEADER = 44;

/** 時報音の大きさ（0〜volume）。鳴り始めからの秒数で決まる。sound.ts の Web Audio の音と同じ形 */
function envelope(kind: ChimeEvent['kind'], t: number): number {
  const { length, volume } = TONES[kind];
  if (t < 0 || t >= length) return 0;
  if (t < 0.005) return volume * (t / 0.005);
  const hold = length * 0.6;
  if (t < hold) return volume;
  return volume * (0.0001 / volume) ** ((t - hold) / (length - hold));
}

/** startAt（正しい時刻のミリ秒）から endAt までの音声。events の時刻に音が入り、ほかは無音 */
export function chimeTrack(events: readonly ChimeEvent[], startAt: number, endAt: number): Uint8Array {
  const samples = Math.max(0, Math.round(((endAt - startAt) / 1000) * TRACK_RATE));
  const bytes = new Uint8Array(HEADER + samples * 2); // 16bit の無音は 0 なので、音のところだけ書けばよい
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); // fmt の長さ
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // モノラル
  view.setUint32(24, TRACK_RATE, true);
  view.setUint32(28, TRACK_RATE * 2, true); // 1秒あたりのバイト数
  view.setUint16(32, 2, true); // 1サンプルのバイト数
  view.setUint16(34, 16, true); // 16bit
  text(36, 'data');
  view.setUint32(40, samples * 2, true);
  for (const { at, kind } of events) {
    const { frequency, length } = TONES[kind];
    const first = Math.round(((at - startAt) / 1000) * TRACK_RATE);
    const count = Math.round(length * TRACK_RATE);
    for (let i = Math.max(0, -first); i < count && first + i < samples; i++) {
      const t = i / TRACK_RATE;
      view.setInt16(HEADER + (first + i) * 2, Math.round(Math.sin(2 * Math.PI * frequency * t) * envelope(kind, t) * 32767), true);
    }
  }
  return bytes;
}

/** 再生位置（秒）のずれ（ミリ秒）。正なら音が進んでいる（早く鳴る）、負なら遅れている */
export const trackDrift = (position: number, startAt: number, now: number) => position * 1000 - (now - startAt);

/** 発売のこの時間より前は、音声が長くなりすぎるので作らない（30分で約29MB。iPhone 8 でも無理のない長さ） */
export const TRACK_LIMIT_MS = 30 * 60_000;
/** 最初の音までこれより短いときは、位置を合わせる時間がないので作らない */
export const TRACK_MIN_MS = 10_000;
/** 発売時刻のポーンが鳴り終わるまで流す */
export const TRACK_TAIL_MS = 3000;

/** none: 要らない　early: まだ早い　open: 作れる　near: もうすぐ鳴るので間に合わない */
export function trackWindow(now: number, settings: ChimeSettings, release: number | null): 'none' | 'early' | 'open' | 'near' {
  if (release === null || settings.release === 0 || release <= now) return 'none';
  if (release - now > TRACK_LIMIT_MS) return 'early';
  return release - settings.release * 1000 - now < TRACK_MIN_MS ? 'near' : 'open';
}
