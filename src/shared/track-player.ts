// chime-track.ts の音声を <audio> で流し、正しい時刻に合わせ続ける。
// ページが裏にある間は音声を作り直さない。止まったら stopped にして、戻ったときに続きから流し直す。
import type { ChimeEvent } from './chime.ts';
import { chimeTrack, trackDrift } from './chime-track.ts';

/** none: 使っていない　starting: 流し始めて位置を合わせている　ready: 時刻どおりに鳴る　stopped: 止まった・流せなかった */
export type TrackState = 'none' | 'starting' | 'ready' | 'stopped';

export interface TrackOptions {
  /** 正しい今の時刻 */
  now: () => number;
  onChange: () => void;
  // ---- 以下はテストで差し替えるため ----
  audio?: () => HTMLAudioElement;
  toUrl?: (wav: Uint8Array) => string;
  sleep?: (ms: number) => Promise<unknown>;
  hidden?: () => boolean;
}

/** 押してからこの時間より後の音を音声に入れる（位置を合わせる間に、ずれた音が出ないように） */
export const LEAD_MS = 3000;
/** 時計の補正で位置を少し戻せるよう、始まりに余裕を持たせる */
const PAD_MS = 2000;
const FINE_MS = 20;
const RECHECK_MS = 10_000;
const RECHECK_DRIFT_MS = 40;
/** これより大きくずれていたら、音の途中でも・裏にいてもすぐ直す */
const LARGE_MS = 500;
const TRIES = 6;
const STALL_MS = 2500;

export class TrackPlayer {
  state: TrackState = 'none';
  private options: TrackOptions;
  private sleep: (ms: number) => Promise<unknown>;
  private hidden: () => boolean;
  /** 一度操作の中で再生した要素は、次から操作なしでも再生しやすいので、同じものを使い続ける */
  private el?: HTMLAudioElement;
  private url = '';
  private run?: { events: readonly ChimeEvent[]; startAt: number; from: number; endAt: number };
  private turn = 0;
  private aligning = false;
  private checkedAt = 0;
  private moved = { position: -1, at: 0 };

  constructor(options: TrackOptions) {
    this.options = options;
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.hidden = options.hidden ?? (() => document.hidden);
  }

  /** この時刻の音は、この音声が鳴らす（Web Audio では鳴らさない） */
  owns(at: number): boolean {
    return this.active && at >= this.run!.from && at < this.run!.endAt;
  }

  get active(): boolean {
    return !!this.run && (this.state === 'starting' || this.state === 'ready');
  }

  /** 時計の補正で、音声の始まりより前の時刻になった（位置を合わせられないので作り直す） */
  get outOfRange(): boolean {
    return !!this.run && this.options.now() < this.run.startAt;
  }

  private set(state: TrackState) {
    if (this.state === state) return;
    this.state = state;
    this.options.onChange();
  }

  private element(): HTMLAudioElement {
    if (this.el) return this.el;
    const el = this.options.audio?.() ?? document.createElement('audio');
    el.preload = 'auto';
    el.setAttribute('playsinline', '');
    el.setAttribute('x-webkit-airplay', 'deny');
    // pause は遅れて届くことがあるので、そのとき本当に止まっているかも見る
    el.addEventListener('pause', () => { if (this.run && el.paused && !el.ended) this.halt(); });
    el.addEventListener('error', () => { if (this.run) this.halt(); });
    el.addEventListener('ended', () => { if (this.run && el.ended) this.stop(); });
    // ロック画面の再生ボタンなど、このページの外から再開された
    el.addEventListener('playing', () => { if (this.run && this.state === 'stopped' && !el.paused) this.begin(); });
    this.el = el;
    return el;
  }

  private halt() {
    this.turn++;
    this.aligning = false;
    this.set('stopped');
  }

  /** 音声を作って流し始める。ボタン操作の中で呼ぶ */
  prepare(events: readonly ChimeEvent[], endAt: number): void {
    this.stop(false);
    const now = this.options.now();
    const startAt = now - PAD_MS;
    const from = now + LEAD_MS;
    const wav = chimeTrack(events.filter((e) => e.at >= from), startAt, endAt);
    const el = this.element();
    this.url = (this.options.toUrl ?? ((bytes) => URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'audio/wav' }))))(wav);
    el.src = this.url;
    this.run = { events, startAt, from, endAt };
    this.play();
  }

  /** 止まった音声を、今の時刻の位置から流し直す */
  resume(): void {
    if (!this.run || this.state !== 'stopped') return;
    if (this.options.now() >= this.run.endAt) return this.stop();
    this.seek(0);
    this.play();
  }

  private play() {
    const el = this.el!;
    const run = this.run;
    this.set('starting');
    const refused = () => { if (run === this.run && el.paused) this.halt(); };
    try {
      el.play().then(() => { if (run === this.run && this.state === 'starting') this.begin(); }, refused);
    } catch {
      refused();
    }
  }

  private begin() {
    this.set('starting');
    void this.align();
  }

  stop(notify = true): void {
    this.turn++;
    this.aligning = false;
    this.run = undefined;
    if (this.el && this.url) {
      this.el.pause();
      this.el.removeAttribute('src');
      this.el.load();
      if (!this.options.toUrl) URL.revokeObjectURL(this.url);
      this.url = '';
    }
    if (notify) this.set('none');
    else this.state = 'none';
  }

  private drift = () => trackDrift(this.el!.currentTime, this.run!.startAt, this.options.now());

  private seek(extra: number) {
    this.el!.currentTime = Math.max(0, (this.options.now() - this.run!.startAt + extra) / 1000);
  }

  /** 位置が本当に進んでいることを確かめてから5回測り、真ん中の値を使う。進まなければ null */
  private async measure(turn: number): Promise<number | null> {
    const el = this.el!;
    let from = el.currentTime;
    for (let i = 0; i < 100 && turn === this.turn && (el.paused || el.seeking || el.currentTime <= from); i++) {
      if (el.seeking) from = el.currentTime;
      await this.sleep(50);
    }
    if (turn !== this.turn || el.paused || el.currentTime <= from) return null;
    await this.sleep(300);
    const drifts: number[] = [];
    for (let i = 0; i < 5 && turn === this.turn; i++) {
      drifts.push(this.drift());
      await this.sleep(60);
    }
    return turn === this.turn ? drifts.sort((a, b) => a - b)[2]! : null;
  }

  /** 音が鳴っている・もうすぐ鳴る */
  private busy(): boolean {
    const now = this.options.now();
    return this.run!.events.some(({ at }) => at > now - 1300 && at < now + 1500);
  }

  private async align(): Promise<void> {
    const turn = ++this.turn;
    this.aligning = true;
    let extra = 0; // 位置を動かすのにかかる時間の分だけ、先の位置へ動かす
    for (let i = 0; i < TRIES; i++) {
      const drift = await this.measure(turn);
      if (turn !== this.turn) return;
      if (drift === null) return this.halt();
      const size = Math.abs(drift);
      if (size <= FINE_MS || (this.hidden() && size < LARGE_MS)) break;
      if (i === TRIES - 1) {
        if (size > 150) return this.halt();
        break;
      }
      // 鳴っている途中で位置を動かすと、音が切れたり2回鳴ったりするので、終わるのを待つ
      while (size < LARGE_MS && this.busy()) {
        await this.sleep(200);
        if (turn !== this.turn) return;
      }
      if (i > 0) extra -= drift;
      this.seek(extra);
    }
    this.aligning = false;
    this.checkedAt = this.options.now();
    this.moved = { position: -1, at: this.checkedAt };
    this.set('ready');
  }

  /** ページに戻ったとき */
  back(): void {
    this.checkedAt = 0;
    this.moved = { position: -1, at: this.options.now() };
    this.resume();
  }

  /** 時計を進めるたびに呼ぶ。終わったか・止まっていないか・ずれていないかを見る */
  check(): void {
    if (!this.run) return;
    const now = this.options.now();
    if (now >= this.run.endAt + 1000) return this.stop();
    if (this.state !== 'ready' || this.aligning || this.hidden()) return;
    const position = this.el!.currentTime;
    if (position !== this.moved.position) this.moved = { position, at: now };
    else if (now - this.moved.at > STALL_MS) return this.halt();
    if (Math.abs(now - this.checkedAt) < RECHECK_MS || this.busy()) return;
    this.checkedAt = now;
    if (Math.abs(this.drift()) > RECHECK_DRIFT_MS) void this.align();
  }
}
