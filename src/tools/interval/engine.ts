// インターバルタイマーの時間の計算（画面やブラウザの機能を使わない部分。tests/interval.test.ts で確かめる）。
//
// 1回の運動は「準備 → 運動・休憩 × 回数」の決まった並び（最後の休憩は入れない）。
// 保存するのは「始めた時刻」だけで、今どこか・残り何秒かは「今 − 始めた時刻」から毎回出す。
// 画面の更新の回数を数えないので、別のタブに移ったり画面の更新が止まったりしても、残り時間はずれない。
// 一時停止中は「進んだ時間」を持ち、再開のときに「始めた時刻」をずらす。時刻は Date.now()（端末の時計）。

export type Phase = 'prep' | 'work' | 'rest';
export type Status = 'idle' | 'running' | 'paused' | 'done';

/** 時間は秒 */
export interface Settings {
  prep: number;
  work: number;
  rest: number;
  rounds: number;
}

export const DEFAULT_SETTINGS: Settings = { prep: 10, work: 20, rest: 10, rounds: 8 };

/** 変えられる範囲 [最小, 最大] */
export const LIMITS = {
  prep: [0, 60],
  work: [5, 1800],
  rest: [0, 1800],
  rounds: [1, 99],
} as const satisfies Record<keyof Settings, readonly [number, number]>;

/** よく使う設定（準備の時間は今のまま） */
export const PRESETS = [
  { id: 'tabata', work: 20, rest: 10, rounds: 8 },
  { id: '30-30', work: 30, rest: 30, rounds: 10 },
  { id: '40-20', work: 40, rest: 20, rounds: 10 },
] as const;
export type PresetId = (typeof PRESETS)[number]['id'];

const SECOND = 1000;

function clampInt(value: unknown, [min, max]: readonly [number, number], fallback: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function sanitizeSettings(value: unknown, fallback: Settings = DEFAULT_SETTINGS): Settings {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<Record<keyof Settings, unknown>>;
  return {
    prep: clampInt(v.prep, LIMITS.prep, fallback.prep),
    work: clampInt(v.work, LIMITS.work, fallback.work),
    rest: clampInt(v.rest, LIMITS.rest, fallback.rest),
    rounds: clampInt(v.rounds, LIMITS.rounds, fallback.rounds),
  };
}

export const presetOf = (s: Settings): PresetId | null =>
  PRESETS.find((p) => p.work === s.work && p.rest === s.rest && p.rounds === s.rounds)?.id ?? null;

// ---- 並び ----

export interface Segment {
  phase: Phase;
  /** 何回目か（準備は 0） */
  round: number;
  /** 始めてからのミリ秒 */
  start: number;
  end: number;
}

/** 準備（0秒なら入れない）→ 運動・休憩をくり返す。休憩0秒と、最後の休憩は入れない */
export function segments(s: Settings): Segment[] {
  const list: Segment[] = [];
  let t = 0;
  const push = (phase: Phase, round: number, seconds: number) => {
    if (seconds <= 0) return;
    list.push({ phase, round, start: t, end: t + seconds * SECOND });
    t += seconds * SECOND;
  };
  push('prep', 0, s.prep);
  for (let round = 1; round <= s.rounds; round++) {
    push('work', round, s.work);
    if (round < s.rounds) push('rest', round, s.rest);
  }
  return list;
}

export const totalOf = (s: Settings) => segments(s).at(-1)!.end;

export interface Position {
  segment: Segment;
  index: number;
  /** 今の区間の残り（ミリ秒） */
  remaining: number;
  /** 全体の残り（ミリ秒） */
  totalRemaining: number;
  /** 次の区間（最後なら null） */
  next: Segment | null;
}

/** 始めてから elapsed ミリ秒のときの位置。区間の終わりちょうどは次の区間に入ったとみなす */
export function positionAt(s: Settings, elapsed: number): Position {
  const list = segments(s);
  const total = list.at(-1)!.end;
  const e = Math.min(Math.max(0, elapsed), total);
  let index = list.findIndex((seg) => e < seg.end);
  if (index < 0) index = list.length - 1;
  const segment = list[index]!;
  return {
    segment,
    index,
    remaining: Math.max(0, segment.end - e),
    totalRemaining: total - e,
    next: list[index + 1] ?? null,
  };
}

// ---- 状態 ----

export interface TimerState {
  status: Status;
  /** running：始めた時刻（一時停止した時間の分だけ後ろにずらしたもの）。それ以外は 0 */
  startedAt: number;
  /** paused：進んだ時間（ミリ秒） */
  elapsed: number;
  /** ページを開き直したために一時停止した（「続きから再開」と表示する） */
  restored?: boolean;
}

export const IDLE: TimerState = { status: 'idle', startedAt: 0, elapsed: 0 };

export function elapsedAt(state: TimerState, s: Settings, now: number): number {
  switch (state.status) {
    case 'idle': return 0;
    case 'done': return totalOf(s);
    case 'paused': return state.elapsed;
    case 'running': return Math.min(Math.max(0, now - state.startedAt), totalOf(s));
  }
}

/** 開始・再開。終わったあとは最初から */
export function start(state: TimerState, s: Settings, now: number): TimerState {
  if (state.status === 'running') return state;
  const elapsed = state.status === 'paused' ? state.elapsed : 0;
  return { status: 'running', startedAt: now - elapsed, elapsed: 0 };
}

export function pause(state: TimerState, s: Settings, now: number): TimerState {
  if (state.status !== 'running') return state;
  return { status: 'paused', startedAt: 0, elapsed: elapsedAt(state, s, now) };
}

export const reset = (): TimerState => IDLE;

/** 全部の時間が過ぎていたら「完了」にする */
export function settle(state: TimerState, s: Settings, now: number): TimerState {
  if (state.status === 'running' && now - state.startedAt >= totalOf(s)) return { status: 'done', startedAt: 0, elapsed: 0 };
  return state;
}

/**
 * 保存してあった状態を読む（ページを開いたとき）。
 * 動いていた場合は自動で進めず、今の時点で一時停止にする（合図の音が鳴らないまま進むのを防ぐ）。
 * 全部の時間が過ぎていたら「完了」。
 */
export function restore(value: unknown, s: Settings, now: number): TimerState {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<TimerState>;
  const total = totalOf(s);
  const num = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : NaN);
  if (v.status === 'running') {
    const startedAt = num(v.startedAt);
    if (Number.isNaN(startedAt) || startedAt > now) return IDLE;
    const elapsed = now - startedAt;
    if (elapsed >= total) return { status: 'done', startedAt: 0, elapsed: 0 };
    return { status: 'paused', startedAt: 0, elapsed, restored: true };
  }
  if (v.status === 'paused') {
    const elapsed = num(v.elapsed);
    if (Number.isNaN(elapsed) || elapsed < 0) return IDLE;
    if (elapsed >= total) return { status: 'done', startedAt: 0, elapsed: 0 };
    return { status: 'paused', startedAt: 0, elapsed, restored: v.restored === true };
  }
  if (v.status === 'done') return { status: 'done', startedAt: 0, elapsed: 0 };
  return IDLE;
}

// ---- 合図の音 ----

export type CueKind = 'beep' | 'work' | 'rest' | 'finish';

export interface Cue {
  /** 始めてからのミリ秒 */
  at: number;
  kind: CueKind;
}

/** 切り替わりの何秒前からピッと鳴らすか */
export const BEEPS_BEFORE = 3;

/**
 * from より後、to までに鳴らす合図（from が 0 なら、0 ちょうどの合図も入れる）。
 * 区間の切り替わりの3秒前・2秒前・1秒前にピッ（その区間の中に入るものだけ）、切り替わりで
 * 次の区間の音（運動・休憩）、全部の終わりに終わりの音。準備0秒なら、始めた瞬間に運動の音。
 */
export function planCues(s: Settings, from: number, to: number): Cue[] {
  const list = segments(s);
  const cues: Cue[] = [];
  if (list[0]!.phase === 'work') cues.push({ at: 0, kind: 'work' });
  list.forEach((seg, i) => {
    for (let k = BEEPS_BEFORE; k >= 1; k--) {
      const at = seg.end - k * SECOND;
      if (at > seg.start) cues.push({ at, kind: 'beep' });
    }
    const next = list[i + 1];
    cues.push({ at: seg.end, kind: next ? (next.phase as 'work' | 'rest') : 'finish' });
  });
  return cues.filter((c) => (from === 0 ? c.at >= 0 : c.at > from) && c.at <= to);
}

/** 合図を鳴らす係（Web Audio）。予約した音を止める関数を返す。鳴らせないときは null */
export type PlayCue = (cue: Cue, at: number) => (() => void) | null;

/** 先に予約しておく長さ。裏のタブではタイマーが1分に1回まで減らされるため、それより長くする */
export const HORIZON = 5 * 60 * SECOND;

/**
 * 合図の音の予約帳。動いている間、今から HORIZON 先までの合図を予約し、同じ合図は二度予約しない。
 * 一時停止・リセット・設定の変更のときは cancelAll() で、まだ鳴っていない合図をすべて取り消す。
 */
export class CueBook {
  private booked = new Map<string, { at: number; stop: () => void }>();
  private play: PlayCue;

  constructor(play: PlayCue) {
    this.play = play;
  }

  get size(): number {
    return this.booked.size;
  }

  update(state: TimerState, s: Settings, now: number): void {
    if (state.status !== 'running') return this.cancelAll();
    const from = elapsedAt(state, s, now);
    for (const cue of planCues(s, from, from + HORIZON)) {
      const at = state.startedAt + cue.at;
      const key = `${state.startedAt}:${cue.at}:${cue.kind}`;
      if (this.booked.has(key)) continue;
      const stop = this.play(cue, at);
      if (stop) this.booked.set(key, { at, stop });
    }
    // 鳴り終わったものは帳面から外す（止める必要がない）
    for (const [key, item] of this.booked) if (item.at < now - 3 * SECOND) this.booked.delete(key);
  }

  cancelAll(): void {
    for (const item of this.booked.values()) item.stop();
    this.booked.clear();
  }
}

// ---- 共有URL（#i=運動-休憩-回数-準備。秒。例 #i=20-10-8-10） ----

export const formatSettingsHash = (s: Settings) => `i=${s.work}-${s.rest}-${s.rounds}-${s.prep}`;

export function parseSettingsHash(hash: string): Settings | null {
  const match = /(?:^#?|&)i=(\d{1,4})-(\d{1,4})-(\d{1,2})-(\d{1,2})(?:&|$)/.exec(hash);
  if (!match) return null;
  const [work, rest, rounds, prep] = match.slice(1).map(Number) as [number, number, number, number];
  const fits = (n: number, [min, max]: readonly [number, number]) => n >= min && n <= max;
  if (!fits(work, LIMITS.work) || !fits(rest, LIMITS.rest) || !fits(rounds, LIMITS.rounds) || !fits(prep, LIMITS.prep)) return null;
  return { prep, work, rest, rounds };
}

// ---- 表示 ----

/** 大きな残り秒数。60秒未満は秒だけ（17）、それ以上は m:ss。秒は切り上げ（残り0.2秒なら 1） */
export function formatBig(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / SECOND);
  if (total < 60) return String(total);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** 全体の残り・設定の時間（m:ss） */
export function formatClock(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / SECOND);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** 次に画面を書き換える時刻まで（残りの秒の表示が変わる瞬間） */
export const msUntilNextSecond = (remaining: number) => (remaining % SECOND || SECOND) + 5;

// ---- 「どこをタップしても一時停止」 ----

export interface PointerMark {
  x: number;
  y: number;
  time: number;
  /** ページのスクロール位置 */
  scrollY: number;
}

/** 指を置いてから離すまでに、10px以上動いたか、スクロールしたか、長押し（0.6秒以上）ならタップではない */
export function isTap(down: PointerMark, up: PointerMark): boolean {
  return Math.hypot(up.x - down.x, up.y - down.y) < 10 && Math.abs(up.scrollY - down.scrollY) < 2 && up.time - down.time < 600;
}
