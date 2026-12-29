// ビルド後の確認。ページの登録漏れがあれば失敗させる。
// - sitemap に載っているページが実際に出力されている
// - 出力されたページが sitemap に載っている（src/data に登録し忘れていない）
// - 各ページの OGP 画像がある
// - すべての HTML にアドセンスの確認用メタタグがあり、ads.txt がある
// - / を /ja/ へ301転送する設定（_redirects）がある
// - 広告（src/data/ads.ts）：オフなら広告のスクリプトも枠も出ていない。オンなら番号がすべて入っていて、
//   ツールのページに枠が3つずつあり、運営者情報などのページにはない
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const listed = new Set(
  [...readFileSync(join(dist, 'sitemap.xml'), 'utf8').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => new URL(m[1]).pathname),
);
const built = new Set(
  readdirSync(dist, { recursive: true })
    .map((file) => relative(dist, join(dist, file)).split(sep).join('/'))
    .filter((file) => file.endsWith('/index.html'))
    .map((file) => '/' + file.slice(0, -'index.html'.length)),
);

const problems = [];
// 【試験用・公開前に外す】音の試験のページ。検索に載せないこと・main に入れないことだけ確かめて、ほかの確認からは外す
const TEST_PAGE = 'test/ticket-sound/index.html';
if (built.delete('/test/ticket-sound/')) {
  if (!readFileSync(join(dist, TEST_PAGE), 'utf8').includes('<meta name="robots" content="noindex')) problems.push('試験用ページに noindex がない');
  if (process.env.WORKERS_CI_BRANCH === 'main') problems.push('試験用ページが残ったまま main で公開しようとしている');
}
for (const path of listed) if (!built.has(path)) problems.push(`sitemap にあるのに出力がない: ${path}`);
for (const path of built) if (!listed.has(path)) problems.push(`出力されたが src/data に登録がない: ${path}`);
for (const path of built) {
  const image = readFileSync(join(dist, path, 'index.html'), 'utf8').match(/property="og:image" content="([^"]+)"/)?.[1];
  if (!image || !existsSync(join(dist, new URL(image).pathname))) {
    problems.push(`OGP画像がない（npm run og を実行）: ${path}`);
  }
}

const adsense = readFileSync(new URL('../src/config.ts', import.meta.url), 'utf8').match(/ADSENSE_CLIENT = '([^']*)'/)?.[1];
if (adsense) {
  const htmlFiles = readdirSync(dist, { recursive: true })
    .map((file) => relative(dist, join(dist, file)).split(sep).join('/'))
    .filter((file) => file.endsWith('.html') && file !== TEST_PAGE);
  for (const file of htmlFiles) {
    if (!readFileSync(join(dist, file), 'utf8').includes(`<meta name="google-adsense-account" content="${adsense}">`)) {
      problems.push(`アドセンスの確認用メタタグがない: ${file}`);
    }
  }
  if (!existsSync(join(dist, 'ads.txt'))) problems.push('ads.txt がない');
}

const adsSource = readFileSync(new URL('../src/data/ads.ts', import.meta.url), 'utf8');
const adsEnabled = /export const ADS_ENABLED = true;/.test(adsSource);
const files = readdirSync(dist, { recursive: true }).map((file) => relative(dist, join(dist, file)).split(sep).join('/'));
if (!adsEnabled) {
  for (const file of files.filter((f) => /\.(html|js)$/.test(f))) {
    const text = readFileSync(join(dist, file), 'utf8');
    if (/adsbygoogle|googlesyndication|class="ad /.test(text)) problems.push(`広告がオフなのに広告のコードがある: ${file}`);
  }
} else {
  const slots = [...adsSource.matchAll(/'([a-z-]+)': '(\d*)'/g)];
  if (slots.length !== 3 || slots.some(([, , id]) => !/^\d{6,}$/.test(id))) {
    problems.push('広告がオンなのに、広告ユニットの番号（src/data/ads.ts の AD_SLOTS）が入っていない');
  }
  const toolPaths = [...built].filter((path) => !/^\/[a-z]+\/(about|privacy|contact)\/$/.test(path));
  for (const path of built) {
    const count = (readFileSync(join(dist, path, 'index.html'), 'utf8').match(/<aside class="ad /g) ?? []).length;
    const want = toolPaths.includes(path) ? 3 : 0;
    if (count !== want) problems.push(`広告枠が${count}つ（${want}つのはず）: ${path}`);
  }
  if (/class="ad /.test(readFileSync(join(dist, '404.html'), 'utf8'))) problems.push('404 に広告枠がある');
}

const redirects = join(dist, '_redirects');
if (!existsSync(redirects) || !/^\/ \/ja\/ 301$/m.test(readFileSync(redirects, 'utf8'))) {
  problems.push('/ を /ja/ へ301転送する設定がない（public/_redirects）');
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`check-dist: ${built.size} ページOK`);
