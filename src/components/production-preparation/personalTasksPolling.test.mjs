import assert from 'node:assert/strict';
import test from 'node:test';
import { startPersonalTasksPolling } from './personalTasksPolling.ts';

test('no hidden reads, first visible load is not quiet, focus/timer coalesce and cleanup stops reads', async () => {
  const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
  let tick, release, busy = false, cleared = false;
  const win = Object.assign(new EventTarget(), {
    setInterval(fn, ms) { assert.equal(ms, 30000); tick = fn; return 1; },
    clearInterval(id) { assert.equal(id, 1); cleared = true; }
  });
  const calls = [];
  const stop = startPersonalTasksPolling(quiet => {
    calls.push(quiet);
    return new Promise(resolve => { release = resolve; });
  }, () => busy, doc, win);
  for (let i=0; i<120; i++) await tick();
  assert.deepEqual(calls, []);
  doc.visibilityState = 'visible'; doc.dispatchEvent(new Event('visibilitychange'));
  win.dispatchEvent(new Event('focus')); await tick();
  assert.deepEqual(calls, [false]);
  release(); await Promise.resolve();
  busy = true; await tick(); busy = false;
  const poll = tick(); release(); await poll;
  doc.visibilityState = 'hidden'; await tick(); win.dispatchEvent(new Event('focus'));
  assert.deepEqual(calls, [false, true]);
  doc.visibilityState = 'visible'; doc.dispatchEvent(new Event('visibilitychange'));
  stop(); release(); await Promise.resolve(); win.dispatchEvent(new Event('focus')); await tick();
  assert.ok(cleared); assert.deepEqual(calls, [false, true, true]);
});
