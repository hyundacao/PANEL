import { NextRequest, NextResponse } from 'next/server';
import { canSeeTab } from '@/lib/auth/access';
import { getAuthenticatedUser } from '@/lib/auth/session';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { withTrafficSource } from '@/lib/supabase/trafficMeter';
import { isProductionPlanDate } from '@/lib/utils/productionPlanDate';
import { loadReferenceField } from '@/lib/planowanie-zapotrzebowania/referenceField';
import { buildDispatcherJobs, type ShiftJob, type ShiftRecipe } from '@/lib/planowanie-zapotrzebowania/shiftDemand';

export const dynamic = 'force-dynamic';
const json = (body:unknown,status=200) => NextResponse.json(body,{ status,headers:{ 'Cache-Control':'private, no-store' } });
type Header = { id:string; revision:number; updated_at:string; selected:string; title:string; current:string|null; day:string|null };

export function GET(request:NextRequest) { return withTrafficSource(request,handle); }
async function handle(request:NextRequest) {
  const auth = await getAuthenticatedUser(request);
  if (!auth.user) return json({code:'UNAUTHORIZED'},401);
  if (!canSeeTab(auth.user, 'ZAPOTRZEBOWANIE_HALI', 'zapotrzebowanie-hali')) return json({code:'FORBIDDEN'},403);
  const date = request.nextUrl.searchParams.get('date');
  const requested = request.nextUrl.searchParams.get('source');
  if (!isProductionPlanDate(date)) return json({code:'INVALID_DATE'},400);
  try {
    const headers:Header[] = [];
    // Read identifiers first. Never fetch the complete workspace or concatenate users' plans.
    for (let offset=0; ; offset+=500) {
      const result = await supabaseAdmin.from('material_planning_state')
        .select(`id,revision,updated_at,selected:state->>selectedPlanDate,title:state->>planName,current:state->plan->0->>id,day:state->dailyPlans->"${date}"->0->>id`)
        .or('id.like.workspace:*,id.eq.main').order('id').range(offset,offset+499);
      if (result.error) throw result.error;
      const batch = result.data as unknown as Header[];
      headers.push(...batch);
      if (batch.length < 500) break;
    }
    const workspaces = headers.filter(h => h.id !== 'main');
    const choices = (workspaces.length ? workspaces : headers).filter(h => h.selected === date ? h.current : h.day)
      .sort((a,b) => b.updated_at.localeCompare(a.updated_at));
    const sources = choices.map(h => ({id:h.id, name:h.selected === date && h.title || 'Plan produkcyjny', updated:h.updated_at}));
    const source = requested ? choices.find(h => h.id === requested) : choices.length === 1 ? choices[0] : null;
    const base = { userId:auth.user.id, sources, source:source?.id || '', jobs:[] };
    if (!source) return json(base);
    const field = source.selected === date ? 'state->plan' : `state->dailyPlans->"${date}"`;
    const result = await supabaseAdmin.from('material_planning_state').select(`items:${field}`)
      .eq('id',source.id).eq('revision',source.revision).maybeSingle();
    if (result.error) throw result.error;
    if (!result.data) return json({code:'PLAN_CHANGED'},409);
    const items = (result.data as unknown as { items:ShiftJob[] }).items;
    const technologies = await loadReferenceField('technologies') as ShiftRecipe[];
    return json({...base,jobs:buildDispatcherJobs(items,technologies,date)});
  } catch { return json({code:'LOAD_FAILED'},500); }
}
