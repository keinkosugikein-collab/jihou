// インターバルタイマーの合図の音。Web Audio でその場で作る（音声ファイルは読み込まない）。
// 時報・ポモドーロと同じく、AudioContext の時計で鳴らす時刻に先に予約する。タブが裏にあって
// 画面の更新が止まっていても、時刻どおりに鳴る。どの合図をいつ予約するかは engine.ts の CueBook。
import { AudioKeeper } from '../../shared/audio-keeper.ts';
import type { Cue, CueKind } from './engine.ts';

/** 鳴らす音の一つひとつ。offset は合図の時刻からの秒 */
export interface Note {
  offset: number;
  frequency: number;
  length: number;
  gain: number;
  /** true は鐘のように減衰する音 */
  bell?: boolean;
}

/**
 * - ピッ：時報と同じ 440Hz の短い音（切り替わる3秒前から）
 * - 運動の始まり：時報のポーンと同じ 880Hz の長い音
 * - 休憩の始まり：低めの 587Hz（レ）の長い音。見なくても運動か休憩かわかるように変える
 * - 終わり：ミ・ソ・ドの3音
 */
export function cueNotes(kind: CueKind): Note[] {
  switch (kind) {
    case 'beep': return [{ offset: 0, frequency: 440, length: 0.12, gain: 0.3 }];
    case 'work': return [{ offset: 0, frequency: 880, length: 1.0, gain: 0.3 }];
    case 'rest': return [{ offset: 0, frequency: 587.33, length: 1.2, gain: 0.32, bell: true }];
    case 'finish': return [
      { offset: 0, frequency: 659.25, length: 1.0, gain: 0.3, bell: true },
      { offset: 0.45, frequency: 783.99, length: 1.0, gain: 0.3, bell: true },
      { offset: 0.9, frequency: 1046.5, length: 1.8, gain: 0.3, bell: true },
    ];
  }
}

export type SoundState = 'off' | 'on' | 'blocked' | 'unsupported';

export class IntervalAudio {
  private keeper: AudioKeeper;
  enabled: boolean;
  /** 0〜1 */
  volume: number;
  private onStateChange: () => void;

  constructor(init: { enabled: boolean; volume: number }, onStateChange: () => void) {
    this.enabled = init.enabled;
    this.volume = init.volume;
    this.onStateChange = onStateChange;
    this.keeper = new AudioKeeper({ onChange: () => this.onStateChange() });
  }

  private get context(): AudioContext | undefined {
    return this.keeper.context;
  }

  get state(): SoundState {
    if (!this.keeper.supported) return 'unsupported';
    if (!this.enabled) return 'off';
    return this.running ? 'on' : 'blocked';
  }

  get running(): boolean {
    return this.keeper.running;
  }

  /** 鳴っていた音が止まり、操作がないと戻せない */
  get lost(): boolean {
    return this.keeper.lost;
  }

  /** ボタン操作のときに unlock() した方がよい */
  get needsGesture(): boolean {
    return !this.running || this.keeper.suspect;
  }

  /** 音を出せる状態にする。ブラウザの制限があるため、ボタン操作の中で呼ぶ */
  unlock(): Promise<void> {
    return this.keeper.unlock();
  }

  /** Date.now() の時刻 wall に、スピーカーから音が出るような AudioContext の時刻 */
  private contextTime(context: AudioContext, wall: number): number {
    const perf = performance.now() + (wall - Date.now());
    const simple = context.currentTime + (perf - performance.now()) / 1000 - (context.outputLatency || context.baseLatency || 0);
    const stamp = context.getOutputTimestamp?.();
    if (stamp?.contextTime && stamp.performanceTime) {
      const precise = stamp.contextTime + (perf - stamp.performanceTime) / 1000;
      if (Math.abs(precise - simple) < 0.3) return precise;
    }
    return simple;
  }

  /** 合図を時刻 wall（Date.now() の値）に予約し、取り消す関数を返す。CueBook から呼ぶ */
  play = (cue: Cue, wall: number): (() => void) | null => {
    const context = this.context;
    if (this.state !== 'on' || !context) return null;
    const at = this.contextTime(context, wall);
    const nodes = cueNotes(cue.kind)
      .map((note) => ({ note, when: at + note.offset }))
      .filter(({ when }) => when > context.currentTime - 0.05)
      .map(({ note, when }) => this.tone(context, note, Math.max(when, context.currentTime)));
    if (!nodes.length) return null;
    return () => {
      for (const node of nodes) {
        try { node.stop(); node.disconnect(); } catch { /* 止まっている */ }
      }
    };
  };

  /** 「音を試す」：運動の始まりの合図を、3秒前のピッから今すぐ鳴らす（音がOFFでも鳴らす） */
  async test(): Promise<void> {
    await this.unlock();
    const context = this.context;
    if (!context || context.state !== 'running') return;
    const start = context.currentTime + 0.05;
    for (const [offset, kind] of [[0, 'beep'], [1, 'beep'], [2, 'beep'], [3, 'work']] as const) {
      for (const note of cueNotes(kind)) this.tone(context, note, start + offset + note.offset);
    }
  }

  private tone(context: AudioContext, note: Note, when: number): OscillatorNode {
    const peak = Math.max(0.0001, note.gain * this.volume);
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = 'sine';
    osc.frequency.value = note.frequency;
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(peak, when + 0.005); // 立ち上がり5ms（プツッという音を防ぐ）
    if (note.bell) {
      gain.gain.exponentialRampToValueAtTime(0.0001, when + note.length);
    } else {
      gain.gain.setValueAtTime(peak, when + note.length * 0.6);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + note.length);
    }
    osc.connect(gain).connect(context.destination);
    osc.start(when);
    osc.stop(when + note.length + 0.02);
    return osc;
  }
}
