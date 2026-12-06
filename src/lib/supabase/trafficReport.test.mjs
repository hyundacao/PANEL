import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { measurementDay } from './trafficWindow.mjs';

test('daily report excludes other runs, totals final per-worker snapshots once and keeps unknowns separate', async t => {
  const day = measurementDay.replaceAll('-', '');
  const doc = readFileSync(new URL('../../../docs/diagnostyka-transferu-' + day + '.md', import.meta.url), 'utf8');
  const query = doc.split('```sql')[1].split('```')[0];
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec('create table material_planning_state (id text primary key, state jsonb, updated_by text)');
  assert.deepEqual((await db.query(query)).rows, []);
  const put = (id, key, bytes, unknown=0, who='diag-egress') => db.query(
    'insert into material_planning_state values ($1,$2,$3) on conflict (id) do update set state=excluded.state',
    [id, JSON.stringify({[key]: {responses: 1+unknown, known: 1, bodyBytes: bytes, unknown,
      decoded: unknown, decodedBytes: unknown*500}}), who]);
  const prefix = 'diag:egress:' + day + ':';
  await put('diag:egress:20261130:old', 'spis/kartoteki', 8000);
  await put(prefix+'09:d', 'planowanie/zadania', 7000, 0, 'other');
  await put(prefix+'06:a', 'spis/kartoteki', 90);
  await put(prefix+'06:a', 'spis/kartoteki', 100);
  await put(prefix+'06:b', 'spis/kartoteki', 200, 1);
  await put(prefix+'23:a', 'przygotowanie-plan/zadania', 20);
  await put(prefix+'00:a', 'spis/konta/zapis-pozycji/sesja', 40);
  await put(prefix+'24:a', 'spis/lista-autorow-wpisow/odswiezenie-po-zapisie/operacja', 60);
  const {rows} = await db.query(query);
  const [total] = rows.filter(r => r.przekroj === 'DOBA');
  assert.deepEqual([total.odpowiedzi, total.znane_bajty, total.bez_rozmiaru_sieciowego,
    total.bajty_tylko_po_rozpakowaniu].map(Number), [5, 360, 1, 500]);
  for (const split of ['godzina','widok','operacja','widok/operacja','przyczyna','etap','przyczyna/etap/operacja']) {
    assert.equal(rows.filter(r => r.przekroj===split).reduce((sum,r) => sum+Number(r.znane_bajty),0),360);
  }
  assert.equal(Number(rows.find(r=>r.przekroj==='DOBA-UTC').znane_bajty),380);
  assert.equal(Number(rows.find(r=>r.przekroj==='etap' && r.etap==='sesja').znane_bajty),40);
  assert.equal(Number(rows.find(r=>r.przekroj==='przyczyna' && r.czynnosc==='zapis-pozycji').znane_bajty),40);
  assert.equal(Number(rows.find(r => r.przekroj==='godzina' && r.godzina==='06').znane_bajty),300);
});
