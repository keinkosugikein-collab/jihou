// 世界時計の計算。タイムゾーンとサマータイムのデータは持たず、ブラウザの標準機能（Intl.DateTimeFormat）に任せる。
// 時刻 t はすべて「正しい今の時刻」（Jihou の時刻合わせ済み、UTC のミリ秒）。
//
// - 時差：その瞬間の現地の年月日時分秒を Intl で出し、UTC との差（分）を求める
// - サマータイム中か：その年の1月1日と7月1日の時差のうち小さいほうを標準時とし、今の時差がそれより大きければサマータイム
//   （北半球・南半球のどちらでも、片方がサマータイムの時期に当たる）
// - 切り替えの予告：先の時差が今と変わる時刻を、1日きざみで探してから分単位まで絞り込む

/** 日本の時差（分）。日本はサマータイムがないので固定 */
export const JST_OFFSET_MIN = 9 * 60;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export interface ZoneTime {
  year: number;
  /** 1〜12 */
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0＝日曜〜6＝土曜 */
  weekday: number;
  /** UTC との差（分）。東が正（日本は +540） */
  offset: number;
}

const formatters = new Map<string, Intl.DateTimeFormat | null>();

/** タイムゾーンの書式。このブラウザが知らないタイムゾーン名なら null */
function formatterFor(tz: string): Intl.DateTimeFormat | null {
  let f = formatters.get(tz);
  if (f === undefined) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      });
    } catch {
      f = null;
    }
    formatters.set(tz, f);
  }
  return f;
}

/** このブラウザで使えるタイムゾーン名か */
export const isSupportedZone = (tz: string) => formatterFor(tz) !== null;

const offsetCache = new Map<string, number>();

/** その瞬間の UTC との差（分）。使えないタイムゾーンなら null */
export function zoneOffset(tz: string, t: number): number | null {
  const second = Math.floor(t / 1000) * 1000;
  // 時差が変わるのは分の変わり目だけなので、同じ分の中では計算し直さない
  const key = `${tz}@${Math.floor(t / MINUTE)}`;
  const cached = offsetCache.get(key);
  if (cached !== undefined) return cached;
  const f = formatterFor(tz);
  if (!f) return null;
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(second)) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  // 古いブラウザは真夜中を 24 時と書くことがある
  const hour = p.hour === 24 ? 0 : p.hour!;
  const local = Date.UTC(p.year!, p.month! - 1, p.day!, hour, p.minute!, p.second!);
  const offset = Math.round((local - second) / MINUTE);
  if (offsetCache.size > 2000) offsetCache.clear();
  offsetCache.set(key, offset);
  return offset;
}

/** 時差（分）から、その瞬間の現地の年月日時分秒 */
export function partsAt(t: number, offset: number): ZoneTime {
  const d = new Date(t + offset * MINUTE);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    weekday: d.getUTCDay(),
    offset,
  };
}

/** その瞬間の現地の時刻。使えないタイムゾーンなら null */
export function zoneTime(tz: string, t: number): ZoneTime | null {
  const offset = zoneOffset(tz, t);
  return offset === null ? null : partsAt(t, offset);
}

/** その年の標準時の時差（分）：1月1日と7月1日の時差の小さいほう */
export function standardOffset(tz: string, t: number): number | null {
  const year = new Date(t).getUTCFullYear();
  const jan = zoneOffset(tz, Date.UTC(year, 0, 1));
  const jul = zoneOffset(tz, Date.UTC(year, 6, 1));
  return jan === null || jul === null ? null : Math.min(jan, jul);
}

/** 今サマータイム中か */
export function isDst(tz: string, t: number): boolean {
  const offset = zoneOffset(tz, t);
  const standard = standardOffset(tz, t);
  return offset !== null && standard !== null && offset > standard;
}

export interface Transition {
  /** 新しい時差になる最初の瞬間（UTC のミリ秒） */
  at: number;
  /** 切り替わったあとの時差（分） */
  offset: number;
  /** true＝サマータイムが始まる、false＝終わる */
  toDst: boolean;
}

/** t から horizon ミリ秒先までに時差が変わるなら、その最初の切り替え */
export function nextTransition(tz: string, t: number, horizon = 14 * DAY): Transition | null {
  const start = Math.floor(t / MINUTE) * MINUTE;
  const now = zoneOffset(tz, start);
  if (now === null) return null;
  let lo = start;
  let found: number | null = null;
  // 半日きざみで、時差が変わる区間を探す（切り替えは年に数回なので、半日の間に2回変わることはない）
  for (let step = start + DAY / 2; step <= start + horizon + DAY / 2; step += DAY / 2) {
    if (zoneOffset(tz, step) !== now) {
      found = step;
      break;
    }
    lo = step;
  }
  if (found === null) return null;
  // 区間を半分ずつにして、分単位まで絞る
  let hi = found;
  while (hi - lo > MINUTE) {
    const mid = lo + Math.floor((hi - lo) / 2 / MINUTE) * MINUTE;
    if (zoneOffset(tz, mid) === now) lo = mid;
    else hi = mid;
  }
  if (hi - t > horizon) return null;
  const offset = zoneOffset(tz, hi)!;
  const standard = standardOffset(tz, hi);
  return { at: hi, offset, toDst: standard !== null && offset > standard };
}

/** 日本の日付と比べて −1＝前日、0＝同じ日、1＝翌日 */
export function dayDiffFromJapan(t: number, offset: number): number {
  const local = partsAt(t, offset);
  const jp = partsAt(t, JST_OFFSET_MIN);
  return Math.round((Date.UTC(local.year, local.month - 1, local.day) - Date.UTC(jp.year, jp.month - 1, jp.day)) / DAY);
}

/** 昼（6時〜18時）か。日の出・日の入りではなく、時計の時刻で分ける */
export const isDaytime = (hour: number) => hour >= 6 && hour < 18;
/** 土曜・日曜か（国によって休日は違うが、表示は土日で統一する） */
export const isWeekend = (weekday: number) => weekday === 0 || weekday === 6;
/** 平日の9時〜18時（会議の時間決めの目安） */
export const isWorkHour = (z: ZoneTime) => !isWeekend(z.weekday) && z.hour >= 9 && z.hour < 18;
