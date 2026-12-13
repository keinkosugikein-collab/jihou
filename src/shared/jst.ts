// 日本時間（UTC+9。夏時間はない）の計算。端末のタイムゾーンが海外でも、表示と入力は日本時間にそろえる。
export const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export interface JstParts {
  year: number;
  /** 1〜12 */
  month: number;
  day: number;
  /** 0=日曜 */
  weekday: number;
  hour: number;
  minute: number;
  second: number;
  /** 0.1秒の桁（0〜9） */
  tenth: number;
}

export function jstParts(ms: number): JstParts {
  const d = new Date(Math.floor(ms) + JST_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    weekday: d.getUTCDay(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    second: d.getUTCSeconds(),
    tenth: Math.floor(d.getUTCMilliseconds() / 100),
  };
}

/** 日本時間の年月日時分秒からエポックミリ秒を作る（月は1〜12） */
export const fromJst = (year: number, month: number, day: number, hour = 0, minute = 0, second = 0) =>
  Date.UTC(year, month - 1, day, hour, minute, second) - JST_OFFSET_MS;

export const pad2 = (n: number) => String(n).padStart(2, '0');

/** "2026-12-20" と "10:00" / "10:00:30" の形（input の値）から作る。読めなければ null */
export function parseJstInput(date: string, time: string): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(time);
  if (!d || !t) return null;
  const [y, mo, day, h, mi, s] = [d[1], d[2], d[3], t[1], t[2], t[3] ?? '0'].map(Number) as number[] as [
    number, number, number, number, number, number,
  ];
  if (mo < 1 || mo > 12 || day < 1 || day > 31 || h > 23 || mi > 59 || s > 59) return null;
  const ms = fromJst(y, mo, day, h, mi, s);
  // 2月30日のような存在しない日付を弾く
  const back = jstParts(ms);
  return back.month === mo && back.day === day ? ms : null;
}

/** input に入れる値 { date: "2026-12-20", time: "10:00:00" } */
export function toJstInput(ms: number): { date: string; time: string } {
  const p = jstParts(ms);
  return { date: `${p.year}-${pad2(p.month)}-${pad2(p.day)}`, time: `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}` };
}

/** now より後で、いちばん近い日本時間の hour:minute:00 */
export function nextJstTime(now: number, hour: number, minute: number): number {
  const p = jstParts(now);
  const today = fromJst(p.year, p.month, p.day, hour, minute, 0);
  return today > now ? today : today + 24 * 60 * 60 * 1000;
}
