// ビルド後の確認。ページの登録漏れがあれば失敗させる。
// - sitemap に載っているページが実際に出力されている
// - 出力されたページが sitemap に載っている（src/data に登録し忘れていない）
// - 各ページの OGP 画像がある
// - すべての HTML にアドセンスの確認用メタタグがあり、ads.txt がある
// - / を /ja/ へ301転送する設定（_redirects）がある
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
    .filter((file) => file.endsWith('.html'));
  for (const file of htmlFiles) {
    if (!readFileSync(join(dist, file), 'utf8').includes(`<meta name="google-adsense-account" content="${adsense}">`)) {
      problems.push(`アドセンスの確認用メタタグがない: ${file}`);
    }
  }
  if (!existsSync(join(dist, 'ads.txt'))) problems.push('ads.txt がない');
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
