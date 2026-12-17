// ポモドーロの時間の計算（画面やブラウザの機能を使わない部分。tests/pomodoro.test.ts で確かめる）。
//
// 残り時間は「終わる時刻 − 今」で出す。タイマーの回数を数えないので、別のタブに移ったり画面が止まったりしても、
// 戻ったときに正しい残り時間になる。時刻は Date.now()（端末の時計）。/api/time は使わない。
//
// 離れている間（ページが動いていなかった間）の進め方
// - ラウンドが終わっていたら、次のラウンドへ1回だけ進める（終わった集中は記録に数える）
// - 「自動で次を始める」がオンで、その次のラウンドまで丸ごと終わってしまう場合は、そこで一時停止する。
//   丸ごと過ぎたラウンドは集中回数に数えない（利用者がその場にいなかったため）

export type Phase = 'focus' | 'short' | 'long';
export type Status = 'idle' | 'running' | 'paused';

/** 時間は分 */
export interface Settings {
  focus: number;
  short: number;
  long: number;
  /** 何回の集中ごとに長い休憩にするか */
  every: number;
  /** ラウンドが終わったら次を自動で始める */
  auto: boolean;
}

export const DEFAULT_SETTINGS: Settings = { focus: 25, short: 5, long: 15, every: 4, auto: true };

/** 変えられる範囲 [最小, 最大] */
export const LIMITS = {
  focus: [1, 180],
  short: [1, 60],
  long: [1, 90],
  every: [1, 12],
} as const satisfies Record<Exclude<keyof Settings, 'auto'>, readonly [number, number]>;

export interface TimerState {
  phase: Phase;
  /** 今の周期で終えた集中の回数（長い休憩のあと 0 に戻る） */
  done: number;
  status: Status;
  /** このラウンドの長さ（ミリ秒）。進み具合の輪に使う */
  total: number;
  /** running のとき：終わる時刻（Date.now() の値） */
  endsAt: number;
  /** idle・paused のとき：残り（ミリ秒） */
  remaining: number;
}

const MINUTE = 60_000;
const clampInt = (value: unknown, [min, max]: readonly [number, number], fallback: number) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** 保存値や共有URLから読んだ設定を、使える値に直す */
export function sanitizeSettings(value: unknown, fallback: Settings = DEFAULT_SETTINGS): Settings {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof Settings, unknown>>;
  return {
    focus: clampInt(v.focus, LIMITS.focus, fallback.focus),
    short: clampInt(v.short, LIMITS.short, fallback.short),
    long: clampInt(v.long, LIMITS.long, fallback.long),
    every: clampInt(v.every, LIMITS.every, fallback.every),
    auto: typeof v.auto === 'boolean' ? v.auto : fallback.auto,
  };
}

export const durationOf = (phase: Phase, s: Settings) => s[phase] * MINUTE;

export function initialState(s: Settings): TimerState {
  const total = durationOf('focus', s);
  return { phase: 'focus', done: 0, status: 'idle', total, endsAt: 0, remaining: total };
}

/** 保存していた状態を読み直す（壊れていたら最初から） */
export function sanitizeState(value: unknown, s: Settings): TimerState {
  const v = value as Partial<TimerState> | null;
  const phases: Phase[] = ['focus', 'short', 'long'];
  const statuses: Status[] = ['idle', 'running', 'paused'];
  if (!v || !phases.includes(v.phase as Phase) || !statuses.includes(v.status as Status)) return initialState(s);
  const total = Number(v.total);
  if (!(total > 0)) return initialState(s);
  const state: TimerState = {
    phase: v.phase as Phase,
    done: clampInt(v.done, [0, s.every], 0),
    status: v.status as Status,
    total,
    endsAt: Number(v.endsAt) || 0,
    remaining: Math.min(total, Math.max(0, Number(v.remaining) || 0)),
  };
  // 止まっているラウンドは、今の設定の長さに合わせる
  return state.status === 'idle' ? withDuration(state, s) : state;
}

/** 残り時間（ミリ秒）。端末の時計が戻されても、ラウンドの長さを超えないようにする */
export function remainingAt(state: TimerState, now: number): number {
  if (state.status !== 'running') return state.remaining;
  return Math.min(state.total, Math.max(0, state.endsAt - now));
}

export function start(state: TimerState, now: number): TimerState {
  if (state.status === 'running') return state;
  return { ...state, status: 'running', endsAt: now + state.remaining };
}

export function pause(state: TimerState, now: number): TimerState {
  if (state.status !== 'running') return state;
  return { ...state, status: 'paused', remaining: remainingAt(state, now) };
}

/** 止まっているラウンドを、設定の長さで最初からにする */
function withDuration(state: TimerState, s: Settings): TimerState {
  const total = durationOf(state.phase, s);
  return { ...state, status: 'idle', total, endsAt: 0, remaining: total };
}

/** リセット：今のラウンドを最初に戻して止める。すでに最初の状態なら、1回目の集中に戻す */
export function reset(state: TimerState, s: Settings): TimerState {
  const fresh = withDuration(state, s);
  const untouched = state.status === 'idle' && state.remaining === fresh.total && state.total === fresh.total;
  return untouched ? initialState(s) : fresh;
}

/** 次のラウンド（集中のあとは休憩、休憩のあとは集中） */
export function nextRound(state: TimerState, s: Settings): Pick<TimerState, 'phase' | 'done'> {
  if (state.phase === 'focus') {
    const done = state.done + 1;
    return done >= s.every ? { phase: 'long', done } : { phase: 'short', done };
  }
  return { phase: 'focus', done: state.phase === 'long' ? 0 : state.done };
}

/**
 * 「次へ飛ばす」。飛ばした集中は記録に数えない。
 * 動いていたときは、自動で次を始める設定なら次のラウンドをすぐ始める
 */
export function skip(state: TimerState, s: Settings, now: number): TimerState {
  const next = withDuration({ ...state, ...nextRound(state, s) }, s);
  return state.status === 'running' && s.auto ? start(next, now) : next;
}

export interface Advance {
  state: TimerState;
  /** 終わった（数える）集中の、終わった時刻と長さ（分） */
  completed: { at: number; minutes: number }[];
  /** 終わったラウンド（知らせの音・通知に使う） */
  ended: { phase: Phase; at: number } | null;
  /** 離れている間に次のラウンドまで過ぎたため、一時停止した */
  pausedAway: boolean;
}

/** 時刻 now までに終わったラウンドを進める（ラウンドの切り替えは1回分まで） */
export function advance(state: TimerState, s: Settings, now: number): Advance {
  if (state.status !== 'running' || now < state.endsAt) return { state, completed: [], ended: null, pausedAway: false };
  const endedAt = state.endsAt;
  const completed = state.phase === 'focus' ? [{ at: endedAt, minutes: Math.round(state.total / MINUTE) }] : [];
  const ended = { phase: state.phase, at: endedAt };
  const next = withDuration({ ...state, ...nextRound(state, s) }, s);
  if (!s.auto) return { state: next, completed, ended, pausedAway: false };
  // 次のラウンドは、前のラウンドが終わった時刻から始まったことにする
  const running: TimerState = { ...next, status: 'running', endsAt: endedAt + next.total };
  if (now < running.endsAt) return { state: running, completed, ended, pausedAway: false };
  // 次のラウンドまで丸ごと過ぎていた：そのラウンドの最初で一時停止し、数えない
  return { state: { ...next, status: 'paused' }, completed, ended, pausedAway: true };
}

// ---- 共有URL（#p=集中-短い休憩-長い休憩-長い休憩までの回数。例 #p=50-10-15-4） ----

export function formatSettingsHash(s: Settings): string {
  return `p=${s.focus}-${s.short}-${s.long}-${s.every}`;
}

/** 読めないときは null。自動で次を始めるかは、共有せず今の設定を使う */
export function parseSettingsHash(hash: string, current: Settings): Settings | null {
  const match = /(?:^#?|&)p=(\d{1,3})-(\d{1,2})-(\d{1,2})-(\d{1,2})(?:&|$)/.exec(hash);
  if (!match) return null;
  const [focus, short, long, every] = match.slice(1).map(Number) as [number, number, number, number];
  const fits = (n: number, [min, max]: readonly [number, number]) => n >= min && n <= max;
  if (!fits(focus, LIMITS.focus) || !fits(short, LIMITS.short) || !fits(long, LIMITS.long) || !fits(every, LIMITS.every)) {
    return null;
  }
  return { focus, short, long, every, auto: current.auto };
}

/** 残り時間の表示（mm:ss。1時間以上は h:mm:ss）。秒は切り上げ（残り0.2秒なら 0:01） */
export function formatRemaining(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const p2 = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${p2(m)}:${p2(sec)}` : `${p2(m)}:${p2(sec)}`;
}
