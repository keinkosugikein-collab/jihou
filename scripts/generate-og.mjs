// OGP画像とアイコンを作って public/ に書き出す。`npm run og` で実行し、できた画像はコミットする。
// 文字はPCのフォントで描くので、日本語フォントのある環境で実行すること（ビルド時には実行しない）。
// ふだんは、まだ無い画像だけを作る（公開済みの画像を変えないため）。作り直すときは `npm run og -- --force`。
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const FONT = "'Hiragino Sans', 'BIZ UDPGothic', 'Yu Gothic UI', Meiryo, sans-serif";
const DIGITS = "'Segoe UI', 'SF Pro Display', Roboto, Arial, sans-serif";
const INK = '#16233f';
const MUTED = '#55607a';
const ACCENT = '#2c5aa0';
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 右側の絵：アナログ時計と、その下のデジタル表示 */
function art(cx, cy, r, angles = { h: 300, m: 0, s: 0 }) {
  const ticks = Array.from({ length: 60 }, (_, i) => {
    const major = i % 5 === 0;
    return `<line x1="0" y1="${-r + 14}" x2="0" y2="${-r + (major ? 44 : 28)}" stroke="${major ? INK : MUTED}" stroke-width="${major ? 8 : 3}" transform="rotate(${i * 6})"/>`;
  }).join('');
  const hand = (deg, len, width, color) =>
    `<line x1="0" y1="${len * 0.18}" x2="0" y2="${-len}" stroke="${color}" stroke-width="${width}" stroke-linecap="round" transform="rotate(${deg})"/>`;
  return `<g transform="translate(${cx} ${cy})">
      <circle r="${r}" fill="#fff" stroke="${INK}" stroke-width="10"/>
      ${ticks}
      ${hand(angles.h, r * 0.5, 16, INK)}${hand(angles.m, r * 0.74, 10, INK)}${hand(angles.s, r * 0.82, 4, '#c2410c')}
      <circle r="12" fill="#c2410c"/>
    </g>`;
}

/** ポモドーロの絵：進み具合の輪と残り時間 */
function pomodoroArt(cx, cy, r) {
  const c = 2 * Math.PI * r;
  return `<g transform="translate(${cx} ${cy})">
      <circle r="${r + 26}" fill="#fff" stroke="#d8dde6" stroke-width="4"/>
      <circle r="${r}" fill="none" stroke="#e8eef8" stroke-width="30"/>
      <circle r="${r}" fill="none" stroke="${INK}" stroke-width="30" stroke-linecap="round"
        stroke-dasharray="${(c * 0.72).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90)"/>
      <text y="30" font-size="104" text-anchor="middle" font-family="${DIGITS}" font-weight="600" fill="${INK}">25:00</text>
    </g>`;
}

/** 世界時計の絵：地球（経線・緯線）と、昼の側の影 */
function worldArt(cx, cy, r) {
  const meridians = [0.35, 0.72].map((k) => `<ellipse rx="${(r * k).toFixed(1)}" ry="${r}" fill="none" stroke="${ACCENT}" stroke-width="5"/>`).join('');
  const parallels = [-0.5, 0, 0.5].map((k) => {
    const y = r * k;
    const half = Math.sqrt(r * r - y * y);
    return `<line x1="${(-half).toFixed(1)}" y1="${y}" x2="${half.toFixed(1)}" y2="${y}" stroke="${ACCENT}" stroke-width="5"/>`;
  }).join('');
  return `<g transform="translate(${cx} ${cy})">
      <circle r="${r}" fill="#e8eef8"/>
      <path d="M 0 ${-r} A ${r} ${r} 0 0 1 0 ${r} A ${r * 0.35} ${r} 0 0 0 0 ${-r} Z" fill="#c9d6ea"/>
      ${meridians}<line x1="0" y1="${-r}" x2="0" y2="${r}" stroke="${ACCENT}" stroke-width="5"/>${parallels}
      <circle r="${r}" fill="none" stroke="${INK}" stroke-width="10"/>
    </g>`;
}

/** インターバルの絵：運動（オレンジ）と休憩（緑）が交互に並ぶ帯と、大きな残り秒数 */
function intervalArt(cx, cy) {
  const blocks = Array.from({ length: 7 }, (_, i) => {
    const work = i % 2 === 0;
    const w = work ? 64 : 32;
    return { work, w };
  });
  const width = blocks.reduce((sum, b) => sum + b.w, 0) + (blocks.length - 1) * 6;
  let x = cx - width / 2;
  const bar = blocks.map((b) => {
    const rect = `<rect x="${x}" y="${cy + 150}" width="${b.w}" height="40" rx="6" fill="${b.work ? '#c2410c' : '#17734a'}"/>`;
    x += b.w + 6;
    return rect;
  }).join('');
  return `<rect x="${cx - 190}" y="${cy - 190}" width="380" height="310" rx="28" fill="#c2410c"/>
    <text x="${cx}" y="${cy - 120}" font-size="44" text-anchor="middle" font-family="${FONT}" font-weight="bold" fill="#fff">運動</text>
    <text x="${cx}" y="${cy + 70}" font-size="190" text-anchor="middle" font-family="${DIGITS}" font-weight="600" fill="#fff">17</text>
    ${bar}`;
}

/** 大きく映す時計の絵：デジタルは黒地に大きな時・分・秒、アナログは大きな文字盤だけ */
function displayArt(slug) {
  if (slug === 'digital') {
    return `<rect x="680" y="120" width="500" height="380" rx="28" fill="#000"/>
    <text x="930" y="345" font-size="104" text-anchor="middle" font-family="${DIGITS}" font-weight="600" fill="#fff">14:05:37</text>
    <text x="930" y="420" font-size="34" text-anchor="middle" font-family="${FONT}" fill="#a9b1c1">12月21日（月）</text>
    <text x="930" y="580" font-size="40" text-anchor="middle" font-family="${FONT}" font-weight="bold" fill="${INK}">画面いっぱいに表示</text>`;
  }
  return `${art(930, 300, 250, { h: 304, m: 48, s: 222 })}
    <text x="930" y="605" font-size="36" text-anchor="middle" font-family="${FONT}" font-weight="bold" fill="${INK}">秒針つき</text>`;
}

/** 幅に収まる文字サイズ */
const fitSize = (text, max, width) => Math.min(max, Math.floor(width / Array.from(text).length));

function card(tool, slug, name, nameJa, label, text, badge) {
  const picture = tool === 'display'
    ? displayArt(slug)
    : tool === 'interval'
    ? intervalArt(930, 280)
    : tool === 'world'
    ? `${worldArt(930, 280, 180)}
    <g text-anchor="middle" fill="${INK}">${[['東京', '22:00'], ['ロンドン', '13:00'], ['NY', '8:00']].map(([city, time], i) => `
      <text x="${780 + i * 150}" y="535" font-size="28" font-family="${FONT}" fill="${MUTED}">${city}</text>
      <text x="${780 + i * 150}" y="590" font-size="46" font-family="${DIGITS}" font-weight="600">${time}</text>`).join('')}
    </g>`
    : tool === 'pomodoro'
    ? `${pomodoroArt(930, 290, 170)}
    <text x="930" y="580" font-size="44" text-anchor="middle" font-family="${FONT}" font-weight="bold" fill="#146c48">集中 → 休憩 → 集中</text>`
    : `${art(930, 300, 200)}
    <text x="930" y="580" font-size="54" text-anchor="middle" font-family="${DIGITS}" font-weight="600" fill="${INK}">10:00:00<tspan font-size="30" fill="${MUTED}">.0</tspan></text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
    <rect width="1200" height="630" fill="#f6f7f9"/>
    <rect x="0" y="0" width="1200" height="14" fill="${INK}"/>
    ${picture}
    <g font-family="${FONT}" fill="${INK}">
      <text x="80" y="150" font-size="72" font-weight="bold" font-family="${DIGITS}">${escape(name)} <tspan font-size="40" font-family="${FONT}" fill="${MUTED}">${escape(nameJa)}</tspan></text>
      <text x="80" y="320" font-size="${fitSize(label, 76, 600)}" font-weight="bold">${escape(label)}</text>
      <text x="80" y="410" font-size="${fitSize(text, 40, 600)}">${escape(text)}</text>
      <rect x="80" y="470" width="320" height="68" rx="12" fill="${ACCENT}"/>
      <text x="240" y="516" font-size="32" font-weight="bold" text-anchor="middle" fill="#fff">${escape(badge)}</text>
    </g>
  </svg>`;
}

const root = fileURLToPath(new URL('../', import.meta.url));
const force = process.argv.includes('--force');
const readJson = async (path) => JSON.parse(await readFile(join(root, path), 'utf8'));

for (const tool of await readdir(join(root, 'src/data/tools'))) {
  for (const file of await readdir(join(root, 'src/data/tools', tool))) {
    const lang = file.replace('.json', '');
    const { pages, label } = await readJson(`src/data/tools/${tool}/${file}`);
    const { site } = await readJson(`src/i18n/${file}`);
    let made = 0;
    for (const page of pages) {
      const out = join(root, 'public/og', lang, `${page.slug || 'top'}.png`);
      if (existsSync(out) && !force) continue;
      await mkdir(dirname(out), { recursive: true });
      await sharp(Buffer.from(card(tool, page.slug, site.name, site.nameJa, pages.length === 1 ? label : page.navLabel, page.ogText, site.ogBadge)))
        .png({ palette: true })
        .toFile(out);
      made++;
    }
    console.log(`${tool}/${lang}: ${made} images（${pages.length - made} は作成済みのため変更なし）`);
  }
}
const icon = join(root, 'public/apple-touch-icon.png');
if (force || !existsSync(icon)) {
  await sharp(await readFile(join(root, 'public/favicon.svg')), { density: 300 })
    .resize(180, 180)
    .png()
    .toFile(icon);
}
