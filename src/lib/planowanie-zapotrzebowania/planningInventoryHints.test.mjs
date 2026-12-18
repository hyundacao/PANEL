import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createRequire, Module } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createSqlTestDatabase } from '../../../scripts/sql-test-database.mjs';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const src = fileURLToPath(new URL('../../', import.meta.url));
function loadRoute(client) {
  const mocks = {
    '@/lib/supabase/admin': { supabaseAdmin: client },
    '@/lib/auth/session': { getAuthenticatedUser: async () => ({ user: { role: 'HEAD_ADMIN' } }) },
    '@/lib/supabase/trafficMeter': { withTrafficSource: (req, fn) => fn(req) }
  };
  const cache = new Map();
  function load(base) {
    const file = [base, base + '.ts', join(base, 'index.ts')].find(existsSync);
    if (cache.has(file)) return cache.get(file).exports;
    const mod = new Module(file);
    cache.set(file, mod);
    mod.require = id => Object.hasOwn(mocks, id) ? mocks[id] : id.startsWith('@/') ? load(join(src, id.slice(2))) :
      id.startsWith('.') ? load(resolve(dirname(file), id)) : require(id);
    mod._compile(ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true
    } }).outputText, file);
    return mod.exports;
  }
  return load(join(src, 'app/api/planowanie-zapotrzebowania/route.ts'));
}

test('planning day returns the old codes/quantities with fewer catalog bytes; no catalog read when empty', async () => {
  const db = await createSqlTestDatabase();
  try {
    await db.exec(`create table original_inventory_catalog(id uuid default gen_random_uuid(),name text,index_code text,warehouse_code text);
      insert into original_inventory_catalog(name,index_code,warehouse_code) values
      ('FOLIA ŁÓDŹ','A',null),('folia   łódź','B','M-1'),('FOLIA-LODZ','wrong','M-1'),('試験','JP',null);
      insert into original_inventory_catalog(name,index_code) select 'unused '||n,n::text from generate_series(1,1100) n;`);
    const sql = readFileSync(new URL('../../../supabase/15_kody_materialow_dnia.sql', import.meta.url), 'utf8');
    await db.exec(sql);
    await db.exec(sql);
    const acl = await db.query("select has_function_privilege('anon','planning_inventory_catalog_hints(text[])','execute') a, has_function_privilege('authenticated','planning_inventory_catalog_hints(text[])','execute') b, has_function_privilege('service_role','planning_inventory_catalog_hints(text[])','execute') c");
    assert.deepEqual(acl.rows[0], { a:false, b:false, c:true });
    const entries = [
      ['2026-10-24T21:59:59.999Z',100], ['2026-10-24T22:00:00.000Z',2],
      ['2026-10-25T00:30:00.000Z',3], ['2026-10-25T01:30:00.000Z',5],
      ['2026-10-25T22:59:59.999Z',7], ['2026-10-25T23:00:00.000Z',100]
    ].map(([at,qty],i)=>({ id:String(i),at,qty,unit:'kg',name:'Folia lodz',warehouse_id:'HALL-1',source_type:null }));
    entries.push({...entries[2], id:'other', name:'試験', qty:2}, {...entries[2], id:'manual',name:'manual',qty:1});
    const seen = [];
    let legacy = false;
    const query = (table, keys) => ({
      select(){return this;}, order(){return this;}, gte(col,v){this.from=v;return this;},
      lt(col,v){this.until=v;return this;}, eq(){return Promise.resolve({data:[],error:null});},
      async range(lo,hi) {
        if (table==='original_inventory_entries') {
          seen.push([table,this.from,this.until]);
          return {data:entries.filter(row=>row.at>=this.from && row.at<this.until).slice(lo,hi+1)};
        }
        assert.ok(['original_inventory_catalog','planning_inventory_catalog_hints'].includes(table));
        if (keys && legacy) return {error:{code:'PGRST202'}};
        const {rows}=await db.query('select name,index_code,warehouse_code from '+table+(keys?'($1)':'')+
          ' order by name,id offset '+lo+' limit '+(hi-lo+1), keys?[keys]:[]);
        seen.push([table, Buffer.byteLength(JSON.stringify(rows)), rows.length]);
        return {data:rows,count:null};
      }
    });
    const route = loadRoute({from:table=>query(table),rpc:(name,args)=>query(name,args.p_keys)});
    const get = async date => {
      const response=await route.GET({nextUrl:new URL('http://test/?source=original-inventory&date='+date)});
      const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));return body.rows;
    };
    const current=await get('2026-10-25');
    assert.deepEqual(seen[0],['original_inventory_entries','2026-10-24T22:00:00.000Z','2026-10-25T23:00:00.000Z']);
    assert.deepEqual(current.map(r=>[r.name,r.code,r.qty]).sort(),[['Folia lodz','B',17],['manual','',1],['試験','JP',2]].sort());
    const candidateBytes=seen.filter(([t])=>t==='planning_inventory_catalog_hints').reduce((n,r)=>n+r[1],0);
    assert.ok(!seen.some(([t])=>t==='original_inventory_catalog'));
    legacy=true;seen.length=0;
    assert.deepEqual(await get('2026-10-25'),current);
    const oldBytes=seen.filter(([t])=>t==='original_inventory_catalog').reduce((n,r)=>n+r[1],0);
    assert.ok(candidateBytes>0 && candidateBytes<oldBytes/50);
    seen.length=0;assert.deepEqual(await get('2026-03-29'),[]);
    assert.deepEqual(seen,[['original_inventory_entries','2026-03-28T23:00:00.000Z','2026-03-29T22:00:00.000Z']]);
  } finally { await db.close(); }
});

test('planning stocktake: PostgREST can sort the projected hints by name and id', async () => {
  const { createClient } = require('@supabase/supabase-js');
  const requests = [];
  const client = createClient('https://planning.invalid', 'test', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async input => {
      const { pathname, searchParams } = new URL(input);
      if (pathname === '/rest/v1/warehouses') return Response.json([{ id: 'HALL-1', name: 'Hala 1' }]);
      if (pathname === '/rest/v1/original_inventory_entries') return Response.json([{
        id: 'entry', at: '2026-12-18T06:00:00Z', warehouse_id: 'HALL-1',
        name: 'KARTON', qty: 17, unit: 'szt.', source_type: null
      }]);
      if (pathname !== '/rest/v1/rpc/planning_inventory_catalog_hints') throw new Error(pathname);
      const fields = searchParams.get('select').split(',');
      const order = searchParams.get('order').split(',').map(key => key.split('.')[0]);
      requests.push({ fields, order });
      // PostgREST sorts the RPC result after projection, unlike a direct SELECT on a table.
      const missing = order.find(key => !fields.includes(key));
      if (missing) return Response.json({ code: '42703', message: 'column record.' + missing + ' does not exist' }, { status: 400 });
      const row = { id: 'catalog-id', name: 'KARTON', index_code: 'K-1', warehouse_code: 'M-1' };
      return Response.json([Object.fromEntries(fields.map(key => [key, row[key]]))]);
    } }
  });
  const response = await loadRoute(client).GET({
    nextUrl: new URL('http://test/?source=original-inventory&date=2026-12-18')
  });
  const body = await response.json();
  assert.deepEqual(requests.map(r => r.order), [['name', 'id']]);
  for (const { fields, order } of requests) {
    assert.deepEqual(order.filter(key => !fields.includes(key)), [], 'Missing ORDER BY fields in RPC projection');
  }
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.dateKey, '2026-12-18');
  assert.deepEqual(body.rows.map(r => [r.areaId, r.code, r.qty]), [['hala-1', 'K-1', 17]]);
});
