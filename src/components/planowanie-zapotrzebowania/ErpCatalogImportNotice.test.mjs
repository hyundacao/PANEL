import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const source = readFileSync(new URL('./SpisRzeczywisty.tsx', import.meta.url), 'utf8');
const compile = (code) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const noticeModule = { exports: {} };
vm.runInNewContext(compile(readFileSync(new URL('./ErpCatalogImportNotice.tsx', import.meta.url), 'utf8')), { module: noticeModule, exports: noticeModule.exports, require });
const { ErpCatalogImportNotice } = noticeModule.exports;
const result = { added: 5, updated: 3, existing: 200, failed: false, warningCount: 0, warnings: [] };
const render = (overrides = {}) => renderToStaticMarkup(React.createElement(ErpCatalogImportNotice, { result: { ...result, ...overrides }, date: '2026-09-28' }));

test('successful import has a compact permanent-catalog count and no blocking alert', () => {
  const html = render();
  assert.match(html, /Stany ERP wgrane \(2026-09-28\)/);
  assert.match(html, /Nowe kartoteki zapisane na stałe: 5/);
  assert.match(html, /Zaktualizowane nazwy: 3/);
  assert.doesNotMatch(html, /<details|role="alert"|<dialog/);
});

test('catalog issues are initially collapsed, clearly separate from successful stock import and safely escaped', () => {
  const html = render({ warningCount: 2, warnings: [{ name: '<script>name</script>', indexCode: '123', reason: 'Brak jednostki' }], failed: true });
  assert.match(html, /Uwagi do kartotek: 2 — import stanów zakończony/);
  assert.match(html, /<details/);
  assert.doesNotMatch(html, /<details[^>]* open|<script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /Pokazano pierwsze 1 uwag z 2/);
});

test('actual import handler invalidates catalog suggestions and shows warnings without treating stock as failed', async () => {
  const ast = ts.createSourceFile('SpisRzeczywisty.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let declaration;
  const visit = (node) => { if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'handleErpSnapshotImport') declaration = node.getText(ast); ts.forEachChild(node, visit); };
  visit(ast);
  assert.ok(declaration);
  const invalidated = [];
  const toasts = [];
  let summary;
  let resetCount = 0;
  const mod = { exports: {} };
  const catalogSync = { ...result, failed: true, warningCount: 1, warnings: [{ name: '', indexCode: '', reason: 'Problem kartoteki' }] };
  vm.runInNewContext(compile(`const ${declaration}; module.exports = handleErpSnapshotImport;`), {
    module: mod, readOnly: false, spisDate: '2026-09-28', erpSnapshotImportFile: {},
    importErpSnapshotMutation: { mutateAsync: async () => ({ inserted: 500, replaced: 490, snapshotDate: '2026-09-28', catalogSync }) },
    queryClient: { invalidateQueries: ({ queryKey }) => invalidated.push([...queryKey]) },
    resetErpSnapshotImportState: () => { resetCount++; },
    setLastErpCatalogSync: (value) => { summary = value; }, toast: (value) => toasts.push(value)
  });
  await mod.exports();
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].tone, 'success');
  assert.equal(toasts[0].title, 'Wgrano stany ERP');
  assert.match(toasts[0].description, /Uwagi do kartotek/);
  assert.equal(summary.result, catalogSync);
  assert.equal(resetCount, 1);
  assert.deepEqual(invalidated, [
    ['spis-oryginalow-erp-snapshot', '2026-09-28'],
    ['spis-oryginalow-catalog-local'], ['spis-oryginalow-catalog-search'],
    ['spis-oryginalow-catalog-material'], ['spis-oryginalow'], ['original-inventory-grind-tasks'],
    ['original-inventory-pallet-sets'], ['original-inventory-silos-config']
  ]);
});

test('browser API forwards import freshness token to later searches and catalog reads', async () => {
  const apiPath = new URL('../../lib/api/index.ts', import.meta.url);
  const requests = [];
  let holdSearch = false;
  const mod = { exports: {} };
  const token = 'e47d8d87-0c1a-4d4e-9bba-123456789abc';
  vm.runInNewContext(compile(readFileSync(apiPath, 'utf8')), {
    module: mod, exports: mod.exports, FormData, File,
    require: (name) => name.startsWith('.') ? require(fileURLToPath(new URL(name.endsWith('.mjs') ? name : `${name}.ts`, apiPath))) : require(name),
    fetch: async (url, options) => {
      requests.push({ url, options });
      if (holdSearch) return new Promise(() => {});
      return new Response(JSON.stringify(url.includes('snapshot/import') ? { catalogRefreshToken: token } : []), { status: 200 });
    }
  }, { filename: fileURLToPath(apiPath) });
  await mod.exports.importOriginalInventoryErpSnapshotFile(new File(['fixture'], 'stock.xlsx'), '2026-09-28');
  await mod.exports.searchOriginalInventoryCatalog('metal box');
  await mod.exports.getOriginalInventoryCatalog();
  const signal = new AbortController().signal;
  await mod.exports.resolveOriginalInventoryCatalogMaterial('metal box', 'szt.', signal);
  assert.equal(requests.length, 4);
  assert.equal(requests[3].options.signal, signal);
  assert.equal(JSON.parse(requests[3].options.body).payload.unit, 'szt.');
  for (const request of requests.slice(1)) assert.equal(JSON.parse(request.options.body).payload.catalogRefreshToken, token);
  await mod.exports.searchOriginalInventoryCatalog('spis material', 24, signal, true, ['SPISANY']);
  assert.equal(requests.length, 5);
  assert.ok(requests[4].options.signal instanceof AbortSignal);
  assert.equal(requests[4].options.signal.aborted, false);
  assert.equal(JSON.parse(requests[4].options.body).payload.onlyIndex2, true);
  assert.equal(JSON.parse(requests[4].options.body).payload.catalogRefreshToken, token);
  assert.equal(JSON.parse(requests[1].options.body).payload.onlyIndex2, undefined);
  assert.deepEqual(JSON.parse(requests[4].options.body).payload.inventoriedNames, ['SPISANY']);
  holdSearch = true;
  const cancellation = new AbortController();
  const pending = mod.exports.searchOriginalInventoryCatalog('9203', 24, cancellation.signal, true);
  const transport = requests.at(-1).options.signal;
  cancellation.abort(new Error('CHANGED_QUERY'));
  await assert.rejects(pending, /CHANGED_QUERY/);
  assert.equal(transport.aborted, true);
});
