// Cloudflare Workers の入口。/api/time でサーバーの現在時刻（ミリ秒）を返し、それ以外は静的ファイルに任せる。
// wrangler.jsonc の run_worker_first で /api/* だけがここを通る。

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

/** /api/time の応答。キャッシュされると時刻が古くなるので、どこにも保存させない */
export function timeResponse(now: number, method: string): Response {
  return new Response(method === 'HEAD' ? null : JSON.stringify({ t: now }), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export function handle(request: Request, env: Env, now: () => number): Promise<Response> | Response {
  const { pathname } = new URL(request.url);
  if (pathname === '/api/time') {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    // Workers の Date.now() は、処理中は進まず「リクエストを受け取った時点」の時刻を返す
    return timeResponse(now(), request.method);
  }
  if (pathname.startsWith('/api/')) return new Response('Not Found', { status: 404 });
  return env.ASSETS.fetch(request);
}

export default {
  fetch: (request: Request, env: Env) => handle(request, env, Date.now),
};
