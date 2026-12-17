// 集中の記録（今日・今週の回数）。この端末のブラウザにだけ保存し、サーバーには送らない。
// 日付と週は端末の時間帯で数える（週は月曜はじまり）。古い記録は自動で消す。

/** [終わった時刻（Date.now() の値）, 集中した分] */
export type LogEntry = [at: number, minutes: number];

const DAY = 86_400_000;
/** 今週の分が数えられれば足りるので、それより古いものは消す */
const KEEP_MS = 15 * DAY;

export function sanitizeLog(value: unknown, now: number): LogEntry[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((e): e is LogEntry => Array.isArray(e) && Number.isFinite(e[0]) && Number.isFinite(e[1]) && e[1] > 0)
    .filter(([at]) => at > now - KEEP_MS && at <= now + DAY)
    // 同じタイマーを2つのタブで開いていても二重に数えない（終わった時刻が同じものは1つ）
    .filter(([at], i, all) => all.findIndex(([other]) => other === at) === i)
    .sort((a, b) => a[0] - b[0])
    .slice(-2000);
}

export function addEntries(log: LogEntry[], entries: { at: number; minutes: number }[], now: number): LogEntry[] {
  return sanitizeLog([...log, ...entries.map((e): LogEntry => [e.at, e.minutes])], now);
}

/** その日の0時（端末の時間帯） */
export function startOfDay(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** その週の月曜0時（端末の時間帯） */
export function startOfWeek(now: number): number {
  const d = new Date(startOfDay(now));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

export interface Summary {
  today: number;
  todayMinutes: number;
  week: number;
}

export function summarize(log: LogEntry[], now: number): Summary {
  const day = startOfDay(now);
  const week = startOfWeek(now);
  const todays = log.filter(([at]) => at >= day && at <= now + DAY);
  return {
    today: todays.length,
    todayMinutes: todays.reduce((sum, [, minutes]) => sum + minutes, 0),
    week: log.filter(([at]) => at >= week && at <= now + DAY).length,
  };
}
