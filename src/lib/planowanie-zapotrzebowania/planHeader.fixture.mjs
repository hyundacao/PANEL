import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import path from 'node:path';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const require = createRequire(path.join(root, 'package.json'));
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const modules = new Map();
const compile = (source, fileName) => ts.transpileModule(source, {
  fileName, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true }
}).outputText;
const load = (request) => {
  const base = path.isAbsolute(request) ? request : path.join(root, 'src', request.replace(/^@\//, ''));
  const file = ['', '.tsx', '.ts'].map((extension) => base + extension).find((candidate) => existsSync(candidate));
  if (!file) throw new Error('Missing test module: ' + request);
  if (modules.has(file)) return modules.get(file).exports;
  const loadedModule = { exports: {} };
  modules.set(file, loadedModule);
  vm.runInNewContext(compile(readFileSync(file, 'utf8'), file), {
    module: loadedModule, exports: loadedModule.exports, require: (name) => name.startsWith('@/') ? load(name)
      : name.startsWith('.') ? load(path.resolve(path.dirname(file), name)) : require(name)
  });
  return loadedModule.exports;
};

const sourceFile = path.join(root, 'src/app/(main)/planowanie-zapotrzebowania/page.tsx');
const source = readFileSync(sourceFile, 'utf8');
const ast = ts.createSourceFile('page.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = [
  'WORKING_TECHNOLOGY_SELECT_PREFIX', 'technologySelectValue', 'workingTechnologySelectLabel',
  'uid', 'numberValue', 'normalize', 'CATEGORIES', 'materialKey', 'normalizeReturnExclusions', 'planCalculationDoneKey', 'isPlanCalculationDone', 'normalizeLinkedSources', 'clonePlanItems', 'cloneMaterials', 'cleanImportedTechnologyDescription', 'productIdentityMatches', 'applyDefaultTechnologyAssignments', 'technologyMatchesProduct', 'technologyLabel', 'technologySelectLabel', 'normalizedMaterialUnit', 'isKilogramUnit', 'isGramUnit', 'isThousandPiecesUnit', 'technologyResultUnit', 'technologyResultQuantity', 'roundTechnologyMaterialQuantity', 'linkedSourceSelectionForItem', 'linkedMachineProductQuantity', 'linkedWarehouseProductQuantity', 'linkedSurplusQuantity', 'sameTechnologyMaterials', 'sameLinkedProducts', 'createAlternativeTechnologyFromWorkingCopy', 'latestPriorPlanVersion', 'planningStateForDate', 'selectPlanDate', 'currentPlanVersion', 'inheritedPlanVersion', 'inheritedPlan',
  'tomorrow', 'yesterday', 'dayBeforeYesterday', 'historyCutoffDate', 'otherPlanDates', 'customRangeVisible', 'globalRangeChoice', 'Field', 'PlanAmountField', 'Stat',
  'pendingPlanWorkbook', 'planImportWorkbook', 'planImportSheet',
  'areaName', 'selectPlanningArea', 'selectPlanAreaFilter', 'shiftNormForItem', 'planQuantityNeedsReview', 'areaPlan', 'planSearchTokens', 'visibleAreaPlan', 'allVisiblePlanIncluded', 'someVisiblePlanIncluded', 'calculatedVisiblePlanCount', 'updatePlanItemsIncluded', 'togglePlanItemCalculated', 'setVisiblePlanIncluded', 'quantityResolvedPlanItemIds', 'unresolvedActiveCount',
  'renderPlanTable', 'renderPlan', 'renderCalculationDetails', 'openAlternativeDraft', 'closeAlternativeDraft', 'saveWorkingAsAlternativeTechnology', 'SectionTitle', 'renderHeader', 'excludeReturnRow', 'restoreReturnExclusion', 'renderReturnsV2', 'ProductCatalogField',
  'emptyTechnologyDraft', 'selectedTechnologyForEditor', 'cloneTechnologyForEditor', 'sameTechnologyEditorValue'
];
names.push('canonicalProductIndex', 'linkedProductKey');
names.push('returnMaterialKey');
names.push('manualIssueForItem', 'updateIssueQuantity');
names.push('materialIdentityMatches');
names.push('sharedAreaIds');
names.push('renderDocumentV2', 'documentStatusLabel', 'documentTone', 'inferPickingWarehouseCode', 'pickingWarehouseCode', 'sortPickingDocumentRows', 'PICKING_WAREHOUSE_OPTIONS', 'MATERIAL_WAREHOUSE_PRIORITY');
names.push('planNormNeedsReview', 'normIssuePlanItemIds', 'missingNormActiveCount', 'calculationBlockedCount', 'calculationBlockLabel', 'calculationBlockTitle');
names.push('planningAreas', 'needsMaterialBalances', 'stockPlan', 'incompleteStockPlan', 'zoneDemandSources');
const definitions = new Map();
const visit = (node) => {
  if (ts.isVariableDeclaration(node) && names.includes(node.name.getText(ast))) {
    definitions.set(node.name.getText(ast), 'const ' + node.getText(ast) + ';');
  }
  ts.forEachChild(node, visit);
};
visit(ast);
for (const name of names) if (!definitions.has(name)) throw new Error('Missing fixture function: ' + name);
const compiled = compile('{\n' + [...definitions.values()].join('\n') + '\nObject.assign(exports, { renderPlan, renderCalculationDetails, renderReturnsV2, renderDocumentV2, ProductCatalogField, emptyTechnologyDraft, selectedTechnologyForEditor, cloneTechnologyForEditor, sameTechnologyEditorValue, createAlternativeTechnologyFromWorkingCopy, technologyLabel, technologySelectLabel });\n}', 'fixture.tsx');

export const createHeaderFixture = (overrides = {}) => {
  const plan = ['MAX CP+TH PRINTED F1_WQ35G2D0ES_A', 'MAX CP+TH PRINTED F1_WQ33G2D00', 'MAINT. DOOR CUBIC POPIEL'].map((name, index) => ({
    id: 'item-' + index, runId: 'run-' + index, index: '90019769' + index, name,
    station: 'ST 1', areaId: 'bakoma', included: index < 2, technologyId: '',
    totalQty: 30 + index * 30, remainingQty: 30 + index * 30, shiftNorm: 380,
    workingMaterials: null, notes: '', manualOverride: false, planGroup: 'standard'
  }));
  const state = {
    selectedPlanDate: '2026-08-31', calculationMode: 'horizon', horizonShifts: 3.5, planName: 'Plan produkcji 31.08.2026.xlsx', planSheet: '31.08',
    selectedAreaId: 'bakoma',
    areas: [
      { id: 'hala-1', name: 'Hala 1' }, { id: 'hala-2', name: 'Hala 2' },
      { id: 'bakoma', name: 'Bakoma' }, { id: 'lakiernia', name: 'Lakiernia' },
      { id: 'narzedziownia', name: 'Narzędziownia' }, { id: 'shared', name: 'Wspólne', shared: true }
    ],
    plan, dailyPlans: { '2026-08-31': plan, '2026-08-30': [] }, quantityCorrections: [], documents: [], archive: [], pickingDone: {},
    inventory: [], inventorySourceDate: '', inventorySyncedAt: '', returnStatuses: {}, returnExclusions: [], technologies: [],
    planVersions: [{ id: 'v1', planDate: '2026-08-31', versionNo: 1, status: 'active',
      fileName: 'Plan produkcji 31.08.2026.xlsx', sheetName: '31.08', importedAt: '31.08.2026, 08:15', importedBy: 'Test',
      items: plan, differences: [{ id: 'legacy-new', kind: 'new', itemId: 'item-0', index: plan[0].index, name: plan[0].name }] }],
    ...overrides.state
  };
  const ctx = vm.createContext({
    exports: {}, require, React, Fragment: React.Fragment, useState: React.useState, useRef: React.useRef,
    useCallback: fn => fn,
    ...require('lucide-react'), Map,
    ...load('@/components/ui/Button'), ...load('@/components/ui/Badge'),
    ...load('@/components/ui/WarningTriangle'),
    ...load('@/components/ui/Card'), ...load('@/lib/planowanie-zapotrzebowania/domain'),
    ...load('@/lib/planowanie-zapotrzebowania/stateScopes'),
    ...load('@/lib/planowanie-zapotrzebowania/historyRetention'),
    ...load('@/components/ui/EmptyState'), ...load('@/components/ui/Select'),
    ...load('@/components/planowanie-zapotrzebowania/PlanningSaveStatus'),
    ...load('@/components/planowanie-zapotrzebowania/PlanQuantity'),
    ...load('@/components/planowanie-zapotrzebowania/ZoneStockCell'),
    ...load('@/components/planowanie-zapotrzebowania/ZonePlanSummary'),
    ...load('@/components/planowanie-zapotrzebowania/WarehouseCodeInput'),
    ...load('@/components/planowanie-zapotrzebowania/IssueQuantityField'),
    ...load('@/lib/planowanie-zapotrzebowania/manualIssueQuantities'),
    ...load('@/lib/planowanie-zapotrzebowania/zoneStock'),
    ...load('@/lib/planowanie-zapotrzebowania/productCatalogSearch'),
    ...load('@/lib/planowanie-zapotrzebowania/pickingDocumentRows'),
    ...load('@/lib/planowanie-zapotrzebowania/planImport'), ...load('@/lib/utils/cn'),
    BaseInput: load('@/components/ui/Input').Input, Input: load('@/components/ui/Input').Input,
    today: '2026-08-31', currentUserName: 'Test', nowLabel: () => '08.09.2026, 12:00',
    dateOffsetKey: (offset) => new Date(Date.UTC(2026, 7, 31 + offset)).toISOString().slice(0, 10),
    formatPlanDate: (date) => date.split('-').reverse().join('.'),
    fmt: (value) => String(value).replace('.', ','),
    readOnly: false, showDatePicker: false, customHorizon: false, showAllPlanAreas: false, returnAreaFilter: 'all', returnListMode: 'returns', planSearch: '', view: 'plan', deriveReturnsForDate: () => [],
    saveInfo: { status: 'saved', pending: false, backupAvailable: true, error: '' },
    calculationEditorOpen: false, calculationEditorDirty: false, calculationEditorSaving: false,
    alternativeDraftItemId: '', alternativeDraftDescription: '',
    closeCalculationEditorIfAllowed: () => true,
    fileInputRef: { current: null }, expandedPlan: '', expandedCalculation: '',
    editablePickingDocumentExists: false, createPickingDocumentFromPlan: () => {},
    linkedSourceIssuesForArea: () => [], createOrRefreshPickingDocument: () => {},
    expandedDocument: '', expandedMaterial: '', documentWarehouseFilter: 'all', documentSort: 'warehouse',
    pending: null, sheetName: '', lastPlanWorkbook: null, planUploadModeRef: { current: 'plan' }, importSelectedSheet: () => {},
    isImportingPlan: false, handleImportSelectedSheet: () => ctx.importSelectedSheet(),
    renderPendingImport: () => null, technologiesFor: () => [], technologyForItem: () => undefined,
    materialsForItem: () => [], itemProductionQty: () => 0,
    materialDemandContributionsForItem: () => [],
    selectedLinkedAllocationByProducer: new Map(), fullLinkedAllocationByProducer: new Map(),
    linkedProducerCandidates: () => [], linkedProducerFor: () => undefined, updateLinkedSourceSelection: () => {},
    resetCalculationEditorChanges: () => {}, saveCalculationEditorChanges: async () => {}, flash: () => {}, syncOriginalInventory: async () => {},
    areaName: () => 'Bakoma', handleWorkbook: () => {}, selectTechnology: () => {}, addTechnology: () => {},
    ...overrides, state
  });
  ctx.setState = ctx.updateState = (updater) => { ctx.state = updater(ctx.state); };
  ctx.setShowDatePicker = (value) => { ctx.showDatePicker = value; };
  ctx.setCustomHorizon = (value) => { ctx.customHorizon = value; };
  ctx.setExpandedPlan = (value) => { ctx.expandedPlan = value; };
  ctx.setShowAllPlanAreas = (value) => { ctx.showAllPlanAreas = value; };
  ctx.setReturnAreaFilter = (value) => { ctx.returnAreaFilter = value; };
  ctx.setReturnListMode = (value) => { ctx.returnListMode = value; };
  ctx.setPlanSearch = (value) => { ctx.planSearch = value; };
  ctx.setExpandedCalculation = (value) => { ctx.expandedCalculation = value; };
  ctx.setAlternativeDraftItemId = (value) => { ctx.alternativeDraftItemId = value; };
  ctx.setAlternativeDraftDescription = (value) => { ctx.alternativeDraftDescription = value; };
  ctx.toggleCalculationEditor = (itemId, surface) => {
    if (surface === 'plan') ctx.expandedPlan = ctx.expandedPlan === itemId ? '' : itemId;
    else ctx.expandedCalculation = ctx.expandedCalculation === itemId ? '' : itemId;
  };
  ctx.setPending = (value) => { ctx.pending = value; };
  ctx.setSheetName = (value) => { ctx.sheetName = value; };
  const loadFixtureExports = () => {
    if (typeof ctx.exports.renderPlan !== 'function') vm.runInContext('{\n' + compiled + '\n}', ctx);
  };
  const render = (view = 'plan') => {
    ctx.calculationEditorOpen = Boolean(ctx.expandedPlan || ctx.expandedCalculation);
    vm.runInContext('{\n' + compiled + '\n}', ctx);
    return view === 'zwroty' ? ctx.exports.renderReturnsV2() : view === 'dokument' ? ctx.exports.renderDocumentV2() : ctx.exports.renderPlan();
  };
  const productCatalogField = (props) => {
    loadFixtureExports();
    const previousUseState = ctx.useState;
    const previousUseMemo = ctx.useMemo;
    ctx.useState = () => [true, () => {}];
    ctx.useMemo = (factory) => factory();
    try {
      return ctx.exports.ProductCatalogField(props);
    } finally {
      ctx.useState = previousUseState;
      ctx.useMemo = previousUseMemo;
    }
  };
  const technologyEditorState = (technologies, editingTechnologyId) => {
    loadFixtureExports();
    return {
      selected: ctx.exports.selectedTechnologyForEditor(technologies, editingTechnologyId),
      draft: ctx.exports.emptyTechnologyDraft(),
      clone: ctx.exports.cloneTechnologyForEditor,
      isSame: ctx.exports.sameTechnologyEditorValue
    };
  };
  const createAlternative = (technologies, selectedTechnologyId, materials, shiftNorm, description) => {
    loadFixtureExports();
    return ctx.exports.createAlternativeTechnologyFromWorkingCopy(technologies, selectedTechnologyId, materials, shiftNorm, description);
  };
  return {
    ctx,
    render,
    html: (view) => renderToStaticMarkup(render(view)),
    productCatalogField,
    technologyEditorState,
    createAlternative,
    technologyLabel: (technology) => {
      loadFixtureExports();
      return ctx.exports.technologyLabel(technology);
    },
    technologySelectLabel: (technology) => {
      loadFixtureExports();
      return ctx.exports.technologySelectLabel(technology);
    }
  };
};

export const headerPreview = (overrides = {}) => '<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><style>body{margin:0;background:#0c0d10;color:#dce1e7;font-family:Arial,sans-serif;letter-spacing:0}main{max-width:1440px;margin:auto;padding:24px}@media(max-width:600px){main{padding:16px}}</style></head><body><main>'
  + createHeaderFixture(overrides).html(overrides.view) + '</main></body></html>';
