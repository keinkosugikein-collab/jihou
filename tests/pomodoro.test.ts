import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_SETTINGS, advance, formatRemaining, formatSettingsHash, initialState, parseSettingsHash, pause, remainingAt,
  reset, sanitizeSettings, sanitizeState, skip, start, type Settings, type TimerState,
} from '../src/tools/pomodoro/engine.ts';
import { addEntries, sanitizeLog, startOfWeek, summarize, type LogEntry } from '../src/tools/pomodoro/log.ts';

const MIN = 60_000;
const T0 = new Date(2026, 11, 17, 9, 0, 0).getTime(); // 2026-12-17（木）9:00（端末の時間帯）
const S: Settings = { ...DEFAULT_SETTINGS }; // 25・5・15分、4回ごと、自動で次へ

/** now まで、step ミリ秒ごとにページが動いていたとして進める（記録も集める） */
function run(state: TimerState, s: Settings, from: number, to: number, step: number) {
  const completed: number[] = [];
  let away = false;
  for (let now = from; now <= to; now += step) {
    const r = advance(state, s, now);
    state = r.state;
    completed.push(...r.completed.map((c) => c.at));
    away ||= r.pausedAway;
  }
  return { state, completed, away };
}

test('開始すると、終わる時刻から残り時間を出す（タブを離れても、戻ったときに正しい）', () => {
  const s = start(initialState(S), T0);
  assert.equal(remainingAt(s, T0), 25 * MIN);
  // 7分23.4秒たってから見た（その間、画面の更新は止まっていた）
  assert.equal(remainingAt(s, T0 + 7 * MIN + 23_400), 25 * MIN - 7 * MIN - 23_400);
  assert.equal(formatRemaining(remainingAt(s, T0 + 7 * MIN + 23_400)), '17:37');
});

test('一時停止すると残りを覚え、再開すると続きから数える', () => {
  let s = start(initialState(S), T0);
  s = pause(s, T0 + 10 * MIN);
  assert.equal(s.status, 'paused');
  // 止めている間は減らない
  assert.equal(remainingAt(s, T0 + 60 * MIN), 15 * MIN);
  s = start(s, T0 + 60 * MIN);
  assert.equal(remainingAt(s, T0 + 65 * MIN), 10 * MIN);
});

test('端末の時計が戻されても、残りはラウンドの長さを超えない', () => {
  const s = start(initialState(S), T0);
  assert.equal(remainingAt(s, T0 - 30 * MIN), 25 * MIN);
});

test('画面が動いている間は、集中→短い休憩→…→4回目のあと長い休憩→集中 とくり返す', () => {
  // 1秒ごとに動いていた。1周＝(25+5)×3＋25＋15 = 130分
  const { state, completed, away } = run(start(initialState(S), T0), S, T0, T0 + 130 * MIN + 500, 1000);
  assert.equal(away, false);
  assert.deepEqual(completed, [25, 55, 85, 115].map((m) => T0 + m * MIN));
  assert.equal(state.phase, 'focus');
  assert.equal(state.done, 0);
  assert.equal(state.status, 'running');
  // 次の集中は 130分ちょうどに始まっている（ずれがたまらない）
  assert.equal(state.endsAt, T0 + 155 * MIN);
});

test('ブラウザが裏のタブを1分に1回しか動かさなくても、ずれない', () => {
  const live = run(start(initialState(S), T0), S, T0, T0 + 200 * MIN, 1000);
  const slow = run(start(initialState(S), T0), S, T0, T0 + 200 * MIN, 60_000);
  assert.deepEqual(slow.completed, live.completed);
  assert.deepEqual(slow.state, live.state);
  assert.equal(slow.away, false);
});

test('自動で次を始めない設定では、ラウンドが終わったら次の最初で止まる', () => {
  const s = { ...S, auto: false };
  const r = advance(start(initialState(s), T0), s, T0 + 25 * MIN + 30_000);
  assert.equal(r.state.phase, 'short');
  assert.equal(r.state.status, 'idle');
  assert.equal(r.state.remaining, 5 * MIN);
  assert.equal(r.completed.length, 1);
  assert.equal(r.pausedAway, false);
  // 何時間たっても、それ以上は進まない
  assert.deepEqual(advance(r.state, s, T0 + 9 * 60 * MIN).state, r.state);
});

test('離れている間：切り替えは1回分。次のラウンドまで丸ごと過ぎたら、その最初で一時停止して数えない', () => {
  const running = start(initialState(S), T0);
  // 集中の終わり（25分）と短い休憩の終わり（30分）の両方を過ぎてから戻った
  const r = advance(running, S, T0 + 42 * MIN);
  assert.equal(r.pausedAway, true);
  assert.deepEqual(r.completed, [{ at: T0 + 25 * MIN, minutes: 25 }], '終わった集中は数える');
  assert.equal(r.state.phase, 'short');
  assert.equal(r.state.status, 'paused');
  assert.equal(remainingAt(r.state, T0 + 42 * MIN), 5 * MIN, '休憩の最初から');
  // 戻ってからもう一度見ても、それ以上は進まない
  assert.deepEqual(advance(r.state, S, T0 + 50 * MIN).state, r.state);
});

test('離れている間：休憩が終わり、次の集中まで丸ごと過ぎた場合、その集中は数えない', () => {
  // 集中1回目が終わって休憩中（25〜30分）に離れ、90分後に戻った
  const onBreak = advance(start(initialState(S), T0), S, T0 + 25 * MIN).state;
  assert.equal(onBreak.phase, 'short');
  const r = advance(onBreak, S, T0 + 90 * MIN);
  assert.equal(r.pausedAway, true);
  assert.deepEqual(r.completed, [], '丸ごと過ぎた集中は数えない');
  assert.equal(r.state.phase, 'focus');
  assert.equal(r.state.status, 'paused');
  assert.equal(r.state.remaining, 25 * MIN);
  assert.equal(r.state.done, 1, '2回目の集中の前で止まる');
});

test('離れている間：次のラウンドの途中で戻ったら、止めずにそのまま続ける', () => {
  const r = advance(start(initialState(S), T0), S, T0 + 27 * MIN);
  assert.equal(r.pausedAway, false);
  assert.equal(r.state.phase, 'short');
  assert.equal(r.state.status, 'running');
  assert.equal(remainingAt(r.state, T0 + 27 * MIN), 3 * MIN, '休憩は集中の終わり（25分）から数える');
});

test('次へ飛ばす：飛ばした集中は数えず、動いていれば次をすぐ始める', () => {
  let s = start(initialState(S), T0);
  s = skip(s, S, T0 + 3 * MIN);
  assert.equal(s.phase, 'short');
  assert.equal(s.status, 'running');
  assert.equal(remainingAt(s, T0 + 3 * MIN), 5 * MIN);
  const idle = skip(initialState(S), S, T0);
  assert.equal(idle.phase, 'short');
  assert.equal(idle.status, 'idle');
});

test('長い休憩は「何回ごと」の設定どおり。1回ごとなら毎回長い休憩', () => {
  const s = { ...S, every: 1 };
  const r = advance(start(initialState(s), T0), s, T0 + 25 * MIN);
  assert.equal(r.state.phase, 'long');
  assert.equal(r.state.total, 15 * MIN);
});

test('リセット：1回目は今のラウンドを最初に、もう1回で1回目の集中に戻る', () => {
  let s = advance(start(initialState(S), T0), S, T0 + 26 * MIN).state; // 休憩中
  s = reset(s, S);
  assert.equal(s.phase, 'short');
  assert.equal(s.status, 'idle');
  assert.equal(s.remaining, 5 * MIN);
  s = reset(s, S);
  assert.deepEqual(s, initialState(S));
});

test('設定と保存した状態の読み直し：範囲外や壊れた値は直す', () => {
  assert.deepEqual(sanitizeSettings({ focus: 0, short: '7', long: 999, every: 4.4, auto: 'x' }), {
    focus: 1, short: 7, long: 90, every: 4, auto: true,
  });
  assert.deepEqual(sanitizeState(null, S), initialState(S));
  assert.deepEqual(sanitizeState({ phase: 'nap', status: 'running' }, S), initialState(S));
  // 止まっているラウンドは、変えた設定の長さになる
  const idle = sanitizeState({ ...initialState(S), phase: 'short', remaining: 5 * MIN, total: 5 * MIN }, { ...S, short: 10 });
  assert.equal(idle.remaining, 10 * MIN);
  // 動いているラウンドは、そのまま続ける
  const run1 = start(initialState(S), T0);
  assert.deepEqual(sanitizeState(JSON.parse(JSON.stringify(run1)), S), run1);
});

test('共有URL：#p=集中-短い休憩-長い休憩-回数', () => {
  const s = { focus: 50, short: 10, long: 30, every: 3, auto: false };
  assert.equal(formatSettingsHash(s), 'p=50-10-30-3');
  assert.deepEqual(parseSettingsHash('#p=50-10-30-3', S), { ...s, auto: true });
  assert.deepEqual(parseSettingsHash('#t=2026-12-24T10:00:00&p=50-10-30-3', S), { ...s, auto: true });
  for (const bad of ['', '#p=0-5-15-4', '#p=50-10', '#p=181-5-15-4', '#p=25-5-15-13', '#p=a-b-c-d']) {
    assert.equal(parseSettingsHash(bad, S), null, bad);
  }
});

test('残り時間の表示：秒は切り上げ、1時間以上は時も出す', () => {
  assert.equal(formatRemaining(25 * MIN), '25:00');
  assert.equal(formatRemaining(200), '00:01');
  assert.equal(formatRemaining(0), '00:00');
  assert.equal(formatRemaining(90 * MIN), '1:30:00');
});

test('記録：今日（0時から）と今週（月曜から）の回数・今日の分', () => {
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
  const now = at(17, 15); // 12/17（木）15:00
  assert.equal(startOfWeek(now), at(14, 0)); // 12/14（月）0:00
  const log: LogEntry[] = [
    [at(13, 22), 25], // 先週の日曜
    [at(14, 0, 30), 25], // 今週の月曜
    [at(16, 23, 50), 50], // 昨日
    [at(17, 0, 10), 25], // 今日
    [at(17, 14, 0), 50],
  ];
  assert.deepEqual(summarize(log, now), { today: 2, todayMinutes: 75, week: 4 });
  // 月曜の0時になったら、今週は0から
  assert.deepEqual(summarize(log, at(21, 0, 0)), { today: 0, todayMinutes: 0, week: 0 });
});

test('記録：古いもの・壊れたものは消し、足すと数に入る', () => {
  const now = T0;
  const log = sanitizeLog([[now - 20 * 86_400_000, 25], ['x', 1], [now - MIN, 25], [now, 0]], now);
  assert.deepEqual(log, [[now - MIN, 25]]);
  assert.equal(addEntries(log, [{ at: now, minutes: 25 }], now).length, 2);
});

test('記録：2つのタブで同じ集中が終わっても、二重に数えない', () => {
  const now = T0;
  const once = addEntries([], [{ at: now - MIN, minutes: 25 }], now);
  assert.equal(addEntries(once, [{ at: now - MIN, minutes: 25 }], now).length, 1);
});
