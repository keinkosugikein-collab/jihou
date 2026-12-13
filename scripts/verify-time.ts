// 時刻の精度の確認。ブラウザと同じ計算（src/shared/time-sync.ts）で、サーバーの時刻から端末のずれを求め、
// 「端末の時計をわざとずらしても正しく補正できるか」「誤差はどれくらいか」を数字で出す。
//
// 使い方（Node.js 22.18 以上。TypeScript をそのまま実行できる）
//   node scripts/verify-time.ts http://localhost:8787            … npm run preview（wrangler dev）に対して
//   node scripts/verify-time.ts https://jihou.app                 … 公開後の本番に対して
//   node scripts/verify-time.ts --cloudflare                      … Cloudflare の時刻（/cdn-cgi/trace）とこのPCの差
// オプション
//   --skew=5000        端末の時計が5秒進んでいるふりをする（カンマ区切りで複数可。例 --skew=5000,-3500,90000）
//   --delay=10,60      問い合わせの行きに10ミリ秒、帰りに60ミリ秒の遅れを足す（通信が遅い・片寄っている状態をまねる）
//   --jitter=30        遅れに 0〜30ミリ秒のゆらぎを足す
//   --rounds=10        測る回数（1回 = 問い合わせ5回）
//
// 正解（本当の時刻）にはこのPCの時計を使う。ローカルのサーバーはこのPCの時計で時刻を返すので、
// ずれと誤差の計算そのものを確かめられる。PCの時計と日本標準時の差は
//   w32tm /stripchart /computer:ntp.nict.jp /samples:5 /dataonly
// で別に確かめる（読み取りだけで、PCの設定は変わらない）。
import { bestSync, trueNow, type Sample } from '../src/shared/time-sync.ts';

const args = process.argv.slice(2);
const option = (name: string, fallback: string) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const cloudflare = args.includes('--cloudflare');
const base = args.find((a) => !a.startsWith('--')) ?? 'http://localhost:8787';
const skews = option('skew', '0').split(',').map(Number);
const [up, down] = option('delay', '0,0').split(',').map(Number) as [number, number];
const jitter = Number(option('jitter', '0'));
const rounds = Number(option('rounds', '10'));
const SAMPLES = 5;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const wait = async (ms: number) => {
  if (ms <= 0) return;
  // setTimeout は数ミリ秒ずれるので、最後は待ち続けて合わせる
  const end = performance.now() + ms;
  if (ms > 4) await sleep(ms - 4);
  while (performance.now() < end) { /* busy wait */ }
};
const rand = () => Math.random() * jitter;

async function readServerTime(): Promise<number> {
  if (cloudflare) {
    const text = await (await fetch('https://www.cloudflare.com/cdn-cgi/trace', { cache: 'no-store' })).text();
    return Math.round(Number(/^ts=([\d.]+)$/m.exec(text)![1]) * 1000);
  }
  const res = await fetch(`${base}/api/time?r=${Math.random().toString(36).slice(2)}`, { cache: 'no-store' });
  return ((await res.json()) as { t: number }).t;
}

async function sample(skew: number): Promise<Sample> {
  const sent = performance.now();
  await wait(up + rand()); // 行きの遅れ（サーバーが時刻を読む前）
  const server = await readServerTime();
  await wait(down + rand()); // 帰りの遅れ（読んだ後）
  const received = performance.now();
  return { sent, received, server, wall: Date.now() + skew };
}

const fmt = (ms: number) => `${ms >= 0 ? '+' : ''}${ms.toFixed(1)}ms`;
const stats = (values: number[]) => {
  const abs = values.map(Math.abs).sort((a, b) => a - b);
  return { max: abs.at(-1)!, median: abs[Math.floor(abs.length / 2)]! };
};

console.log(`対象: ${cloudflare ? 'Cloudflare /cdn-cgi/trace' : base}　遅れ: 行き${up}ms 帰り${down}ms ゆらぎ0〜${jitter}ms　${rounds}回×${SAMPLES}問い合わせ`);
await readServerTime(); // 接続を作っておく（最初の1回は接続の準備で遅い）

for (const skew of skews) {
  const offsetErrors: number[] = [];
  const timeErrors: number[] = [];
  const bounds: number[] = [];
  let outside = 0;
  for (let i = 0; i < rounds; i++) {
    const samples: Sample[] = [];
    for (let k = 0; k < SAMPLES; k++) samples.push(await sample(skew));
    const sync = bestSync(samples)!;
    const perf = performance.now();
    const truth = Date.now(); // このPCの時計を正解とする
    const actualError = trueNow(sync, perf) - truth;
    // 求めたずれ − 実際のずれ（cloudflare のときは「Cloudflare とこのPCの差」をそのまま出す）
    const offsetError = sync.deviceOffset - skew;
    offsetErrors.push(offsetError);
    timeErrors.push(actualError);
    bounds.push(sync.error);
    if (!cloudflare && Math.abs(actualError) > sync.error) outside++;
    await sleep(50);
  }
  const t = stats(timeErrors);
  const o = stats(offsetErrors);
  const b = stats(bounds);
  if (cloudflare) {
    const mean = timeErrors.reduce((a, b) => a + b, 0) / timeErrors.length;
    console.log(`Cloudflare の時刻 − このPCの時計: 平均 ${fmt(mean)}（ばらつき最大 ${t.max.toFixed(1)}ms）　表示する誤差: 中央値 ±${b.median.toFixed(1)}ms`);
  } else {
    console.log(
      `端末のずれ ${fmt(skew)} → 求めたずれの誤り: 中央値 ${o.median.toFixed(1)}ms・最大 ${o.max.toFixed(1)}ms　` +
      `補正後の時刻の誤り: 中央値 ${t.median.toFixed(1)}ms・最大 ${t.max.toFixed(1)}ms　` +
      `表示する誤差: 中央値 ±${b.median.toFixed(1)}ms　誤差の範囲を超えた回: ${outside}/${rounds}`,
    );
  }
}
