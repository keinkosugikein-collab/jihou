// 時報音。Web Audio で合成する（音声ファイルを読み込まない）。
// 鳴らす時刻は AudioContext の時計で先に予約するので、タブが裏にあって画面の更新が止まっていても時刻どおりに鳴る。
import type { ChimeEvent } from './chime.ts';

/** off: 利用者がOFF　on: 鳴らせる　blocked: ONだがブラウザが音を止めている（ボタン操作が必要）　unsupported: 鳴らせない */
export type SoundState = 'off' | 'on' | 'blocked' | 'unsupported';

const AudioContextClass: typeof AudioContext | undefined =
  typeof window === 'undefined' ? undefined : (window.AudioContext ?? (window as any).webkitAudioContext);

/** 短い音（ピッ）と長い音（ポーン）。時報でよく使われる 440Hz と 880Hz */
const TONES = {
  pip: { frequency: 440, length: 0.12, volume: 0.25 },
  long: { frequency: 880, length: 1.2, volume: 0.25 },
} as const;

export class ChimePlayer {
  private context?: AudioContext;
  /** 予約済みの音。キーは鳴らす時刻（正しい時刻のミリ秒） */
  private scheduled = new Map<number, { when: number; nodes: OscillatorNode[] }>();

  constructor(public enabled: boolean, private onStateChange: () => void) {}

  get state(): SoundState {
    if (!AudioContextClass) return 'unsupported';
    if (!this.enabled) return 'off';
    return this.context?.state === 'running' ? 'on' : 'blocked';
  }

  private ensureContext(): AudioContext | undefined {
    if (!this.context && AudioContextClass) {
      try {
        this.context = new AudioContextClass();
        this.context.addEventListener('statechange', () => {
          if (this.context!.state !== 'running') this.cancel();
          this.onStateChange();
        });
      } catch {
        return undefined;
      }
    }
    return this.context;
  }

  /** 音を出せる状態にする。ブラウザの制限があるため、ボタン操作の中で呼ぶ */
  async unlock(): Promise<void> {
    const context = this.ensureContext();
    if (!context) return;
    try {
      // iPhone は、操作の中で一度音（無音でよい）を鳴らすと、以後は予約した音も鳴る
      const source = context.createBufferSource();
      source.buffer = context.createBuffer(1, 1, 22050);
      source.connect(context.destination);
      source.start();
      if (context.state !== 'running') await context.resume();
    } catch {
      /* 鳴らせないときは state が blocked のまま */
    }
    this.onStateChange();
  }

  /** ページを開いたとき。ブラウザが許していれば操作なしで鳴らせる（多くの場合は blocked になる） */
  tryResume(): void {
    if (!this.enabled) return;
    const context = this.ensureContext();
    if (context && context.state !== 'running') void context.resume().catch(() => {});
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.cancel();
    this.onStateChange();
  }

  /** performance.now() の時刻 perf に、スピーカーから音が出るような AudioContext の時刻 */
  private contextTime(context: AudioContext, perf: number): number {
    const simple = context.currentTime + (perf - performance.now()) / 1000 - (context.outputLatency || context.baseLatency || 0);
    const stamp = context.getOutputTimestamp?.();
    if (stamp?.contextTime && stamp.performanceTime) {
      const precise = stamp.contextTime + (perf - stamp.performanceTime) / 1000;
      // 対応が不完全なブラウザで大きく外れた値が返ることがあるため、近いときだけ使う
      if (Math.abs(precise - simple) < 0.3) return precise;
    }
    return simple;
  }

  /** 音を予約する。toPerf は正しい時刻を performance.now() の時刻に直す関数 */
  schedule(events: readonly ChimeEvent[], toPerf: (at: number) => number): void {
    const context = this.context;
    if (this.state !== 'on' || !context) return;
    for (const [at, item] of this.scheduled) if (item.when < context.currentTime - 2) this.scheduled.delete(at);
    for (const event of events) {
      if (this.scheduled.has(event.at)) continue;
      const when = this.contextTime(context, toPerf(event.at));
      if (when < context.currentTime - 0.03) continue; // もう過ぎた
      this.scheduled.set(event.at, { when, nodes: [this.tone(context, event.kind, Math.max(when, context.currentTime))] });
    }
  }

  /** まだ鳴っていない予約を取り消す（時刻の測り直し・設定の変更のあと、予約し直す） */
  cancel(): void {
    const now = this.context?.currentTime ?? 0;
    for (const [at, item] of this.scheduled) {
      if (item.when > now + 0.01) {
        item.nodes.forEach((node) => { try { node.stop(); node.disconnect(); } catch { /* 既に止まっている */ } });
        this.scheduled.delete(at);
      }
    }
  }

  /** 「音を試す」：すぐに ピッ・ピッ・ピッ・ポーン を鳴らす（OFFのときも鳴らす） */
  async test(): Promise<void> {
    await this.unlock();
    const context = this.context;
    if (!context || context.state !== 'running') return;
    const start = context.currentTime + 0.1;
    (['pip', 'pip', 'pip', 'long'] as const).forEach((kind, i) => this.tone(context, kind, start + i));
  }

  private tone(context: AudioContext, kind: ChimeEvent['kind'], when: number): OscillatorNode {
    const { frequency, length, volume } = TONES[kind];
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = 'sine';
    osc.frequency.value = frequency;
    // 立ち上がりを 5ms にして、プツッという音を防ぐ
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(volume, when + 0.005);
    gain.gain.setValueAtTime(volume, when + length * 0.6);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + length);
    osc.connect(gain).connect(context.destination);
    osc.start(when);
    osc.stop(when + length + 0.02);
    return osc;
  }
}
