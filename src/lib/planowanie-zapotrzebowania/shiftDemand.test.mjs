import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { SHIFT_NOTE_TTL, readBook, editBook, bookKey } from './shiftNotebook.ts';

// Next resolves TS extensionless imports; native Node needs the sibling extension.
const hook=registerHooks({resolve(s,c,next){return next(s==='./domain' && c.parentURL?.endsWith('/shiftDemand.ts') ? './domain.ts' : s,c);}});
const {buildDispatcherJobs}=await import('./shiftDemand.ts');
hook.deregister();
const day='2026-12-02';
const job=(patch={})=>({id:'job',areaId:'hala-1',station:'WTR 45',name:'Detal',index:'K',included:true,remainingQty:2400,shiftNorm:1000,technologyId:'base',...patch});
const mat=(patch={})=>({code:'K2',name:'Karton',usage:1/24,unit:'szt.',...patch});
const recipe=(patch={})=>({id:'base',productIndex:'K',productName:'Detal',materials:[mat()],...patch});

test('three shifts cap remaining quantity; round containers up, not to pallet or batch size',()=>{
  const [j]=buildDispatcherJobs([job()],[recipe()],day);
  assert.deepEqual(j.output,[1000,1000,400]);
  assert.deepEqual(j.materials[0].amounts,[42,42,17]);
  assert.equal(j.warning,'');
});
test('working technology wins only when selected, and matching station numbers on different halls stay separate',()=>{
  const working=[mat({name:'Tworzywo',code:'T',unit:'kg',usage:0.101})];
  const result=buildDispatcherJobs([job({manualOverride:true,workingMaterials:working}),job({id:'job2',areaId:'hala-2',manualOverride:false,workingMaterials:working})],[recipe()],day);
  assert.deepEqual(result.map(j=>[j.hall,j.materials[0].name]),[['hala-1','Tworzywo'],['hala-2','Karton']]);
  assert.ok(Math.abs(result[0].materials[0].amounts[2]-40.4)<1e-8);
});
test('linked semi-finished items at the consuming station, producer allocation and surplus do not duplicate outputs',()=>{
  const producer=job({id:'producer',index:'X',name:'Półwyrób',technologyId:'child',remainingQty:500});
  const consumer=recipe({linkedProducts:[{id:'p',productIndex:'X',productName:'Półwyrób',usage:1,unit:'szt.',sourcePolicy:'production'}]});
  const child=recipe({id:'child',productIndex:'X',productName:'Półwyrób',productionMode:'linked',surplusMaterials:[mat({code:'S',name:'Nadwyżka',usage:1})]});
  const [c,p]=buildDispatcherJobs([job(),producer],[consumer,child],day);
  assert.deepEqual(c.materials.find(m=>m.code==='X').amounts,[1000,1000,400]);
  assert.deepEqual(p.output,[1000,1000,400]);
  assert.deepEqual(p.materials.find(m=>m.code==='S').amounts,[0,0,0]);
});
test('unconfirmed quantity / missing norm is not reported as zero demand; exclude unselected runs and future positions',()=>{
  const result=buildDispatcherJobs([job({quantityStatus:'unrecognized'}),job({id:'b',shiftNorm:0}),job({included:false}),job({planGroup:'planned',plannedDate:'2026-12-03'})],[],day);
  assert.equal(result.length,2);
  assert.match(result[0].warning,/ilości/); assert.match(result[0].warning,/technologii/); assert.match(result[1].warning,/normy/);
});
test('continuous output uses its technology norm; thousand-piece units display as single pieces',()=>{
  const [j]=buildDispatcherJobs([job({shiftNorm:0,remainingQty:0})],[recipe({productionMode:'continuous',shiftNorm:200,materials:[mat({unit:'1000 szt.',usage:.0002})]})],day);
  assert.deepEqual(j.output,[200,200,200]); assert.deepEqual(j.materials[0].amounts,[40,40,40]); assert.equal(j.materials[0].unit,'szt.');
});
const row={id:'a',name:'Paleta',place:'WTR 45',detail:'1',done:false};
test('expiry is eight hours from first entry, inclusive; edits, sleep and reopen cannot revive previous notes',()=>{
  const t=1000; assert.equal(readBook(null,t),null);
  const a=editBook(null,t,()=>[row]);
  const b=editBook(a,t+SHIFT_NOTE_TTL-1,rows=>rows.map(r=>({...r,done:true})));
  assert.equal(b.started,t); assert.equal(readBook(JSON.stringify(b),t+SHIFT_NOTE_TTL-1).notes[0].done,true);
  assert.equal(readBook(JSON.stringify(b),t+SHIFT_NOTE_TTL),null);
  assert.equal(editBook(b,t+SHIFT_NOTE_TTL,rows=>rows.map(r=>({...r,detail:'x'}))),null);
  const c=editBook(b,t+SHIFT_NOTE_TTL,rows=>[...rows,{...row,id:'new'}]);
  assert.deepEqual(c.notes.map(n=>n.id),['new']); assert.equal(c.started,t+SHIFT_NOTE_TTL);
  assert.notEqual(bookKey('A'),bookKey('B')); assert.equal(readBook('{broken',t),null);
});
