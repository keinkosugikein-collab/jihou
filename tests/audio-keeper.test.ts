import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AudioKeeper } from '../src/shared/audio-keeper.ts';

/** 仮の AudioContext。gesture が true の間だけ resume() が通る。dead は running のまま時間が進まない */
function setup({ strict = true } = {}) {
  const world = { now: 0, gesture: true, changes: 0, replaced: 0, made: [] as any[] };
  const create = () => {
    const context: any = {
      state: 'suspended', time: 0, dead: false, on: [] as (() => void)[],
      get currentTime() { return this.time; },
      addEventListener(_: string, fn: () => void) { this.on.push(fn); },
      set(state: string) { this.state = state; this.on.forEach((fn: () => void) => fn()); },
      resume() { if (world.gesture) this.set('running'); return world.gesture ? Promise.resolve() : new Promise(() => {}); },
      close() { this.set('closed'); return Promise.resolve(); },
      createBufferSource: () => ({ connect() {}, start() {} }),
      createBuffer: () => ({}),
    };
    world.made.push(context);
    return context;
  };
  const pass = (ms: number) => {
    world.now += ms;
    for (const c of world.made) if (c.state === 'running' && !c.dead) c.time += ms / 1000;
  };
  const keeper = new AudioKeeper({
    create, strict, wall: () => world.now,
    sleep: async (ms) => { pass(ms); await new Promise((r) => setImmediate(r)); },
    onChange: () => { world.changes++; },
    onReplace: () => { world.replaced++; },
  });
  return { world, keeper, pass, settle: async () => { for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r)); } };
}

test('押すと鳴らせる状態になる', async () => {
  const { keeper, settle } = setup();
  await keeper.unlock();
  await settle();
  assert.equal(keeper.running, true);
  assert.equal(keeper.lost, false);
});

test('ページを開いただけで一度も鳴らしていなければ、「止まりました」とは出さない', async () => {
  const { keeper, world } = setup();
  world.gesture = false;
  keeper.resumeQuietly();
  keeper.leave();
  await keeper.back();
  assert.equal(keeper.lost, false);
  assert.equal(world.made.length, 1);
});

test('裏でも動いていたなら、作り直さない', async () => {
  const { keeper, world, pass } = setup();
  await keeper.unlock();
  keeper.leave();
  pass(60_000);
  await keeper.back();
  assert.equal(keeper.running, true);
  assert.equal(world.made.length, 1);
});

for (const strict of [true, false]) {
  test(`running のまま時間が進まない → 作り直し、操作が要るなら lost（${strict ? 'iPhone' : 'ほか'}）`, async () => {
    const { keeper, world, pass, settle } = setup({ strict });
    await keeper.unlock();
    await settle();
    keeper.leave();
    world.made[0].dead = true;
    world.gesture = false;
    pass(60_000);
    await keeper.back();
    assert.equal(world.made.length, 2);
    assert.equal(world.made[0].state, 'closed');
    assert.equal(world.replaced, 1);
    assert.equal(keeper.running, false);
    assert.equal(keeper.lost, true);
    world.gesture = true;
    await keeper.unlock();
    await settle();
    assert.equal(keeper.running, true);
    assert.equal(keeper.lost, false);
  });
}

test('iPhone：裏で止まっていたものは、戻って動き出しても作り直す。操作なしで鳴らせれば、そのまま復帰する', async () => {
  const { keeper, world, pass, settle } = setup();
  await keeper.unlock();
  await settle();
  keeper.leave();
  world.made[0].dead = true;
  pass(60_000);
  world.made[0].dead = false;
  await keeper.back();
  assert.equal(world.made.length, 2);
  assert.equal(keeper.running, true);
  assert.equal(keeper.lost, false);
});

test('iPhone：一度裏に回ったあとにボタンを押すと、念のため1回だけ作り直す', async () => {
  const { keeper, world, pass, settle } = setup();
  await keeper.unlock();
  await settle();
  keeper.leave();
  pass(60_000);
  await keeper.back();
  assert.equal(keeper.suspect, true);
  await keeper.unlock();
  await settle();
  await keeper.unlock();
  await settle();
  assert.equal(world.made.length, 2);
  assert.equal(keeper.suspect, false);
  assert.equal(keeper.running, true);
});

test('確認の途中で押されたら、操作の中で作り直す', async () => {
  const { keeper, world, pass, settle } = setup();
  await keeper.unlock();
  await settle();
  keeper.leave();
  world.made[0].set('interrupted');
  world.gesture = false;
  pass(5000);
  const back = keeper.back();
  world.gesture = true;
  await keeper.unlock();
  await back;
  await settle();
  assert.equal(keeper.running, true);
  assert.equal(keeper.lost, false);
});
