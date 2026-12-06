import { supabaseAdmin } from '@/lib/supabase/admin';

type ReferenceField = 'stationMappings' | 'technologies';
const cache: Partial<Record<ReferenceField, { value: unknown; expires: number }>> = {};
const pending: Partial<Record<ReferenceField, Promise<unknown>>> = {};
export const loadReferenceField = async (field: ReferenceField) => {
  const cached = cache[field];
  if (cached && cached.expires > Date.now()) return cached.value;
  if (!pending[field]) pending[field] = (async () => {
    const { data, error } = await supabaseAdmin.from('material_planning_state')
      .select(`value:state->${field}`).eq('id', 'main').maybeSingle();
    if (error) throw error;
    const value: unknown = data?.value ?? [];
    cache[field] = { value, expires: Date.now() + 30_000 };
    return value;
  })();
  try { return await pending[field]; } finally { delete pending[field]; }
};
