// @ts-check
import { defineConfig } from 'astro/config';

// 公開するURL（canonical・OGP・sitemap・構造化データに使う）。
// 別のURLでビルドしたいときだけ、環境変数 SITE_URL で上書きする。
const site = process.env.SITE_URL || 'https://jihou.app';

/**
 * `npm run dev` でも /api/time を使えるようにする（本番は worker/index.ts が返す）。
 * Astro のページ処理（trailingSlash の確認で 404 になる）より先に動かす。
 * 本番と同じ形で確かめたいときは `npm run build` のあと `npm run preview`（wrangler dev）を使う。
 * @type {import('vite').Plugin}
 */
const devTimeApi = {
  name: 'jihou-dev-time-api',
  configureServer(server) {
    /** @type {import('vite').Connect.NextHandleFunction} */
    const handle = (req, res, next) => {
      if (req.url !== '/api/time' && !req.url?.startsWith('/api/time?')) return next();
      const now = Date.now();
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ t: now }));
    };
    // Astro も後処理（return した関数）で自分の処理を先頭に入れるので、それより後に先頭へ入れる
    return () => {
      server.middlewares.stack.unshift({ route: '', handle });
    };
  },
};

export default defineConfig({
  site,
  trailingSlash: 'always',
  build: { format: 'directory', inlineStylesheets: 'always' },
  devToolbar: { enabled: false },
  vite: { plugins: [devTimeApi] },
});
