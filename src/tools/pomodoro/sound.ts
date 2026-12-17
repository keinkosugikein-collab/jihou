// ポモドーロの音：終わりの知らせ（3種類）と作業用の環境音（ホワイトノイズ・ブラウンノイズ）。
// どちらも Web Audio でその場で作る。音声ファイルは読み込まない（著作権・転送量の心配がない）。
//
// 終わりの音は、AudioContext の時計で終わる時刻に先に予約する。タブが裏にあって画面の更新が止まっていても、
// 時刻どおりに鳴る（時報のページと同じ仕組み）。

export type AlarmKind = 'jihou' | 'pon' | 'chime';
export const ALARM_KINDS: readonly AlarmKind[] = ['jihou', 'pon', 'chime'];
export type NoiseKind = 'off' | 'white' | 'brown';
export const NOISE_KINDS: readonly NoiseKind[] = ['off', 'white', 'brown'];

/** 鳴らす音の一つひとつ。offset は終わる時刻からの秒（負は前） */
export interface Note {
  offset: number;
  frequency: number;
  length: number;
  /** 音量1のときの大きさ */
  gain: number;
  /** true は鐘のように減衰する音 */
  bell?: boolean;
}

/** 音の種類ごとの鳴らし方。どれも、いちばん目立つ音が終わる時刻ちょうどに鳴り始める */
export function alarmNotes(kind: AlarmKind): Note[] {
  switch (kind) {
    case 'jihou': // 時報と同じ ピッ・ピッ・ピッ・ポーン（440Hz と 880Hz）
      return [
        { offset: -3, frequency: 440, length: 0.12, gain: 0.3 },
        { offset: -2, frequency: 440, length: 0.12, gain: 0.3 },
        { offset: -1, frequency: 440, length: 0.12, gain: 0.3 },
        { offset: 0, frequency: 880, length: 1.2, gain: 0.3 },
      ];
    case 'pon': // ポーン（1回）
      return [{ offset: 0, frequency: 880, length: 1.6, gain: 0.32, bell: true }];
    case 'chime': // やわらかいチャイム（ミ・ド・ソ）
      return [
        { offset: 0, frequency: 659.25, length: 1.4, gain: 0.3, bell: true },
        { offset: 0.5, frequency: 523.25, length: 1.4, gain: 0.3, bell: true },
        { offset: 1.0, frequency: 783.99, length: 2.0, gain: 0.3, bell: true },
      ];
  }
}

/**
 * 環境音のもとになる音（モノラル）。length サンプルを作り、くり返し再生する。
 * - ホワイトノイズ：乱数をそのまま使う（ザーッという音）
 * - ブラウンノイズ：乱数を少しずつ足し合わせる（ゴーッという低い音）
 * くり返しのつなぎ目でプツッと鳴らないよう、最後の部分を最初の部分に少しずつ重ねる。
 */
export function noiseSamples(kind: Exclude<NoiseKind, 'off'>, length: number, random: () => number = Math.random): Float32Array {
  const fade = Math.min(Math.floor(length / 8), 4096);
  const raw = new Float32Array(length + fade);
  let last = 0;
  for (let i = 0; i < raw.length; i++) {
    const white = random() * 2 - 1;
    if (kind === 'white') {
      raw[i] = white * 0.5;
    } else {
      // 足し合わせつつ、少しずつ0に戻す（低い音が強くなり、値が際限なく大きくならない）
      last = (last + 0.02 * white) / 1.02;
      raw[i] = last * 3.5;
    }
  }
  // つなぎ目：最後の fade サンプルを、最初の fade サンプルに重ねる
  const out = raw.slice(0, length);
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    out[i] = raw[length + i]! * (1 - t) + raw[i]! * t;
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  if (peak > 0.98) for (let i = 0; i < out.length; i++) out[i] = (out[i]! / peak) * 0.98;
  return out;
}

const AudioContextClass: typeof AudioContext | undefined =
  typeof window === 'undefined' ? undefined : (window.AudioContext ?? (window as any).webkitAudioContext);

/** off: 時報音OFF　on: 鳴らせる　blocked: ONだがブラウザが音を止めている（操作が必要）　unsupported: 鳴らせない */
export type SoundState = 'off' | 'on' | 'blocked' | 'unsupported';

export class PomodoroAudio {
  private context?: AudioContext;
  private alarm?: { key: number; nodes: AudioScheduledSourceNode[]; when: number };
  private noise?: { source: AudioBufferSourceNode; gain: GainNode; kind: NoiseKind };
  private buffers = new Map<NoiseKind, AudioBuffer>();

  alarmEnabled: boolean;
  alarmKind: AlarmKind;
  /** 0〜1 */
  alarmVolume: number;
  noiseVolume: number;
  private onStateChange: () => void;

  constructor(
    init: { alarmEnabled: boolean; alarmKind: AlarmKind; alarmVolume: number; noiseVolume: number },
    onStateChange: () => void,
  ) {
    this.onStateChange = onStateChange;
    this.alarmEnabled = init.alarmEnabled;
    this.alarmKind = init.alarmKind;
    this.alarmVolume = init.alarmVolume;
    this.noiseVolume = init.noiseVolume;
  }

  get supported(): boolean {
    return !!AudioContextClass;
  }

  /** 終わりの音の状態（ボタンの表示に使う） */
  get state(): SoundState {
    if (!AudioContextClass) return 'unsupported';
    if (!this.alarmEnabled) return 'off';
    return this.running ? 'on' : 'blocked';
  }

  get running(): boolean {
    return this.context?.state === 'running';
  }

  private ensureContext(): AudioContext | undefined {
    if (!this.context && AudioContextClass) {
      try {
        this.context = new AudioContextClass();
        this.context.addEventListener('statechange', () => {
          if (this.context!.state !== 'running') this.cancelAlarm();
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
      /* 鳴らせないときは blocked のまま */
    }
    this.onStateChange();
  }

  /** performance.now() の時刻 perf に、スピーカーから音が出るような AudioContext の時刻 */
  private contextTime(context: AudioContext, perf: number): number {
    const simple = context.currentTime + (perf - performance.now()) / 1000 - (context.outputLatency || context.baseLatency || 0);
    const stamp = context.getOutputTimestamp?.();
    if (stamp?.contextTime && stamp.performanceTime) {
      const precise = stamp.contextTime + (perf - stamp.performanceTime) / 1000;
      if (Math.abs(precise - simple) < 0.3) return precise;
    }
    return simple;
  }

  /** 予約済みの終わりの音（key はラウンドの終わる時刻）。同じものは予約し直さない */
  hasAlarm(key: number): boolean {
    return this.alarm?.key === key;
  }

  /** 終わりの音を予約する。endPerf は終わる時刻を performance.now() の時刻に直したもの */
  scheduleAlarm(key: number, endPerf: number): void {
    const context = this.context;
    if (this.state !== 'on' || !context || this.hasAlarm(key)) return;
    this.cancelAlarm();
    const end = this.contextTime(context, endPerf);
    const notes = alarmNotes(this.alarmKind);
    // 最初の音がもう過ぎていても、残りの音は鳴らす
    const nodes = notes
      .map((note) => ({ note, when: end + note.offset }))
      .filter(({ when }) => when > context.currentTime - 0.05)
      .map(({ note, when }) => this.tone(context, note, Math.max(when, context.currentTime)));
    this.alarm = { key, nodes, when: end };
  }

  /** まだ鳴っていない終わりの音を取り消す（一時停止・リセット・設定の変更のあと） */
  cancelAlarm(): void {
    const now = this.context?.currentTime ?? 0;
    if (this.alarm && this.alarm.when + 3 > now) {
      for (const node of this.alarm.nodes) {
        try { node.stop(); node.disconnect(); } catch { /* 止まっている */ }
      }
    }
    this.alarm = undefined;
  }

  /** 「音を試す」：今すぐ鳴らす（時報音がOFFでも鳴らす） */
  async test(): Promise<void> {
    await this.unlock();
    const context = this.context;
    if (!context || context.state !== 'running') return;
    const notes = alarmNotes(this.alarmKind);
    const start = context.currentTime + 0.1 - Math.min(...notes.map((n) => n.offset));
    for (const note of notes) this.tone(context, note, start + note.offset);
  }

  private tone(context: AudioContext, note: Note, when: number): OscillatorNode {
    const peak = Math.max(0.0001, note.gain * this.alarmVolume);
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

  // ---- 環境音 ----

  get noiseKind(): NoiseKind {
    return this.noise?.kind ?? 'off';
  }

  private noiseBuffer(context: AudioContext, kind: Exclude<NoiseKind, 'off'>): AudioBuffer {
    let buffer = this.buffers.get(kind);
    if (!buffer) {
      const length = Math.round(context.sampleRate * 8); // 8秒をくり返す
      buffer = context.createBuffer(1, length, context.sampleRate);
      buffer.getChannelData(0).set(noiseSamples(kind, length));
      this.buffers.set(kind, buffer);
    }
    return buffer;
  }

  /** 環境音を流す・止める。0.5秒かけて大きく・小さくする */
  setNoise(kind: NoiseKind): void {
    const context = this.context;
    if (kind === this.noiseKind) return;
    this.stopNoise();
    if (kind === 'off' || !context || context.state !== 'running') return;
    const source = context.createBufferSource();
    source.buffer = this.noiseBuffer(context, kind);
    source.loop = true;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, context.currentTime);
    gain.gain.linearRampToValueAtTime(this.noiseVolume, context.currentTime + 0.5);
    source.connect(gain).connect(context.destination);
    source.start();
    this.noise = { source, gain, kind };
  }

  setNoiseVolume(volume: number): void {
    this.noiseVolume = volume;
    const context = this.context;
    if (this.noise && context) this.noise.gain.gain.setTargetAtTime(volume, context.currentTime, 0.05);
  }

  private stopNoise(): void {
    const noise = this.noise;
    const context = this.context;
    if (!noise || !context) return;
    this.noise = undefined;
    const now = context.currentTime;
    noise.gain.gain.cancelScheduledValues(now);
    noise.gain.gain.setValueAtTime(noise.gain.gain.value, now);
    noise.gain.gain.linearRampToValueAtTime(0, now + 0.5);
    noise.source.stop(now + 0.55);
  }
}
