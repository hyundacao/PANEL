import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { after } from 'next/server';
import { createTrafficMeter, trafficHour } from './trafficMeter';
import { measurementDay } from './trafficWindow.mjs';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseServiceRoleKey) {
  throw new Error('Missing SUPABASE env vars: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
}

let workerId: string | undefined;
let warned = false;
const meteredFetch: typeof fetch = createTrafficMeter({
  origin: new URL(supabaseUrl).origin,
  hour: trafficHour,
  fetch: (input, init) => fetch(input, init),
  after,
  wait: () => new Promise(resolve => setTimeout(resolve, 500)),
  warn: () => {
    if (!warned) console.warn('EGRESS_DIAGNOSTIC_INCOMPLETE');
    warned = true;
  },
  save: async (counters, hour) => {
    workerId ??= randomUUID();
    const workerRow = ['diag', 'egress', measurementDay.replaceAll('-', ''), String(hour).padStart(2, '0'), workerId].join(':');
    const { error } = await supabaseAdmin.from('material_planning_state').upsert({
      id: workerRow, state: counters, updated_at: new Date().toISOString(), updated_by: 'diag-egress'
    }, { onConflict: 'id' }).abortSignal(AbortSignal.timeout(3000));
    if (error) throw new Error('DIAGNOSTIC_WRITE_FAILED');
  }
});

export const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
  global: { fetch: meteredFetch },
  auth: {
    persistSession: false,
    autoRefreshToken: false
  }
});
