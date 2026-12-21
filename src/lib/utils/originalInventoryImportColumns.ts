export const normalizeInventoryImportHeader = (value: unknown) =>
  String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[łŁ]/g, 'l').toLowerCase().replace(/[._]/g, ' ').replace(/\s+/g, ' ').trim();

const INDEX_1_HEADERS = new Set(['indeks', 'indeks [+]', 'index', 'indeks 1', 'index 1', 'indeks1', 'index1', 'index code', 'index code1', 'indeks erp', 'symbol']);
const INDEX_2_HEADERS = new Set(['indeks 2', 'index 2', 'indeks2', 'index2', 'index code2', 'indeks dodatkowy', 'secondary index']);

// Column labels define the role. Numeric values and warehouse prefixes do not.
export const getInventoryImportIndexColumns = (row: unknown[]) => {
  const headers = row.map(normalizeInventoryImportHeader);
  const findUnique = (allowed: Set<string>) => {
    const matches = headers.flatMap((header, index) => allowed.has(header) ? [index] : []);
    if (matches.length > 1) throw new Error('AMBIGUOUS_INDEX_COLUMNS');
    return matches[0] ?? -1;
  };
  return { index1: findUnique(INDEX_1_HEADERS), index2: findUnique(INDEX_2_HEADERS) };
};

export const snapshotHeaderLayout = (row: unknown[]) => {
  const headers = row.map(normalizeInventoryImportHeader);
  const find = (...names: string[]) => headers.findIndex(header => names.includes(header));
  const name = find('nazwa', 'material', 'tworzywo', 'kartoteka', 'name');
  const explicitAvailable = find('stan do dyspozycji erp', 'stan do dyspozycji', 'do dyspozycji',
    'dostepne', 'available', 'available qty', 'stan dostepny');
  const available = explicitAvailable >= 0 ? explicitAvailable : find('ilosc', 'qty', 'quantity', 'stan');
  if (name < 0 || available < 0) return null;
  return { name, available, real: find('stan rzeczywisty erp', 'stan rzeczywisty', 'real qty'),
    unit: find('jednostka', 'jedn', 'jm', 'j m', 'unit'), ...getInventoryImportIndexColumns(row) };
};

const parseSnapshotQty = (value: unknown) => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  const normalized = String(value ?? '').replace(/\s+/g, '').replace(',', '.');
  if (!normalized) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
};

export const readSnapshotStockCells = (row: unknown[], layout: ReturnType<typeof snapshotHeaderLayout>) => {
  const availableCell = row[layout?.available ?? 1];
  const parsedAvailable = parseSnapshotQty(availableCell);
  const hasUnitInFourthColumn = String(row[3] ?? '').trim() !== '';
  const physical = parseSnapshotQty(row[layout?.real ?? 2]);
  const realQty = layout
    ? (layout.real >= 0 ? physical : parsedAvailable)
    : (hasUnitInFourthColumn ? physical : physical ?? parsedAvailable);
  // Only an empty availability cell beside a valid physical quantity represents zero.
  const availableQty = realQty !== null && !String(availableCell ?? '').trim() ? 0 : parsedAvailable;
  const unitCell = String(row[layout?.unit ?? (hasUnitInFourthColumn ? 3 : 2)] ?? '').replace(/\s+/g, ' ').trim();
  return { realQty, availableQty, unitCell };
};
