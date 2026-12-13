import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../worker/index.ts';

const env = {
  ASSETS: { fetch: async (request: Request) => new Response(`asset:${new URL(request.url).pathname}`) },
};
const now = () => 1_797_728_400_123;

test('/api/time はサーバーの時刻（ミリ秒）を返し、キャッシュさせない', async () => {
  const res = await handle(new Request('https://jihou.app/api/time?r=abc'), env, now);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { t: 1_797_728_400_123 });
  assert.equal(res.headers.get('Cache-Control'), 'no-store');
  assert.match(res.headers.get('Content-Type')!, /application\/json/);
});

test('HEAD は本文なし、それ以外のメソッドは 405', async () => {
  const head = await handle(new Request('https://jihou.app/api/time', { method: 'HEAD' }), env, now);
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  const post = await handle(new Request('https://jihou.app/api/time', { method: 'POST' }), env, now);
  assert.equal(post.status, 405);
});

test('ほかの /api/ は 404、ページは静的ファイルに任せる', async () => {
  assert.equal((await handle(new Request('https://jihou.app/api/other'), env, now)).status, 404);
  assert.equal(await (await handle(new Request('https://jihou.app/ja/ticket/'), env, now)).text(), 'asset:/ja/ticket/');
});
