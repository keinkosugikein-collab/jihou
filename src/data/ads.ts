// 広告（Googleアドセンス）の設定。ここだけ変えれば、全ツールのページの広告が出る・消える。
//
// - ADS_ENABLED = false：広告のスクリプトも枠も HTML に出さない（見た目は広告がないときと同じ）
// - ADS_ENABLED = true ：ツールのページに広告ユニットを3つ出す（置き場所は src/layouts/ToolLayout.astro）
//
// 審査に通ったら、アドセンスの管理画面で作った広告ユニットの番号（スロットID、数字だけ）を AD_SLOTS に入れ、
// ADS_ENABLED を true にして公開する。番号が1つでも空のまま true にすると、ビルドが止まる（scripts/check-dist.mjs）。
// サイト運営者ID（ca-pub-…）は src/config.ts の ADSENSE_CLIENT。
//
// 自動広告（ページ単位の広告・アンカー広告・全画面広告）はコードでは有効にしない。
// 広告のスクリプトは client= を付けない形で読み込むので、管理画面で自動広告をオンにしても出ない（広告ユニットだけ出る）。

export const ADS_ENABLED = false;

/** 広告ユニットの番号（スロットID）。置き場所ごとに1つ */
export const AD_SLOTS = {
  /** ① 時計・タイマーの下（間に説明文を1段落はさむ） */
  'after-tool': '',
  /** ② 説明文の途中（「こんなときに」と「仕組みと注意・よくある質問」の間） */
  'mid-content': '',
  /** ③ 相互リンク（ほかのツール）の上 */
  'before-links': '',
} as const satisfies Record<string, string>;

/** 試験用の表示（data-adtest="on"）。手元で確かめるときだけ true にする。本番では false */
export const ADS_TEST = false;

export type AdPosition = keyof typeof AD_SLOTS;

/** 広告を出せる設定になっているか（オンで、番号がすべて数字で入っている） */
export function adsReady(enabled: boolean, slots: Record<string, string>): boolean {
  return enabled && Object.values(slots).every((id) => /^\d{6,}$/.test(id));
}
