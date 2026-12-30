// インターバルタイマーの画面を動かす。時間の計算と合図の予約は engine.ts、音は sound.ts。
//
// - 残り時間は「今 − 始めた時刻」から毎回出す（engine.ts）。画面の更新は、残りの秒が変わる瞬間だけ
// - 合図の音は5分先まで先に予約する（裏のタブでも時刻どおりに鳴る）。一時停止・リセット・設定の変更では、すべて取り消す
// - ページを開き直したときは自動で進めず、一時停止で表示する（engine.ts の restore）
import { format } from '../../shared/format.ts';
import { setupFullscreen } from '../../shared/fullscreen.ts';
import { SilentModeOverride, isAppleMobile } from '../../shared/silent-mode.ts';
import { load, save } from '../../shared/storage.ts';
import { setupWakeLock } from '../../shared/wake-lock.ts';
import {
  CueBook, LIMITS, PRESETS, elapsedAt, formatBig, formatClock, formatSettingsHash, isTap, parseSettingsHash, pause,
  positionAt, presetOf, reset, restore, sanitizeSettings, settle, start, totalOf,
  type PointerMark, type Settings, type TimerState,
} from './engine.ts';
import { IntervalAudio } from './sound.ts';
import type { IntervalConfig } from './types.ts';

const root = document.querySelector<HTMLElement>('[data-interval]')!;
const config = JSON.parse(root.dataset.interval!) as IntervalConfig;
const { interval: m, sound: ms, wake: mw, common } = config.messages;
const must = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-el="${name}"]`)!;
const say = (node: HTMLElement, text: string) => {
  node.textContent = text;
  node.hidden = !text;
};
const setText = (node: HTMLElement, text: string) => {
  if (node.textContent !== text) node.textContent = text;
};

// ---- 保存 ----
const KEY = 'jihou:v1:interval:';
const SETTINGS_KEY = `${KEY}settings`;
const STATE_KEY = `${KEY}state`;
const SOUND_KEY = `${KEY}sound`;
/** 「マナーモードでも鳴らす」は時報・ポモドーロと共通 */
const SILENT_KEY = 'jihou:v1:silent';

const message = must('message');
let settings: Settings = sanitizeSettings(load(SETTINGS_KEY));
const shared = parseSettingsHash(location.hash);
if (shared) {
  settings = shared;
  save(SETTINGS_KEY, settings);
}
let state: TimerState = shared ? reset() : restore(load(STATE_KEY), settings, Date.now());
const saveState = () => save(STATE_KEY, state);
saveState();
if (shared) {
  say(message, format(m.sharedLoaded, { work: duration(settings.work), rest: duration(settings.rest), rounds: settings.rounds }));
} else if (state.restored) {
  say(message, m.restored);
}

function duration(seconds: number): string {
  const min = Math.floor(seconds / 60);
  const sec = seconds % 60;
  if (min === 0) return format(m.seconds, { s: sec });
  return format(sec ? m.minutesSeconds : m.minutes, { m: min, s: sec });
}

// ---- 音 ----
const savedSound = load<{ enabled?: boolean; volume?: number }>(SOUND_KEY) ?? {};
const audio = new IntervalAudio(
  {
    enabled: savedSound.enabled !== false,
    volume: typeof savedSound.volume === 'number' ? Math.min(1, Math.max(0, savedSound.volume)) : 0.7,
  },
  () => {
    renderSound();
    // 音が止まった（ほかのアプリの音・着信など）ときは予約を捨て、また鳴らせるようになったら予約し直す
    if (!audio.running) book.cancelAll();
    else book.update(state, settings, Date.now());
  },
);
const book = new CueBook(audio.play);
const saveSound = () => save(SOUND_KEY, { enabled: audio.enabled, volume: audio.volume });

const appleMobile = isAppleMobile();
const silentMode = new SilentModeOverride();
const silentInput = must<HTMLInputElement>('silent');
let silentPref = appleMobile && (load<boolean>(SILENT_KEY) ?? false);
must('silent-box').hidden = !appleMobile;
silentInput.checked = silentPref;
let silentHint = false;

/** ボタン操作の中で呼ぶ。音を出せる状態にする（「マナーモードでも鳴らす」も、ここで有効にする） */
function unlockAudio(forTest = false) {
  if (silentPref && (audio.enabled || forTest)) silentMode.engage();
  else silentMode.release();
  if ((audio.enabled || forTest) && audio.needsGesture) void audio.unlock();
}

// ---- 表示 ----
const faceEl = must<HTMLButtonElement>('face');
const phaseEl = must('phase');
const timeEl = must('time');
const infoEl = must('info');
const nextEl = must('next');
const hintEl = must('hint');
const startButton = must<HTMLButtonElement>('start');
const baseTitle = document.title;

function render() {
  const now = Date.now();
  const total = totalOf(settings);
  const done = state.status === 'done';
  const pos = positionAt(settings, elapsedAt(state, settings, now));
  const seg = pos.segment;
  root.dataset.phase = seg.phase;
  root.dataset.status = state.status;

  const time = done ? m.done : formatBig(pos.remaining);
  setText(timeEl, time);
  timeEl.classList.toggle('is-long', !done && time.length > 3);
  setText(phaseEl, done ? m.doneSub : m.phases[seg.phase]);
  const rounds = settings.rounds;
  const where = seg.phase === 'prep' ? format(m.allRounds, { total: rounds }) : format(m.round, { n: seg.round, total: rounds });
  setText(infoEl, state.status === 'idle' || done
    ? `${format(m.allRounds, { total: rounds })} ・ ${format(m.total, { time: formatClock(total) })}`
    : `${where} ・ ${format(m.totalLeft, { time: formatClock(pos.totalRemaining) })}`);
  const next = pos.next;
  setText(nextEl, done ? '\u00a0'
    : !next ? m.nextFinish
    : next.phase === 'work' ? format(m.nextWork, { time: duration((next.end - next.start) / 1000), n: next.round })
    : format(m.next, { phase: m.phases[next.phase], time: duration((next.end - next.start) / 1000) }));
  setText(hintEl, state.status === 'running' ? m.tap.pause : state.status === 'paused' ? m.tap.resume : done ? m.tap.again : m.tap.start);
  setText(startButton, state.status === 'running' ? m.pause
    : state.status === 'paused' ? (state.restored ? m.restoredResume : m.resume)
    : done ? m.again : m.start);

  document.title = state.status === 'running'
    ? format(m.docTitle, { time: formatBig(pos.remaining), phase: m.phases[seg.phase], round: seg.round ? ` ${seg.round}/${rounds}` : '' })
    : state.status === 'paused'
      ? format(m.docTitlePaused, { time: formatBig(pos.remaining), phase: m.phases[seg.phase] })
      : baseTitle;
}

// ---- 1秒ごとの更新（残りの秒が変わる瞬間に合わせる） ----
let tickTimer = 0;
function tick() {
  clearTimeout(tickTimer);
  const now = Date.now();
  const settled = settle(state, settings, now);
  if (settled !== state) {
    state = settled;
    saveState();
  }
  book.update(state, settings, now);
  render();
  if (state.status !== 'running') return;
  const remaining = positionAt(settings, elapsedAt(state, settings, now)).remaining;
  tickTimer = window.setTimeout(tick, document.hidden ? 1000 : (remaining % 1000 || 1000) + 5);
}
document.addEventListener('visibilitychange', tick);

// ---- 操作 ----
function toggle() {
  unlockAudio();
  if (appleMobile && audio.enabled && !silentPref) silentHint = true;
  say(message, '');
  const now = Date.now();
  if (state.status === 'running') {
    state = pause(state, settings, now);
    book.cancelAll();
  } else {
    state = start(state, settings, now);
  }
  saveState();
  tick();
  renderSound();
}
startButton.addEventListener('click', toggle);
must('reset').addEventListener('click', () => {
  say(message, '');
  book.cancelAll();
  state = reset();
  saveState();
  tick();
});

// 「どこをタップしても一時停止」：タイマーの面（全画面では画面全体）。スクロール・スワイプ・長押しはタップにしない
let down: (PointerMark & { id: number }) | null = null;
const mark = (e: PointerEvent): PointerMark => ({ x: e.clientX, y: e.clientY, time: e.timeStamp, scrollY: window.scrollY });
const tapTarget = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.closest('[data-el="face"]')) return true;
  // 全画面では、ボタン以外のどこを押してもよい
  return root.classList.contains('is-full') && !el.closest('button, a, input, select, summary, label');
};
root.addEventListener('pointerdown', (e) => {
  down = e.isPrimary && e.button === 0 && tapTarget(e.target) ? { ...mark(e), id: e.pointerId } : null;
});
root.addEventListener('pointerup', (e) => {
  const start = down;
  down = null;
  if (!start || e.pointerId !== start.id || !tapTarget(e.target)) return;
  if (isTap(start, mark(e))) toggle();
});
root.addEventListener('pointercancel', () => { down = null; });
// スクロールが始まったら、そのタッチはタップにしない
window.addEventListener('scroll', () => { down = null; }, { passive: true });
// キーボードで面のボタンを押したとき（Enter・スペース）。マウス・指のクリックは pointerup で扱う
faceEl.addEventListener('click', (e) => {
  if (e.detail === 0) toggle();
});

// スペースキーで開始・一時停止（入力欄やボタンを操作しているときは、そちらを優先する）
document.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest('input, textarea, select, button, summary, a, [contenteditable]')) return;
  e.preventDefault();
  toggle();
});

// ---- 設定 ----
const inputs = [...root.querySelectorAll<HTMLInputElement>('[data-setting]')];
const presetButtons = [...root.querySelectorAll<HTMLButtonElement>('[data-preset]')];
const totalEl = must('total');

function renderSettings() {
  for (const input of inputs) {
    const key = input.dataset.setting as keyof Settings;
    if (document.activeElement !== input || Number(input.value) !== settings[key]) input.value = String(settings[key]);
  }
  const preset = presetOf(settings);
  for (const b of presetButtons) b.setAttribute('aria-pressed', String(b.dataset.preset === preset));
  setText(totalEl, format(m.total, { time: formatClock(totalOf(settings)) }));
}

/** 設定を変えたら、動いていても最初に戻し、予約済みの合図をすべて取り消す */
function applySettings(next: Settings) {
  const changed = (Object.keys(next) as (keyof Settings)[]).some((k) => next[k] !== settings[k]);
  settings = next;
  save(SETTINGS_KEY, settings);
  if (changed) {
    book.cancelAll();
    const wasActive = state.status === 'running' || state.status === 'paused';
    state = reset();
    saveState();
    say(message, wasActive ? m.settings.changed : '');
  }
  renderSettings();
  tick();
}

for (const input of inputs) {
  input.addEventListener('change', () => {
    const key = input.dataset.setting as keyof Settings;
    applySettings(sanitizeSettings({ ...settings, [key]: input.value }, settings));
  });
}
for (const button of root.querySelectorAll<HTMLButtonElement>('[data-step]')) {
  button.addEventListener('click', () => {
    const key = button.dataset.step as keyof Settings;
    const by = Number(button.dataset.by);
    // 5秒きざみにそろえる（7秒から＋なら10秒）
    const current = settings[key];
    const stepped = Math.abs(by) === 1 ? current + by : by > 0 ? Math.floor(current / by) * by + by : Math.ceil(current / -by) * -by + by;
    const [min, max] = LIMITS[key];
    applySettings({ ...settings, [key]: Math.min(max, Math.max(min, stepped)) });
  });
}
for (const button of presetButtons) {
  button.addEventListener('click', () => {
    const p = PRESETS.find((x) => x.id === button.dataset.preset)!;
    applySettings({ ...settings, work: p.work, rest: p.rest, rounds: p.rounds });
  });
}

// ---- 共有URL ----
const urlBox = must('url-box');
const urlInput = must<HTMLInputElement>('url');
must('share').addEventListener('click', async () => {
  const url = new URL(location.href);
  url.hash = formatSettingsHash(settings);
  urlInput.value = url.href;
  try {
    await navigator.clipboard.writeText(url.href);
    urlBox.hidden = true;
    say(message, m.copied);
  } catch {
    urlBox.hidden = false;
    urlInput.select();
    say(message, m.copyFailed);
  }
});

// ---- 音の設定 ----
const soundButton = must<HTMLButtonElement>('sound');
const soundNote = must('sound-note');
const resumeButton = must<HTMLButtonElement>('resume');
resumeButton.addEventListener('click', () => unlockAudio());
const volumeInput = must<HTMLInputElement>('volume');
volumeInput.value = String(Math.round(audio.volume * 100));

function renderSound() {
  const s = audio.state;
  // 音が止まっていても、タイマーを動かしていないうちは「開始」で有効になるので、ONと表示する
  const needsAction = s === 'blocked' && state.status === 'running';
  soundButton.textContent = needsAction ? m.sound.unlock : s === 'off' ? m.sound.off : m.sound.on;
  soundButton.setAttribute('aria-pressed', String(s !== 'off' && s !== 'unsupported'));
  soundButton.disabled = s === 'unsupported';
  resumeButton.hidden = !(needsAction && audio.lost);
  say(soundNote,
    s === 'unsupported' ? m.sound.unsupported
    : needsAction ? (audio.lost ? '' : m.sound.blocked)
    : s === 'on' && silentHint && !silentPref ? ms.silentHint
    : '');
}
soundButton.addEventListener('click', () => {
  if (audio.enabled && (audio.running || state.status !== 'running')) {
    audio.enabled = false;
    book.cancelAll();
  } else {
    audio.enabled = true;
    if (appleMobile && !silentPref) silentHint = true;
  }
  unlockAudio();
  saveSound();
  renderSound();
  book.update(state, settings, Date.now());
});
volumeInput.addEventListener('change', () => {
  audio.volume = Math.min(1, Math.max(0, Number(volumeInput.value) / 100));
  saveSound();
  // 予約済みの音は前の音量なので、予約し直す
  book.cancelAll();
  book.update(state, settings, Date.now());
});
silentInput.addEventListener('change', () => {
  silentPref = silentInput.checked;
  save(SILENT_KEY, silentPref);
  unlockAudio();
  renderSound();
});
must('test').addEventListener('click', () => {
  unlockAudio(true);
  void audio.test();
});

// ---- 全画面・画面を消さない ----
setupFullscreen(root, must<HTMLButtonElement>('fullscreen'), { enter: common.fullscreen, exit: common.exitFullscreen });
setupWakeLock(must<HTMLButtonElement>('wake'), must('wake-note'), mw, { initial: true });

// ---- はじめ ----
if (import.meta.env.DEV) Object.assign(window, { __interval: { get state() { return state; }, get settings() { return settings; }, book } });
renderSettings();
renderSound();
tick();
