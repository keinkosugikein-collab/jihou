// サーバーの時刻から「正しい今の時刻」と「端末の時計のずれ」を求める計算（通信はしない。sync-client.ts が使う）。
//
// 考え方（仕様「時刻の取り方」）
// - 送った瞬間 sent と受け取った瞬間 received の間のどこかで、サーバーは時刻 server を読んでいる
// - 往復時間 rtt = received - sent。サーバーが時刻を読んだのは、往復のちょうど真ん中と考える
// - 実際の位置は往復のどこでもありうるので、誤差は最大で往復の半分（rtt / 2）
// - 何回か測って、往復が一番短い（＝誤差が一番小さい）回を使う
//
// 時刻は端末の時計（Date.now）ではなく、端末の時計を変えても影響を受けない performance.now() を基準に進める。
// こうすると、ページを開いている間に端末の時計が変わっても表示はずれない。

/** 1回の問い合わせの記録。sent・received は performance.now()、server・wall はエポックからのミリ秒 */
export interface Sample {
  sent: number;
  received: number;
  /** サーバーの時刻 */
  server: number;
  /** 受け取った瞬間の端末の時計（Date.now） */
  wall: number;
}

export type SyncSource = 'api' | 'date-header' | 'saved';

/** 補正の基準。「performance.now() が perf のとき、正しい時刻は server」 */
export interface Sync {
  perf: number;
  server: number;
  /** 測った時点での誤差の上限（ミリ秒） */
  error: number;
  /** 端末の時計のずれ（端末 − 正しい時刻）。正なら端末が進んでいる */
  deviceOffset: number;
  source: SyncSource;
}

/** サーバーの時刻はミリ秒単位なので、読み取りの丸めで最大1ミリ秒ずれる */
export const SERVER_RESOLUTION_MS = 1;

/**
 * performance.now() の進み方と本当の時間の差（1ミリ秒あたり）。
 * 端末の水晶時計は 1日に数秒程度ずれることがあるため、余裕を見て 50ppm（5分で15ミリ秒）とする
 */
export const DRIFT_PER_MS = 50e-6;

export const rttOf = (s: Sample) => s.received - s.sent;

const isValid = (s: Sample) =>
  [s.sent, s.received, s.server, s.wall].every(Number.isFinite) && s.received >= s.sent && s.server > 0;

/** 1回分の記録から補正の基準を作る */
export function fromSample(s: Sample): Sync {
  const rtt = rttOf(s);
  return {
    perf: (s.sent + s.received) / 2,
    server: s.server,
    error: rtt / 2 + SERVER_RESOLUTION_MS,
    // 受け取った瞬間の正しい時刻は server + rtt / 2
    deviceOffset: s.wall - (s.server + rtt / 2),
    source: 'api',
  };
}

/** 往復が一番短かった回から補正の基準を作る。使える記録がなければ null */
export function bestSync(samples: readonly Sample[]): Sync | null {
  const valid = samples.filter(isValid);
  if (valid.length === 0) return null;
  const best = valid.reduce((a, b) => (rttOf(b) < rttOf(a) ? b : a));
  return fromSample(best);
}

/**
 * 予備：ページの応答に付く Date ヘッダー（秒単位）からおおまかに補正する。
 * Date は秒未満を切り捨てた値なので、本当の時刻は [date, date + 1000) のどこか。真ん中の +500 を使う
 */
export function fromDateHeader(header: string | null, sent: number, received: number, wall: number): Sync | null {
  if (!header) return null;
  const date = Date.parse(header);
  if (!Number.isFinite(date) || received < sent) return null;
  const rtt = received - sent;
  const server = date + 500;
  return {
    perf: (sent + received) / 2,
    server,
    error: 500 + rtt / 2,
    deviceOffset: wall - (server + rtt / 2),
    source: 'date-header',
  };
}

/** 正しい今の時刻（エポックからのミリ秒） */
export const trueNow = (sync: Sync, perfNow: number) => sync.server + (perfNow - sync.perf);

/** 測ってから時間がたつほど performance.now() のずれが積もるので、そのぶん誤差を大きく見積もる */
export const errorAt = (sync: Sync, perfNow: number) => sync.error + Math.abs(perfNow - sync.perf) * DRIFT_PER_MS;

/** 今の時点で誤差が小さい方を選ぶ（測り直しで往復が長かったときは、前の基準を使い続ける） */
export function preferSync(current: Sync | null, next: Sync | null, perfNow: number): Sync | null {
  if (!current) return next;
  if (!next) return current;
  return errorAt(next, perfNow) <= errorAt(current, perfNow) ? next : current;
}

/** 今の端末の時計のずれ（端末 − 正しい時刻） */
export const deviceOffsetAt = (sync: Sync, perfNow: number, wallNow: number) => wallNow - trueNow(sync, perfNow);

/**
 * 測ったときから端末の時計と performance.now() の関係が大きく変わったか。
 * 端末の時計が変更された、またはスリープ中に performance.now() が止まっていた、のどちらか。測り直しのきっかけにする
 */
export const hasJumped = (sync: Sync, perfNow: number, wallNow: number, thresholdMs = 250) =>
  Math.abs(deviceOffsetAt(sync, perfNow, wallNow) - sync.deviceOffset) > thresholdMs;

/**
 * ずれが分かっている端末の時計だけで基準を作り直す（通信できないとき・スリープから戻ったとき）。
 * 端末の時計のずれは短時間ではほとんど変わらない、という前提の目安
 */
export function fromDeviceOffset(deviceOffset: number, perfNow: number, wallNow: number, error: number): Sync {
  return { perf: perfNow, server: wallNow - deviceOffset, error, deviceOffset, source: 'saved' };
}
