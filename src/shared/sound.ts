// 時報音。Web Audio で合成する（音声ファイルを読み込まない）。
// 鳴らす時刻は AudioContext の時計で先に予約するので、タブが裏にあって画面の更新が止まっていても時刻どおりに鳴る。
import { AudioKeeper } from './audio-keeper.ts';
import type { ChimeEvent } from './chime.ts';
import { TONES } from './tones.ts';

/** off: 利用者がOFF　on: 鳴らせる　blocked: ONだがブラウザが音を止めている（ボタン操作が必要）　unsupported: 鳴らせない */
export type SoundState = 'off' | 'on' | 'blocked' | 'unsupported';

export class ChimePlayer {
  private keeper: AudioKeeper;
  /** 予約済みの音。キーは鳴らす時刻（正しい時刻のミリ秒） */
  private scheduled = new Map<number, { when: number; nodes: OscillatorNode[] }>();

  constructor(public enabled: boolean, private onStateChange: () => void) {
    this.keeper = new AudioKeeper({
      onChange: () => {
        if (!this.keeper.running) this.cancel();
        this.onStateChange();
      },
      onReplace: () => this.scheduled.clear(),
    });
  }

  private get context(): AudioContext | undefined {
    return this.keeper.context;
  }

  get state(): SoundState {
    if (!this.keeper.supported) return 'unsupported';
    if (!this.enabled) return 'off';
    return this.keeper.running ? 'on' : 'blocked';
  }

  /** 鳴っていた音が止まり、操作がないと戻せない */
  get lost(): boolean {
    return this.state === 'blocked' && this.keeper.lost;
  }

  /** ボタン操作のときに unlock() した方がよい */
  get needsGesture(): boolean {
    return this.state === 'blocked' || (this.state === 'on' && this.keeper.suspect);
  }

  /** 音を出せる状態にする。ブラウザの制限があるため、ボタン操作の中で呼ぶ */
  unlock(): Promise<void> {
    return this.keeper.unlock();
  }

  /** ページを開いたとき。ブラウザが許していれば操作なしで鳴らせる（多くの場合は blocked になる） */
  tryResume(): void {
    if (this.enabled) this.keeper.resumeQuietly();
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
