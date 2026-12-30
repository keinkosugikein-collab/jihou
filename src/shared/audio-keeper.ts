// AudioContext の見張り役。時報・ポモドーロ・インターバルの音が共通で使う。
//
// iPhone の Safari では、ほかのタブに移って戻ったあと、AudioContext の state が running のままなのに
// 音が出ないことがある。そこで戻ったときに「時間が本当に進むか」「裏にいる間も進んでいたか」を確かめ、
// だめなら閉じて作り直す。操作がないと鳴らせないときは lost にして、画面のボタンで知らせる。
import { isAppleMobile } from './silent-mode.ts';

const AudioContextClass: typeof AudioContext | undefined =
  typeof window === 'undefined' ? undefined : (window.AudioContext ?? (window as any).webkitAudioContext);

export interface KeeperOptions {
  /** 状態が変わったとき。running が false なら、呼ばれた側で予約を取り消す */
  onChange: () => void;
  /** AudioContext を捨てる直前。古い AudioContext につないだ音は、もう使えない */
  onReplace?: () => void;
  // ---- 以下はテストで差し替えるため ----
  create?: () => AudioContext;
  sleep?: (ms: number) => Promise<unknown>;
  wall?: () => number;
  /** 裏で時間が止まっていた AudioContext を信用しない（iPhone・iPad） */
  strict?: boolean;
}

const STEP_MS = 50;
const ADVANCE_WAIT_MS = 800;
const RESUME_WAIT_MS = 600;

export class AudioKeeper {
  context?: AudioContext;
  /** 一度は鳴らせたのに止まり、操作がないと戻せない */
  lost = false;
  /**
   * iPhone・iPad で一度裏に回った。時間が進んでいても音が出ないことがありうるので、
   * 次にボタンを押したときに unlock() で作り直す
   */
  suspect = false;
  private options: KeeperOptions;
  private create?: () => AudioContext;
  private sleep: (ms: number) => Promise<unknown>;
  private wall: () => number;
  private strict: boolean;
  /** これまでに鳴らせる状態になったことがある */
  private worked = false;
  /** state が running でも、信用できない */
  private broken = false;
  /** 今の AudioContext が一度でも動いた（動いていないものは、作り直しても変わらない） */
  private used = false;
  private recovering = false;
  /** 進行中の確認を、あとから来た操作で打ち切るための番号 */
  private turn = 0;
  private left?: { wall: number; time: number };

  constructor(options: KeeperOptions) {
    this.options = options;
    this.create = options.create ?? (AudioContextClass ? () => new AudioContextClass() : undefined);
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.wall = options.wall ?? (() => Date.now());
    this.strict = options.strict ?? isAppleMobile();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => (document.hidden ? this.leave() : void this.back()));
      addEventListener('pageshow', (e) => { if (e.persisted) void this.back(); });
    }
  }

  get supported(): boolean {
    return !!this.create;
  }

  get running(): boolean {
    return this.context?.state === 'running' && !this.broken;
  }

  ensure(): AudioContext | undefined {
    if (this.context || !this.create) return this.context;
    try {
      const context = this.create();
      this.context = context;
      context.addEventListener('statechange', () => {
        if (context !== this.context) return; // 捨てたもの
        if (this.running) this.works();
        else if (this.worked && !this.recovering && !this.lost && typeof document !== 'undefined' && !document.hidden) {
          void this.back(); // 見ている間に止まった（着信・ほかのアプリの音など）
        }
        this.options.onChange();
      });
    } catch {
      return undefined;
    }
    return this.context;
  }

  private works() {
    this.worked = true;
    this.used = true;
    this.lost = false;
  }

  /** 閉じて作り直す。古い方の予約が残らないよう、先に知らせる */
  private renew(): AudioContext | undefined {
    const old = this.context;
    this.broken = true;
    this.options.onChange();
    this.options.onReplace?.();
    this.context = undefined;
    try { void old?.close().catch(() => {}); } catch { /* 既に閉じている */ }
    this.broken = false;
    this.suspect = false;
    this.used = false;
    return this.ensure();
  }

  /** 時間が本当に進むか */
  private async advances(context: AudioContext): Promise<boolean> {
    const from = context.currentTime;
    for (let waited = 0; waited < ADVANCE_WAIT_MS; waited += STEP_MS) {
      await this.sleep(STEP_MS);
      if (context.state === 'running' && context.currentTime > from + 0.01) return true;
    }
    return false;
  }

  /** resume() が終わらないブラウザがあるので、待つ時間に上限をつける */
  private async tryResume(context: AudioContext): Promise<void> {
    if (context.state === 'running') return;
    try {
      const done = context.resume().catch(() => {});
      await Promise.race([done, this.sleep(RESUME_WAIT_MS)]);
    } catch {
      /* 鳴らせないときは running にならない */
    }
  }

  /** 音を出せる状態にする。ブラウザの制限があるため、ボタン操作の中で呼ぶ */
  async unlock(): Promise<void> {
    const turn = ++this.turn;
    // 確認の途中・だめだと分かっているものは、操作の中で作り直すのがいちばん確実
    if (this.context && this.used && (this.broken || this.recovering || this.lost || this.suspect)) this.renew();
    this.recovering = false;
    const context = this.ensure();
    if (!context) return this.options.onChange();
    try {
      // iPhone は、操作の中で一度音（無音でよい）を鳴らすと、以後は予約した音も鳴る
      const source = context.createBufferSource();
      source.buffer = context.createBuffer(1, 1, 22050);
      source.connect(context.destination);
      source.start();
    } catch {
      /* 鳴らせないときは running にならない */
    }
    await this.tryResume(context);
    if (turn !== this.turn) return;
    if (this.running) this.works();
    this.options.onChange();
    void this.confirm(context, turn);
  }

  /** running になっても時間が進まなければ、止まっていると知らせる */
  private async confirm(context: AudioContext, turn: number): Promise<void> {
    if (context.state !== 'running' || (await this.advances(context))) return;
    if (turn !== this.turn || context !== this.context || (typeof document !== 'undefined' && document.hidden)) return;
    this.broken = true;
    this.lost = true;
    this.options.onChange();
  }

  /** ページを開いたとき。ブラウザが許していれば操作なしで鳴らせる */
  resumeQuietly(): void {
    const context = this.ensure();
    if (context && context.state !== 'running') void context.resume().catch(() => {});
  }

  /** ページが裏に回った */
  leave(): void {
    this.turn++;
    this.recovering = false;
    if (this.strict && this.used) this.suspect = true;
    if (this.running) this.left = { wall: this.wall(), time: this.context!.currentTime };
  }

  /** ページに戻った。鳴らせるかを確かめ、だめなら作り直す */
  async back(): Promise<void> {
    const context = this.context;
    if (!context || !this.worked || this.recovering || this.lost) return;
    const turn = ++this.turn;
    this.recovering = true;
    const left = this.left;
    this.left = undefined;
    const away = left ? (this.wall() - left.wall) / 1000 : 0;
    const stalled = this.strict && left !== undefined && away > 2 && context.currentTime - left.time < away * 0.5;
    if (!stalled) await this.tryResume(context);
    if (turn !== this.turn) return;
    let ok = !stalled && context.state === 'running' && (await this.advances(context));
    if (turn !== this.turn) return;
    if (!ok) {
      const fresh = this.renew();
      if (fresh) {
        await this.tryResume(fresh);
        if (turn !== this.turn) return;
        ok = fresh.state === 'running' && (await this.advances(fresh));
        if (turn !== this.turn) return;
      }
    }
    this.recovering = false;
    this.lost = !ok;
    this.broken = !ok && this.context?.state === 'running';
    this.options.onChange();
  }
}
