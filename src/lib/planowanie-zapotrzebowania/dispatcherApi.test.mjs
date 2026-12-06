import test from 'node:test';
import assert from 'node:assert/strict';
import { loadFixtureModule } from '../../../scripts/planning-fixture-module.mjs';
import { isProductionPlanDate } from '../utils/productionPlanDate.ts';

const access=loadFixtureModule(new URL('../auth/access.ts',import.meta.url),{
  '@/lib/utils/productionTeamComments':{PRODUCTION_TEAMS:['distribution']},
  '@/lib/utils/productionWorkProgress':{isProductionCompletableTeam:t=>t==='distribution'}
});
const dayAccess=access.getRolePreset('ZAPOTRZEBOWANIE_HALI','ROZDZIELCA');
const userWith=(warehouses,role='USER')=>({id:'worker',role,access:{warehouses}});
const dispatcher=userWith({ZAPOTRZEBOWANIE_HALI:dayAccess});
const date='2026-12-02';
function fixture({user=dispatcher,headers=[]}={}) {
  const calls=[];
  const data={from:()=>({select:field=>{
    calls.push(field);
    return {or:()=>({order:()=>({range:async()=>({data:headers})})}),eq:(k,id)=>({eq:()=>({maybeSingle:async()=>({data:{items:[{id}]}})})})};
  }})};
  const route=loadFixtureModule(new URL('../../app/api/zapotrzebowanie-hali/route.ts',import.meta.url),{
    'next/server':{NextResponse:{json:(body,init)=>Response.json(body,init)}},
    '@/lib/auth/access':access,
    '@/lib/auth/session':{getAuthenticatedUser:async()=>({user})},
    '@/lib/supabase/admin':{supabaseAdmin:data},
    '@/lib/supabase/trafficMeter':{withTrafficSource:(r,fn)=>fn(r)},
    '@/lib/utils/productionPlanDate':{isProductionPlanDate},
    '@/lib/planowanie-zapotrzebowania/referenceField':{loadReferenceField:async()=>{calls.push('library');return [];}},
    '@/lib/planowanie-zapotrzebowania/shiftDemand':{buildDispatcherJobs:items=>items}
  });
  return {calls,get:(q='')=>route.GET({nextUrl:new URL('http://test/?date='+date+q)})};
}
test('non-members and anonymous users never read the plan',async()=>{
  const preparation={...access.getRolePreset('PRZYGOTOWANIE_PRODUKCJI','ROZDZIELCA'),preparationTeams:['distribution']};
  const onlyPrep=userWith({PRZYGOTOWANIE_PRODUKCJI:preparation});
  const prepAdmin=userWith({PRZYGOTOWANIE_PRODUKCJI:{...preparation,admin:true}},'ADMIN');
  for(const [options,status] of [[{user:null},401],[{user:onlyPrep},403],[{user:prepAdmin},403],[{user:userWith({})},403]]) {
    const f=fixture(options); assert.equal((await f.get()).status,status); assert.deepEqual(f.calls,[]);
  }
});
test('standalone dispatcher grant and head admin work without preparation or planning grants',async()=>{
  assert.equal(access.canSeeTab(dispatcher,'PRZYGOTOWANIE_PRODUKCJI','przygotowanie-produkcji'),false);
  assert.equal(access.canSeeTab(dispatcher,'PLANOWANIE_ZAPOTRZEBOWANIA','planowanie-zapotrzebowania'),false);
  assert.deepEqual(access.getAccessibleWarehouses(dispatcher),['ZAPOTRZEBOWANIE_HALI']);
  for(const user of [dispatcher,userWith({},'HEAD_ADMIN')]) assert.equal((await fixture({user}).get()).status,200);
});
test('only fetch a single chosen plan; old days never fall through to another day or combine two owners',async()=>{
  const header={id:'workspace:a',revision:4,updated_at:'2026-12-02',selected:date,current:'j1',day:null,title:'Plan A'};
  const f=fixture({headers:[header,{...header,id:'workspace:b',selected:'2026-12-03',day:'j2'}]});
  const first=await (await f.get()).json(); assert.equal(first.sources.length,2); assert.equal(f.calls.length,1); assert.equal(first.jobs.length,0);
  assert.deepEqual((await (await f.get('&source=workspace:b')).json()).jobs,[{id:'workspace:b'}]);
  assert.ok(f.calls.includes('items:state->dailyPlans->"2026-12-02"'));
  const other=await (await f.get('&source=workspace:unlisted')).json(); assert.deepEqual(other.jobs,[]);
  const auto=fixture({headers:[header]}); assert.equal((await (await auto.get()).json()).source,'workspace:a'); assert.ok(auto.calls.includes('items:state->plan'));
});
