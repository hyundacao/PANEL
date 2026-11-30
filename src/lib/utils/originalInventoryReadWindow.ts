export type ReportHistoryScope = {
  dateKey: string; timeZone: string; keys: string[];
  siloNames: [string, string][]; siloEntryIds: [string, string][];
};
export type InventoryComparisons = { dates: string[]; totals: [string, { dateKey: string; qty: number }[]][] };
type HistoryRow = { at: string; id: string; source_id: string | null; name: string; unit: string; qty: number | string };

// Date keys are calendar dates on the operator's device, not 24-hour UTC intervals.
export function inventoryCalendar(timeZone: string) {
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const key = (instant: number | string) => format.format(new Date(instant));
  const shift = (date: string, days: number) => {
    const value = new Date(date + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(+value) || value.toISOString().slice(0, 10) !== date)
      throw new Error('INVALID_INVENTORY_DATE');
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
  };
  const boundaries = new Map<string, string>();
  const start = (date: string): string => {
    const cached = boundaries.get(date);
    if (cached) return cached;
    const utc = Date.parse(shift(date, 0) + 'T00:00:00Z');
    let lo = utc - 86_400_000, hi = utc + 86_400_000;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (key(mid) < date) lo = mid + 1; else hi = mid;
    }
    const result = new Date(lo).toISOString();
    boundaries.set(date, result);
    return result;
  };
  return { key, shift, start };
}

export async function readInventoryComparisons(
  scope: ReportHistoryScope, limit: 4 | 60, cutoff: string,
  readRows: (from: string, until: string, offset: number, size: number) => Promise<HistoryRow[]>,
  newestBefore: (from: string, until: string) => Promise<string | null>,
  materialKey: (name: string) => string, currentName: (row: HistoryRow) => string
): Promise<InventoryComparisons> {
  const calendar = inventoryCalendar(scope.timeZone);
  const keys = new Set(scope.keys);
  const siloNames = new Map(scope.siloNames), entryIds = new Map(scope.siloEntryIds);
  const totals = new Map<string, Map<string, number>>();
  const dates = new Set<string>();
  const oldest = calendar.start(calendar.shift(scope.dateKey, -60));
  const floor = oldest > cutoff ? oldest : cutoff;
  let end = scope.dateKey;
  // Read only as many calendar days as we still need. Skip gaps with one timestamp.
  while (keys.size && dates.size < limit && calendar.start(end) > floor) {
    const until = calendar.start(end);
    const lower = calendar.start(calendar.shift(end, dates.size - limit));
    const from = lower > floor ? lower : floor;
    for (let offset = 0; ; offset += 1000) {
      const rows = await readRows(from, until, offset, 1000);
      for (const row of rows) {
        const silo = /^silo:([^:]+):/.exec(row.source_id ?? '')?.[1] ?? entryIds.get(row.id);
        const name = (silo && siloNames.get(silo)) || currentName(row);
        const k = materialKey(name);
        if (!keys.has(k) || /^ABS\s*30\//i.test(name)) continue;
        const day = calendar.key(row.at);
        dates.add(day);
        const values = totals.get(k) ?? new Map<string, number>();
        values.set(day, (values.get(day) ?? 0) + Number(row.qty));
        totals.set(k, values);
      }
      if (rows.length < 1000) break;
    }
    if (dates.size >= limit || from === floor) break;
    const previous = await newestBefore(floor, from);
    if (!previous) break;
    end = calendar.shift(calendar.key(previous), 1);
  }
  return {
    dates: [...dates].sort().reverse(),
    totals: [...totals].map(([k, values]) => [k, [...values].map(([dateKey, qty]) => ({ dateKey, qty }))])
  };
}
