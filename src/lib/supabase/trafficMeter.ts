import { AsyncLocalStorage } from 'node:async_hooks';
import { channel } from 'node:diagnostics_channel';
import { measurementHour } from './trafficWindow.mjs';

export const trafficHour = (now = Date.now(), env = process.env.VERCEL_ENV) =>
  env === 'production' ? measurementHour(now) : -1;
export const trafficWindow = () => trafficHour() >= 0;

const scope = new AsyncLocalStorage<string>();
const other = 'inne-lub-nieustalone';
export const trafficSource = (request: Request) => {
  const api = new URL(request.url);
  if (api.pathname === '/api/zapotrzebowanie-hali') return 'zapotrzebowanie-hali';
  const prep = api.pathname.startsWith('/api/przygotowanie-produkcji');
  let page: URL | undefined;
  try {
    const ref = new URL(request.headers.get('referer') ?? '');
    if (ref.origin === api.origin) page = ref;
  } catch { /* Missing or stripped referrer. */ }
  if (prep || page?.pathname === '/przygotowanie-produkcji') {
    const view = (prep && request.headers.get('x-prep-screen')) || page?.searchParams.get('view');
    if (view === 'work-plan-preparation') return 'plan-pracy-przygotowanie';
    if (view === 'work-plan-technology' || view === 'work-plan') return 'plan-pracy-technologia';
    if (view === 'plan') return 'przygotowanie-plan';
    return 'przygotowanie-inne-lub-wspolne';
  }
  if (page?.pathname === '/spis-oryginalow' ||
      (page?.pathname === '/planowanie-zapotrzebowania' && page.searchParams.get('view') === 'spis')) return 'spis';
  if (page?.pathname === '/planowanie-zapotrzebowania') return 'planowanie';
  return other;
};

export function withTrafficSource<T extends Request, R>(request: T, handler: (req: T) => R): R {
  return trafficWindow() ? scope.run(trafficSource(request), handler, request) : handler(request);
}

export function trafficOperation(url: URL) {
  const table = url.pathname.slice('/rest/v1/'.length);
  if (table === 'original_inventory_entries') {
    const projection = url.searchParams.get('select');
    if (projection === 'at,id,source_id,name,unit,qty' || projection === 'at') return 'raport-historia-spisu';
    if (projection === 'name,unit') return 'raport-nazwy-spisu';
    const dates = url.searchParams.getAll('at');
    return dates.some(x => x.startsWith('lt.')) ? 'spis-zakres-dzienny'
      : dates.some(x => x.startsWith('gte.')) ? 'spis-zakres-otwarty' : 'spis-inne-wpisy';
  }
  if (table === 'original_inventory_catalog') return 'kartoteki';
  if (table === 'original_inventory_erp_snapshots') return 'stany-erp';
  if (table === 'rpc/get_original_inventory_lookup') return 'kartoteki-dopasowane';
  if (table === 'rpc/get_original_inventory_restriction_names') return 'rejestr-blokady';
  if (table === 'rpc/get_original_inventory_search_candidates') return 'podpowiedzi';
  if (table === 'rpc/get_original_inventory_search_source') return 'zrodlo-podpowiedzi';
  if (table === 'rpc/get_original_inventory_validation_register') return 'walidacja-indeksow';
  if (table === 'material_planning_state') {
    if (url.searchParams.get('id') === 'eq.original-inventory-catalog-register') return 'rejestr-kartotek';
    return 'stan-planowania';
  }
  if (table === 'przygotowanie_produkcji_tasks') return 'zadania';
  if (table === 'przygotowanie_produkcji_sessions') return 'sesje-przygotowania';
  if (table.startsWith('przygotowanie_produkcji_')) return 'przygotowanie-inne';
  if (table === 'app_users' || table === 'user_permission_groups') return 'uzytkownicy-i-uprawnienia';
  return 'pozostale-data-api';
}

type Counter = {
  responses: number; known: number; bodyBytes: number; unknown: number;
  decoded: number; decodedBytes: number;
};
type Snapshot = Record<string, Counter>;
type Transfer = { origin: string; requests: number; bytes: number; chunks: number; complete: boolean };
type TransportEvent = { request: { origin?: string | URL; path?: string }; chunk?: Uint8Array };
const transport = new AsyncLocalStorage<Transfer>();
const requests = new WeakMap<object, Transfer>();
let observers = 0;
const events: [string, (value: unknown) => void][] = [
  ['create', value => {
    const trace = transport.getStore();
    const req = (value as TransportEvent)?.request;
    if (trace && req && String(req.origin) === trace.origin && req.path?.startsWith('/rest/v1/')) {
      trace.requests++;
      requests.set(req, trace);
    }
  }],
  ['bodyChunkReceived', value => {
    const { request, chunk } = value as TransportEvent;
    const trace = requests.get(request);
    if (trace && chunk?.byteLength) { trace.chunks++; trace.bytes += chunk.byteLength; }
  }],
  ['trailers', value => {
    const req = (value as TransportEvent).request;
    const trace = requests.get(req);
    if (trace) { trace.complete = true; requests.delete(req); }
  }]
];
// Undici emits incoming HTTP payload chunks before fetch decompresses them. Older
// runtimes may not emit this event: never substitute decoded JSON size for wire size.
function observeTransport() {
  if (observers++ === 0) for (const [name, fn] of events) channel('undici:request:' + name).subscribe(fn);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--observers === 0) for (const [name, fn] of events) channel('undici:request:' + name).unsubscribe(fn);
  };
}
type Options = {
  origin: string; hour: () => number; fetch: typeof fetch;
  after: (fn: () => Promise<void>) => void; save: (snapshot: Snapshot, hour: number) => Promise<void>;
  wait: () => Promise<void>; warn: () => void;
};

export function createTrafficMeter(options: Options): typeof fetch {
  const writing = new AsyncLocalStorage<boolean>();
  const buckets = new Map<number, typeof fetch>();
  return (input, init) => {
    const hour = options.hour();
    if (hour < 0 || writing.getStore()) return options.fetch(input, init);
    let run = buckets.get(hour);
    if (!run) {
      run = createHourlyMeter(options, hour, writing);
      buckets.set(hour, run);
    }
    return run(input, init);
  };
}

// A late body or retry belongs to the hour in which its call started, even after midnight.
function createHourlyMeter(options: Options, hour: number, writing: AsyncLocalStorage<boolean>): typeof fetch {
  const counters: Snapshot = {};
  let revision = 0;
  let stored = 0;
  let pending: Promise<void> | undefined;
  const flush = async () => {
    const target = revision;
    while (stored < target) {
      if (!pending) {
        pending = (async () => {
          await options.wait();
          const version = revision;
          const snapshot = structuredClone(counters);
          try { await writing.run(true, options.save, snapshot, hour); }
          catch { await writing.run(true, options.save, snapshot, hour); }
          stored = version;
        })().finally(() => { pending = undefined; });
      }
      try { await pending; } catch { options.warn(); return; }
    }
  };
  return async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.origin !== options.origin || !url.pathname.startsWith('/rest/v1/')) return options.fetch(input, init);
    const key = (scope.getStore() ?? other) + '/' + trafficOperation(url);
    const trace: Transfer = { origin: url.origin, requests: 0, bytes: 0, chunks: 0, complete: false };
    const release = observeTransport();
    let response: Response;
    try { response = await transport.run(trace, options.fetch, input, init); }
    catch (err) { release(); throw err; }
    try {
      const count = counters[key] ??= { responses: 0, known: 0, bodyBytes: 0, unknown: 0, decoded: 0, decodedBytes: 0 };
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      const length = response.headers.get('content-length');
      count.responses++;
      if (method === 'HEAD' || [204, 205, 304].includes(response.status) || !response.body) count.known++;
      else if (length !== null && /^\d+$/.test(length) && Number.isSafeInteger(Number(length))) {
        count.known++;
        count.bodyBytes += Number(length);
      } else {
        count.unknown++;
        // PostgREST already consumes UTF-8 JSON with text(). Do not clone or reread the body.
        const read = response.text.bind(response);
        response.text = async () => {
          try {
            const body = await read();
            if (trace.requests === 1 && trace.complete && trace.chunks > 0) {
              count.unknown--; count.known++; count.bodyBytes += trace.bytes;
            } else {
              count.decoded++;
              count.decodedBytes += Buffer.byteLength(body);
            }
            revision++;
            return body;
          } finally { release(); }
        };
      }
      revision++;
      options.after(async () => { release(); await flush(); });
    } catch { release(); options.warn(); } // Do not change the outcome of a business request.
    return response;
  };
}
