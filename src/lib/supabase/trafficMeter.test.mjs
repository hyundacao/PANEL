import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import test from 'node:test';
import { createTrafficMeter, trafficOperation, trafficSource, trafficHour, withTrafficSource, withSessionTraffic, withActualTrafficAction } from './trafficMeter.ts';

import { duringWriteRefresh, trafficHeaders } from './trafficWindow.mjs';
import { QueryClient, QueryObserver } from '@tanstack/react-query';

const origin = 'https://db.example.test';
const api = 'https://app.example.test';
const url = origin + '/rest/v1/przygotowanie_produkcji_tasks';
const req = (path, ref, hint) => new Request(api + path, { headers: {
  ...(ref ? { referer: ref } : {}), ...(hint ? { 'x-prep-screen': hint } : {})
} });
function setup(fetch, extra = {}) {
  const callbacks = [], writes = [];
  const run = createTrafficMeter({ origin, hour: () => 6, fetch,
    after: fn => callbacks.push(fn), save: async data => { writes.push(data); },
    wait: async () => {}, warn: () => {}, ...extra });
  return { run, writes, flush: () => Promise.all(callbacks.splice(0).map(fn => fn())) };
}
test('Warsaw Monday plus one reconciliation hour for UTC Monday; production only', () => {
  const start = Date.parse('2026-12-06T23:00:00Z');
  assert.equal(trafficHour(start - 1, 'production'), -1);
  for (let h = 0; h < 25; h++) {
    for (const ms of [start + h * 3600000, start + (h + 1) * 3600000 - 1]) {
      assert.equal(trafficHour(ms, 'production'), h);
      assert.equal(trafficHour(ms, 'preview'), -1);
      assert.equal(trafficHour(ms, 'development'), -1);
    }
  }
  assert.equal(trafficHour(Date.parse('2026-12-08T00:00:00Z'), 'production'), -1);
  assert.equal(trafficHour(start + 7 * 86400000, 'production'), -1);
});
test('allowlisted screen names distinguish work queues and inventory even on shared APIs', () => {
  const path = '/api/przygotowanie-produkcji';
  assert.equal(trafficSource(req(path, undefined, 'plan')), 'przygotowanie-plan');
  assert.equal(trafficSource(req(path, undefined, 'work-plan-preparation')), 'plan-pracy-przygotowanie');
  assert.equal(trafficSource(req(path, api + '/przygotowanie-produkcji?view=work-plan')), 'plan-pracy-technologia');
  assert.equal(trafficSource(req(path)), 'przygotowanie-inne-lub-wspolne');
  assert.equal(trafficSource(req('/api/zapotrzebowanie-hali')), 'zapotrzebowanie-hali');
  assert.equal(trafficSource(req('/api/app', api + '/planowanie-zapotrzebowania?view=spis')), 'spis');
  assert.equal(trafficSource(req('/api/app', 'https://other.test/planowanie-zapotrzebowania?view=spis')), 'inne-lub-nieustalone');
  assert.equal(trafficOperation(new URL(origin + '/rest/v1/original_inventory_entries?at=gte.1&at=lt.2')), 'spis-zakres-dzienny');
  assert.equal(trafficOperation(new URL(origin + '/rest/v1/original_inventory_entries?select=at,id,source_id,name,unit,qty')), 'raport-historia-spisu');
  assert.equal(trafficOperation(new URL(origin + '/rest/v1/original_inventory_entries?select=name,unit')), 'raport-nazwy-spisu');
  assert.equal(trafficOperation(new URL(origin + '/rest/v1/original_inventory_entries?at=gte.1')), 'spis-zakres-otwarty');
  for (const [path, expected] of [
    ['original_inventory_catalog', 'kartoteki'],
    ['material_planning_state?id=eq.original-inventory-catalog-register', 'rejestr-kartotek'],
    ['material_planning_state?id=eq.main', 'stan-planowania'],
    ['rpc/get_original_inventory_lookup', 'kartoteki-dopasowane'],
    ['rpc/get_original_inventory_restriction_names', 'rejestr-blokady'],
    ['rpc/get_original_inventory_search_candidates', 'podpowiedzi'],
    ['rpc/get_original_inventory_search_source', 'zrodlo-podpowiedzi'],
    ['przygotowanie_produkcji_tasks', 'zadania']
  ]) assert.equal(trafficOperation(new URL(origin + '/rest/v1/' + path)), expected);
});
test('concurrent API calls retain their own screen, emit no business identifiers and merge writes', async t => {
  const previousEnv = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = 'production';
  t.after(() => { if (previousEnv === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = previousEnv; });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-07T05:12:00Z') });
  const m = setup(async () => new Response('1234', { headers: { 'Content-Length': '4' } }));
  await Promise.all(['plan', 'work-plan-preparation'].map(view =>
    withTrafficSource(req('/api/przygotowanie-produkcji', undefined, view), async () => {
      await Promise.resolve();
      await m.run(url + '?session_id=eq.SECRET');
    })));
  assert.equal(m.writes.length, 0);
  await m.flush();
  assert.equal(m.writes.length, 1);
  assert.deepEqual(Object.keys(m.writes[0]).sort(), ['plan-pracy-przygotowanie/zadania/pozostale/operacja', 'przygotowanie-plan/zadania/pozostale/operacja']);
  assert.ok(Object.values(m.writes[0]).every(r => r.known === 1 && r.bodyBytes === 4));
  assert.ok(!JSON.stringify(m.writes).includes('SECRET'));
});
test('active list invalidation carries the write cause, never a later mount, manual fetch or another action', async t => {
  t.mock.timers.enable({apis:['Date'], now:Date.parse('2026-12-07T06:00:00Z')});
  const qc = new QueryClient();
  const hints = [], key = ['spis-oryginalow','test'];
  const obs = new QueryObserver(qc, {queryKey:key, queryFn:async () => {
    hints.push(trafficHeaders('getOriginalInventory')['x-spis-pomiar']); return [];
  }});
  const stop = obs.subscribe(()=>{});
  try {
    await obs.refetch({cancelRefetch:false});
    await duringWriteRefresh(() => qc.invalidateQueries({queryKey:['spis-oryginalow']}));
    await obs.refetch();
    assert.deepEqual(hints, ['odczyt-dnia','odswiezenie-po-zapisie','odczyt-dnia']);
    assert.throws(()=>duringWriteRefresh(()=>{throw Error('test');}));
    assert.equal(trafficHeaders('getOriginalInventory')['x-spis-pomiar'],'odczyt-dnia');
    assert.equal(trafficHeaders('addOriginalInventory', Date.parse('2026-12-08T00:00:00Z')), undefined);
  } finally { stop(); qc.clear(); }
});

test('one save and its refresh attribute auth, ownership, write, list and catalog once, without raw identifiers', async t => {
  const prior = process.env.VERCEL_ENV; process.env.VERCEL_ENV = 'production';
  t.after(()=>{if(prior===undefined)delete process.env.VERCEL_ENV;else process.env.VERCEL_ENV=prior;});
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-07T05:30:00Z')});
  const m=setup(async()=>new Response('1234',{headers:{'content-length':'4'}}));
  const run = (action,hint,write) => withTrafficSource(new Request(api+'/api/app',{headers:{
    referer:api+'/planowanie-zapotrzebowania?view=spis','x-spis-pomiar':hint
  }}),async()=>{
    await withSessionTraffic(()=>Promise.all(['app_users?id=eq.SECRET','user_permission_groups'].map(p=>m.run(origin+'/rest/v1/'+p))));
    await withActualTrafficAction(action,async()=>{
      await m.run(origin+'/rest/v1/app_users?select=id,username,name&order=id');
      await m.run(origin+'/rest/v1/original_inventory_entries?at=gte.1&at=lt.2',{method:write?'POST':'GET'});
      if(!write)await m.run(origin+'/rest/v1/original_inventory_catalog');
    });
  });
  await Promise.all([run('addOriginalInventory','zapis-pozycji',true),run('getOriginalInventory','odswiezenie-po-zapisie',false)]);
  await m.flush();
  const totals=m.writes.at(-1);
  assert.equal(Object.keys(totals).length,9);
  for(const name of ['zapis-pozycji','odswiezenie-po-zapisie']){
    for(const op of ['konta','grupy-uprawnien']) assert.equal(totals['spis/'+op+'/'+name+'/sesja'].bodyBytes,4);
    assert.equal(totals['spis/lista-autorow-wpisow/'+name+'/operacja'].bodyBytes,4);
  }
  assert.equal(totals['spis/wpis-dodanie/zapis-pozycji/operacja'].responses,1);
  assert.equal(totals['spis/spis-zakres-dzienny/odswiezenie-po-zapisie/operacja'].responses,1);
  assert.equal(totals['spis/kartoteki/odswiezenie-po-zapisie/operacja'].bodyBytes,4);
  await run('getOriginalInventory','SECRET',false); await m.flush();
  assert.ok(m.writes.at(-1)['spis/konta/pozostale/sesja']);
  assert.ok(m.writes.at(-1)['spis/kartoteki/odczyt-dnia/operacja']);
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
  const disabled = setup(async () => original, { hour: () => -1 });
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

test('hourly snapshots sum once across hour and midnight boundaries, including deferred persistence', async () => {
  let hour = 22;
  const persisted = new Map();
  const m = setup(async (_input, init) => init?.method === 'POST' ? new Response(null, {status: 204})
    : new Response('hello', {headers: {'content-length': '5'}}), {
    hour: () => hour, save: async (snapshot, started) => {
      await m.run(origin + '/rest/v1/material_planning_state', {method: 'POST'});
      persisted.set(started, snapshot);
    }
  });
  await m.run(url); await m.flush();
  await m.run(url);
  hour = 23;
  await m.run(url);
  await m.flush();
  await m.run(url);
  hour = -1;
  await m.run(url); await m.flush();
  assert.deepEqual([...persisted.keys()].sort(), [22, 23]);
  for (const snapshot of persisted.values()) {
    assert.deepEqual(Object.keys(snapshot), ['inne-lub-nieustalone/zadania/pozostale/operacja']);
    assert.equal(Object.values(snapshot)[0].bodyBytes, 10);
    assert.equal(Object.values(snapshot)[0].responses, 2);
  }
});
