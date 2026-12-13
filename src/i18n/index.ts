// 言語ファイル（src/i18n/<lang>.json）を自動で読み込む。言語を足すときはファイルを足すだけ。
import type ja from './ja.json';

export type Messages = typeof ja;

const files = import.meta.glob<Messages>('./*.json', { eager: true, import: 'default' });

export const dictionaries: Record<string, Messages> = Object.fromEntries(
  Object.entries(files).map(([path, messages]) => [path.replace(/^\.\/|\.json$/g, ''), messages]),
);

export const languages = Object.keys(dictionaries).sort();
export const defaultLanguage = 'ja';

export function getMessages(lang: string): Messages {
  const messages = dictionaries[lang];
  if (!messages) throw new Error(`言語ファイルがありません: ${lang}`);
  return messages;
}
