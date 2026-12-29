// 【試験用・公開前に外す】3つの方法で時報音を鳴らし、起きたことを時刻つきで記録する（画面は pages/test/ticket-sound.astro）。
import { chimeTrack, trackDrift } from '../../shared/chime-track.ts';
import { planChimes } from '../../shared/chime.ts';
import { jstParts, pad2 } from '../../shared/jst.ts';
import { silentWav } from '../../shared/silent-mode.ts';
import { ChimePlayer } from '../../shared/sound.ts';
import { load, save } from '../../shared/storage.ts';
import { TimeSync } from '../../shared/sync-client.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const logBox = $<HTMLTextAreaElement>('log');
const methodButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-method]')];

// ---- 記録（端末の中に保存し、裏に回っていた間の分も、ページが開き直されたあとも読める） ----
const LOG_KEY = 'jihou:test:sound-log';
let lines = load<string[]>(LOG_KEY) ?? [];
const clockText = (at: number) => {
  const p = jstParts(at);
  return `${pad2(p.hour)}:${pad2(p.minute)}:${pad2(p.second)}`;
};
function log(text: string) {
  const now = sync.now();
  lines.push(`${clockText(now)}.${String(Math.floor(now % 1000)).padStart(3, '0')} ${document.hidden ? '[裏]' : '[表]'} ${text}`);
  lines = lines.slice(-800);
  save(LOG_KEY, lines);
  if (!document.hidden) showLog();
}
function showLog() {
  logBox.value = lines.join('\n');
  logBox.scrollTop = logBox.scrollHeight;
}

// ---- 時刻 ----
const sync = new TimeSync(() => {
  const error = sync.error();
  $('sync').textContent = sync.status === 'ok' && error !== null ? `サーバーの時刻で補正済み（誤差 ±${(error / 1000).toFixed(2)}秒）` : `時刻の状態：${sync.status}`;
  if (sync.status !== 'syncing') methodButtons.forEach((b) => { b.disabled = false; });
  log(`時刻の測定 ${sync.status} 誤差±${error === null ? '?' : Math.round(error)}ms`);
});

// ---- 試験 ----
type Method = 'A' | 'B' | 'C';
interface Run { method: Method; startAt: number; target: number; passed: boolean }
let run: Run | null = null;
let audio: HTMLAudioElement | null = null;
let audioUrl = '';
let player: ChimePlayer | null = null;

/** 本体の部品（ChimePlayer）は変えずに、中の AudioContext の様子だけ読む */
const contextOf = (p: ChimePlayer | null) => (p as unknown as { context?: AudioContext } | null)?.context;

function newPlayer() {
  void contextOf(player)?.close().catch(() => {});
  const p: ChimePlayer = new ChimePlayer(true, () => {
    if (p !== player) return;
    log(`AudioContext の状態：${contextOf(p)?.state ?? 'なし'}`);
    pump();
  });
  player = p;
  return p;
}

function newAudio(wav: Uint8Array, loop: boolean) {
  dropAudio();
  let looped = 0; // くり返しのたびに出る playing は、最初の1回だけ記録する
  const el = document.createElement('audio');
  audioUrl = URL.createObjectURL(new Blob([wav as BlobPart], { type: 'audio/wav' }));
  el.src = audioUrl;
  el.loop = loop;
  el.preload = 'auto';
  el.setAttribute('playsinline', '');
  for (const name of ['play', 'playing', 'pause', 'ended', 'waiting', 'stalled', 'seeked', 'error'] as const) {
    el.addEventListener(name, () => {
      if (el !== audio || (loop && ['seeked', 'waiting'].includes(name)) || (loop && name === 'playing' && looped++)) return;
      log(`audio：${name}（位置 ${el.currentTime.toFixed(2)}秒${el.error ? `・エラー ${el.error.code} ${el.error.message}` : ''}）`);
    });
  }
  audio = el;
  return el;
}

function dropAudio() {
  const el = audio;
  audio = null;
  if (!el) return;
  el.pause();
  el.removeAttribute('src');
  el.load();
  URL.revokeObjectURL(audioUrl);
}

const play = (el: HTMLAudioElement) =>
  el.play().then(() => log('play() 成功'), (e: Error) => log(`play() 失敗：${e.name} ${e.message}`));

function stop() {
  dropAudio();
  player?.cancel();
  run = null;
}

function start(method: Method) {
  stop();
  const now = sync.now();
  const lead = Number($<HTMLSelectElement>('lead').value) * 60_000;
  const target = Math.ceil((now + lead) / 10_000) * 10_000; // 10秒きざみのきりのよい時刻にする
  run = { method, startAt: now, target, passed: false };
  log(`===== ${method} を開始。${clockText(target)} に鳴る予定`);
  $('plan').textContent = `${method}：${clockText(target)} に「ポーン」（3秒前からピッ）`;
  if (method === 'A') {
    const end = target + 3000;
    const t0 = performance.now();
    const wav = chimeTrack(planChimes(now, end, { minute: false, release: 3 }, target), now, end);
    log(`音声を作成：${((end - now) / 1000).toFixed(1)}秒・${(wav.length / 1e6).toFixed(1)}MB・${Math.round(performance.now() - t0)}ms`);
    const el = newAudio(wav, false);
    void play(el);
    void align(el, now);
  } else {
    if (method === 'B') void play(newAudio(silentWav(10), true));
    const p = newPlayer();
    void p.unlock().then(() => { log(`unlock 後：${contextOf(p)?.state}`); pump(); });
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 再生が実際に進み始めてから位置を測り、正しい時刻とのずれを直す（裏に回っている間は直さない） */
async function align(el: HTMLAudioElement, startAt: number) {
  const alive = () => el === audio;
  /** 位置が進んでいることを確かめながら5回測り、真ん中の値を使う。進まなければ null */
  const measure = async () => {
    let from = el.currentTime;
    for (let i = 0; i < 100 && alive() && (el.paused || el.seeking || el.currentTime <= from); i++) {
      if (el.seeking) from = el.currentTime;
      await sleep(50);
    }
    if (!alive() || el.paused || el.currentTime <= from) return null;
    await sleep(300);
    const drifts: number[] = [];
    for (let i = 0; i < 5; i++) {
      drifts.push(trackDrift(el.currentTime, startAt, sync.now()));
      await sleep(60);
    }
    return drifts.sort((a, b) => a - b)[2]!;
  };
  let extra = 0; // 移動にかかる時間の分だけ、先の位置へ動かす
  for (let i = 0; i < 5; i++) {
    const drift = await measure();
    if (!alive()) return;
    if (drift === null) return log('再生位置が進まない');
    log(`再生位置のずれ：${drift.toFixed(0)}ms（${drift < 0 ? '遅れ' : '進み'}）`);
    if (Math.abs(drift) <= 20 || document.hidden || i === 4) return;
    extra -= i === 0 ? 0 : drift;
    el.currentTime = (sync.now() - startAt + extra) / 1000;
  }
}

/** B・C：本体（tools/clock/app.ts の pumpChimes）と同じ予約のしかた */
function pump() {
  if (!run || run.method === 'A' || !player || player.state !== 'on') return;
  const perf = performance.now();
  const now = sync.now(perf);
  const ahead = document.hidden ? 15 * 60_000 : 3000;
  player.schedule(planChimes(now, now + ahead, { minute: false, release: 3 }, run.target), (at) => perf + (at - now));
}

// ---- 1秒ごとの見回り ----
let lastBeat = performance.now();
let lastWall = Date.now();
let lastContextTime = 0;
let lastPosition = 0;
let lastSummary = '';
let lastSummaryAt = 0;

function beat() {
  const perf = performance.now();
  const gap = Date.now() - lastWall;
  if (gap > 3000) log(`ページの処理が ${(gap / 1000).toFixed(1)}秒 止まっていた`);
  sync.check(perf);
  pump();
  if (run) {
    const now = sync.now(perf);
    const seconds = (perf - lastBeat) / 1000;
    const context = contextOf(player);
    const contextMoves = context ? context.currentTime - lastContextTime > seconds * 0.5 : false;
    const audioMoves = audio ? audio.currentTime !== lastPosition : false;
    const summary = [
      audio ? `audio ${audio.paused ? '停止' : audioMoves ? '進行中' : '進んでいない'}` : '',
      run.method !== 'A' && context ? `AudioContext ${context.state}・時間は${contextMoves ? '進んでいる' : '止まっている'}` : '',
    ].filter(Boolean).join('／');
    const due = !run.passed && now >= run.target;
    if (due) run.passed = true;
    if (summary !== lastSummary || due || now - lastSummaryAt > 20_000) {
      const drift = run.method === 'A' && audio && !audio.paused ? `・ずれ ${trackDrift(audio.currentTime, run.startAt, sync.now()).toFixed(0)}ms` : '';
      log(`${due ? '★鳴る予定の時刻を過ぎた。' : ''}${summary}${drift}`);
      lastSummary = summary;
      lastSummaryAt = now;
    }
    if (now > run.target + 6000) {
      log(`===== ${run.method} の終わり`);
      dropAudio();
      run = null;
    }
    if (context) lastContextTime = context.currentTime;
    if (audio) lastPosition = audio.currentTime;
  }
  lastBeat = perf;
  lastWall = Date.now();
}
setInterval(beat, 1000);
setInterval(() => { if (!document.hidden) $('clock').textContent = clockText(sync.now()); }, 50);

// ---- ページの状態 ----
document.addEventListener('visibilitychange', () => {
  log(document.hidden ? '裏に回った' : `表に戻った（audio：${audio ? (audio.paused ? '停止' : '再生中') : 'なし'}／AudioContext：${contextOf(player)?.state ?? 'なし'}）`);
  pump();
  if (!document.hidden) showLog();
});
addEventListener('pageshow', (e) => log(`pageshow${e.persisted ? '（保存された画面から復帰）' : ''}`));
addEventListener('pagehide', () => log('pagehide'));

// ---- ボタン ----
for (const button of methodButtons) button.addEventListener('click', () => start(button.dataset.method as Method));
$('stop').addEventListener('click', () => { stop(); log('止めた'); $('plan').textContent = '方法を選んでください'; });
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-heard]')) {
  button.addEventListener('click', () => log(`◆結果：${button.dataset.heard}`));
}
$('again').addEventListener('click', async () => {
  const p = player ?? newPlayer();
  log(`そのまま鳴らす（AudioContext：${contextOf(p)?.state ?? 'なし'}）`);
  await p.test();
  log(`鳴らしたあとの状態：${contextOf(p)?.state}`);
});
$('renew').addEventListener('click', async () => {
  const p = newPlayer();
  log('AudioContext を作り直して鳴らす');
  await p.test();
  log(`鳴らしたあとの状態：${contextOf(p)?.state}`);
});
$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    $('copy').textContent = 'コピーしました';
  } catch {
    logBox.focus();
    logBox.select();
  }
  setTimeout(() => { $('copy').textContent = '記録をコピー'; }, 2000);
});
$('clear').addEventListener('click', () => { lines = []; save(LOG_KEY, lines); showLog(); });

showLog();
log(`ページを開いた ${navigator.userAgent}`);
sync.start();
