// 発売時刻までの残り時間と、共有URL（#t=）の読み書き
import { fromJst, jstParts, pad2 } from './jst.ts';

/** 最後の何秒を大きく出すか */
export const FINAL_SECONDS = 10;

export type Countdown =
  | { phase: 'none' }
  /** 残り時間は秒単位で切り上げる（表示が「0秒」になる瞬間が発売時刻ちょうど） */
  | { phase: 'waiting'; days: number; hours: number; minutes: number; seconds: number; total: number }
  | { phase: 'final'; total: number; tenths: number }
  /** 発売時刻を過ぎてからの秒数（切り捨て） */
  | { phase: 'done'; elapsed: number };

export function countdown(release: number | null, now: number): Countdown {
  if (release === null) return { phase: 'none' };
  const remaining = release - now;
  if (remaining <= 0) return { phase: 'done', elapsed: Math.floor((now - release) / 1000) };
  const total = Math.ceil(remaining / 1000);
  if (remaining <= FINAL_SECONDS * 1000) return { phase: 'final', total, tenths: Math.ceil(remaining / 100) };
  return {
    phase: 'waiting',
    days: Math.floor(total / 86400),
    hours: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
    total,
  };
}

/** 共有URLの # の後ろ。例: t=2026-12-20T10:00:00（日本時間） */
export function formatReleaseHash(release: number): string {
  const p = jstParts(release);
  return `t=${p.year}-${pad2(p.month)}-${pad2(p.day)}T${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`;
}

/** location.hash（# 付きでも無しでも可）から発売時刻を読む。無い・読めないときは null */
export function parseReleaseHash(hash: string): number | null {
  const value = new URLSearchParams(hash.replace(/^#/, '')).get('t');
  const m = value && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map((v) => Number(v ?? 0)) as [number, number, number, number, number, number];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const ms = fromJst(y, mo, d, h, mi, s);
  return jstParts(ms).day === d ? ms : null;
}
