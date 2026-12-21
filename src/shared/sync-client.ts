// /api/time に問い合わせて、正しい時刻の基準を保つ（計算は time-sync.ts）。
// 問い合わせは、開いたときの5回と、5分ごと・タブに戻ったとき・端末の時計が変わったときの3回だけ。毎秒は問い合わせない。
import { load, save } from './storage.ts';
import {
  bestSync, errorAt, fromDateHeader, fromDeviceOffset, hasJumped, preferSync, trueNow,
  type Sample, type Sync,
} from './time-sync.ts';
import { wallNow } from './wall.ts';
import { ADS_ENABLED } from '../data/ads.ts';

/**
 * syncing: 最初の測定中　ok: サーバーの時刻で補正済み　rough: Date ヘッダーでおおまかに補正
 * stale: 通信できず、前回測ったずれで表示（未確認）　none: 一度も測れず、端末の時計のまま（未確認）
 */
export type SyncStatus = 'syncing' | 'ok' | 'rough' | 'stale' | 'none';

const ENDPOINT = '/api/time';
const SAVED_KEY = 'jihou:v1:offset';
const FIRST_SAMPLES = 5;
const RESYNC_SAMPLES = 3;
export const RESYNC_MS = 5 * 60_000;
/** 測り直しの間隔の最短（タブの切り替えを繰り返したときなど） */
const MIN_GAP_MS = 15_000;
const TIMEOUT_MS = 3000;
/** 保存したずれを使うのは、測ってから7日以内 */
const SAVED_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

interface Saved { offset: number; at: number }

let counter = 0;

/** 1回問い合わせる。失敗したら null */
async function measureOnce(): Promise<Sample | null> {
  const url = new URL(`${ENDPOINT}?r=${Date.now().toString(36)}${counter++}`, location.href).href;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const sent = performance.now();
    const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
    const received = performance.now();
    const wall = wallNow();
    if (!res.ok) return null;
    const { t } = (await res.json()) as { t: unknown };
    if (typeof t !== 'number') return null;
    // 通信の記録（Resource Timing）があれば、送信開始〜最初の1バイト受信の間を往復とする。
    // fetch の待ち時間より、ブラウザ内部の処理時間を含まないぶん短く、誤差が小さくなる
    const entry = performance.getEntriesByName(url).at(-1) as PerformanceResourceTiming | undefined;
    if (entry && entry.requestStart > 0 && entry.responseStart >= entry.requestStart && entry.responseStart <= received) {
      return { sent: entry.requestStart, received: entry.responseStart, server: t, wall: wall - (received - entry.responseStart) };
    }
    return { sent, received, server: t, wall };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 予備：このページを取り直し、応答の Date ヘッダー（秒単位）でおおまかに補正する */
async function measureByDateHeader(): Promise<Sync | null> {
  try {
    const sent = performance.now();
    const res = await fetch(location.pathname, { method: 'HEAD', cache: 'no-store' });
    const received = performance.now();
    return fromDateHeader(res.headers.get('Date'), sent, received, wallNow());
  } catch {
    return null;
  }
}

export class TimeSync {
  sync: Sync | null = null;
  status: SyncStatus = 'syncing';
  /** 最後に測り終えた時刻（performance.now） */
  lastAttempt = -Infinity;
  private running = false;
  /** 端末の時計が変わった・スリープから戻ったなど、今の基準を信用しない */
  private untrusted = false;

  constructor(private onChange: () => void) {
    const saved = load<Saved>(SAVED_KEY);
    if (saved && Number.isFinite(saved.offset) && Math.abs(wallNow() - saved.at) < SAVED_MAX_AGE_MS) {
      this.sync = fromDeviceOffset(saved.offset, performance.now(), wallNow(), 1000);
      this.untrusted = true;
    }
  }

  /** 正しい今の時刻。基準がなければ端末の時計 */
  now(perfNow = performance.now()): number {
    return this.sync ? trueNow(this.sync, perfNow) : wallNow();
  }

  /** 表示用の誤差（ミリ秒）。未確認のときは null */
  error(perfNow = performance.now()): number | null {
    return this.sync && (this.status === 'ok' || this.status === 'rough') ? errorAt(this.sync, perfNow) : null;
  }

  /** 端末の時計のずれ（端末 − 正しい時刻）。分からなければ null */
  deviceOffset(perfNow = performance.now()): number | null {
    if (!this.sync || this.status === 'syncing' || this.status === 'none') return null;
    return wallNow() - trueNow(this.sync, perfNow);
  }

  async measure(count = RESYNC_SAMPLES): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const samples: Sample[] = [];
      for (let i = 0; i < count; i++) {
        const sample = await measureOnce();
        if (sample) samples.push(sample);
        else if (samples.length === 0 && i >= 1) break; // 2回続けて失敗したら、つながらないとみなす
      }
      const measured = bestSync(samples);
      const hasGoodSync = !this.untrusted && this.sync?.source === 'api';
      if (measured) {
        this.sync = preferSync(this.untrusted ? null : this.sync, measured, performance.now());
        this.untrusted = false;
        this.status = 'ok';
        save(SAVED_KEY, { offset: this.sync!.deviceOffset, at: wallNow() } satisfies Saved);
      } else if (hasGoodSync) {
        // 前に測れた基準があるなら、それを使い続けて「未確認」と出す（仕様：最後に測ったずれを使う）
        this.status = 'stale';
      } else {
        // 一度も測れていない：予備として Date ヘッダー（秒単位）でおおまかに補正する
        const rough = await measureByDateHeader();
        if (rough) {
          this.sync = rough;
          this.untrusted = false;
          this.status = 'rough';
        } else {
          this.status = this.sync ? 'stale' : 'none';
        }
      }
    } finally {
      this.lastAttempt = performance.now();
      this.running = false;
      this.onChange();
    }
  }

  /** 開いたときに呼ぶ */
  start(): void {
    if (ADS_ENABLED) {
      // 広告（shared/ads.ts）は、最初の測定が終わってから読み込む。広告がオフのときはこの処理ごと消える
      const html = document.documentElement;
      html.dataset.timeSync = 'measuring';
      void this.measure(FIRST_SAMPLES).finally(() => {
        html.dataset.timeSync = 'ready';
        document.dispatchEvent(new Event('jihou:time-ready'));
      });
    } else {
      void this.measure(FIRST_SAMPLES);
    }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.measureIfDue(MIN_GAP_MS);
    });
    addEventListener('online', () => this.measureIfDue(0));
  }

  measureIfDue(gap = RESYNC_MS): void {
    if (performance.now() - this.lastAttempt >= gap) void this.measure();
  }

  /** 時計を進めるたびに呼ぶ。定期的な測り直しと、端末の時計の変化の検出 */
  check(perfNow = performance.now()): void {
    if (this.sync && hasJumped(this.sync, perfNow, wallNow())) {
      // スリープ中に performance.now() が止まるブラウザがあるため、いったん「端末の時計のずれは変わっていない」
      // として基準を作り直し、すぐに測り直す（端末の時計が変更されたのなら、測り直しで正しく戻る）
      this.sync = fromDeviceOffset(this.sync.deviceOffset, perfNow, wallNow(), this.sync.error);
      this.untrusted = true;
      this.status = 'syncing';
      this.lastAttempt = -Infinity;
      this.onChange();
    }
    this.measureIfDue(this.untrusted ? MIN_GAP_MS : RESYNC_MS);
  }
}
