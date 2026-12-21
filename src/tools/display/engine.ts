// 大きく映す時計（デジタル時計・アナログ時計）の計算。画面には触らないので、node --test で確かめられる。
//
// - 設定は「項目ごとに決まった言葉のどれか」で持つ。言葉はページの中で重ならないので、共有URL（#c=）は
//   言葉を項目の順に - でつないだだけの形になる（例 #c=24-white-sec-date-normal）。
//   足りない項目は初期値、知らない言葉は無視する（#c=24-dark-sec のような短い形も読める）
// - 時刻は日本時間（shared/jst.ts）。正しい時刻（サーバーの時刻で補正した値）を受け取って表示用に分ける
import { jstParts, pad2, type JstParts } from '../../shared/jst.ts';

/** 設定の項目：key と、選べる言葉（先頭が初期値） */
export interface Field<K extends string = string> {
  key: K;
  values: readonly string[];
}

export type Settings<K extends string = string> = Record<K, string>;

export const DIGITAL_FIELDS = [
  { key: 'hour', values: ['24', '12'] },
  { key: 'theme', values: ['white', 'dark', 'led'] },
  { key: 'seconds', values: ['sec', 'nosec'] },
  { key: 'date', values: ['date', 'nodate'] },
  { key: 'weight', values: ['normal', 'bold'] },
] as const satisfies readonly Field[];

export const ANALOG_FIELDS = [
  { key: 'theme', values: ['white', 'dark', 'navy'] },
  { key: 'dial', values: ['num', 'plain'] },
  { key: 'motion', values: ['tick', 'smooth'] },
  { key: 'minutes', values: ['nomin', 'min'] },
  { key: 'date', values: ['date', 'nodate'] },
] as const satisfies readonly Field[];

type KeyOf<F extends readonly Field[]> = F[number]['key'];
export type DigitalSettings = Settings<KeyOf<typeof DIGITAL_FIELDS>>;
export type AnalogSettings = Settings<KeyOf<typeof ANALOG_FIELDS>>;

export const HASH_KEY = 'c';

export function defaultsOf<F extends readonly Field[]>(fields: F): Settings<KeyOf<F>> {
  return Object.fromEntries(fields.map((f) => [f.key, f.values[0]])) as Settings<KeyOf<F>>;
}

/** 保存した値などを確かめる。使えない項目は fallback（なければ初期値）にする */
export function sanitize<F extends readonly Field[]>(fields: F, value: unknown, fallback?: Settings<KeyOf<F>>): Settings<KeyOf<F>> {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const base = fallback ?? defaultsOf(fields);
  return Object.fromEntries(
    fields.map((f) => [f.key, typeof v[f.key] === 'string' && f.values.includes(v[f.key] as string) ? v[f.key] : base[f.key as KeyOf<F>]]),
  ) as Settings<KeyOf<F>>;
}

/** 共有URLの # の後ろ（例 c=24-white-sec-date-normal） */
export function formatHash<F extends readonly Field[]>(fields: F, s: Settings<KeyOf<F>>): string {
  return `${HASH_KEY}=${fields.map((f) => s[f.key as KeyOf<F>]).join('-')}`;
}

/** #c=… を読む。読める言葉が1つもなければ null */
export function parseHash<F extends readonly Field[]>(fields: F, hash: string): Settings<KeyOf<F>> | null {
  const m = new RegExp(`^#?${HASH_KEY}=([a-z0-9-]{1,80})$`).exec(hash.trim());
  if (!m) return null;
  const result: Record<string, string> = defaultsOf(fields);
  let found = 0;
  for (const token of m[1]!.split('-')) {
    const field = fields.find((f) => f.values.includes(token));
    if (field) {
      result[field.key] = token;
      found++;
    }
  }
  return found > 0 ? (result as Settings<KeyOf<F>>) : null;
}

// ---- デジタル時計 ----

export interface DigitalText {
  /** 12時間表示のときの「午前」「午後」。24時間表示では '' */
  ampm: '' | 'am' | 'pm';
  h: string;
  m: string;
  s: string;
}

/**
 * 表示する文字。24時間は 09:05:07 のように2けたにそろえる。
 * 12時間は日本の書き方（午前0時〜11時・午後0時〜11時）で、時を0で埋めない（午後 2:05:37、正午は午後 0:00:00）
 */
export function digitalText(p: Pick<JstParts, 'hour' | 'minute' | 'second'>, hour: string): DigitalText {
  const twelve = hour === '12';
  return {
    ampm: twelve ? (p.hour < 12 ? 'am' : 'pm') : '',
    h: twelve ? String(p.hour % 12) : pad2(p.hour),
    m: pad2(p.minute),
    s: pad2(p.second),
  };
}

/** 正しい時刻 now から表示する文字を作る（日本時間） */
export const digitalAt = (now: number, hour: string) => digitalText(jstParts(now), hour);

// ---- アナログ時計 ----

export interface HandAngles {
  /** 0時（12時の位置）から時計回りの角度（度） */
  h: number;
  m: number;
  s: number;
}

/**
 * 針の角度。カチカチ（tick）は秒針が1秒ごとに6度ずつ進み、分針・時針も秒の単位で少しずつ進む。
 * なめらか（smooth）は秒針も1秒未満まで連続で進む
 */
export function handAngles(now: number, motion: string): HandAngles {
  const p = jstParts(now);
  const ms = Math.floor(now) - Math.floor(now / 1000) * 1000;
  const sec = p.second + (motion === 'smooth' ? ms / 1000 : 0);
  const min = p.minute + sec / 60;
  return { h: ((p.hour % 12) + min / 60) * 30, m: min * 6, s: sec * 6 };
}

/** 1分の中で何ミリ秒たったか（なめらかな秒針の動きを、正しい時刻に合わせるため） */
export const msIntoMinute = (now: number) => ((Math.floor(now) % 60_000) + 60_000) % 60_000;

/** 次に秒が変わるまでのミリ秒（ちょうどの瞬間に書き換えるため、少しだけ後ろにずらす） */
export const msUntilNextSecond = (now: number) => 1000 - (((Math.floor(now) % 1000) + 1000) % 1000) + 2;

/** 文字盤の「分の数字」：外周の 0, 5, …, 55 と、その角度 */
export const MINUTE_MARKS = Array.from({ length: 12 }, (_, i) => ({ label: String(i * 5), angle: i * 30 }));

/** 文字盤の時の数字：1〜12 と、その角度 */
export const HOUR_MARKS = Array.from({ length: 12 }, (_, i) => ({ label: String(i + 1), angle: (i + 1) * 30 }));

/** 角度と半径から、文字を置く位置（SVG の座標。上が -y） */
export function pointAt(angle: number, radius: number): { x: number; y: number } {
  const rad = (angle * Math.PI) / 180;
  const round = (n: number) => Math.round(n * 100) / 100 + 0; // -0 を 0 にする
  return { x: round(Math.sin(rad) * radius), y: round(-Math.cos(rad) * radius) };
}
