import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import * as XLSX from 'xlsx';

const hook = registerHooks({
  resolve(specifier, context, next) {
    return next(specifier === '@/lib/utils/spreadsheetLimits' ? '../utils/spreadsheetLimits.ts' : specifier, context);
  }
});
const { analyzeBrakowosc } = await import('./analyzer.ts');
hook.deregister();

const mes = (machine, qty = 5, pct = '5,00') =>
  `[${machine}] test 01:00:00 02:00:00 03:00:00 1 100 ${qty} ${pct} 1,00 2,00 3,00 4,00`;

function analyze(rows, hidden = [], pdfText = mes('WTR50')) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([[1, 'Other day', 100, 'WTR 50']]), '17.12');
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet['!rows'] = rows.map((_, i) => ({ hidden: hidden.includes(i + 1) }));
  XLSX.utils.book_append_sheet(book, sheet, '18.12');
  const excelBuffer = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
  return analyzeBrakowosc({ selectedSheet: '18.12', excelBuffer, pdfText });
}

for (const heading of ['PLANOWANE ZMIANY ZLECEŃ', 'Planowane\n zmiany  zlecen :', 'PLANOWANE ZMIANY FORM']) {
  test('only current production contributes to scrap before ' + heading.replace(/\s+/g, ' '), () => {
    const active = [1, 'HOUSING (1600A00HF2)', 200, 'WTR 50'];
    active[12] = 'Rysa 2';
    active[14] = 'Wada 3';
    active[16] = 'Ubytek 1';
    const future = ['19.12', 'WHEEL (8001395652)', 10000, 'WTR 50'];
    future[12] = 'Rysa 9';
    const result = analyze([active, ['', heading], future]);
    assert.deepEqual(result.sheets, ['17.12', '18.12']);
    assert.deepEqual(result.summary, { rowCount: 1, machineCount: 1, mesScrapTotal: 5, brigadierScrapTotal: 6 });
    const [row] = result.rows;
    assert.equal(row.index, '1600A00HF2');
    assert.equal(row.mesScrapPct, 5);
    assert.equal(row.brigadierScrapPct, 3);
    assert.deepEqual(row.brigadierShifts.map(s => s.scrapQty), [2, 3, 1]);
  });
}

test('hidden jobs are skipped without shifting source rows or ignoring a hidden section boundary', () => {
  const result = analyze([
    ['Lp.', 'Detal', 'Ilość', 'ST.'],
    [1, 'Hidden (A24231801)', 200000, 'WTR 35'],
    [2, 'Visible (A24231801)', 191000, 'WTR 35'],
    ['', 'PLANOWANE ZMIANY ZLECEŃ'],
    ['21.12', 'Future (03301)', 400, 'WTR 44']
  ], [2, 4], [mes('WTR35'), mes('WTR44')].join('\n'));
  assert.deepEqual(result.rows.map(r => [r.row, r.machine, r.detail]), [[3, 'WTR35', 'Visible (A24231801)']]);
  assert.equal(result.summary.mesScrapTotal, 5);
});

test('two active details on WTR 49 retain their own indices and shift entries', () => {
  const first = [3, 'MANETA (9001434742)', 1078, 'WTR 49'];
  first[12] = 'Rysa 2';
  const second = ['', 'TRAY HANDLE (M-10-8001128941)', '', 'WTR 49'];
  second[14] = 'Wada 3';
  const result = analyze([
    ...Array(10).fill([]),
    first,
    [4, 'MAX BO (8001128772)', 7870, 'WTR 46'],
    second,
    ['', 'PLANOWANE ZMIANY ZLECEŃ'],
    ['21.12', 'Future (03301)', 400, 'WTR 49']
  ], [], mes('WTR49'));
  assert.deepEqual(result.rows.map(r => [r.row, r.index, r.brigadierShifts.map(s => s.scrapQty)]), [
    [11, '9001434742', [2, null, null]],
    [13, 'M-10-8001128941', [null, 3, null]]
  ]);
  assert.equal(result.summary.brigadierScrapTotal, 5);
});

test('an order-change note is not a section heading; the MES threshold still excludes exactly 2 percent', () => {
  const result = analyze([
    [1, 'First (A123)', 100, 'WTR 35', '', '', 'Sprawdź planowane zmiany zleceń'],
    [2, 'Second (B456)', 100, 'WTR 50']
  ], [], [mes('WTR35', 2, '2,00'), mes('WTR50')].join('\n'));
  assert.deepEqual(result.rows.map(r => r.index), ['B456']);
});
