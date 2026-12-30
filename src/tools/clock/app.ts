// 時計の画面を動かす。時刻の補正は shared/sync-client.ts、音は shared/sound.ts、計算は shared/*.ts。
//
// 負荷を抑える工夫
// - 画面の更新は 0.1秒の桁が変わる瞬間だけ（1秒に10回）。変わった数字だけを書き換える
// - タブが裏にあるときは画面を書き換えず、時報音の予約だけ続ける
// - サーバーへの問い合わせは数分に1回（sync-client.ts）
import { TRACK_TAIL_MS, trackWindow } from '../../shared/chime-track.ts';
import { planChimes, sanitizeChime, type ChimeSettings } from '../../shared/chime.ts';
import { countdown, formatReleaseHash, parseReleaseHash } from '../../shared/countdown.ts';
import { format } from '../../shared/format.ts';
import { setupFullscreen } from '../../shared/fullscreen.ts';
import { jstParts, nextJstTime, pad2, parseJstInput, toJstInput, type JstParts } from '../../shared/jst.ts';
import { SilentModeOverride, isAppleMobile } from '../../shared/silent-mode.ts';
import { ChimePlayer } from '../../shared/sound.ts';
import { load, save } from '../../shared/storage.ts';
import { TimeSync } from '../../shared/sync-client.ts';
import { TrackPlayer } from '../../shared/track-player.ts';
import { setupWakeLock } from '../../shared/wake-lock.ts';
import { wallNow } from '../../shared/wall.ts';
import type { ClockConfig } from './types.ts';

const root = document.querySelector<HTMLElement>('[data-clock]')!;
const config = JSON.parse(root.dataset.clock!) as ClockConfig;
const { clock: mc, sound: ms, countdown: mcd, wake: mw, common } = config.messages;
const el = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-el="${name}"]`);
const must = <T extends HTMLElement = HTMLElement>(name: string) => el<T>(name)!;

// ---- 保存（自動保存：発売時刻はサイト共通、音の設定はページごと） ----
const RELEASE_KEY = 'jihou:v1:release';
const CHIME_KEY = `jihou:v1:chime:${config.slug || 'top'}`;
const SOUND_KEY = 'jihou:v1:sound';
const ANALOG_KEY = 'jihou:v1:analog';
const SILENT_KEY = 'jihou:v1:silent';
/** 発売時刻を過ぎてからこれだけたった保存値は、開いたときに消す */
const RELEASE_KEEP_MS = 60 * 60_000;

function loadRelease(): number | null {
  const saved = load<{ at: number }>(RELEASE_KEY);
  return saved && Number.isFinite(saved.at) && saved.at > wallNow() - RELEASE_KEEP_MS ? saved.at : null;
}

let release = loadRelease();
let chime: ChimeSettings = sanitizeChime(load(CHIME_KEY), config.chime);

// ---- 時刻の補正 ----
const sync = new TimeSync(() => {
  renderStatus(performance.now());
  // 基準が変わったので、時報音を予約し直す
  player.cancel();
  // 時計が大きく戻って音声の範囲を外れたら、作り直す（裏にいる間は作り直さない）
  if (track.outOfRange && !document.hidden) prepareTrack();
  restartTick();
});

// ---- 時計の表示 ----
const digits = { h: must('h'), m: must('m'), s: must('s'), t: must('t') };
const dateEl = must('date');
const readoutEl = el('readout');
const analogBox = must('analog-box');
const hands = { h: must('hand-h'), m: must('hand-m'), s: must('hand-s') };
const statusEl = must('status');
const deviceEl = must('device');
let last: Partial<JstParts> = {};

const setText = (node: HTMLElement, text: string) => {
  if (node.textContent !== text) node.textContent = text;
};

function render(now: number, perf: number) {
  const p = jstParts(now);
  if (p.tenth !== last.tenth) digits.t.textContent = String(p.tenth);
  if (p.second !== last.second) {
    digits.s.textContent = pad2(p.second);
    onSecond(p, perf);
  }
  if (p.minute !== last.minute) digits.m.textContent = pad2(p.minute);
  if (p.hour !== last.hour) digits.h.textContent = pad2(p.hour);
  if (p.day !== last.day) {
    dateEl.textContent = format(mc.date, { y: p.year, m: p.month, d: p.day, w: mc.weekdays[p.weekday]! });
  }
  last = p;
  renderCountdown(now);
}

/** 1秒に1回でよい表示 */
function onSecond(p: JstParts, perf: number) {
  if (readoutEl) {
    readoutEl.textContent = format(mc.readout, { ampm: p.hour < 12 ? mc.am : mc.pm, h: p.hour % 12, m: p.minute, s: p.second });
  }
  if (!analogBox.hidden) {
    hands.h.setAttribute('transform', `rotate(${(p.hour % 12) * 30 + p.minute * 0.5})`);
    hands.m.setAttribute('transform', `rotate(${p.minute * 6 + p.second * 0.1})`);
    hands.s.setAttribute('transform', `rotate(${p.second * 6})`);
  }
  renderStatus(perf);
  if (config.background) renderSound(); // 30分前になったら、準備のボタンを出す
}

/** 誤差を 0.01秒単位で切り上げて表示する */
const formatError = (ms: number) => (Math.max(1, Math.ceil(ms / 10)) / 100).toFixed(2);

function renderStatus(perf: number) {
  const status = sync.status;
  statusEl.dataset.state = status;
  const error = sync.error(perf);
  setText(statusEl, format(mc.status[status], { error: error === null ? '' : formatError(error) }));
  const offset = sync.deviceOffset(perf);
  let text = mc.device.unknown;
  if (offset !== null) {
    const seconds = (Math.abs(offset) / 1000).toFixed(1);
    text = Math.abs(offset) < 100 ? mc.device.same : format(offset > 0 ? mc.device.ahead : mc.device.behind, { offset: seconds });
  }
  setText(deviceEl, text);
}

// ---- 発売時刻の秒読み ----
const cdBox = must('cd');
const cdTarget = must('cd-target');
const cdMain = must('cd-main');
const cdNum = must('cd-num');
const cdUnit = must('cd-unit');
const cdSub = must('cd-sub');
const cdDate = must<HTMLInputElement>('cd-date');
const cdTime = must<HTMLInputElement>('cd-time');
const cdMessage = must('cd-message');
const cdUrlBox = must('cd-url-box');
const cdUrl = must<HTMLInputElement>('cd-url');

const durationText = (minutes: number, seconds: number) =>
  minutes > 0 ? `${minutes}${mcd.minutes}${pad2(seconds)}${mcd.seconds}` : `${seconds}${mcd.seconds}`;

function renderCountdown(now: number) {
  const c = countdown(release, now);
  cdBox.hidden = c.phase === 'none';
  if (cdBox.dataset.phase !== c.phase) cdBox.dataset.phase = c.phase;
  let main = '';
  let num = '';
  let unit = '';
  let sub = '';
  if (c.phase === 'waiting') {
    const hm = c.days > 0
      ? `${c.days}${mcd.days}${c.hours}${mcd.hours}${pad2(c.minutes)}${mcd.minutes}${pad2(c.seconds)}${mcd.seconds}`
      : c.hours > 0
        ? `${c.hours}${mcd.hours}${pad2(c.minutes)}${mcd.minutes}${pad2(c.seconds)}${mcd.seconds}`
        : durationText(c.minutes, c.seconds);
    main = `${mcd.remain} ${hm}`;
  } else if (c.phase === 'final') {
    num = String(c.total);
    unit = mcd.final;
  } else if (c.phase === 'done') {
    main = mcd.done;
    sub = format(mcd.elapsed, { time: durationText(Math.floor(c.elapsed / 60), c.elapsed % 60) });
  }
  setText(cdMain, main);
  setText(cdNum, num);
  setText(cdUnit, unit);
  setText(cdSub, sub);
}

function renderTarget() {
  if (release === null) return setText(cdTarget, '');
  const p = jstParts(release);
  setText(cdTarget, format(mcd.target, {
    date: `${p.month}月${p.day}日（${mc.weekdays[p.weekday]}）`,
    time: `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`,
  }));
}

function say(node: HTMLElement, text: string) {
  node.textContent = text;
  node.hidden = !text;
}

/** 発売時刻を変える。fromUser のときは共有URLの # を外す（再読み込みで共有時の値に戻らないように） */
function setRelease(value: number | null, { fromUser = true, fillInputs = true } = {}) {
  release = value;
  save(RELEASE_KEY, value === null ? null : { at: value });
  if (fromUser && parseReleaseHash(location.hash) !== null) history.replaceState(null, '', location.pathname + location.search);
  if (fillInputs) fillInputsFrom(value);
  say(cdMessage, value !== null && value <= sync.now() ? mcd.past : '');
  cdUrlBox.hidden = true;
  renderTarget();
  player.cancel();
  prepareTrack();
  restartTick();
}

function fillInputsFrom(value: number | null) {
  if (value === null) {
    cdDate.value = toJstInput(sync.now()).date;
    cdTime.value = '';
    return;
  }
  const v = toJstInput(value);
  cdDate.value = v.date;
  cdTime.value = v.time;
}

function onInput() {
  if (!cdTime.value) return;
  if (!cdDate.value) cdDate.value = toJstInput(sync.now()).date;
  const value = parseJstInput(cdDate.value, cdTime.value);
  if (value !== null) setRelease(value, { fillInputs: false });
}
cdDate.addEventListener('change', onInput);
cdTime.addEventListener('change', onInput);

for (const button of root.querySelectorAll<HTMLButtonElement>('[data-preset]')) {
  button.addEventListener('click', () => {
    const [h, m] = button.dataset.preset!.split(':').map(Number) as [number, number];
    setRelease(nextJstTime(sync.now(), h, m));
  });
}
must('cd-clear').addEventListener('click', () => setRelease(null));
must('cd-share').addEventListener('click', async () => {
  if (release === null) return say(cdMessage, mcd.empty);
  const url = `${location.origin}${location.pathname}#${formatReleaseHash(release)}`;
  try {
    await navigator.clipboard.writeText(url);
    say(cdMessage, mcd.copied);
  } catch {
    say(cdMessage, mcd.copyFailed);
    cdUrl.value = url;
    cdUrlBox.hidden = false;
    cdUrl.select();
  }
});

/** 共有URL（#t=）があれば、保存した値より優先する */
function readHash() {
  const shared = parseReleaseHash(location.hash);
  if (shared === null) return;
  setRelease(shared, { fromUser: false });
  must<HTMLDetailsElement>('cd-panel').open = true;
  say(cdMessage, mcd.sharedLoaded);
}
addEventListener('hashchange', readHash);

// ---- 時報音 ----
const soundButton = must<HTMLButtonElement>('sound');
const soundNote = must('sound-note');
const player = new ChimePlayer(load<boolean>(SOUND_KEY) ?? false, () => {
  renderSound();
  restartTick();
});

// 「マナーモードでも鳴らす」（iPhone・iPad だけ表示。shared/silent-mode.ts）
const appleMobile = isAppleMobile();
const silentMode = new SilentModeOverride();

// 発売時刻の音は、ほかのタブ・アプリを表示している間も鳴るように、発売時刻まで続く1本の音声で鳴らす（チケットのページだけ）
const resumeButton = must<HTMLButtonElement>('resume');
const trackNote = el('track-note');
const track = new TrackPlayer({
  now: () => sync.now(),
  onChange: () => {
    player.cancel(); // 音声が受け持つ時刻が変わったので、予約し直す（二重に鳴らさない）
    if (track.active) silentMode.suspend();
    else applySilentMode();
    renderSound();
    restartTick();
  },
});
const trackNeed = () => (config.background && player.enabled ? trackWindow(sync.now(), chime, release) : 'none');

/** 発売時刻・設定・ON/OFF が変わったとき、音声を作り直す。できるだけボタン操作の中で呼ぶ */
function prepareTrack() {
  if (!config.background) return;
  if (trackNeed() === 'open') {
    const endAt = release! + TRACK_TAIL_MS;
    track.prepare(planChimes(sync.now(), endAt, chime, release), endAt);
  } else {
    track.stop();
  }
}

/** 止まった音を戻す。止まっていた音声は続きから、なければ作る */
function resumeSound() {
  if (player.needsGesture) void player.unlock();
  if (track.state === 'stopped') track.resume();
  else if (!track.active) prepareTrack();
}
resumeButton.addEventListener('click', resumeSound);
const silentInput = must<HTMLInputElement>('silent');
let silentPref = appleMobile && (load<boolean>(SILENT_KEY) ?? false);
must('silent-box').hidden = !appleMobile;
silentInput.checked = silentPref;
/** 時報音をONにしたとき、iPhone で「マナーモード中は鳴らない」ことを知らせる */
let silentHint = false;
let releaseTimer = 0;

/** ボタン操作の中で呼ぶ。設定がオンで、音を鳴らすときだけ「再生」の扱いにする（音楽を止めることがあるため） */
function applySilentMode(forTest = false) {
  clearTimeout(releaseTimer);
  if (track.active) silentMode.suspend(); // 音声を流している間は、それだけで「再生」の扱いになる
  else if (silentPref && (player.enabled || forTest)) silentMode.engage();
  else silentMode.release();
}

function renderSound() {
  const need = trackNeed();
  // 音声が受け持っている間は、Web Audio が止まっていても鳴る
  const state = track.active ? 'on' : player.state;
  soundButton.textContent = state === 'blocked' ? ms.unlock : state === 'on' ? ms.on : ms.off;
  soundButton.setAttribute('aria-pressed', String(state === 'on'));
  soundButton.disabled = state === 'unsupported';
  const stopped = player.lost || track.state === 'stopped';
  const text = (template: string) => {
    const p = jstParts(release ?? 0);
    return format(template, { time: `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}` });
  };
  // 止まったとき・発売の30分前になって音声を作れるようになったときに、大きなボタンを出す
  const prepare = state === 'on' && need === 'open' && track.state === 'none';
  resumeButton.hidden = track.active || !(stopped || prepare);
  setText(resumeButton, stopped ? ms.lost : text(ms.track.prepare));
  if (trackNote) {
    note(trackNote,
      track.state === 'starting' ? text(ms.track.starting)
      : track.state === 'ready' ? text(ms.track.ready)
      : state !== 'on' ? ''
      : need === 'near' ? text(ms.track.near)
      : need === 'early' ? ms.track.early
      : '');
  }
  note(soundNote,
    state === 'blocked' ? (stopped ? '' : ms.blocked)
    : state === 'unsupported' ? ms.unsupported
    : state === 'on' && silentHint && !silentPref && !track.active && !stopped ? ms.silentHint
    : '');
}
/** 毎秒呼んでも、変わったときだけ書き換える（読み上げが繰り返されないように） */
function note(node: HTMLElement, text: string) {
  if (node.textContent !== text || node.hidden === !!text) say(node, text);
}

soundButton.addEventListener('click', async () => {
  if (track.active || player.state === 'on') {
    player.setEnabled(false);
    track.stop();
    applySilentMode();
  } else {
    player.setEnabled(true);
    silentHint = appleMobile;
    applySilentMode(); // 音を出せる状態にする前に、扱いを切り替えておく
    prepareTrack();
    await player.unlock();
  }
  save(SOUND_KEY, player.enabled);
  renderSound();
});
must('sound-test').addEventListener('click', async () => {
  applySilentMode(true);
  await player.test();
  // 時報音がOFFのまま試したときは、鳴り終わったら元の扱いに戻す
  if (!player.enabled) releaseTimer = window.setTimeout(() => applySilentMode(), 5000);
});
silentInput.addEventListener('change', () => {
  silentPref = silentInput.checked;
  save(SILENT_KEY, silentPref);
  applySilentMode();
  renderSound();
});

// ブラウザが音を止めているときは、どこかを操作したついでに有効にする
const unlockOnGesture = (event: Event) => {
  // この2つのボタンは、押したときの表示どおりにボタン側で処理する
  if ([soundButton, resumeButton].some((button) => button.contains(event.target as Node))) return;
  if (silentPref && player.enabled && silentMode.needsGesture && !track.active) silentMode.engage();
  // iPhone で裏から戻ったあとの作り直しは、指を置いただけでは音を出せないので、押したときだけ行う
  if (player.state === 'blocked' || (player.needsGesture && event.type === 'click')) void player.unlock();
};
addEventListener('pointerdown', unlockOnGesture, { capture: true });
addEventListener('keydown', unlockOnGesture, { capture: true });
addEventListener('click', unlockOnGesture, { capture: true });

const minuteInput = must<HTMLInputElement>('chime-minute');
const releaseSelect = must<HTMLSelectElement>('chime-release');
minuteInput.checked = chime.minute;
releaseSelect.value = String(chime.release);
const onChimeChange = () => {
  chime = sanitizeChime({ minute: minuteInput.checked, release: Number(releaseSelect.value) }, chime);
  save(CHIME_KEY, chime);
  player.cancel();
  prepareTrack();
  restartTick();
};
minuteInput.addEventListener('change', onChimeChange);
releaseSelect.addEventListener('change', onChimeChange);

/** 表示中は数秒先まで、裏にあるときはタイマーが間引かれるので15分先まで予約しておく */
function pumpChimes(now: number, perf: number) {
  if (player.state !== 'on') return;
  const ahead = document.hidden ? 15 * 60_000 : 3000;
  player.schedule(planChimes(now, now + ahead, chime, release).filter(({ at }) => !track.owns(at)), (at) => perf + (at - now));
}

// ---- アナログ時計（時刻合わせのページだけ） ----
const analogButton = el<HTMLButtonElement>('analog');
if (config.analog && analogButton) {
  const apply = (on: boolean) => {
    analogBox.hidden = !on;
    root.classList.toggle('is-analog', on);
    analogButton.setAttribute('aria-pressed', String(on));
    last = {}; // 針をすぐに合わせる
  };
  apply(load<boolean>(ANALOG_KEY) ?? false);
  analogButton.addEventListener('click', () => {
    const on = !root.classList.contains('is-analog');
    apply(on);
    save(ANALOG_KEY, on);
    restartTick();
  });
}

// ---- 全画面・画面を消さない・測り直す ----
setupFullscreen(root, must<HTMLButtonElement>('fullscreen'), { enter: common.fullscreen, exit: common.exitFullscreen });
setupWakeLock(must<HTMLButtonElement>('wake'), must('wake-note'), mw);
must('resync').addEventListener('click', () => void sync.measure(5));

// ---- 時計を進める ----
let timer: ReturnType<typeof setTimeout> | undefined;

function tick() {
  const perf = performance.now();
  sync.check(perf);
  const now = sync.now(perf);
  if (!document.hidden) render(now, perf);
  track.check();
  pumpChimes(now, perf);
  // 次の 0.1秒の切り替わりの直後に起きる（裏にあるときは1秒ごと）
  timer = setTimeout(tick, document.hidden ? 1000 : 100 - (now % 100) + 1);
}

function restartTick() {
  clearTimeout(timer);
  tick();
}

document.addEventListener('visibilitychange', () => {
  last = {};
  if (!document.hidden) track.back();
  restartTick();
});
addEventListener('pageshow', (e) => { if (e.persisted) track.back(); });

fillInputsFrom(release);
renderTarget();
readHash();
renderSound();
player.tryResume();
sync.start();
restartTick();
