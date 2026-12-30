import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planChimes } from '../src/shared/chime.ts';
import { TRACK_TAIL_MS } from '../src/shared/chime-track.ts';
import { LEAD_MS, TrackPlayer } from '../src/shared/track-player.ts';

const T0 = Date.UTC(2026, 11, 30, 0, 55, 0, 500);
const RELEASE = Date.UTC(2026, 11, 30, 1, 0, 0);

/** 仮の時計と仮の <audio>。時間は sleep で進める */
function setup({ latency = 250, seekLatency = 80 } = {}) {
  const world = { now: T0, hidden: false, seeks: 0, states: [] as string[], wavs: 0, refuse: false, frozen: false };
  const handlers: Record<string, (() => void)[]> = {};
  const el = {
    paused: true, ended: false, seeking: false, base: 0, since: 0,
    get currentTime() {
      return this.paused || world.frozen ? this.base : this.base + Math.max(0, world.now - this.since) / 1000;
    },
    set currentTime(value: number) { world.seeks++; this.base = value; this.since = world.now + seekLatency; },
    set src(_: string) { this.base = 0; this.paused = true; },
    setAttribute() {}, removeAttribute() {}, load() {},
    addEventListener(name: string, fn: () => void) { (handlers[name] ??= []).push(fn); },
    play() {
      if (world.refuse) return Promise.reject(new Error('NotAllowedError'));
      this.paused = false;
      this.since = world.now + latency;
      return Promise.resolve();
    },
    pause() { this.base = this.currentTime; this.paused = true; },
  };
  const track = new TrackPlayer({
    now: () => world.now,
    onChange: () => world.states.push(track.state),
    audio: () => el as unknown as HTMLAudioElement,
    toUrl: () => { world.wavs++; return 'blob:test'; },
    sleep: async (ms) => { world.now += ms; await new Promise((r) => setImmediate(r)); },
    hidden: () => world.hidden,
  });
  const fire = (name: string) => handlers[name]?.forEach((fn) => fn());
  const until = async (state: string) => { for (let i = 0; i < 2000 && track.state !== state; i++) await new Promise((r) => setImmediate(r)); assert.equal(track.state, state); };
  const start = (minute = false) => {
    const endAt = RELEASE + TRACK_TAIL_MS;
    track.prepare(planChimes(world.now, endAt, { minute, release: 10 }, RELEASE), endAt);
  };
  /** 音声の位置が示す時刻と、正しい時刻の差 */
  const drift = (startedAt = T0) => el.currentTime * 1000 - (world.now - (startedAt - 2000));
  return { world, el, track, fire, until, start, drift };
}

test('再生が進み始めてから位置を測り、20ms 以内に合わせる', async () => {
  const s = setup();
  s.start();
  assert.equal(s.track.state, 'starting');
  await s.until('ready');
  assert.ok(Math.abs(s.drift()) <= 20, `${s.drift()}`);
  assert.deepEqual(s.world.states, ['starting', 'ready']);
});

test('二重に鳴らさない：音声が受け持つ時刻だけ owns になる', async () => {
  const s = setup();
  assert.equal(s.track.owns(RELEASE), false, '流す前');
  s.start(true);
  assert.equal(s.track.owns(T0 + LEAD_MS - 1), false, '位置を合わせている間の音は、これまでの方法で鳴らす');
  assert.equal(s.track.owns(RELEASE), true);
  assert.equal(s.track.owns(RELEASE + TRACK_TAIL_MS), false);
  await s.until('ready');
  s.el.pause();
  s.fire('pause');
  assert.equal(s.track.state, 'stopped');
  assert.equal(s.track.owns(RELEASE), false, '止まったら、これまでの方法に戻す');
});

test('着信などで止まったら、戻ったときに今の時刻の位置から流し直す（作り直さない）', async () => {
  const s = setup();
  s.start();
  await s.until('ready');
  s.world.hidden = true;
  s.el.pause();
  s.fire('pause');
  s.world.now += 60_000;
  s.track.check();
  assert.equal(s.track.state, 'stopped');
  assert.equal(s.world.wavs, 1);
  s.world.hidden = false;
  s.track.back();
  await s.until('ready');
  assert.ok(Math.abs(s.drift()) <= 20, `${s.drift()}`);
  assert.equal(s.world.wavs, 1);
});

test('操作なしで再生できないときは stopped（ボタンを出す）。押すと再開する', async () => {
  const s = setup();
  s.world.refuse = true;
  s.start();
  await s.until('stopped');
  s.track.back();
  await s.until('stopped');
  s.world.refuse = false;
  s.track.resume();
  await s.until('ready');
});

test('再生中のはずなのに位置が進まないときは、止まったとみなす', async () => {
  const s = setup();
  s.start();
  await s.until('ready');
  s.track.check();
  s.el.base = s.el.currentTime;
  s.world.frozen = true;
  s.track.check();
  s.world.now += 3000;
  s.track.check();
  assert.equal(s.track.state, 'stopped');
});

test('時計が測り直されたら合わせ直す。裏にいる間は触らない', async () => {
  const s = setup();
  s.start();
  await s.until('ready');
  const seeks = s.world.seeks;
  s.world.hidden = true;
  s.world.now += 11_000;
  s.el.since += 120; // 音声が 120ms 遅れた
  s.track.check();
  assert.equal(s.world.seeks, seeks);
  s.world.hidden = false;
  s.track.back();
  s.track.check();
  for (let i = 0; i < 200; i++) await new Promise((r) => setImmediate(r));
  assert.equal(s.track.state, 'ready');
  assert.ok(Math.abs(s.drift()) <= 20, `${s.drift()}`);
});

test('発売時刻を過ぎて流し終わったら、元に戻る', async () => {
  const s = setup();
  s.start();
  await s.until('ready');
  s.world.now = RELEASE + TRACK_TAIL_MS;
  s.el.ended = true;
  s.fire('pause');
  assert.equal(s.track.state, 'ready', '終わりの pause は、止まったとみなさない');
  s.fire('ended');
  assert.equal(s.track.state, 'none');
});

test('時計が音声の始まりより前に戻ったら、作り直しが必要だと分かる', () => {
  const s = setup();
  s.start();
  assert.equal(s.track.outOfRange, false);
  s.world.now -= 5000;
  assert.equal(s.track.outOfRange, true);
});
