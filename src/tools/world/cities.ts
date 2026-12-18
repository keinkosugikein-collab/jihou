// 世界時計の都市。一覧は cities.json（サイトに同梱する固定のファイル。サーバーには問い合わせない）。
// id（英字の名前）は共有URLと保存のためだけに使う。都市ごとのページは作らない。
import list from './cities.json' with { type: 'json' };

export interface City {
  /** 共有URL・保存用の英字の名前 */
  id: string;
  /** 日本語名（画面に出す名前） */
  ja: string;
  en: string;
  /** 国・地域 */
  country: string;
  /** IANA のタイムゾーン名 */
  tz: string;
  /** 検索用のほかの読み（ひらがな）や旧名 */
  yomi?: string[];
}

export const CITIES: readonly City[] = list;
const byId = new Map(CITIES.map((c) => [c.id, c]));
export const cityById = (id: string) => byId.get(id);

export const DEFAULT_CITY_IDS = ['tokyo', 'new-york', 'los-angeles', 'london', 'paris', 'seoul', 'singapore', 'sydney'];
export const MAX_CITIES = 24;

/** 知らない id・重複を除き、最大数までにする */
export function sanitizeIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const out: string[] = [];
  for (const id of ids) {
    if (typeof id === 'string' && byId.has(id) && !out.includes(id)) out.push(id);
    if (out.length >= MAX_CITIES) break;
  }
  return out;
}

/** 共有URLの # の後ろ：w=tokyo,new-york,london（時報の #t=、ポモドーロの #p= と同じ形） */
export const formatCitiesHash = (ids: readonly string[]) => `w=${ids.join(',')}`;

/** 共有URLの # から都市を読む。読めなければ null */
export function parseCitiesHash(hash: string): string[] | null {
  const m = hash.match(/(?:^#?|&)w=([a-z0-9,-]{1,800})(?:&|$)/);
  if (!m) return null;
  const ids = sanitizeIds(m[1]!.split(','));
  return ids.length ? ids : null;
}

/** 検索用に文字をそろえる：全角・半角、大文字・小文字、カタカナ・ひらがな、長音や中黒、空白の違いをなくす */
export function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    .replace(/[\s・･.,'’()（）-]/g, '');
}

const index = CITIES.map((city) => ({
  city,
  names: [city.ja, city.en, city.id, ...(city.yomi ?? [])].map(normalize),
  country: normalize(city.country),
}));

/** 都市を探す。名前の先頭が合うもの → 名前の途中が合うもの → 国名が合うもの の順 */
export function searchCities(query: string, limit = 10): City[] {
  const q = normalize(query);
  if (!q) return [];
  const scored: { city: City; score: number; order: number }[] = [];
  index.forEach(({ city, names, country }, order) => {
    let score = 0;
    if (names.some((n) => n.startsWith(q))) score = 3;
    else if (names.some((n) => n.includes(q))) score = 2;
    else if (country.includes(q)) score = 1;
    if (score) scored.push({ city, score, order });
  });
  return scored
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map((s) => s.city);
}
