import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const src = readFileSync(new URL('../../app/api/przygotowanie-produkcji/route.ts',import.meta.url), 'utf8');
const ast = ts.createSourceFile('route.ts',src,ts.ScriptTarget.Latest,true);
const init = ast.statements.flatMap(s => s.declarationList?.declarations ?? [])
  .find(d => d.name.getText(ast) === 'ensureRecurringTaskInstances').initializer.getText(ast);
const code = ts.transpile('('+init+')',{target:ts.ScriptTarget.ES2022});
for (const syncExisting of [true,false]) {
  test('recurring existence lookup: syncExisting='+syncExisting, async () => {
    const projections = [], inserts = [];
    const ensure = vm.runInNewContext(code, {
      recurringTasksForDate:x => x, recurringTaskInstanceId:id => id,
      RECURRING_TASK_STATION:'CYCLIC', PRODUCTION_HALL_NOTE:'hall',
      stableTaskRowUuid:(_sid,id) => id, toDbTask:t => t,
      fromDbTask:row => { assert.equal(syncExisting,true); assert.equal(row.detail,'A'); return row; },
      supabaseAdmin:{from:table => ({
        select:cols => {
          assert.equal(table,'przygotowanie_produkcji_tasks');
          projections.push(cols);
          return {eq:() => ({in:() => ({data:[cols === 'task_key' ? {task_key:'A'}
            : {task_key:'A',detail:'A',teams:[],notes:{}}]})})};
        },
        insert:async row => {inserts.push(row.id);return {};},
        update:() => ({eq:async () => ({})})
      })}
    });
    const definitions = [{id:'A',title:'A',teams:[]},{id:'B',title:'B',teams:[]}];
    assert.equal(await ensure('2026-12-01',definitions,'tester',syncExisting,'session'),true);
    assert.deepEqual(projections,[syncExisting ? '*' : 'task_key']);
    assert.deepEqual(inserts,['B']);
  });
}
