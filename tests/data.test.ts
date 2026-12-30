import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const at = (path: string) => new URL(`../${path}`, import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(at(path), 'utf8'));
const langs = readdirSync(at('src/i18n/'))
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));
const toolIds = readdirSync(at('src/data/tools/'));

const length = (texts: string[]) => Array.from(texts.join('')).length;

for (const lang of langs) {
  const tools = toolIds.map((id) => read(`src/data/tools/${id}/${lang}.json`));
  const pages = tools.flatMap((tool) => tool.pages);
  const legal = read(`src/data/legal/${lang}.json`);

  test(`${lang}: 時報のページはトップと用途ページ3本`, () => {
    const slugs = read(`src/data/tools/clock/${lang}.json`).pages.map((p: { slug: string }) => p.slug);
    assert.deepEqual(slugs, ['', 'ticket', 'adjust', '117']);
  });

  test(`${lang}: 法務ページは運営者情報・プライバシーポリシー・お問い合わせ`, () => {
    assert.deepEqual(legal.map((p: { slug: string }) => p.slug), ['about', 'privacy', 'contact']);
  });

  test(`${lang}: URL・タイトル・説明文が重複しない`, () => {
    for (const key of ['slug', 'title', 'description']) {
      const values = [...pages, ...legal].map((p: any) => p[key]);
      assert.equal(new Set(values).size, values.length, key);
    }
  });

  test(`${lang}: 使い方・こんなときに・FAQは各300〜800字`, () => {
    for (const p of pages) {
      const sections = {
        howTo: length(p.howTo),
        uses: length(p.uses.flatMap((u: any) => [u.title, u.text])),
        faq: length(p.faq.flatMap((f: any) => [f.q, f.a])),
      };
      for (const [name, n] of Object.entries(sections)) {
        assert.ok(n >= 300 && n <= 800, `${p.slug || 'top'} ${name}: ${n}字`);
      }
    }
  });

  test(`${lang}: どのツールもメニューのグループに入っている（グループは時報・時計・タイマー）`, () => {
    const groups = read(`src/data/groups/${lang}.json`).map((g: { id: string }) => g.id);
    assert.deepEqual(groups, ['chime', 'clock', 'timer']);
    for (const [i, tool] of tools.entries()) {
      assert.ok(groups.includes(tool.group), `${toolIds[i]} のグループ「${tool.group}」がない`);
    }
    const byGroup = (g: string) => toolIds.filter((_, i) => tools[i].group === g).sort();
    assert.deepEqual(byGroup('chime'), ['clock']);
    assert.deepEqual(byGroup('clock'), ['display', 'world']);
    assert.deepEqual(byGroup('timer'), ['interval', 'pomodoro']);
  });

  test(`${lang}: ポモドーロは1ページ（言葉だけ変えた別ページは作らない）`, () => {
    const slugs = read(`src/data/tools/pomodoro/${lang}.json`).pages.map((p: { slug: string }) => p.slug);
    assert.deepEqual(slugs, ['pomodoro']);
  });

  test(`${lang}: 世界時計は1ページ（都市ごとのページは作らない）`, () => {
    const slugs = read(`src/data/tools/world/${lang}.json`).pages.map((p: { slug: string }) => p.slug);
    assert.deepEqual(slugs, ['world']);
  });

  test(`${lang}: インターバルタイマーは1ページ（「タバタ式タイマー」など設定だけ違うページは作らない）`, () => {
    const slugs = read(`src/data/tools/interval/${lang}.json`).pages.map((p: { slug: string }) => p.slug);
    assert.deepEqual(slugs, ['interval']);
  });

  test(`${lang}: 大きく映す時計はデジタルとアナログの2ページ`, () => {
    const slugs = read(`src/data/tools/display/${lang}.json`).pages.map((p: { slug: string }) => p.slug);
    assert.deepEqual(slugs, ['digital', 'analog']);
  });

  test(`${lang}: 時計の初期設定がそろっている`, () => {
    for (const p of read(`src/data/tools/clock/${lang}.json`).pages) {
      const c = p.clock;
      assert.equal(typeof c.countdownOpen, 'boolean', p.slug);
      assert.equal(typeof c.chime.minute, 'boolean', p.slug);
      assert.ok([0, 3, 10].includes(c.chime.release), p.slug);
      for (const key of ['analog', 'readout', 'large']) assert.equal(typeof c[key], 'boolean', `${p.slug} ${key}`);
    }
  });

  test(`${lang}: 用途ページの初期設定が仕様どおり`, () => {
    const bySlug = Object.fromEntries(pages.map((p: any) => [p.slug, p.clock]));
    assert.equal(bySlug[''].countdownOpen, false, 'トップは秒読みが空欄（閉じている）');
    assert.equal(bySlug.ticket.countdownOpen, true, 'チケット：発売時刻の欄を最初から表示');
    assert.equal(bySlug.ticket.chime.release, 10, 'チケット：10秒前から時報音');
    assert.deepEqual(pages.filter((p: any) => p.clock?.background).map((p: any) => p.slug), ['ticket'], '裏でも鳴らすのはチケットだけ');
    assert.equal(bySlug.adjust.chime.minute, true, '時刻合わせ：毎分の時報音');
    assert.equal(bySlug.adjust.analog, true, '時刻合わせ：アナログ表示を選べる');
    assert.equal(bySlug['117'].chime.minute, true, '117：毎分の時報音');
    assert.equal(bySlug['117'].large, true, '117：大きく表示');
  });

  test(`${lang}: 「保証しない」旨をどのページにも載せている`, () => {
    const notes = JSON.stringify(read(`src/data/tools/clock/${lang}.json`).notes);
    assert.match(notes, /保証するものではありません/);
    assert.match(JSON.stringify(legal.find((p: any) => p.slug === 'about')), /保証しません/);
  });

  test(`${lang}: プライバシーポリシーに広告と外部送信の説明がある`, () => {
    const privacy = legal.find((p: any) => p.slug === 'privacy');
    const text = JSON.stringify(privacy);
    assert.match(text, /https:\/\/adssettings\.google\.com\//);
    assert.match(text, /https:\/\/policies\.google\.com\/technologies\/partner-sites/);
    const external = privacy.sections.find((s: any) => s.table);
    assert.ok(external, '外部送信の表');
    const senders = external.table.rows.map((row: string[]) => row[0]).join();
    assert.match(senders, /Cloudflare Web Analytics/);
    assert.match(senders, /Google AdSense/);
    for (const row of external.table.rows) assert.equal(row.length, external.table.head.length, row[0]);
  });

  test(`${lang}: 全ページのOGP画像がある（無ければ npm run og）`, () => {
    for (const p of pages) assert.ok(existsSync(at(`public/og/${lang}/${p.slug || 'top'}.png`)), p.slug);
  });
}

test('ads.txt はアドセンスの番号1行だけで、メタタグの番号と同じ', () => {
  const config = readFileSync(at('src/config.ts'), 'utf8');
  const client = config.match(/ADSENSE_CLIENT = '(ca-pub-\d+)'/)?.[1];
  assert.ok(client, 'src/config.ts の ADSENSE_CLIENT');
  assert.equal(
    readFileSync(at('public/ads.txt'), 'utf8'),
    `google.com, ${client!.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0\n`,
  );
});
