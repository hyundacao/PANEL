const start = Date.parse('2026-11-30T05:00:00Z');
const end = Date.parse('2026-11-30T07:00:00Z');
export const duringStocktakeMeasurement = (now = Date.now()) => now >= start && now < end;
