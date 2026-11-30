export const measurementDay = '2026-12-01';
const start = Date.parse(measurementDay + 'T00:00:00+01:00');
const hourMs = 3_600_000;
// Warsaw is on CET throughout this one-off December measurement.
export function measurementHour(now = Date.now()) {
  const hour = Math.floor((now - start) / hourMs);
  return hour >= 0 && hour < 24 ? hour : -1;
}
export const duringStocktakeMeasurement = (now = Date.now()) => measurementHour(now) >= 0;
