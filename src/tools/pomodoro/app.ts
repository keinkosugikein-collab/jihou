// ポモドーロの画面を動かす。時間の計算は engine.ts、音は sound.ts、記録は log.ts。
//
// 負荷と正確さの工夫
// - 残り時間は「終わる時刻 − 今」で毎回出す。タイマーの回数は数えないので、裏のタブで止まってもずれない
// - 画面の更新は秒の数字が変わる瞬間だけ（1秒に1回）
// - ラウンドの終わりには、1回だけのタイマーを予約する（くり返しのタイマーは裏のタブで間引かれやすいため）
// - 終わりの音は AudioContext の時計で先に予約するので、裏のタブでも時刻どおりに鳴る
import { format } from '../../shared/format.ts';
import { setupFullscreen } from '../../shared/fullscreen.ts';
import { SilentModeOverride, isAppleMobile } from '../../shared/silent-mode.ts';
import { load, save } from '../../shared/storage.ts';
import { setupWakeLock } from '../../shared/wake-lock.ts';
import {
  advance, formatRemaining, formatSettingsHash, parseSettingsHash, pause, remainingAt, reset,
  sanitizeSettings, sanitizeState, skip, start, type Phase, type Settings, type TimerState,
} from './engine.ts';
import { addEntries, sanitizeLog, summarize, type LogEntry } from './log.ts';
import { ALARM_KINDS, PomodoroAudio, type AlarmKind, type NoiseKind } from './sound.ts';
import type { PomodoroConfig } from './types.ts';

const root = document.querySelector<HTMLElement>('[data-pomodoro]')!;
const config = JSON.parse(root.dataset.pomodoro!) as PomodoroConfig;
const { pomodoro: m, sound: ms, wake: mw, common } = config.messages;
const el = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-el="${name}"]`);
const must = <T extends HTMLElement = HTMLElement>(name: string) => el<T>(name)!;
const say = (node: HTMLElement, text: string) => {
  node.textContent = text;
  node.hidden = !text;
};

// ---- 保存（この端末のブラウザにだけ） ----
const KEY = 'jihou:v1:pomodoro:';
const SETTINGS_KEY = `${KEY}settings`;
const STATE_KEY = `${KEY}state`;
const LOG_KEY = `${KEY}log`;
const TASK_KEY = `${KEY}task`;
const ALARM_KEY = `${KEY}alarm`;
const NOISE_KEY = `${KEY}noise`;
const NOTIFY_KEY = `${KEY}notify`;
/** 「マナーモードでも鳴らす」は時報のページと共通 */
const SILENT_KEY = 'jihou:v1:silent';

const message = must('message');
let settings: Settings = sanitizeSettings(load(SETTINGS_KEY));
const shared = parseSettingsHash(location.hash, settings);
if (shared) {
  settings = shared;
  save(SETTINGS_KEY, settings);
  const { focus, short, long, every } = shared;
  say(message, format(m.settings.sharedLoaded, { focus, short, long, every }));
}
let state: TimerState = sanitizeState(load(STATE_KEY), settings);
let log: LogEntry[] = sanitizeLog(load(LOG_KEY), Date.now());

function commit(next: TimerState) {
  state = next;
  save(STATE_KEY, state);
}

// ---- 音 ----
const savedAlarm = load<{ enabled?: boolean; kind?: AlarmKind; volume?: number }>(ALARM_KEY) ?? {};
const savedNoise = load<{ on?: boolean; kind?: NoiseKind; volume?: number }>(NOISE_KEY) ?? {};
const volume = (v: unknown, fallback: number) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : fallback);
let noiseOn = savedNoise.on === true;
let noiseKind: Exclude<NoiseKind, 'off'> = savedNoise.kind === 'white' ? 'white' : 'brown';
const audio = new PomodoroAudio(
  {
    alarmEnabled: savedAlarm.enabled ?? true,
    alarmKind: ALARM_KINDS.includes(savedAlarm.kind as AlarmKind) ? (savedAlarm.kind as AlarmKind) : 'jihou',
    alarmVolume: volume(savedAlarm.volume, 0.7),
    noiseVolume: volume(savedNoise.volume, 0.4),
  },
  () => {
    renderSound();
    scheduleAlarm();
    syncNoise();
  },
);
const saveAlarm = () => save(ALARM_KEY, { enabled: audio.alarmEnabled, kind: audio.alarmKind, volume: audio.alarmVolume });
const saveNoise = () => save(NOISE_KEY, { on: noiseOn, kind: noiseKind, volume: audio.noiseVolume });

// 「マナーモードでも鳴らす」（iPhone・iPad だけ。shared/silent-mode.ts）
const appleMobile = isAppleMobile();
const silentMode = new SilentModeOverride();
const silentInput = must<HTMLInputElement>('silent');
let silentPref = appleMobile && (load<boolean>(SILENT_KEY) ?? false);
must('silent-box').hidden = !appleMobile;
silentInput.checked = silentPref;
let silentHint = false;
let releaseTimer = 0;

/** ボタン操作の中で呼ぶ。音を出す設定のときだけ「再生」の扱いにする（音楽を止めることがあるため） */
function applySilentMode(forTest = false) {
  clearTimeout(releaseTimer);
  if (silentPref && (audio.alarmEnabled || noiseOn || forTest)) silentMode.engage();
  else silentMode.release();
}

/** ボタン操作の中で呼ぶ。音を出せる状態にする */
function unlockAudio() {
  applySilentMode();
  if ((audio.alarmEnabled || noiseOn) && audio.needsGesture) void audio.unlock();
}

/** 今のラウンドの終わりの音を予約する */
function scheduleAlarm() {
  if (state.status !== 'running') return audio.cancelAlarm();
  if (audio.hasAlarm(state.endsAt)) return;
  audio.scheduleAlarm(state.endsAt, performance.now() + (state.endsAt - Date.now()));
}

/** 環境音は、集中が動いている間だけ流す */
function syncNoise() {
  const play = noiseOn && state.phase === 'focus' && state.status === 'running';
  audio.setNoise(play ? noiseKind : 'off');
}

// ---- 通知（ボタンを押して許可した人だけ。iPhone・iPad は届かないので出さない） ----
const notifyButton = must<HTMLButtonElement>('notify');
const notifyNote = must('notify-note');
const notifySupported = 'Notification' in window && !appleMobile;
let notifyOn = notifySupported && load<boolean>(NOTIFY_KEY) === true && Notification.permission === 'granted';
notifyButton.hidden = !notifySupported;

function renderNotify() {
  notifyButton.textContent = notifyOn ? m.notify.on : m.notify.off;
  notifyButton.setAttribute('aria-pressed', String(notifyOn));
}
notifyButton.addEventListener('click', async () => {
  if (notifyOn) {
    notifyOn = false;
  } else if (Notification.permission === 'granted') {
    notifyOn = true;
  } else if (Notification.permission === 'denied') {
    say(notifyNote, m.notify.denied);
  } else {
    const result = await Notification.requestPermission();
    notifyOn = result === 'granted';
    say(notifyNote, result === 'denied' ? m.notify.denied : '');
  }
  if (notifyOn) say(notifyNote, '');
  save(NOTIFY_KEY, notifyOn);
  renderNotify();
});

function notifyEnded(phase: Phase) {
  if (!notifyOn || Notification.permission !== 'granted') return;
  // 画面を見ているときは音と表示で足りるので、別のタブ・アプリにいるときだけ出す
  if (!document.hidden && document.hasFocus()) return;
  const next = state.phase;
  try {
    const notice = new Notification(phase === 'focus' ? m.notify.focusEnd : m.notify.breakEnd, {
      body: format(m.notify.next, { phase: m.phases[next], minutes: settings[next] }),
      tag: 'jihou-pomodoro',
      icon: '/apple-touch-icon.png',
    });
    notice.addEventListener('click', () => {
      window.focus();
      notice.close();
    });
  } catch {
    /* 通知を出せない環境では何もしない（音と画面の表示で知らせる） */
  }
}

// ---- ラウンドを進める ----
let endTimer = 0;

/** 今の時刻までに終わったラウンドを進める（ページを開いたとき・戻ったとき・終わる時刻に呼ぶ） */
function processTime() {
  const now = Date.now();
  const result = advance(state, settings, now);
  if (result.state === state) return;
  commit(result.state);
  if (result.completed.length) {
    log = addEntries(log, result.completed, now);
    save(LOG_KEY, log);
  }
  if (result.pausedAway) {
    say(message, m.pausedAway);
  } else if (result.ended && now - result.ended.at < 10_000) {
    // その場で終わった：予約していなかったときは今鳴らす（予約していれば時刻どおりに鳴っている）
    if (!audio.hasAlarm(result.ended.at)) audio.scheduleAlarm(result.ended.at, performance.now());
    notifyEnded(result.ended.phase);
  }
  afterChange();
}

function afterChange() {
  clearTimeout(endTimer);
  if (state.status === 'running') {
    endTimer = window.setTimeout(processTime, Math.max(0, state.endsAt - Date.now()) + 20);
  }
  scheduleAlarm();
  syncNoise();
  render();
  renderSound();
  restartTick();
}

// ---- 表示 ----
const timeEl = must('time');
const roundEl = must('round');
const bar = must('bar');
const circumference = Number(bar.getAttribute('stroke-dasharray'));
const startButton = must<HTMLButtonElement>('start');
const summaryEl = must('summary');
const tabs = [...root.querySelectorAll<HTMLElement>('[data-tab]')];
const baseTitle = document.title;
let tickTimer = 0;

function render(now = Date.now()) {
  const left = remainingAt(state, now);
  const text = formatRemaining(left);
  if (timeEl.textContent !== text) timeEl.textContent = text;
  timeEl.classList.toggle('is-long', left >= 3_600_000);
  bar.setAttribute('stroke-dashoffset', (circumference * (1 - left / state.total)).toFixed(2));

  root.dataset.phase = state.phase;
  root.dataset.status = state.status;
  for (const tab of tabs) tab.classList.toggle('is-current', tab.dataset.tab === state.phase);
  roundEl.textContent = state.phase === 'focus'
    ? format(m.round, { n: state.done + 1, every: settings.every })
    : format(m.onBreak, { n: state.phase === 'long' ? 1 : state.done + 1 });
  startButton.textContent = state.status === 'running' ? m.pause : state.status === 'paused' ? m.resume : m.start;

  const phase = state.phase === 'focus' ? m.phases.focus : m.phases[state.phase];
  document.title = state.status === 'running' ? format(m.docTitle, { time: text, phase })
    : state.status === 'paused' ? format(m.docTitlePaused, { time: text, phase })
    : baseTitle;

  const sum = summarize(log, now);
  const summary = format(m.summary, { today: sum.today, minutes: sum.todayMinutes, week: sum.week });
  if (summaryEl.textContent !== summary) summaryEl.textContent = summary;
}

/** 秒の数字が変わる瞬間に描き直す。止まっているときは描き直さない */
function restartTick() {
  clearTimeout(tickTimer);
  if (state.status !== 'running') return;
  const left = remainingAt(state, Date.now());
  const delay = document.hidden ? 1000 : (left % 1000 || 1000) + 5;
  tickTimer = window.setTimeout(() => {
    render();
    restartTick();
  }, delay);
}

// ---- 操作 ----
startButton.addEventListener('click', () => {
  unlockAudio();
  if (appleMobile && audio.alarmEnabled && !silentPref) silentHint = true;
  say(message, '');
  const now = Date.now();
  commit(state.status === 'running' ? pause(state, now) : start(state, now));
  afterChange();
});
must('reset').addEventListener('click', () => {
  say(message, '');
  audio.cancelAlarm();
  commit(reset(state, settings));
  afterChange();
});
must('skip').addEventListener('click', () => {
  unlockAudio();
  say(message, '');
  audio.cancelAlarm();
  commit(skip(state, settings, Date.now()));
  afterChange();
});

// スペースキーで開始・一時停止（入力欄やボタンを操作しているときは、そちらを優先する）
document.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest('input, textarea, select, button, summary, a, [contenteditable]')) return;
  e.preventDefault();
  startButton.click();
});

// ---- 今やること ----
const taskInput = must<HTMLInputElement>('task');
taskInput.value = load<string>(TASK_KEY) ?? '';
taskInput.addEventListener('input', () => save(TASK_KEY, taskInput.value.slice(0, 60)));

// ---- 時間の設定 ----
const settingInputs = [...root.querySelectorAll<HTMLInputElement>('[data-setting]')];
const autoInput = must<HTMLInputElement>('auto');
function fillSettings() {
  for (const input of settingInputs) input.value = String(settings[input.dataset.setting as 'focus' | 'short' | 'long' | 'every']);
  autoInput.checked = settings.auto;
}
function onSettingsChange() {
  const values = Object.fromEntries(settingInputs.map((input) => [input.dataset.setting!, input.value]));
  settings = sanitizeSettings({ ...values, auto: autoInput.checked }, settings);
  save(SETTINGS_KEY, settings);
  fillSettings();
  // 止まっているラウンドは新しい長さにする（動いているラウンドはそのまま）
  commit(sanitizeState(state, settings));
  audio.cancelAlarm();
  afterChange();
}
for (const input of settingInputs) input.addEventListener('change', onSettingsChange);
autoInput.addEventListener('change', onSettingsChange);

const urlBox = must('url-box');
const urlInput = must<HTMLInputElement>('url');
const settingsMessage = must('settings-message');
must('share').addEventListener('click', async () => {
  const url = `${location.origin}${location.pathname}#${formatSettingsHash(settings)}`;
  urlInput.value = url;
  urlBox.hidden = false;
  try {
    await navigator.clipboard.writeText(url);
    say(settingsMessage, m.settings.copied);
  } catch {
    say(settingsMessage, m.settings.copyFailed);
    urlInput.select();
  }
});

// ---- 終了の音 ----
const alarmButton = must<HTMLButtonElement>('alarm');
const soundNote = must('sound-note');
const resumeButton = must<HTMLButtonElement>('resume');
resumeButton.addEventListener('click', unlockAudio);
const alarmKind = must<HTMLSelectElement>('alarm-kind');
const alarmVolume = must<HTMLInputElement>('alarm-volume');
alarmKind.value = audio.alarmKind;
alarmVolume.value = String(Math.round(audio.alarmVolume * 100));

function renderSound() {
  const s = audio.state;
  // 音が止まっていても、タイマーを動かしていないうちは「開始」で有効になるので、ONと表示する
  const needsAction = s === 'blocked' && state.status !== 'idle';
  alarmButton.textContent = needsAction ? m.alarm.unlock : s === 'off' ? m.alarm.off : m.alarm.on;
  alarmButton.setAttribute('aria-pressed', String(s !== 'off' && s !== 'unsupported'));
  alarmButton.disabled = s === 'unsupported';
  resumeButton.hidden = !(audio.lost && state.status !== 'idle' && (audio.alarmEnabled || noiseOn));
  say(soundNote,
    s === 'unsupported' ? m.alarm.unsupported
    : needsAction ? (audio.lost ? '' : m.alarm.blocked)
    : s === 'on' && silentHint && !silentPref ? ms.silentHint
    : '');
}
alarmButton.addEventListener('click', () => {
  if (audio.alarmEnabled && (audio.running || state.status === 'idle')) {
    audio.alarmEnabled = false;
    audio.cancelAlarm();
  } else {
    audio.alarmEnabled = true;
    if (appleMobile && !silentPref) silentHint = true;
  }
  applySilentMode();
  if (audio.alarmEnabled && audio.needsGesture) void audio.unlock();
  saveAlarm();
  renderSound();
  scheduleAlarm();
});
alarmKind.addEventListener('change', () => {
  audio.alarmKind = ALARM_KINDS.includes(alarmKind.value as AlarmKind) ? (alarmKind.value as AlarmKind) : 'jihou';
  saveAlarm();
  audio.cancelAlarm();
  scheduleAlarm();
});
alarmVolume.addEventListener('change', () => {
  audio.alarmVolume = Math.min(1, Math.max(0, Number(alarmVolume.value) / 100));
  saveAlarm();
  audio.cancelAlarm();
  scheduleAlarm();
});
must('alarm-test').addEventListener('click', async () => {
  applySilentMode(true);
  await audio.test();
  if (!audio.alarmEnabled && !noiseOn) releaseTimer = window.setTimeout(() => applySilentMode(), 6000);
});
silentInput.addEventListener('change', () => {
  silentPref = silentInput.checked;
  save(SILENT_KEY, silentPref);
  applySilentMode();
  renderSound();
});

// ---- 環境音 ----
const noiseButton = must<HTMLButtonElement>('noise');
const noiseKindSelect = must<HTMLSelectElement>('noise-kind');
const noiseVolume = must<HTMLInputElement>('noise-volume');
noiseKindSelect.value = noiseKind;
noiseVolume.value = String(Math.round(audio.noiseVolume * 100));
function renderNoise() {
  noiseButton.textContent = noiseOn ? m.noiseOn : m.noiseOff;
  noiseButton.setAttribute('aria-pressed', String(noiseOn));
  noiseButton.disabled = !audio.supported;
}
noiseButton.addEventListener('click', () => {
  noiseOn = !noiseOn;
  unlockAudio();
  saveNoise();
  renderNoise();
  syncNoise();
});
noiseKindSelect.addEventListener('change', () => {
  noiseKind = noiseKindSelect.value === 'white' ? 'white' : 'brown';
  saveNoise();
  audio.setNoise('off');
  syncNoise();
});
noiseVolume.addEventListener('input', () => {
  audio.setNoiseVolume(Math.min(1, Math.max(0, Number(noiseVolume.value) / 100)));
  saveNoise();
});

// ---- 記録 ----
const logMessage = must('log-message');
must('clear-log').addEventListener('click', () => {
  if (!window.confirm(m.log.confirm)) return;
  log = [];
  save(LOG_KEY, log);
  say(logMessage, m.log.cleared);
  render();
});

// ---- 画面を消さない（初期設定でオン）・全画面 ----
setupWakeLock(must<HTMLButtonElement>('wake'), must('wake-note'), mw, { initial: true });
setupFullscreen(root, must<HTMLButtonElement>('fullscreen'), { enter: common.fullscreen, exit: common.exitFullscreen });

// ブラウザが音を止めているときは、どこかを操作したついでに有効にする
const unlockOnGesture = (event: Event) => {
  // 終了の音のボタンは、押したときの表示（ON・OFF・音を有効にする）どおりに、ボタン側で処理する
  if (alarmButton.contains(event.target as Node) || resumeButton.contains(event.target as Node)) return;
  // iPhone で裏から戻ったあとの作り直しは、指を置いただけでは音を出せないので、押したときだけ行う
  if (audio.running && event.type !== 'click') return;
  if (silentPref && (audio.alarmEnabled || noiseOn) && silentMode.needsGesture) silentMode.engage();
  if ((audio.alarmEnabled || noiseOn) && audio.needsGesture) void audio.unlock();
};
addEventListener('pointerdown', unlockOnGesture, { capture: true });
addEventListener('keydown', unlockOnGesture, { capture: true });
addEventListener('click', unlockOnGesture, { capture: true });

// タブに戻ってきたら、離れている間の分を進めて、音を予約し直す
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return restartTick();
  audio.cancelAlarm();
  processTime();
  afterChange();
});
// 別のページで設定や状態が変わったとき（同じタイマーを2つのタブで開いた場合）
addEventListener('storage', (e) => {
  if (e.key === STATE_KEY || e.key === SETTINGS_KEY || e.key === LOG_KEY) {
    settings = sanitizeSettings(load(SETTINGS_KEY), settings);
    state = sanitizeState(load(STATE_KEY), settings);
    log = sanitizeLog(load(LOG_KEY), Date.now());
    fillSettings();
    audio.cancelAlarm();
    afterChange();
  }
});

// 開発中だけ、ブラウザの開発ツールから音の予約を確かめられるようにする（本番のビルドには入らない）
if (import.meta.env.DEV) Object.assign(window, { __pomodoro: { audio, get state() { return state; } } });

fillSettings();
renderNotify();
renderNoise();
renderSound();
processTime();
afterChange();
