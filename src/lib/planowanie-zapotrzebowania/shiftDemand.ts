import { calculateScopedQuantity, effectiveProducerQuantity, effectiveTechnologyMaterials, type TechnologyProductionMode } from './domain';

type Material = { name: string; code?: string; usage: number; unit: string };
type Link = { id: string; productIndex: string; productName: string; usage: number; unit: string; sourcePolicy?: string; sourceKeys?: string[] };
export type ShiftRecipe = { id: string; productIndex: string; productName: string; productionMode?: TechnologyProductionMode; shiftNorm?: number; materials: Material[]; surplusMaterials?: Material[]; linkedProducts?: Link[] };
export type ShiftJob = { id: string; station: string; areaId: string; index: string; name: string; sourceLabel?: string; included: boolean; totalQty: number; remainingQty?: number; quantityStatus?: string; shiftNorm: number; technologyId: string; manualOverride?: boolean; workingMaterials?: Material[] | null; plannedDate?: string; planGroup?: string; linkedSources?: Record<string, { mode: string; producerPlanItemId?: string }> };
export type ShiftRow = { name: string; code: string; unit: string; amounts: number[] };
export type StationJob = { id: string; hall: string; station: string; name: string; code: string; label: string; warning: string; output: number[]; materials: ShiftRow[] };
export type DispatcherPlan = { userId: string; sources: { id: string; name: string; updated: string }[]; source: string; jobs: StationJob[] };

const normText = (s?: string) => (s || '').toLocaleLowerCase('pl-PL').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replaceAll('ł','l').trim();
const indexKey = (s?: string) => normText(s).replace(/^m\s*-\s*10\s*-\s*/, '');
const canon = (u: string) => normText(u).replace(/[.\s]/g, '');
const thousands = (u: string) => /^(1000|tys)szt(uk)?$/.test(canon(u));
const counted = (n: number) => Math.ceil(n - Number.EPSILON * Math.max(1, n) * 8);
const roundAmount = (n: number, u: string, name: string) => {
  if (/^(kg|kilogram(y|a)?|g|gram(y|a)?)$/.test(canon(u))) return n;
  if (thousands(u)) return counted(n * 1000);
  return canon(u) === 'kpl' && normText(name).startsWith('etykieta bml na konewke') ? counted(n * 1000) / 1000 : counted(n);
};

export function buildDispatcherJobs(items: ShiftJob[], recipes: ShiftRecipe[], date: string): StationJob[] {
  const library = new Map(recipes.map(t => [t.id, t]));
  const jobs = items.filter(j => j?.included && !(j.planGroup === 'planned' && j.plannedDate && j.plannedDate !== date));
  const runs = jobs.map(item => {
    const tech = library.get(item.technologyId);
    const continuous = tech?.productionMode === 'continuous';
    const norm = item.shiftNorm > 0 ? item.shiftNorm : continuous ? tech?.shiftNorm ?? 0 : 0;
    const remaining = item.remainingQty ?? item.totalQty;
    const unknown = !Number.isFinite(remaining) || remaining < 0 || ['missing','unrecognized'].includes(item.quantityStatus ?? '');
    const warnings = new Set<string>();
    const materials = effectiveTechnologyMaterials(item.workingMaterials, tech?.materials, !!item.manualOverride);
    if (!tech && !materials.length) warnings.add('Brak przypisanej technologii');
    if (!Number.isFinite(norm) || norm <= 0) warnings.add('Brak normy na zmianę');
    if (!continuous && unknown && tech?.productionMode !== 'linked') warnings.add('Brak potwierdzonej ilości w planie');
    const own = [1,2,3].map(shift => {
      if (!(norm > 0)) return 0;
      if (continuous) return norm;
      if (unknown) return 0;
      const through = (s: number) => calculateScopedQuantity(remaining, norm, { mode:'shifts', shifts:s });
      return through(shift) - through(shift - 1);
    });
    return { item, tech, materials, warnings, own, allocated:[0,0,0], unknown };
  });
  for (const consumer of runs) {
    for (const link of consumer.tech?.linkedProducts ?? []) {
      const key = indexKey(link.productIndex) || normText(link.productName) || link.id;
      const selection = [key, ...(link.sourceKeys ?? [])].map(k => consumer.item.linkedSources?.[k]).find(Boolean);
      const mode = link.sourcePolicy && link.sourcePolicy !== 'select' ? link.sourcePolicy : selection?.mode;
      if (mode !== 'production' && mode !== 'mixed') continue;
      const match = (index: string | undefined, name: string | undefined) =>
        (!!indexKey(link.productIndex) && indexKey(link.productIndex) === indexKey(index))
        || (!!normText(link.productName) && normText(link.productName) === normText(name));
      const candidates = runs.filter(r => r !== consumer && (match(r.item.index,r.item.name) || match(r.tech?.productIndex,r.tech?.productName)));
      const producer = candidates.find(r => r.item.id === selection?.producerPlanItemId) ?? (candidates.length === 1 ? candidates[0] : undefined);
      if (!producer) { consumer.warnings.add('Sprawdź stanowisko dostarczające półwyrób'); continue; }
      consumer.own.forEach((v,s) => { if (Number.isFinite(link.usage) && link.usage > 0) producer.allocated[s] += roundAmount(v * link.usage, link.unit, link.productName) / (thousands(link.unit) ? 1000 : 1); });
    }
  }
  return runs.map(({item, tech, own, allocated, materials, warnings, unknown}) => {
    const output = own.map((q,s) => effectiveProducerQuantity(q, allocated[s], tech?.productionMode ?? 'planned'));
    if (unknown && tech?.productionMode === 'linked' && !allocated.some(Boolean)) warnings.add('Brak ilości lub powiązanej produkcji');
    const rows = new Map<string, ShiftRow>();
    const add = (m: Material, base: number[]) => {
      if (!m?.name || !Number.isFinite(m.usage) || m.usage <= 0 || !m.unit?.trim()) { warnings.add('Niepełny składnik technologii'); return; }
      const unit = thousands(m.unit) ? 'szt.' : m.unit;
      const key = JSON.stringify([m.code || '',m.name,unit]);
      const row = rows.get(key) ?? { name:m.name, code:m.code || '', unit, amounts:[0,0,0] };
      base.forEach((q,s) => { row.amounts[s] += roundAmount(q * m.usage,m.unit,m.name); });
      rows.set(key,row);
    };
    materials.forEach(m => add(m,output));
    // At the workstation a linked part is needed regardless of where it is supplied from.
    tech?.linkedProducts?.forEach(l => add({name:l.productName, code:l.productIndex, unit:l.unit || 'szt.', usage:l.usage},output));
    tech?.surplusMaterials?.forEach(m => add(m,output.map((q,s) => Math.max(0,q-allocated[s]))));
    if (!rows.size && !warnings.size) warnings.add('Brak składników technologii');
    return { id:item.id, hall:item.areaId || '', station:item.station || 'Bez stanowiska', name:item.name, code:item.index || '', label:item.sourceLabel && item.sourceLabel !== item.name ? item.sourceLabel : '', output, materials:[...rows.values()], warning:[...warnings].join(' · ') };
  }).sort((a,b) => a.hall.localeCompare(b.hall,'pl') || a.station.localeCompare(b.station,'pl',{numeric:true}));
}
