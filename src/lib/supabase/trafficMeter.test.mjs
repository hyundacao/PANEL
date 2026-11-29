import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import test from 'node:test';
import { createTrafficMeter, trafficOperation, trafficSource, trafficWindow, withTrafficSource } from './trafficMeter.ts';

const origin = 'https://db.example.test';
const api = 'https://app.example.test';
const url = origin + '/rest/v1/przygotowanie_produkcji_tasks';
const req = (path, ref, hint) => new Request(api + path, { headers: {
  ...(ref ? { referer: ref } : {}), ...(hint ? { 'x-prep-screen': hint } : {})
} });
function setup(fetch, extra = {}) {
  const callbacks = [], writes = [];
  const run = createTrafficMeter({ origin, enabled: () => true, fetch,
    after: fn => callbacks.push(fn), save: async data => { writes.push(data); },
    wait: async () => {}, warn: () => {}, ...extra });
  return { run, writes, flush: () => Promise.all(callbacks.splice(0).map(fn => fn())) };
}
test('only production on the specified Warsaw morning', () => {
  for (const [time, expected] of [['04:59:59', false], ['05:00:00', true], ['06:59:59', true], ['07:00:00', false]]) {
    const ms = Date.parse('2026-11-30T' + time + 'Z');
    assert.equal(trafficWindow(ms, 'production'), expected);
    assert.equal(trafficWindow(ms, 'preview'), false);
  }
});
test('allowlisted screen names distinguish work queues and inventory even on shared APIs', () => {
  const path = '/api/przygotowanie-produkcji';
  assert.equal(trafficSource(req(path, undefined, 'plan')), 'przygotowanie-plan');
  assert.equal(trafficSource(req(path, undefined, 'work-plan-preparation')), 'plan-pracy-przygotowanie');
  assert.equal(trafficSource(req(path, api + '/przygotowanie-produkcji?view=work-plan')), 'plan-pracy-technologia');
  assert.equal(trafficSource(req(path)), 'przygotowanie-inne-lub-wspolne');
  assert.equal(trafficSource(req('/api/app', api + '/planowanie-zapotrzebowania?view=spis')), 'spis');
  assert.equal(trafficSource(req('/api/app', 'https://other.test/planowanie-zapotrzebowania?view=spis')), 'inne-lub-nieustalone');
  assert.equal(trafficOperation(new URL(origin + '/rest/v1/original_inventory_entries?at=gte.1&at=lt.2')), 'spis-zakres-dzienny');
  assert.equal(trafficOperation(new URL(origin + '/rest/v1/original_inventory_entries?at=gte.1')), 'spis-zakres-otwarty');
});
test('concurrent API calls retain their own screen, emit no business identifiers and merge writes', async t => {
  const previousEnv = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = 'production';
  t.after(() => { if (previousEnv === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = previousEnv; });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-30T05:12:00Z') });
  const m = setup(async () => new Response('1234', { headers: { 'Content-Length': '4' } }));
  await Promise.all(['plan', 'work-plan-preparation'].map(view =>
    withTrafficSource(req('/api/przygotowanie-produkcji', undefined, view), async () => {
      await Promise.resolve();
      await m.run(url + '?session_id=eq.SECRET');
    })));
  assert.equal(m.writes.length, 0);
  await m.flush();
  assert.equal(m.writes.length, 1);
  assert.deepEqual(Object.keys(m.writes[0]).sort(), ['plan-pracy-przygotowanie/zadania', 'przygotowanie-plan/zadania']);
  assert.ok(Object.values(m.writes[0]).every(r => r.known === 1 && r.bodyBytes === 4));
  assert.ok(!JSON.stringify(m.writes).includes('SECRET'));
});
test('missing wire lengths stay separate from decoded UTF-8; do not read the body twice', async () => {
  const m = setup(async () => new Response('łódź'));
  const response = await m.run(url);
  assert.equal(response.bodyUsed, false);
  assert.equal(await response.text(), 'łódź');
  await m.flush();
  assert.deepEqual(Object.values(m.writes[0])[0], {
    responses: 1, known: 0, bodyBytes: 0, unknown: 1, decoded: 1, decodedBytes: Buffer.byteLength('łódź')
  });
});
test('real loopback HTTP: chunked gzip is counted before decompression when supported', async t => {
  const body = JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ index: i, name: 'fixture' })));
  const zipped = gzipSync(body);
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' });
    res.write(zipped.subarray(0, 12)); res.end(zipped.subarray(12));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const local = 'http://127.0.0.1:' + server.address().port;
  const m = setup(fetch, { origin: local });
  const response = await m.run(local + '/rest/v1/original_inventory_catalog');
  assert.equal(response.headers.get('content-length'), null);
  assert.equal(await response.text(), body);
  await m.flush();
  const row = Object.values(m.writes[0])[0];
  // The raw-chunk event is available on the Node 24 runtime; fallback is covered above.
  if (Number(process.versions.node.split('.')[0]) >= 24 || row.known) {
    assert.equal(row.bodyBytes, zipped.length);
    assert.equal(row.unknown, 0);
  } else assert.equal(row.decodedBytes, Buffer.byteLength(body));
});
test('no measurement outside scope; preserve errors and count HEAD without a body', async () => {
  const original = new Response(null, { headers: { 'content-length': '999' } });
  const disabled = setup(async () => original, { enabled: () => false });
  assert.equal(await disabled.run(url), original);
  await disabled.flush(); assert.deepEqual(disabled.writes, []);
  const enabled = setup(async () => original);
  await enabled.run('https://other.test/rest/v1/x'); await enabled.run(origin + '/storage/v1/x');
  await enabled.flush(); assert.deepEqual(enabled.writes, []);
  await enabled.run(url, { method: 'HEAD' }); await enabled.flush();
  assert.equal(Object.values(enabled.writes[0])[0].bodyBytes, 0);
  const err = new Error('network'); const failing = setup(async () => { throw err; });
  await assert.rejects(failing.run(url), e => e === err);
});
test('snapshot retries are idempotent and never measure their own persistence', async () => {
  const seen = [];
  const m = setup(async () => new Response(null, {status: 204}), {
    save: async snapshot => {
      seen.push(snapshot);
      await m.run(origin + '/rest/v1/material_planning_state', { method: 'POST' });
      if (seen.length === 1) throw new Error('temporary');
    }
  });
  await m.run(url); await m.flush(); await m.flush();
  assert.equal(seen.length, 2);
  assert.deepEqual(seen[0], seen[1]);
  assert.equal(Object.keys(seen[1]).length, 1);
});
