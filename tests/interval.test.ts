import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CueBook, DEFAULT_SETTINGS, HORIZON, IDLE, LIMITS, PRESETS, elapsedAt, formatBig, formatClock, formatSettingsHash,
  isTap, parseSettingsHash, pause, planCues, positionAt, presetOf, reset, restore, sanitizeSettings, segments, settle, start,
  totalOf, type Cue, type Settings, type TimerState,
} from '../src/tools/interval/engine.ts';

const S = 1000;
const tabata: Settings = { prep: 10, work: 20, rest: 10, rounds: 8 };
const T0 = Date.parse('2026-12-18T12:00:00Z');

// ---- 並びと切り替わりの時刻 ----

test('並び：準備 → 運動・休憩のくり返し。最後の休憩は入れない', () => {
  const list = segments(tabata);
  assert.equal(list.length, 1 + 8 + 7);
  assert.deepEqual(list.slice(0, 4).map((x) => [x.phase, x.round, x.start / S, x.end / S]), [
    ['prep', 0, 0, 10], ['work', 1, 10, 30], ['rest', 1, 30, 40], ['work', 2, 40, 60],
  ]);
  assert.deepEqual(list.at(-1), { phase: 'work', round: 8, start: 220 * S, end: 240 * S });
  assert.equal(totalOf(tabata), 240 * S, '準備10秒＋タバタ式 3分50秒');
  assert.equal(totalOf({ ...tabata, prep: 0 }), 230 * S);
});

test('並び：準備0秒・休憩0秒は入れない。1回だけなら運動だけ', () => {
  assert.deepEqual(segments({ prep: 0, work: 30, rest: 0, rounds: 3 }).map((x) => x.phase), ['work', 'work', 'work']);
  assert.deepEqual(segments({ prep: 5, work: 30, rest: 10, rounds: 1 }).map((x) => x.phase), ['prep', 'work']);
});

test('切り替わりの瞬間：区間の終わりちょうどで次に入る。残り秒は切り上げ', () => {
  const at = (sec: number) => positionAt(tabata, sec * S);
  assert.equal(at(0).segment.phase, 'prep');
  assert.equal(formatBig(at(0).remaining), '10');
  assert.equal(at(9.999).segment.phase, 'prep');
  assert.equal(formatBig(at(9.999).remaining), '1');
  assert.equal(at(10).segment.phase, 'work');
  assert.equal(at(10).segment.round, 1);
  assert.equal(formatBig(at(10).remaining), '20');
  assert.equal(at(30).segment.phase, 'rest');
  assert.equal(at(30).segment.round, 1, '休憩は直前の運動と同じ回');
  assert.equal(at(40).segment.round, 2);
  assert.equal(at(239.5).segment.round, 8);
  assert.equal(at(239.5).next, null);
  assert.equal(formatClock(at(25).totalRemaining), '3:35');
  assert.equal(at(240).totalRemaining, 0);
  assert.equal(at(999).totalRemaining, 0, '終わりより後は終わりとして扱う');
});

test('回数の数え方：運動のたびに1つ増え、最後は設定した回数', () => {
  const rounds = new Set<number>();
  for (let t = 0; t < totalOf(tabata); t += 500) {
    const p = positionAt(tabata, t);
    if (p.segment.phase === 'work') rounds.add(p.segment.round);
  }
  assert.deepEqual([...rounds], [1, 2, 3, 4, 5, 6, 7, 8]);
});

// ---- 一時停止・再開・タブを切り替えたとき ----

test('一時停止と再開：止めていた時間は数えない', () => {
  let state = start(IDLE, tabata, T0);
  assert.equal(elapsedAt(state, tabata, T0 + 25 * S), 25 * S);
  state = pause(state, tabata, T0 + 25 * S);
  assert.equal(state.status, 'paused');
  assert.equal(elapsedAt(state, tabata, T0 + 600 * S), 25 * S, '止めている間は進まない');
  state = start(state, tabata, T0 + 600 * S);
  assert.equal(elapsedAt(state, tabata, T0 + 605 * S), 30 * S);
  assert.equal(positionAt(tabata, elapsedAt(state, tabata, T0 + 605 * S)).segment.phase, 'rest');
  assert.deepEqual(reset(), IDLE);
});

test('タブを切り替えても残り時間がずれない（画面の更新が止まっていても、今の時刻から出す）', () => {
  const state = start(IDLE, tabata, T0);
  // 画面の更新が73秒止まっていたあと（3回目の運動の残り16.6秒）
  const p = positionAt(tabata, elapsedAt(state, tabata, T0 + 73_400));
  assert.equal(p.segment.phase, 'work');
  assert.equal(p.segment.round, 3);
  assert.equal(formatBig(p.remaining), '17');
  // 全部過ぎていたら完了
  assert.equal(settle(state, tabata, T0 + 240 * S).status, 'done');
  assert.equal(settle(state, tabata, T0 + 239 * S).status, 'running');
  // 完了のあとの開始は最初から
  assert.equal(elapsedAt(start({ status: 'done', startedAt: 0, elapsed: 0 }, tabata, T0), tabata, T0 + S), S);
});

test('ページを開き直したとき：動いていたら自動で進めず一時停止。全部過ぎていたら完了', () => {
  const running: TimerState = { status: 'running', startedAt: T0, elapsed: 0 };
  assert.deepEqual(restore(running, tabata, T0 + 95 * S), { status: 'paused', startedAt: 0, elapsed: 95 * S, restored: true });
  assert.equal(restore(running, tabata, T0 + 240 * S).status, 'done');
  assert.deepEqual(restore({ status: 'paused', startedAt: 0, elapsed: 50 * S }, tabata, T0), { status: 'paused', startedAt: 0, elapsed: 50 * S, restored: false });
  assert.deepEqual(restore({ status: 'running', startedAt: T0 + 60 * S }, tabata, T0), IDLE, '端末の時計が戻されたとき');
  assert.deepEqual(restore('broken', tabata, T0), IDLE);
  assert.deepEqual(restore(null, tabata, T0), IDLE);
  // 開き直してから「続きから再開」：その時点から進む
  const resumed = start(restore(running, tabata, T0 + 95 * S), tabata, T0 + 100 * S);
  assert.equal(elapsedAt(resumed, tabata, T0 + 101 * S), 96 * S);
  assert.equal(resumed.restored, undefined);
});

// ---- 合図の音 ----

const show = (cues: Cue[]) => cues.map((c) => `${c.at / S}${c.kind[0]}`).join(' ');

test('合図：切り替わる3秒前からピッ・ピッ・ピッ、切り替わりで次の音、最後に終わりの音', () => {
  const cues = planCues(tabata, 0, 45 * S);
  assert.equal(show(cues), '7b 8b 9b 10w 27b 28b 29b 30r 37b 38b 39b 40w');
  const last = planCues(tabata, 230 * S, 300 * S);
  assert.equal(show(last), '237b 238b 239b 240f');
  const all = planCues(tabata, 0, Infinity);
  assert.equal(all.filter((c) => c.kind === 'work').length, 8);
  assert.equal(all.filter((c) => c.kind === 'rest').length, 7);
  assert.equal(all.filter((c) => c.kind === 'finish').length, 1);
});

test('合図：準備0秒なら始めた瞬間に運動の音。短い区間ではその区間の中のピッだけ', () => {
  assert.equal(show(planCues({ prep: 0, work: 5, rest: 2, rounds: 2 }, 0, Infinity)), '0w 2b 3b 4b 5r 6b 7w 9b 10b 11b 12f');
  assert.equal(show(planCues(tabata, 8 * S, 10 * S)), '9b 10w', '途中からは、その時刻より後の合図だけ');
});

/** 予約した音を記録する、Web Audio の代わり */
function fakeAudio() {
  const booked: { cue: Cue; at: number; stopped: boolean }[] = [];
  const play = (cue: Cue, at: number) => {
    const item = { cue, at, stopped: false };
    booked.push(item);
    return () => { item.stopped = true; };
  };
  return { booked, play, pending: (now: number) => booked.filter((b) => !b.stopped && b.at > now) };
}

test('予約帳：5分先までを予約し、同じ合図は二度予約しない', () => {
  const audio = fakeAudio();
  const book = new CueBook(audio.play);
  const s: Settings = { prep: 10, work: 30, rest: 30, rounds: 10 };
  const state = start(IDLE, s, T0);
  book.update(state, s, T0);
  const first = audio.booked.length;
  assert.ok(audio.booked.every((b) => b.at <= T0 + HORIZON));
  // 5分（300秒）先までで最後の合図は、280秒の休憩の始まり（307〜309秒のピッはまだ予約しない）
  assert.deepEqual([audio.booked.at(-1)!.at - T0, audio.booked.at(-1)!.cue.kind], [280 * S, 'rest']);
  book.update(state, s, T0 + 500);
  assert.equal(audio.booked.length, first, '二度予約しない');
  book.update(state, s, T0 + 200 * S);
  assert.ok(audio.booked.length > first, '時間が進むと先の合図を足す');
  assert.equal(new Set(audio.booked.map((b) => b.at + b.cue.kind)).size, audio.booked.length);
});

test('一時停止・リセット・設定の変更：予約済みの合図をすべて取り消し、止めたあとに鳴らない', () => {
  const audio = fakeAudio();
  const book = new CueBook(audio.play);
  let state = start(IDLE, tabata, T0);
  book.update(state, tabata, T0);
  assert.ok(audio.pending(T0).length > 20);

  // 一時停止
  state = pause(state, tabata, T0 + 25 * S);
  book.update(state, tabata, T0 + 25 * S);
  assert.equal(audio.pending(T0 + 25 * S).length, 0, '一時停止のあとに鳴る予約がない');
  assert.equal(book.size, 0);

  // 再開すると、続きの合図をずらした時刻で予約し直す
  state = start(state, tabata, T0 + 100 * S);
  book.update(state, tabata, T0 + 100 * S);
  const pending = audio.pending(T0 + 100 * S);
  assert.equal(pending[0]!.at, T0 + 100 * S + 2 * S, '再開後の最初の合図は運動の残り5秒の3秒前');
  assert.equal(pending[0]!.cue.kind, 'beep');

  // リセット
  book.cancelAll();
  state = reset();
  book.update(state, tabata, T0 + 101 * S);
  assert.equal(audio.pending(T0 + 101 * S).length, 0, 'リセットのあとに鳴る予約がない');

  // 設定の変更（画面では、変えたらリセットして取り消す）
  state = start(IDLE, tabata, T0 + 200 * S);
  book.update(state, tabata, T0 + 200 * S);
  assert.ok(audio.pending(T0 + 200 * S).length > 0);
  book.cancelAll();
  assert.equal(audio.pending(T0 + 200 * S).length, 0, '設定を変えたあとに鳴る予約がない');
});

test('完了したら予約は残らない', () => {
  const audio = fakeAudio();
  const book = new CueBook(audio.play);
  const s: Settings = { prep: 0, work: 5, rest: 0, rounds: 1 };
  let state = start(IDLE, s, T0);
  book.update(state, s, T0);
  state = settle(state, s, T0 + 10 * S);
  book.update(state, s, T0 + 10 * S);
  assert.equal(book.size, 0);
});

// ---- 設定・共有URL ----

test('設定：範囲の外や壊れた値は直す', () => {
  assert.deepEqual(sanitizeSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(sanitizeSettings({ prep: -5, work: 1, rest: 99999, rounds: 0 }), { prep: 0, work: 5, rest: 1800, rounds: 1 });
  assert.deepEqual(sanitizeSettings({ prep: '15', work: 20.4, rest: 'x', rounds: 120 }), { prep: 15, work: 20, rest: 10, rounds: 99 });
  assert.equal(LIMITS.work[1], 1800);
});

test('よく使う設定：タバタ式は20秒・10秒×8回', () => {
  assert.deepEqual(PRESETS[0], { id: 'tabata', work: 20, rest: 10, rounds: 8 });
  assert.equal(presetOf(tabata), 'tabata');
  assert.equal(presetOf({ ...tabata, rounds: 9 }), null);
  assert.equal(presetOf({ prep: 0, work: 40, rest: 20, rounds: 10 }), '40-20');
});

test('共有URL：#i=運動-休憩-回数-準備（秒）', () => {
  assert.equal(formatSettingsHash(tabata), 'i=20-10-8-10');
  assert.deepEqual(parseSettingsHash('#i=20-10-8-10'), tabata);
  assert.deepEqual(parseSettingsHash('#i=45-15-12-0'), { prep: 0, work: 45, rest: 15, rounds: 12 });
  assert.equal(parseSettingsHash('#i=3-10-8-10'), null, '運動は5秒から');
  assert.equal(parseSettingsHash('#i=20-10-0-10'), null);
  assert.equal(parseSettingsHash('#p=25-5-15-4'), null);
  assert.equal(parseSettingsHash(''), null);
});

test('表示：60秒未満は秒だけ、それ以上は分:秒', () => {
  assert.equal(formatBig(17_000), '17');
  assert.equal(formatBig(16_001), '17');
  assert.equal(formatBig(60_000), '1:00');
  assert.equal(formatBig(0), '0');
  assert.equal(formatClock(230_000), '3:50');
});

// ---- タップ ----

test('タップの判定：スクロール・スワイプ・長押しはタップにしない', () => {
  const down = { x: 100, y: 200, time: 0, scrollY: 0 };
  assert.equal(isTap(down, { x: 103, y: 204, time: 150, scrollY: 0 }), true);
  assert.equal(isTap(down, { x: 100, y: 260, time: 200, scrollY: 0 }), false, '縦にスワイプ');
  assert.equal(isTap(down, { x: 160, y: 200, time: 200, scrollY: 0 }), false, '横にスワイプ');
  assert.equal(isTap(down, { x: 100, y: 200, time: 200, scrollY: 40 }), false, 'ページがスクロールした');
  assert.equal(isTap(down, { x: 100, y: 200, time: 900, scrollY: 0 }), false, '長押し');
});
