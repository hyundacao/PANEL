export const measurementDay = '2026-12-07';
const start = Date.parse(measurementDay + 'T00:00:00+01:00');
const hourMs = 3_600_000;
// Hours 0..23 cover Warsaw Monday, 1..24 cover UTC Monday for the Usage comparison.
export function measurementHour(now = Date.now()) {
  const hour = Math.floor((now - start) / hourMs);
  return hour >= 0 && hour <= 24 ? hour : -1;
}
export const duringStocktakeMeasurement = (now = Date.now()) => measurementHour(now) >= 0;

const stages = new Map([
  ['searchOriginalInventoryCatalog', 'szukanie'], ['resolveOriginalInventoryCatalogMaterial', 'wybor-materialu'],
  ['getOriginalInventory', 'odczyt-dnia'], ['addOriginalInventory', 'zapis-pozycji'],
  ['addOriginalInventoryPalletSet', 'zapis-zestawu'], ['saveOriginalInventorySiloEntry', 'zapis-silosu'],
  ['saveOriginalInventoryFixedDeviceEntry', 'zapis-urzadzenia'],
  ...['updateOriginalInventory','removeOriginalInventory','updateOriginalInventoryPalletSet','removeOriginalInventoryPalletSet'].map(a => [a,'zmiana-wpisu']),
  ...['getOriginalInventoryErpSnapshot','getOriginalInventoryErpSnapshotsByDates'].map(a => [a,'odczyt-erp']),
  ...['getOriginalInventoryCatalog','getOriginalInventoryCatalogRestrictions','getOriginalInventoryCatalogFromErp'].map(a => [a,'odczyt-kartotek']),
  ...['getOriginalInventoryReportHistory','getOriginalInventoryReportOptions'].map(a => [a,'raport']),
]);
export const postSaveStage = 'odswiezenie-po-zapisie';
export const actionStage = action => stages.get(action) ?? '';
const labels = new Set([...stages.values(), postSaveStage]);
export const validStage = value => labels.has(value) ? value : '';

let refreshing = false;
// invalidateQueries starts active refetches synchronously. Do not tag an unrelated later fetch.
export function duringWriteRefresh(invalidate) {
  const previous = refreshing;
  refreshing = true;
  try { return invalidate(); } finally { refreshing = previous; }
}

export function trafficHeaders(action, now = Date.now()) {
  if (!duringStocktakeMeasurement(now)) return undefined;
  const label = action === 'getOriginalInventory' && refreshing ? postSaveStage : actionStage(action);
  return label ? { 'x-spis-pomiar': label } : undefined;
}
