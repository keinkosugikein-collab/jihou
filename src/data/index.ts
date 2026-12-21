// サイトの全ページの一覧。sitemap・言語版リンク・ヘッダーのメニュー・ページ間リンク・フッターはすべてここから作る。
// ツール: tools/<ツール名>/<言語>.json　　グループ: groups/<言語>.json　　法務ページ: legal/<言語>.json
// 新しいツールは tools/ に1つ足し、"group" にグループの id を書けば、メニュー・ページ下のリンク・フッターに入る。

/** どのツールのページにもある内容 */
export interface ContentPage {
  /** 言語コードより後ろのパス。'' は言語のトップ */
  slug: string;
  navLabel: string;
  title: string;
  h1: string;
  /** 見出しの下に出す1〜2文 */
  lead: string;
  description: string;
  /** OGP画像に入れる短い文 */
  ogText: string;
  howTo: string[];
  uses: { title: string; text: string }[];
  faq: { q: string; a: string }[];
}

export interface Tool<P extends ContentPage = ContentPage> {
  /** 他のツールへのリンクに出す名前 */
  label: string;
  /** 同じツールの用途ページ一覧の見出し */
  relatedHeading: string;
  /** ツールを並べる順（グループの中の順） */
  order: number;
  /** メニューのグループの id（groups/<言語>.json） */
  group: string;
  /** どのページにも載せる説明（時刻の仕組み・注意など） */
  notes: { heading: string; body: string[] }[];
  /** 先頭がそのツールの代表ページ */
  pages: P[];
}

export interface LegalPage {
  slug: string;
  title: string;
  h1: string;
  description: string;
  sections: {
    heading: string;
    body: string[];
    contact?: boolean;
    /** 表（1列目は行の見出し）。外部送信の公表に使う */
    table?: { head: string[]; rows: string[][] };
    /** 表の下に続ける文章 */
    notes?: string[];
  }[];
}

/** メニューのグループ。並び順はファイルの順 */
export interface Group {
  id: string;
  label: string;
}

const toolFiles = import.meta.glob<Tool>('./tools/*/*.json', { eager: true, import: 'default' });
const legalFiles = import.meta.glob<LegalPage[]>('./legal/*.json', { eager: true, import: 'default' });
const groupFiles = import.meta.glob<Group[]>('./groups/*.json', { eager: true, import: 'default' });

export const getTools = (lang: string) =>
  Object.entries(toolFiles)
    .filter(([path]) => path.endsWith(`/${lang}.json`))
    .map(([path, tool]) => ({ id: path.split('/')[2]!, ...tool }))
    .sort((a, b) => a.order - b.order);

export function getTool<P extends ContentPage>(lang: string, id: string) {
  return toolFiles[`./tools/${id}/${lang}.json`] as Tool<P> | undefined;
}

/** グループごとのツール（ツールのないグループは除く）。メニュー・ページ下のリンク・フッターで使う */
export const getGroups = (lang: string) => {
  const tools = getTools(lang);
  return (groupFiles[`./groups/${lang}.json`] ?? [])
    .map((group) => ({ ...group, tools: tools.filter((tool) => tool.group === group.id) }))
    .filter((group) => group.tools.length > 0);
};

export const getLegalPages = (lang: string) => legalFiles[`./legal/${lang}.json`] ?? [];

export const getSlugs = (lang: string): string[] =>
  [...getTools(lang).flatMap((tool) => tool.pages), ...getLegalPages(lang)].map((page) => page.slug);

export const pagePath = (lang: string, slug: string) => (slug ? `/${lang}/${slug}/` : `/${lang}/`);

export const ogImagePath = (lang: string, slug: string) => `/og/${lang}/${slug || 'top'}.png`;
