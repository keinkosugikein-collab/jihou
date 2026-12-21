# Jihou（時報）

秒まで正確な無料の時報サイト。大きく映すデジタル時計（/ja/digital/）・アナログ時計（/ja/analog/）、ポモドーロタイマー（/ja/pomodoro/）、世界時計（/ja/world/）、インターバルタイマー（/ja/interval/）もあります。運営：MADOMADO。仕様は [docs/spec.md](docs/spec.md)（ポモドーロ・世界時計・インターバルは後ろの章）。

Astro＋TypeScript の静的サイトと、時刻を返す小さな Cloudflare Workers の処理（`/api/time`）でできています。データベースはありません。作り方は Kurukuru（`..\kurukuru`）と同じです。

## 開発

Node.js 22.23.4 以上が必要です。

| コマンド | 内容 |
| --- | --- |
| `npm install` | 依存パッケージを入れる |
| `npm run dev` | 開発サーバー（http://localhost:4321/ja/）。`/api/time` も動く |
| `npm test` | 時刻の補正・秒読み・時報音・Worker・ポモドーロの時間の計算と記録・世界時計の時差とサマータイム・都市の一覧・インターバルの切り替わりと合図の予約・デジタル時計とアナログ時計の表示と共有URL・広告の設定・ページデータのテスト |
| `npm run check` | 型チェック |
| `npm run build` | `dist/` に出力し、ページの登録漏れを確認する |
| `npm run preview` | ビルド結果を本番と同じ形（wrangler dev：静的ファイル＋Worker）で確認（http://localhost:8787/ja/） |
| `npm run og` | まだ無いOGP画像とアイコンを作る（公開済みの画像は変えない。すべて作り直すときは `npm run og -- --force`） |
| `node scripts/verify-time.ts <URL>` | 時刻の精度を測る（下の「時刻の精度の確認結果」） |

開発中だけ、URLに `?skew=5000` を付けると「端末の時計が5秒進んでいる」状態をまねられます（PCの時計を変えずに補正を確かめるため。本番のビルドには入りません）。

## フォルダ構成

| 場所 | 内容 |
| --- | --- |
| `worker/index.ts` | Cloudflare Workers の入口。`/api/time` でサーバーの時刻（ミリ秒）を返す。ほかは静的ファイル |
| `src/tools/clock/` | 時計の画面（`Clock.astro`）と動き（`app.ts`）、見た目（`clock.css`） |
| `src/tools/pomodoro/` | ポモドーロの画面（`Pomodoro.astro`）と動き（`app.ts`）、時間の計算（`engine.ts`）、記録（`log.ts`）、終わりの音と環境音（`sound.ts`）、見た目（`pomodoro.css`） |
| `src/tools/world/` | 世界時計の画面（`World.astro`）と動き（`app.ts`）、時差とサマータイムの計算（`zone.ts`）、都市の一覧（`cities.json`）と検索・共有URL（`cities.ts`）、見た目（`world.css`） |
| `src/tools/display/` | デジタル時計（`Digital.astro`・`digital.ts`）とアナログ時計（`Analog.astro`・`analog.ts`）。共通の枠と設定メニュー（`ClockShell.astro`）と動き（`shell.ts`）、表示の計算・共有URL（`engine.ts`）、見た目（`display.css`） |
| `src/tools/interval/` | インターバルタイマーの画面（`Interval.astro`）と動き（`app.ts`）、時間の計算・合図の予約・タップの判定（`engine.ts`）、合図の音（`sound.ts`）、見た目（`interval.css`） |
| `src/shared/` | 共通部品。時刻の計算 `time-sync.ts`・問い合わせ `sync-client.ts`、日本時間 `jst.ts`、秒読み `countdown.ts`、時報音の予定 `chime.ts`・音 `sound.ts`、全画面、画面を消さない、保存、広告枠 |
| `src/layouts/` | ヘッダー・フッター（`Base.astro`）、ツールページの並び（`ToolLayout.astro`） |
| `src/data/` | ページの一覧と内容。sitemap・言語版リンク・ヘッダーのメニュー・ページ間リンク・フッターはここから作る。メニューのグループ（時報・時計・タイマー）は `groups/ja.json` |
| `src/i18n/` | 画面の文言 |
| `scripts/` | ビルド後の確認（`check-dist.mjs`）、OGP画像（`generate-og.mjs`）、精度の確認（`verify-time.ts`） |

## どこを直せばよいか

| 直したいもの | ファイル |
| --- | --- |
| ボタンなど画面の文言 | `src/i18n/ja.json` |
| 用途ページのタイトル・説明文・使い方・FAQ・初期設定（秒読みの欄を開くか、時報音、アナログ表示、大きな表示） | `src/data/tools/clock/ja.json` |
| どのページにも載る「時刻の取り方と誤差」「ご利用にあたって」 | `src/data/tools/clock/ja.json` の `notes` |
| 運営者情報・プライバシーポリシー・お問い合わせ | `src/data/legal/ja.json` |
| 連絡先メールアドレス・ポリシー制定日 | `src/config.ts` |
| よくある発売時刻のボタン（10:00 など） | `src/tools/clock/Clock.astro` の `presets` |
| 時報音の高さ・長さ | `src/shared/sound.ts` の `TONES` |
| 測り直しの間隔・回数 | `src/shared/sync-client.ts` |
| メニューのグループの名前と順番 | `src/data/groups/ja.json`（ツールがどのグループに入るかは各ツールの `ja.json` の `"group"`） |
| メニュー・フッターの見た目と「メニュー▼」にたたむ幅 | `src/styles/global.css` の「ヘッダー」、開閉の動き `src/shared/tool-menu.ts` |
| 広告のオン・オフと広告ユニットの番号 | `src/data/ads.ts` |
| 広告枠 | `src/shared/AdSlot.astro`（枠）・`src/shared/ads.ts`（読み込み）、置き場所は `src/layouts/ToolLayout.astro`、高さは `src/styles/global.css` の `.ad*` |
| ポモドーロのタイトル・説明文・使い方・FAQ・「ポモドーロ・テクニックとは」 | `src/data/tools/pomodoro/ja.json` |
| ポモドーロの初期の時間・変えられる範囲 | `src/tools/pomodoro/engine.ts` の `DEFAULT_SETTINGS`・`LIMITS` |
| ポモドーロの終わりの音・環境音 | `src/tools/pomodoro/sound.ts` の `alarmNotes`・`noiseSamples` |
| 世界時計のタイトル・説明文・使い方・FAQ・「時差とサマータイム」 | `src/data/tools/world/ja.json` |
| 世界時計の都市（追加・名前・読み） | `src/tools/world/cities.json`（1行1都市。`tz` は IANA のタイムゾーン名。足したら `npm test` で使える名前か確かめる） |
| 世界時計の最初の8都市・最大の都市数 | `src/tools/world/cities.ts` の `DEFAULT_CITY_IDS`・`MAX_CITIES` |
| インターバルのタイトル・説明文・使い方・FAQ | `src/data/tools/interval/ja.json` |
| インターバルの初期設定・変えられる範囲・よく使う設定 | `src/tools/interval/engine.ts` の `DEFAULT_SETTINGS`・`LIMITS`・`PRESETS` |
| インターバルの合図の音 | `src/tools/interval/sound.ts` の `cueNotes` |
| デジタル時計・アナログ時計のタイトル・説明文・使い方・FAQ・共通の説明 | `src/data/tools/display/ja.json` |
| デジタル時計・アナログ時計の設定の項目と初期値・共有URLの言葉 | `src/tools/display/engine.ts` の `DIGITAL_FIELDS`・`ANALOG_FIELDS`（先頭が初期値）。表示名は `src/i18n/ja.json` の `display.fields` |
| デジタル時計・アナログ時計の色・文字の大きさ | `src/tools/display/display.css` |

- 用途ページを増やすときは `src/data/tools/clock/ja.json` の `pages` に1件足して `npm run og` を実行し、できた画像も一緒にコミットします。ページの並びを確認するテスト（`tests/data.test.ts`）も直してください。
- 登録し忘れ（`src/pages/` にファイルを作ったのに `src/data/` に無い、OGP画像が無い）があると `npm run build` が失敗します。
- OGP画像はPCの日本語フォントで描くため、Cloudflare 上のビルドでは作りません。
- 別のツールを足すときは、`src/data/tools/<名前>/ja.json`（ページの内容）、`src/tools/<名前>/`（画面と動き）、`src/pages/[lang]/<名前>.astro`（ページ。ポモドーロの `pomodoro.astro` をまねる）を作ります。`ja.json` の `"group"` に入れるグループ（`chime` 時報・`clock` 時計・`timer` タイマー。一覧は `src/data/groups/ja.json`）を書けば、ヘッダーのメニュー・sitemap・「ほかのツール」・フッターのリンクは自動で増えます。グループの中の並びは `order` の順です。ツールが増えてもヘッダーの幅は変わりません（グループ名を足したときだけ、`src/styles/global.css` の「メニュー▼」にたたむ幅 519px を確かめてください）。ページのファイルをツールごとに分けるのは、同じファイルで部品を読み込むと、ほかのツールの見た目（CSS）までページに入るためです。

## 時刻の仕組み

仕様の「時刻の取り方」のとおりです。

1. ページを開くと `/api/time` に5回問い合わせ、往復時間がいちばん短い回を使う
2. 「サーバーの時刻＋往復の半分」と端末の時計の差を「ずれ」、往復の半分を「誤差」として表示する。往復時間は、ブラウザの通信の記録（Resource Timing）で送信開始〜最初の1バイトまでを測る
3. 表示する時刻は、端末の時計（`Date.now`）ではなく `performance.now()` から進める。ページを開いたまま端末の時計が変わっても、表示はずれない
4. 5分ごと・タブに戻ったとき・端末の時計が0.25秒以上変わったとき・通信が戻ったときに、3回問い合わせて測り直す。毎秒の問い合わせはしない
5. 測り直しに失敗したら、前に測ったずれを使って「未確認」と表示する。一度も測れていないときは、ページの応答の `Date` ヘッダー（秒単位）で「おおまかに補正（誤差 ±0.5秒）」する
6. 時報音は Web Audio の時計で先に予約する。タブが裏にあって画面の更新が止まっても、15分先まで予約してあるので時刻どおりに鳴る（スマートフォンは、ブラウザが裏のタブの音を止めることがある）

画面の更新は 0.1秒の桁が変わる瞬間だけ（1秒に10回）で、変わった数字だけを書き換えます。タブが裏にあるときは画面を書き換えません。

## 時刻の精度の確認結果

2026-12-13 に確認しました。

### 1. 端末の時計をずらしても正しく補正されるか

`npm run preview`（wrangler dev。本番と同じ Worker のコード）に対して `scripts/verify-time.ts` で測定。サーバーとこのPCの時計は同じなので、PCの時計を正解として比べています。1回＝問い合わせ5回、各10回。

| 条件 | 端末のずれ（わざと） | 求めたずれの誤り（中央値／最大） | 表示する誤差 | 誤差の範囲を超えた回 |
| --- | --- | --- | --- | --- |
| 遅れなし | 0、+5秒、−3.5秒、+90秒 | 0.8〜1.2ms／3.1ms | ±8ms | 0/40 |
| 行き30ms・帰り30ms＋ゆらぎ20ms | +5秒、−3.5秒 | 5ms／11ms | ±50ms | 0/20 |
| 行き5ms・帰り80ms＋ゆらぎ40ms（片寄り） | +5秒、−3.5秒 | 34〜43ms／51ms | ±75ms | 0/20 |
| 行き80ms・帰り5ms＋ゆらぎ40ms（片寄り） | +1.2秒 | 56ms／66ms | ±74ms | 0/10 |

- どのずれの大きさでも、正しく補正できました。通信の行きと帰りの時間が片寄ると誤りは大きくなりますが、画面に出す「誤差」の範囲を超えた回はありませんでした（計70回）。
- ブラウザ（`npm run dev?skew=5000`）では「この端末の時計は 5.0秒 進んでいます」と出て、0.1秒の桁が切り替わるのは本当の時刻の 2〜21ms後（中央値4ms）でした。早く切り替わることはありません。
- ページを開いたまま端末の時計を7秒進めると、自動で測り直して「12.0秒 進んでいます」に変わり、表示の時刻は正しいままでした。
- 時報音は、ずれのある状態でも、57・58・59秒のピッと0秒のポーンが本当の秒の切り替わりの ±1ms に予約されました。
- `/api/time` が使えない・通信できない状態では、「未確認」「おおまかに補正（誤差 ±0.51秒、実際のずれとの差 0.2秒）」と表示し、通信が戻ると自動で「補正済み」に戻りました。

### 2. 時刻の出どころ（Cloudflare の時計）は正確か

公開前なので、本番の Worker の代わりに、Cloudflare の配信サーバーの時刻（`https://www.cloudflare.com/cdn-cgi/trace`、秒単位）と、NICT の NTP サーバー（`ntp.nict.jp`）を、このPCから測って比べました。

| 比べたもの | 結果 |
| --- | --- |
| NICT（NTP）− このPCの時計 | −522.5ms（往復17ms、8回中8回応答） |
| Cloudflare − このPCの時計 | −532.8〜−505.0ms（秒の切り替わり8回から） |
| → Cloudflare − NICT | −10〜+18ms（測り方の精度の範囲で一致） |

- Cloudflare の時計は、NICT と測定の精度（±15ms程度）の範囲で一致しました。時刻の出どころとして問題ありません。Worker の `Date.now()` も同じ配信サーバーの時計を使います。
- **このPCの時計は 0.52秒 進んでいます。** Windows の時刻同期が動いていません（`w32tm /query /status` の結果が「Local CMOS Clock」「同期未実行」）。公開後にこのPCで Jihou を開くと「0.5秒 進んでいます」と出るはずです。

### 3. 本番（https://jihou.app）での測定（2026-12-16）

`node scripts/verify-time.ts https://jihou.app --skew=0,5000,-3500`（各10回×5問い合わせ）と、その前後の NICT（NTP）の測定。

| 比べたもの | 結果 |
| --- | --- |
| NICT − このPCの時計 | −4〜−8ms（測定時にはPCの時計が同期されていた） |
| 本番 `/api/time` − このPCの時計 | −2〜−7ms（往復の短い5回） |
| → 本番 − NICT | **+1〜+3ms**（測り方の精度の範囲で一致） |
| 端末のずれ 0 / +5秒 / −3.5秒 | 補正後の時刻の誤り（PCの時計との差）中央値 7.6〜8.4ms・最大 9.9ms。このうち約6msはPCの時計自体のずれ |
| 表示する誤差 | ±65〜67ms。誤差の範囲を超えた回 0/30 |
| 往復時間 | 最短 135ms・中央値 166ms |

- 日本から問い合わせても、応答は米国の配信拠点（SJC・LAX・SEA）から返ってきます（`CF-RAY` と `/cdn-cgi/trace` の `colo`）。無料プランではこうなることがあり、往復が長いぶん「表示する誤差」が ±65ms 前後になります。時刻そのもののずれは数ミリ秒です。
- 測り直すとき：`node scripts/verify-time.ts https://jihou.app`（このPCの時計とのずれが出るので、NICT との差は別に NTP で測って合わせる）。

## 公開前のチェックリスト

- [x] `src/config.ts` にポリシー制定日を記入する（公開日 2026-12-16。連絡先メールアドレスは Kurukuru と同じ）
- [ ] 運営者情報とプライバシーポリシーの内容を確認する（雛形です。法的な確認はしていません）
- [ ] iPhone の実機で、時報音（マナーモードも）・全画面・画面を消さない・秒読みを確認する
- [ ] Android の実機で、画面を消さない・別のタブを開いている間の時報音を確認する

## Cloudflare Workers への公開手順

アカウント操作、リポジトリ作成は、ご自身の操作が必要です。ドメイン jihou.app は Cloudflare で取得済み（仕様より）。
手順は 2026年12月時点の公式ドキュメントの考え方に基づきます。画面の表記は変わることがあります。

### 1. GitHub にコードを上げる

GitHub で空のリポジトリ（非公開で可）を作ってから、このフォルダで実行します（コミットは作成済みです）。

```powershell
git remote add origin https://github.com/keinkosugikein-collab/jihou.git
```

```powershell
git push -u origin main
```

### 2. Worker を作る（Workers Builds）

1. Cloudflare にログインし、**Workers & Pages** → **Create application** → **Import a repository**
2. GitHub のリポジトリを選び、次のように設定する

| 項目 | 値 |
| --- | --- |
| Project name | `jihou`（`wrangler.jsonc` の `name` と同じにする） |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |

3. **Deploy**。`wrangler.jsonc` の設定で、`dist/` の静的ファイルと `worker/index.ts` がまとめて公開されます
4. 表示された `*.workers.dev` のURLで、`/ja/` と `/api/time` が開けることを確認する

Node.js の版は `.nvmrc`（22.23.4）です。ビルドで違う版が使われる場合は、環境変数 `NODE_VERSION` に `22.23.4` を設定してください。

公開するURLは `astro.config.mjs` で `https://jihou.app` に設定済みです。別のURLでビルドしたいときだけ、環境変数 `SITE_URL` で上書きできます。

### 3. 独自ドメインを設定する

1. Worker の **Settings** → **Domains & Routes** → **Add** → **Custom domain**
2. `jihou.app` を入力して追加する（同じアカウントのドメインなので、DNS は自動で設定されます）

### 4. 公開当日にやること

1. [Google Search Console](https://search.google.com/search-console) にドメインを登録し、`sitemap.xml` を送信する
2. [Bing Webmaster Tools](https://www.bing.com/webmasters) に登録する（Search Console から取り込めます）
3. Cloudflare Web Analytics を有効にする（Web Analytics でサイト jihou.app を追加し、自動設定を選ぶ）
4. 次を確認する：`/` が301で `/ja/` に転送される（`public/_redirects`）、`/sitemap.xml` のドメインが正しい、存在しないURLで404ページが出る、`/api/time` が毎回違う時刻を返す
5. `node scripts/verify-time.ts https://jihou.app` で本番の精度を測る

### 無料枠について

`wrangler.jsonc` の `run_worker_first: ["/api/*"]` により、Worker のコードが動くのは `/api/time` だけです（ページや画像は静的ファイルとして配信され、Worker のリクエストに数えられません）。
1人あたりの問い合わせは、開いたときの5回と、5分ごとの3回です（30分開いておくと約23回）。Workers の無料枠の1日あたりの上限と料金は、公式の案内で最新の値を確認してください。

## 広告を入れるとき

広告の枠は、ツールのページ（時報・チケット発売・時刻合わせ・117・デジタル時計・アナログ時計・ポモドーロ・世界時計・インターバル）に3つずつ用意してあります（2026-12-21）。①時計の下（間に説明文を1段落はさむ）、②説明文の途中、③相互リンクの上です。今はオフで、HTMLには何も出ません。

アドセンスの審査に通ったら、次の2つを変えて公開します。

1. `src/data/ads.ts` の `AD_SLOTS` に、アドセンスの管理画面で作った広告ユニットの番号（数字）を3つ入れる
2. 同じファイルの `ADS_ENABLED` を `true` にする（`ADS_TEST` は `false` のまま）

番号が空のまま `true` にすると、`npm run build` が止まります。自動広告（アンカー広告など）はコードでは有効にしていないので、管理画面の自動広告はオフのままにしてください。
審査のための確認用メタタグ（番号は `src/config.ts` の `ADSENSE_CLIENT`）と `public/ads.txt` は入れてあります（2026-12-18）。番号を変えるときは両方を直してください（食い違うとテストが失敗します）。
置き場所の方針と確認結果は [docs/spec.md](docs/spec.md) の最後の章です。広告を出したら、スマホ幅でもボタンの近くに広告が出ていないか確かめ、Lighthouse（モバイル）を測り直してください。

## 共有URLとプライバシー

発売時刻の共有URLは `/ja/ticket/#t=2026-12-20T10:00:00`（日本時間）の形です。`#` より後ろはサーバーへの通信に含まれません。
入力した発売時刻と設定はブラウザの localStorage にだけ保存します（キーは `jihou:v1:` で始まる）。`/api/time` への通信には入力内容を含めません。

## 性能の確認結果

2026-12-13、ローカルの `npm run preview`（wrangler dev）に対して Lighthouse 13.8.0（モバイル設定）で計測。

| ページ | 性能 | アクセシビリティ | ベストプラクティス | SEO | LCP | CLS |
| --- | --- | --- | --- | --- | --- | --- |
| `/ja/` | 100 | 100 | 100 | 100 | 1.1秒 | 0.006 |
| `/ja/ticket/` | 100 | 100 | 100 | 100 | 0.9秒 | 0.006 |
| `/ja/adjust/` | 100 | 100 | 100 | 100 | 0.8秒 | 0.006 |
| `/ja/117/` | 92〜100 | 100 | 100 | 100 | 0.7〜1.0秒 | 0.007 |
| `/ja/privacy/` | 100 | 100 | 100 | 100 | 0.8秒 | 0 |
| `/ja/pomodoro/`（2026-12-17） | 100 | 100 | 100 | 100 | 0.8〜0.9秒 | 0.003〜0.004 |
| `/ja/world/`（2026-12-18） | 96〜100 | 100 | 100 | 100 | 0.6〜1.0秒 | 0 |
| `/ja/interval/`（2026-12-18） | 99〜100 | 100 | 100 | 100 | 0.6〜0.8秒 | 0.001 |
| `/ja/digital/`（2026-12-21） | 95〜100 | 100 | 100 | 100 | 0.6〜0.9秒 | 0.001 |
| `/ja/analog/`（2026-12-21） | 97〜100 | 100 | 100 | 100 | 0.6〜0.9秒 | 0.001 |

- 性能の点数は測るPCの負荷で揺れます（`/ja/117/` は4回の計測で92・100・100・99）。
- 幅360pxで全7ページを確認し、横にはみ出す要素はありませんでした（2026-12-17 にポモドーロのページも確認。設定の欄をすべて開いた状態でもはみ出しなし。2026-12-18 に世界時計も確認。都市の追加と並べ替えを開いた状態でもはみ出しなし。同じ日にインターバルタイマーも確認。音の設定を開いた状態でもはみ出しなし）。
- 2026-12-21 に、デジタル時計・アナログ時計を加えた全12ページを幅360pxで確認し、横にはみ出す要素はありませんでした（2ページは設定のメニューを開いた状態でも確認）。（ヘッダーのメニューは 2026-12-21 にグループにまとめた。下の項目）
- 2026-12-21 に、ヘッダーのメニューを3つのグループ（時報・時計・タイマー）にまとめました。幅520px以上はグループ名を3つ並べ、519px以下は「メニュー▼」1つです。全13ページ（404を含む）を幅360・700・1024・1280・1600pxで確かめ、ヘッダーの高さは58pxのまま、横のはみ出しはありませんでした。仮のツールを5つ足した状態（メニューに16ページ）でも同じでした。スマホ幅で画面が低いときは、開いた一覧の中だけがスクロールします。
- 長く開いたときのCPU（2026-12-21、ヘッドレスのChromeで各60〜90秒、ブラウザ全体のCPU時間を1コアに対する割合で）：デジタル時計 約2%、アナログ時計のカチカチ 約1〜2%、なめらか 約6%（1秒に10回進める形。毎フレーム描くと約13%だった）、比較として時報のトップ 約9%。
- 公開後は本番URLで [PageSpeed Insights](https://pagespeed.web.dev/) を使って確認し直してください。広告を入れると点数は下がります。

## 長時間開いたときの負荷

2026-12-13、`npm run preview` の `/ja/117/` を、ヘッドレス Chrome（幅412px、毎分の時報音ON）で11分間開いたまま、1分ごとに Chrome DevTools の値を記録しました。

| 項目 | 結果 |
| --- | --- |
| CPU使用率（メインスレッド） | 平均 1.36%（1分ごと 1.21〜1.49%）。時間がたっても増えない |
| 画面の書き換え | 1分に600回（＝1秒に10回、0.1秒の桁が変わるときだけ） |
| JSのメモリ | 0.76〜1.09MB を行き来するだけで、増え続けない |
| DOMノード数 | 481〜984 を行き来する（書き換えた文字の古いノードが、ガベージコレクションで回収されるため）。増え続けない |
| `/api/time` の回数 | 開いたとき5回、5分後に+3回、10分後に+3回（計11回）。それ以外は問い合わせなし |
| 11分後の表示 | 「補正済み（誤差 ±0.01秒）」のまま |

- 測ったのはPC（デスクトップ）です。スマートフォンではCPU使用率がこれより高くなります。実機で長時間開いて、熱や電池の減りを確認してください。
- タブが裏にあるときは画面を書き換えず、時報音だけを先に予約します（15分ぶん＝60音を、秒の切り替わりの ±1ms に予約することを確認）。

## MVPに入れていないもの

仕様の「MVPの後」の機能（複数の発売時刻、ストップウォッチなど、世界時計、英語版）と、オフライン対応は未実装です。
