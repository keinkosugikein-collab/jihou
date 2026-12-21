// デジタル時計・アナログ時計に共通の動き。時計の描き方だけを各ページ（digital.ts・analog.ts）が持つ。
//
// - 時刻は時報のページと同じ時刻合わせ（/api/time。shared/sync-client.ts）。端末の時計がずれていても正しく表示する
// - 書き換えは、正しい時刻の秒が変わる瞬間に1秒に1回だけ。タブが見えていないときは止める
// - 設定は項目ごとのラジオボタン（name が項目）。変えたらすぐ反映して、このブラウザにだけ保存する
// - 共有URL（#c=）があれば、保存した設定より優先する
// - 全画面では時計だけを残し、画面に触る・マウスを動かすと3秒だけボタンを出す（マウスのカーソルも隠す）
import { format } from '../../shared/format.ts';
import { setupFullscreen } from '../../shared/fullscreen.ts';
import { jstParts } from '../../shared/jst.ts';
import { load, save } from '../../shared/storage.ts';
import { TimeSync } from '../../shared/sync-client.ts';
import { setupWakeLock } from '../../shared/wake-lock.ts';
import { formatHash, msUntilNextSecond, parseHash, sanitize, type Field, type Settings } from './engine.ts';
import type { DisplayConfig } from './types.ts';

export interface ClockView<K extends string> {
  /** 設定を画面に反映する（root の data-* は shell が付ける） */
  apply(settings: Settings<K>): void;
  /** 1秒に1回呼ぶ。force は設定を変えたときなど、全部描き直すとき */
  render(now: number, force: boolean): void;
  /** 時刻の基準が変わったとき（なめらかな秒針を合わせ直す） */
  resync?(now: number): void;
  /** タブが見えなくなったとき */
  pause?(): void;
}

const UI_HIDE_MS = 3000;

export function startClock<F extends readonly Field[]>(
  root: HTMLElement,
  fields: F,
  storageKey: string,
  makeView: (ctx: { config: DisplayConfig; el: <T extends Element = HTMLElement>(name: string) => T; dateText: (now: number) => string }) => ClockView<F[number]['key']>,
): void {
  type K = F[number]['key'];
  const config = JSON.parse(root.dataset.display!) as DisplayConfig;
  const { display: m, wake: mw, common, clock: mc } = config.messages;
  const el = <T extends Element = HTMLElement>(name: string) => root.querySelector<T>(`[data-el="${name}"]`)!;
  const say = (node: HTMLElement, text: string) => {
    node.textContent = text;
    node.hidden = !text;
  };
  const setText = (node: HTMLElement, text: string) => {
    if (node.textContent !== text) node.textContent = text;
  };
  const dateText = (now: number) => {
    const p = jstParts(now);
    return format(mc.date, { y: p.year, m: p.month, d: p.day, w: mc.weekdays[p.weekday]! });
  };
  const view = makeView({ config, el, dateText });

  // ---- 設定（保存・共有URL） ----
  type S = Settings<K>;
  const message = el('message');
  let settings = sanitize(fields, load(storageKey)) as S;
  const shared = parseHash(fields, location.hash) as S | null;
  if (shared) {
    settings = shared;
    save(storageKey, settings);
    say(message, m.sharedLoaded);
  }
  const radios = [...root.querySelectorAll<HTMLInputElement>('input[type="radio"][data-setting]')];

  function applySettings() {
    for (const f of fields) root.dataset[f.key] = settings[f.key as K];
    for (const r of radios) r.checked = settings[r.name as K] === r.value;
    view.apply(settings);
    view.render(sync.now(), true);
  }

  for (const r of radios) {
    r.addEventListener('change', () => {
      if (!r.checked) return;
      settings = sanitize(fields, { ...settings, [r.name]: r.value }) as S;
      save(storageKey, settings);
      // 共有URLで開いたあとに変えたら # を外す（再読み込みで共有時の設定に戻らないように）
      if (parseHash(fields, location.hash)) history.replaceState(null, '', location.pathname + location.search);
      say(message, '');
      urlBox.hidden = true;
      applySettings();
    });
  }

  // 設定のメニュー（時計の下に開く）
  const settingsButton = el<HTMLButtonElement>('settings');
  const panel = el('panel');
  settingsButton.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    settingsButton.setAttribute('aria-expanded', String(!panel.hidden));
  });

  // 共有URL
  const urlBox = el('url-box');
  const urlInput = el<HTMLInputElement>('url');
  el('share').addEventListener('click', async () => {
    const url = `${location.origin}${location.pathname}#${formatHash(fields, settings)}`;
    try {
      await navigator.clipboard.writeText(url);
      say(message, m.copied);
      urlBox.hidden = true;
    } catch {
      say(message, m.copyFailed);
      urlInput.value = url;
      urlBox.hidden = false;
      urlInput.select();
    }
  });
  addEventListener('hashchange', () => {
    const next = parseHash(fields, location.hash) as S | null;
    if (!next) return;
    settings = next;
    save(storageKey, settings);
    say(message, m.sharedLoaded);
    applySettings();
  });

  // ---- 時刻合わせ ----
  const sync = new TimeSync(() => {
    renderStatus();
    view.resync?.(sync.now());
    restart();
  });
  const statusEl = el('status');
  const deviceEl = el('device');
  const formatError = (ms: number) => (Math.max(1, Math.ceil(ms / 10)) / 100).toFixed(2);
  function renderStatus() {
    const perf = performance.now();
    if (statusEl.dataset.state !== sync.status) statusEl.dataset.state = sync.status;
    const error = sync.error(perf);
    setText(statusEl, format(m.status[sync.status], { error: error === null ? '' : formatError(error) }));
    const offset = sync.deviceOffset(perf);
    let text = m.device.unknown;
    if (offset !== null) {
      const seconds = (Math.abs(offset) / 1000).toFixed(1);
      text = Math.abs(offset) < 100 ? m.device.same : format(offset > 0 ? m.device.ahead : m.device.behind, { offset: seconds });
    }
    setText(deviceEl, text);
    deviceEl.hidden = !text;
  }

  // ---- 時計を進める（1秒に1回。見えていないときは止める） ----
  let timer: ReturnType<typeof setTimeout> | undefined;
  function tick() {
    const perf = performance.now();
    sync.check(perf);
    const now = sync.now(perf);
    view.render(now, false);
    renderStatus();
    timer = setTimeout(tick, msUntilNextSecond(now));
  }
  function restart() {
    clearTimeout(timer);
    timer = undefined;
    if (document.hidden) return;
    tick();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearTimeout(timer);
      timer = undefined;
      view.pause?.();
    } else {
      const now = sync.now();
      view.render(now, true);
      view.resync?.(now);
      restart();
    }
  });

  // ---- 全画面・画面を消さない ----
  const fullButton = el<HTMLButtonElement>('fullscreen');
  setupFullscreen(root, fullButton, { enter: common.fullscreen, exit: common.exitFullscreen });
  setupWakeLock(el<HTMLButtonElement>('wake'), el('wake-note'), mw, { initial: true });
  let hideTimer = 0;
  const poke = () => {
    root.classList.add('show-ui');
    clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => root.classList.remove('show-ui'), UI_HIDE_MS);
  };
  root.addEventListener('pointermove', poke);
  root.addEventListener('pointerdown', poke);
  root.addEventListener('keydown', poke);
  fullButton.addEventListener('click', poke);
  // 時計をダブルクリック（ダブルタップ）しても全画面を切り替えられる
  el('stage').addEventListener('dblclick', () => fullButton.click());

  applySettings();
  renderStatus();
  sync.start();
  restart();
}
