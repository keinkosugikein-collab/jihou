// 「マナーモードでも鳴らす」（iPhone・iPad だけ）。
//
// iPhone の Safari は、Web Audio の音を「効果音」として扱い、マナーモード（消音）中は鳴らさない。
// 音楽や動画と同じ「再生」の扱いにすると、マナーモード中も鳴る。時報音そのものは Web Audio のまま
// 鳴らすので、鳴る時刻の正確さは変わらない。
// - iOS 17 以降：navigator.audioSession.type = 'playback'（Audio Session API）
// - それより前：無音の短い音声を <audio> で繰り返し再生しておくと、ページ全体が「再生」の扱いになる
//   （Apple の公式な仕様ではないが、広く使われている方法。iOS の更新で効かなくなる可能性はある）
// 副作用：再生中の音楽が止まる・ロック画面に再生中の表示が出ることがある。そのため利用者が選んだときだけ使う。

type AudioSessionType = 'auto' | 'playback' | 'transient' | 'transient-solo' | 'ambient' | 'play-and-record';
type AudioSession = { type: AudioSessionType };

const audioSession = (): AudioSession | undefined =>
  typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { audioSession?: AudioSession }).audioSession;

/** iPhone・iPad（iPadOS はパソコンの Safari と同じ名乗りをするので、タッチの数で見分ける） */
export function isAppleMobile(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

/** 無音の WAV（8kHz・8bit・モノラル・0.5秒）。ファイルを読み込まずにその場で作る */
export function silentWav(seconds = 0.5, rate = 8000): Uint8Array {
  const samples = Math.round(seconds * rate);
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt の長さ
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // モノラル
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true); // 1秒あたりのバイト数
  view.setUint16(32, 1, true); // 1サンプルのバイト数
  view.setUint16(34, 8, true); // 8bit
  text(36, 'data');
  view.setUint32(40, samples, true);
  bytes.fill(128, 44); // 8bit の無音は 128
  return bytes;
}

export class SilentModeOverride {
  private audio?: HTMLAudioElement;
  private url?: string;
  private active = false;
  private usingSession = false;

  /** マナーモードでも鳴らす。<audio> を使う場合はブラウザの制限があるため、ボタン操作の中で呼ぶ */
  engage(): void {
    this.active = true;
    const session = audioSession();
    if (session) {
      try {
        session.type = 'playback';
        this.usingSession = true;
        return;
      } catch {
        /* 設定できないときは <audio> の方法に切り替える */
      }
    }
    if (!this.audio) {
      this.url = URL.createObjectURL(new Blob([silentWav() as BlobPart], { type: 'audio/wav' }));
      const audio = document.createElement('audio');
      audio.src = this.url;
      audio.loop = true;
      audio.preload = 'auto';
      audio.setAttribute('playsinline', '');
      audio.setAttribute('x-webkit-airplay', 'deny');
      this.audio = audio;
    }
    if (this.audio.paused) void this.audio.play().catch(() => { /* 操作の外では再生できない。次の操作でやり直す */ });
  }

  /** 元の扱い（マナーモード中は鳴らない）に戻す */
  release(): void {
    if (!this.active) return;
    this.active = false;
    if (this.usingSession) {
      try { audioSession()!.type = 'auto'; } catch { /* 何もしない */ }
      this.usingSession = false;
    }
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
      this.audio = undefined;
    }
    if (this.url) {
      URL.revokeObjectURL(this.url);
      this.url = undefined;
    }
  }

  /** ほかの <audio> がページ全体を「再生」の扱いにしている間は、無音の音声を休ませる（engage() で戻る） */
  suspend(): void {
    this.audio?.pause();
  }

  /** 使う設定なのに <audio> が止まっている（ページを開き直した・ほかのアプリが音を出した） */
  get needsGesture(): boolean {
    return this.active && !this.usingSession && (!this.audio || this.audio.paused);
  }
}
