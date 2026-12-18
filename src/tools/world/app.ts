// 世界時計の画面を動かす。計算は zone.ts、都市は cities.ts。
//
// - 基準の時刻は時報のページと同じ時刻合わせ（/api/time）。端末の時計がずれていても各都市の時刻は正しい
// - 画面の更新は、正しい時刻の秒が変わる瞬間に1秒に1回。タブが裏にあるときは書き換えない
// - 時差は分が変わるたびに計算し直す（zone.ts）。サマータイムの切り替えの予告は1時間に1回だけ探す
import { format } from '../../shared/format.ts';
import { setupFullscreen } from '../../shared/fullscreen.ts';
import { load, save } from '../../shared/storage.ts';
import { TimeSync } from '../../shared/sync-client.ts';
import { setupWakeLock } from '../../shared/wake-lock.ts';
import {
  CITIES, DEFAULT_CITY_IDS, MAX_CITIES, cityById, formatCitiesHash, parseCitiesHash, sanitizeIds, searchCities,
  type City,
} from './cities.ts';
import {
  JST_OFFSET_MIN, dayDiffFromJapan, isDaytime, isWeekend, isWorkHour, nextTransition, partsAt, standardOffset,
  zoneOffset, type Transition,
} from './zone.ts';
import type { WorldConfig } from './types.ts';

const root = document.querySelector<HTMLElement>('[data-world]')!;
const config = JSON.parse(root.dataset.world!) as WorldConfig;
const { world: m, wake: mw, common, status: ms, device: md } = config.messages;
const el = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-el="${name}"]`)!;
const say = (node: HTMLElement, text: string) => {
  node.textContent = text;
  node.hidden = !text;
};
const setText = (node: HTMLElement, text: string) => {
  if (node.textContent !== text) node.textContent = text;
};
const pad2 = (n: number) => String(n).padStart(2, '0');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const STEP = 15 * MINUTE;

// ---- 保存と共有URL ----
const CITIES_KEY = 'jihou:v1:world:cities';
const message = el('message');
let ids = load<string[]>(CITIES_KEY) === null ? [...DEFAULT_CITY_IDS] : sanitizeIds(load(CITIES_KEY));
const shared = parseCitiesHash(location.hash);
if (shared) {
  ids = shared;
  save(CITIES_KEY, ids);
  say(message, format(m.sharedLoaded, { count: ids.length }));
}
const saveIds = () => save(CITIES_KEY, ids);

// ---- 時刻合わせ ----
const sync = new TimeSync(() => {
  renderStatus();
  restartTick();
});
const statusEl = el('status');
const deviceEl = el('device');
const formatError = (ms: number) => (Math.max(1, Math.ceil(ms / 10)) / 100).toFixed(2);
function renderStatus() {
  const perf = performance.now();
  statusEl.dataset.state = sync.status;
  const error = sync.error(perf);
  setText(statusEl, format(ms[sync.status], { error: error === null ? '' : formatError(error) }));
  const offset = sync.deviceOffset(perf);
  let text = md.unknown;
  if (offset !== null) {
    const seconds = (Math.abs(offset) / 1000).toFixed(1);
    text = Math.abs(offset) < 100 ? md.same : format(offset > 0 ? md.ahead : md.behind, { offset: seconds });
  }
  setText(deviceEl, text);
}

// ---- 表示の文言 ----
function diffText(offset: number, tz: string): string {
  const diff = offset - JST_OFFSET_MIN;
  if (diff === 0) return tz === 'Asia/Tokyo' ? m.japanTime : m.noDiff;
  const sign = diff > 0 ? '+' : '−';
  const h = Math.floor(Math.abs(diff) / 60);
  const min = Math.abs(diff) % 60;
  if (h === 0) return format(m.diffMinutes, { sign, m: min });
  return format(min ? m.diffHoursMinutes : m.diffHours, { sign, h, m: min });
}
const dateText = (month: number, day: number, weekday: number) =>
  format(m.date, { m: month, d: day, w: m.weekdays[weekday]! });
function afterText(ms: number): string {
  const total = Math.round(ms / MINUTE);
  const h = Math.floor(total / 60);
  const min = total % 60;
  if (h === 0) return format(m.after.minutes, { m: min });
  return format(min ? m.after.hoursMinutes : m.after.hours, { h, m: min });
}

/** サマータイムの切り替えの予告（14日以内）。都市のタイムゾーンごとに1時間に1回だけ探す */
const transitionCache = new Map<string, Transition | null>();
function upcoming(tz: string, t: number): Transition | null {
  const key = `${tz}@${Math.floor(t / HOUR)}`;
  if (!transitionCache.has(key)) {
    if (transitionCache.size > 500) transitionCache.clear();
    transitionCache.set(key, nextTransition(tz, t));
  }
  const next = transitionCache.get(key)!;
  return next && next.at > t ? next : null;
}

// ---- 都市の一覧 ----
const list = el('list');
const empty = el('empty');
interface Row {
  city: City;
  li: HTMLLIElement;
  sun: HTMLElement;
  sunText: HTMLElement;
  hm: HTMLElement;
  sec: HTMLElement;
  date: HTMLElement;
  day: HTMLElement;
  diff: HTMLElement;
  dst: HTMLElement;
  next: HTMLElement;
  mark: HTMLElement;
}
let rows: Row[] = [];
let editing = false;

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = '') => {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
};

function buildList() {
  list.replaceChildren();
  rows = ids.map((id, index) => {
    const city = cityById(id)!;
    const li = make('li', 'world-city');
    const sun = make('span', 'world-sun');
    sun.setAttribute('aria-hidden', 'true');
    const sunText = make('span', 'sr-only');
    const name = make('p', 'world-name');
    name.append(sun, sunText, make('b', '', city.ja), make('span', 'world-country', city.country));
    const time = make('p', 'world-time');
    const hm = make('span', 'world-hm');
    const sec = make('span', 'world-sec');
    time.append(hm, sec);
    const meta = make('p', 'world-meta');
    const date = make('span', 'world-date');
    const day = make('span', 'world-tag world-tag-day');
    const diff = make('span', 'world-diff');
    const dst = make('span', 'world-tag world-tag-dst', m.dst);
    const next = make('span', 'world-tag world-tag-next');
    const mark = make('span', 'world-tag world-tag-mark');
    meta.append(date, day, diff, dst, next, mark);
    li.append(name, time, meta);
    if (editing) {
      const tools = make('p', 'world-edit');
      const button = (label: string, text: string, onClick: () => void, disabled = false) => {
        const b = make('button', 'btn btn-small', text);
        b.type = 'button';
        b.setAttribute('aria-label', format(label, { city: city.ja }));
        b.disabled = disabled;
        b.addEventListener('click', onClick);
        tools.append(b);
      };
      button(m.up, '↑', () => move(index, -1), index === 0);
      button(m.down, '↓', () => move(index, 1), index === ids.length - 1);
      button(m.remove, '✕', () => removeCity(index));
      li.append(tools);
    }
    list.append(li);
    return { city, li, sun, sunText, hm, sec, date, day, diff, dst, next, mark };
  });
  empty.hidden = ids.length > 0;
  el<HTMLButtonElement>('reset').hidden = !editing;
  render();
}

function move(index: number, by: number) {
  const to = index + by;
  if (to < 0 || to >= ids.length) return;
  [ids[index], ids[to]] = [ids[to]!, ids[index]!];
  saveIds();
  buildList();
  // 押したボタンに続けて押せるように、動かした先の同じボタンにフォーカスを戻す
  rows[to]?.li.querySelectorAll<HTMLButtonElement>('.world-edit button')[by < 0 ? 0 : 1]?.focus();
}

function removeCity(index: number) {
  const [id] = ids.splice(index, 1);
  saveIds();
  buildList();
  say(message, format(m.removed, { city: cityById(id!)!.ja }));
  const next = rows[Math.min(index, rows.length - 1)];
  next?.li.querySelector<HTMLButtonElement>('.world-edit button:last-child')?.focus();
}

// ---- 表示する時刻（今 or スライダーで選んだ時刻） ----
const slider = el<HTMLInputElement>('slider');
const nowButton = el<HTMLButtonElement>('now');
const sliderText = el('slider-text');
const sliderNote = el('slider-note');
const when = el('when');
/** スライダーで選んだ時刻。null のときは今の時刻 */
let pinned: number | null = null;

function render() {
  const live = pinned === null;
  const t = live ? sync.now() : pinned!;
  root.dataset.mode = live ? 'live' : 'pinned';
  for (const row of rows) {
    const offset = zoneOffset(row.city.tz, t);
    if (offset === null) {
      setText(row.hm, m.unsupported);
      row.li.classList.add('is-unsupported');
      continue;
    }
    const z = partsAt(t, offset);
    const day = isDaytime(z.hour);
    if (row.li.dataset.day !== String(day)) {
      row.li.dataset.day = String(day);
      row.sunText.textContent = day ? m.day : m.night;
    }
    setText(row.hm, `${pad2(z.hour)}:${pad2(z.minute)}`);
    setText(row.sec, live ? `:${pad2(z.second)}` : '');
    setText(row.date, dateText(z.month, z.day, z.weekday));
    const dayDiff = dayDiffFromJapan(t, offset);
    say(row.day, dayDiff < 0 ? m.prevDay : dayDiff > 0 ? m.nextDay : '');
    setText(row.diff, diffText(offset, row.city.tz));
    const standard = standardOffset(row.city.tz, t);
    row.dst.hidden = standard === null || offset <= standard;
    const next = upcoming(row.city.tz, t);
    if (next) {
      const local = partsAt(next.at, next.offset);
      const date = `${local.month}/${local.day}`;
      say(row.next, format(next.toDst ? m.dstStart : m.dstEnd, { date }));
      row.next.title = format(m.transitionTitle, {
        date: dateText(local.month, local.day, local.weekday),
        time: `${local.hour}:${pad2(local.minute)}`,
        diff: diffText(next.offset, row.city.tz),
      });
    } else {
      say(row.next, '');
    }
    // スライダーで時刻を選んでいるときだけ、会議の時間決めの目安を出す
    const mark = live ? '' : isWeekend(z.weekday) ? m.holiday : isWorkHour(z) ? m.work : '';
    say(row.mark, mark);
    row.mark.dataset.kind = mark === m.holiday ? 'holiday' : 'work';
  }
}

function renderSlider() {
  const live = pinned === null;
  nowButton.hidden = live;
  sliderNote.hidden = live;
  if (live) {
    slider.value = '0';
    setText(sliderText, m.slider.live);
    say(when, '');
    return;
  }
  const jp = partsAt(pinned!, JST_OFFSET_MIN);
  const text = format(m.slider.pinned, {
    date: dateText(jp.month, jp.day, jp.weekday),
    time: `${jp.hour}:${pad2(jp.minute)}`,
    after: afterText(pinned! - sync.now()),
  });
  setText(sliderText, text);
  say(when, text);
}

/** スライダーの1目盛り＝15分。0 は今。1目盛り目は「今のあとの最初の15分区切り」 */
function onSlide() {
  const steps = Number(slider.value);
  if (steps === 0) pinned = null;
  else pinned = Math.floor(sync.now() / STEP) * STEP + steps * STEP;
  renderSlider();
  render();
  restartTick();
}
slider.addEventListener('input', onSlide);
nowButton.addEventListener('click', () => {
  pinned = null;
  renderSlider();
  render();
  restartTick();
  slider.focus();
});

// ---- 1秒ごとの更新（正しい時刻の秒の変わり目に合わせる） ----
let tick = 0;
function restartTick() {
  clearTimeout(tick);
  if (pinned !== null || document.hidden) return;
  const now = sync.now();
  tick = window.setTimeout(() => {
    sync.check();
    render();
    renderStatus();
    restartTick();
  }, 1000 - (now % 1000) + 5);
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    render();
    renderStatus();
  }
  restartTick();
});

// ---- 都市の追加 ----
const addButton = el<HTMLButtonElement>('add');
const addBox = el('add-box');
const search = el<HTMLInputElement>('search');
const results = el('results');

function setAddOpen(open: boolean) {
  addBox.hidden = !open;
  addButton.setAttribute('aria-expanded', String(open));
  addButton.textContent = open ? m.addClose : m.add;
  if (open) search.focus();
}
addButton.addEventListener('click', () => setAddOpen(addButton.getAttribute('aria-expanded') !== 'true'));

function addCity(city: City) {
  if (ids.includes(city.id)) return say(message, format(m.already, { city: city.ja }));
  if (ids.length >= MAX_CITIES) return say(message, format(m.full, { max: MAX_CITIES }));
  ids.push(city.id);
  saveIds();
  buildList();
  search.value = '';
  renderResults();
  say(message, format(m.added, { city: city.ja }));
  search.focus();
}

let found: City[] = [];
function renderResults() {
  found = searchCities(search.value);
  results.replaceChildren();
  const t = sync.now();
  for (const city of found) {
    const li = document.createElement('li');
    const b = make('button', 'world-result');
    b.type = 'button';
    const offset = zoneOffset(city.tz, t);
    b.append(make('b', '', city.ja), make('span', '', `${city.country}${offset === null ? '' : `・${diffText(offset, city.tz)}`}`));
    if (ids.includes(city.id)) b.setAttribute('aria-pressed', 'true');
    b.addEventListener('click', () => addCity(city));
    li.append(b);
    results.append(li);
  }
  say(message, search.value.trim() && !found.length ? m.notFound : '');
}
search.addEventListener('input', renderResults);
search.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && found[0]) {
    event.preventDefault();
    addCity(found[0]);
  } else if (event.key === 'Escape') {
    setAddOpen(false);
    addButton.focus();
  }
});

// ---- 並べ替え・削除 ----
const editButton = el<HTMLButtonElement>('edit');
editButton.addEventListener('click', () => {
  editing = !editing;
  editButton.setAttribute('aria-pressed', String(editing));
  editButton.textContent = editing ? m.editDone : m.edit;
  buildList();
});
el('reset').addEventListener('click', () => {
  ids = [...DEFAULT_CITY_IDS];
  saveIds();
  buildList();
  say(message, m.resetDone);
});

// ---- 共有URL ----
const urlBox = el('url-box');
const urlInput = el<HTMLInputElement>('url');
el('share').addEventListener('click', async () => {
  const url = new URL(location.href);
  url.hash = formatCitiesHash(ids);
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

// ---- 全画面・画面を消さない ----
const fullscreenButton = el<HTMLButtonElement>('fullscreen');
setupFullscreen(root, fullscreenButton, { enter: common.fullscreen, exit: common.exitFullscreen });
// 全画面ではスライダーを隠すので、選んでいた時刻は今に戻す
fullscreenButton.addEventListener('click', () => {
  if (pinned !== null) nowButton.click();
});
setupWakeLock(el<HTMLButtonElement>('wake'), el('wake-note'), mw);

// ---- はじめ ----
if (import.meta.env.DEV) Object.assign(window, { __world: { sync, cities: CITIES, get ids() { return ids; } } });
buildList();
renderStatus();
sync.start();
restartTick();
