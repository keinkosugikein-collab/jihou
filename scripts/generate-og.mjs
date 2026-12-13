// OGP画像とアイコンを作って public/ に書き出す。`npm run og` で実行し、できた画像はコミットする。
// 文字はPCのフォントで描くので、日本語フォントのある環境で実行すること（ビルド時には実行しない）。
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
function art(cx, cy, r) {
  const ticks = Array.from({ length: 60 }, (_, i) => {
    const major = i % 5 === 0;
    return `<line x1="0" y1="${-r + 14}" x2="0" y2="${-r + (major ? 44 : 28)}" stroke="${major ? INK : MUTED}" stroke-width="${major ? 8 : 3}" transform="rotate(${i * 6})"/>`;
  }).join('');
  const hand = (deg, len, width, color) =>
    `<line x1="0" y1="${len * 0.18}" x2="0" y2="${-len}" stroke="${color}" stroke-width="${width}" stroke-linecap="round" transform="rotate(${deg})"/>`;
  return `<g transform="translate(${cx} ${cy})">
      <circle r="${r}" fill="#fff" stroke="${INK}" stroke-width="10"/>
      ${ticks}
      ${hand(300, r * 0.5, 16, INK)}${hand(0, r * 0.74, 10, INK)}${hand(0, r * 0.82, 4, '#c2410c')}
      <circle r="12" fill="#c2410c"/>
    </g>`;
}

/** 幅に収まる文字サイズ */
const fitSize = (text, max, width) => Math.min(max, Math.floor(width / Array.from(text).length));

function card(name, nameJa, label, text, badge) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
    <rect width="1200" height="630" fill="#f6f7f9"/>
    <rect x="0" y="0" width="1200" height="14" fill="${INK}"/>
    ${art(930, 300, 200)}
    <text x="930" y="580" font-size="54" text-anchor="middle" font-family="${DIGITS}" font-weight="600" fill="${INK}">10:00:00<tspan font-size="30" fill="${MUTED}">.0</tspan></text>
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
const readJson = async (path) => JSON.parse(await readFile(join(root, path), 'utf8'));

for (const tool of await readdir(join(root, 'src/data/tools'))) {
  for (const file of await readdir(join(root, 'src/data/tools', tool))) {
    const lang = file.replace('.json', '');
    const { pages } = await readJson(`src/data/tools/${tool}/${file}`);
    const { site } = await readJson(`src/i18n/${file}`);
    for (const page of pages) {
      const out = join(root, 'public/og', lang, `${page.slug || 'top'}.png`);
      await mkdir(dirname(out), { recursive: true });
      await sharp(Buffer.from(card(site.name, site.nameJa, page.navLabel, page.ogText, site.ogBadge)))
        .png({ palette: true })
        .toFile(out);
    }
    console.log(`${tool}/${lang}: ${pages.length} images`);
  }
}
await sharp(await readFile(join(root, 'public/favicon.svg')), { density: 300 })
  .resize(180, 180)
  .png()
  .toFile(join(root, 'public/apple-touch-icon.png'));
