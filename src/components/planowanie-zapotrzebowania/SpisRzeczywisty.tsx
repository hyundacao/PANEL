'use client';
import PalletInventoryEditor from '@/components/planowanie-zapotrzebowania/PalletInventoryEditor';
import { SpisErpAvailability } from '@/components/planowanie-zapotrzebowania/SpisErpAvailability';
import { GrindingTargetInput } from '@/components/planowanie-zapotrzebowania/GrindingTargetInput';
import { GRIND_TARGET_EXCLUSIONS_QUERY_KEY, grindingTargetSuggestionKey, normalizeRemovedGrindingTargetSuggestions } from '@/lib/utils/grindingTargetSuggestions';
import { matchOriginalInventoryErpStock } from '@/lib/utils/originalInventoryErpMatch';
import {
  normalizeOriginalInventoryIndex,
  ORIGINAL_INVENTORY_INDEX_TIMESTAMP_ERROR,
  ORIGINAL_INVENTORY_INDEX_TIMESTAMP_MESSAGE
} from '@/lib/utils/originalInventoryIndex';
import { ErpCatalogImportNotice } from '@/components/planowanie-zapotrzebowania/ErpCatalogImportNotice';
import { getOriginalInventoryPalletSets, addOriginalInventoryPalletSet } from '@/lib/api';
import { isPalletCount, palletSetError, palletSetFingerprint, palletSetTotals, palletInventoryError, parsePalletSource } from '@/lib/planowanie-zapotrzebowania/palletSets';

import { type RefObject, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { duringWriteRefresh } from '@/lib/supabase/trafficWindow.mjs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Cell } from 'exceljs';
import {
  addOriginalInventoryGrindTask,
  completeOriginalInventoryGrindTasks,
  addOriginalInventory,
  getCatalog,
  getOriginalInventory,
  getOriginalInventoryReportHistory,
  getOriginalInventoryReportOptions,
  getOriginalInventoryCatalog,
  getOriginalInventoryCatalogRestrictions,
  getOriginalInventoryCatalogFromErp,
  searchOriginalInventoryCatalog,
  resolveOriginalInventoryCatalogMaterial,
  getOriginalInventoryErpSnapshot,
  getOriginalInventoryErpSnapshotsByDates,
  getOriginalInventoryGrindTasks,
  getOriginalInventorySiloEntries,
  getOriginalInventorySilosConfig,
  importOriginalInventoryCatalogFile,
  importOriginalInventoryErpSnapshotFile,
  getWarehouses,
  removeOriginalInventoryErpSnapshot,
  removeOriginalInventoryGrindTasks,
  updateOriginalInventoryGrindTaskTargets,
  removeOriginalInventory,
  reopenOriginalInventoryGrindTasks,
  saveOriginalInventoryFixedDeviceEntry,
  saveOriginalInventorySiloEntry,
  updateOriginalInventory
} from '@/lib/api';
import type { OriginalInventoryEntry, OriginalInventoryErpSnapshotEntry, OriginalInventoryGrindTask, OriginalInventoryCatalogSyncResult } from '@/lib/api/types';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { DataTable } from '@/components/ui/DataTable';
import { EmptyState } from '@/components/ui/EmptyState';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/Tabs';
import { SelectField } from '@/components/ui/Select';
import { Toggle } from '@/components/ui/Toggle';
import { useToastStore } from '@/components/ui/Toast';
import { useUiStore } from '@/lib/store/ui';
import { canSeeTab, isReadOnly } from '@/lib/auth/access';
import { INVENTORY_OWNER_MESSAGE } from '@/lib/utils/originalInventoryOwnership';
import { parseQtyInput } from '@/lib/utils/format';
import {
  applyPieceGrindingReservations,
  getPendingGrindingQuantities,
  grindingMaterialKey,
  groupGrindingTasksByMaterial,
  isKilogramGrindingUnit,
  isPieceGrindingUnit,
  GRIND_DOCUMENT_KG_LIMIT,
  GRIND_DOCUMENT_BATCH_LIMIT,
  splitGrindingQuantity
} from '@/lib/utils/originalInventoryGrinding';
import {
  matchGrindingTechnologyMass,
  type GrindingMassMatch,
  type GrindingTechnology
} from '@/lib/utils/grindingTechnologyMass';
import { cn } from '@/lib/utils/cn';
import { bindSuggestionListTouchScroll } from '@/lib/utils/suggestionListTouchScroll';
import { bindSuggestionListDismissal } from '@/lib/utils/suggestionListDismissal';
import {
  getOriginalInventorySpisEntriesQueryKey,
  getOriginalInventorySpisWarehousePriority,
  getOriginalInventorySpisIndex2,
  rankOriginalInventorySpisSuggestions,
  searchOriginalInventorySpisSuggestions
} from '@/lib/utils/originalInventorySpisSearch';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Database,
  Factory,
  FileSpreadsheet,
  Loader2,
  Maximize2,
  Minimize2,
  PencilLine,
  RefreshCw,
  Search,
  Trash2,
  Undo2
} from 'lucide-react';
import {
  normalizeOriginalInventoryCatalogIdentityKey,
  parseOriginalInventoryCatalogRows
} from '@/lib/utils/originalInventoryCatalog';
import {
  buildOriginalInventoryAlerts,
  passesOriginalInventoryAlertThreshold,
  type InventoryAlertRow,
  type InventoryAlertThresholds
} from '@/lib/utils/originalInventoryAlerts';
import {
  normalizeOriginalInventoryAlertExclusions,
  type OriginalInventoryAlertExclusion
} from '@/lib/utils/originalInventoryAlertExclusions';
import {
  normalizeOriginalInventoryName
} from '@/lib/utils/originalInventoryName';
import { buildOriginalInventoryExportRows } from '@/lib/utils/originalInventoryLocationHierarchy';
import {
  buildOriginalInventoryReportErpHistory,
  buildOriginalInventoryReportRows
} from '@/lib/utils/originalInventoryReport';
import {
  FIXED_INVENTORY_DEVICE_SOURCE_TYPE,
  fixedInventoryDeviceSourceId,
  fixedInventoryDeviceTypeLabel,
  isFixedInventoryDeviceReady,
  normalizeFixedInventoryDevices,
  planningAreaIdForWarehouse,
  sortFixedInventoryDevices,
  type FixedInventoryDevice
} from '@/lib/planowanie-zapotrzebowania/fixedInventoryDevices';
import {
  isOriginalInventoryErpSnapshotPdfFile,
  parseOriginalInventoryErpSnapshotPdfFile
} from '@/lib/utils/originalInventoryErpPdf';

const WAREHOUSE_STORAGE_KEY = 'spis-oryginalow-warehouse';
const WAREHOUSE_NAME_STORAGE_KEY = 'spis-oryginalow-warehouse-name';
const WAREHOUSE_QUERY_PARAM = 'hala';
const TAB_STORAGE_KEY = 'spis-oryginalow-tab';
const ALERT_THRESHOLDS_STORAGE_KEY = 'spis-oryginalow-alert-thresholds';
const ALERT_EXCLUSIONS_QUERY_KEY = ['original-inventory-alert-exclusions'] as const;
const DEFAULT_ALERT_THRESHOLDS = { szt: '100', kg: '300', l: '0' } as const;
type AlertThresholdDrafts = Record<keyof InventoryAlertThresholds, string>;
const SILOS_SELECT_VALUE = '__silos__';
const normalizeWarehouseOptionName = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[łŁ]/g, 'l')
    .toLowerCase();
const isOriginalInventoryWarehouseVisible = (name: string) => {
  const normalized = normalizeWarehouseOptionName(name);
  return !normalized.includes('mlynem pp') && !normalized.includes('mlyn pp');
};
const collator = new Intl.Collator('pl', { sensitivity: 'base' });
const exportCatalogCollator = new Intl.Collator('pl', { sensitivity: 'base', numeric: true });
const dailyReportExcludePatterns = [/^ABS\s*30\//i];
const REPORT_HISTORY_DAYS_SHORT = 4;
const REPORT_HISTORY_DAYS_TWO_MONTHS = 60;
const CATALOG_TABLE_INITIAL_LIMIT = 150;
const CATALOG_TABLE_INCREMENT = 150;
const ERP_ORIGINALS_PROXY_NOT_CONFIGURED = 'ERP_ORIGINALS_PROXY_NOT_CONFIGURED';
const ERP_SNAPSHOT_MIGRATION_REQUIRED = 'MIGRATION_REQUIRED_ORIGINAL_INVENTORY_ERP_SNAPSHOTS';
const originalInventoryTabTileClassName =
  'original-inventory-tab group flex min-h-[54px] w-full items-center justify-center gap-2.5 whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-bold leading-none transition duration-200 hover:-translate-y-px hover:text-title focus-visible:ring-2 focus-visible:ring-white/30 focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)]';
const originalInventoryTabIconClassName = 'h-[18px] w-[18px] shrink-0 opacity-90 transition group-hover:opacity-100';
const ERP_ORIGINALS_INTEGRATION_PLACEHOLDER =
  [
    'Source: ERP proxy API (aktywny)',
    'Action: getOriginalInventoryCatalogFromErp',
    'ENV: ERP_ORIGINALS_PROXY_URL',
    'ENV: ERP_ORIGINALS_PROXY_TOKEN (opcjonalny)',
    'ENV: ERP_ORIGINALS_PROXY_TIMEOUT_MS (opcjonalny, domyslnie 10000 ms)',
    'Response: [] lub { items: [] }, pola: id/name/unit/createdAt/indexCode?/indexCode2?/warehouseCode?'
  ].join('\n');

const isErpOriginalsSourceError = (error: unknown) =>
  error instanceof Error && error.message === ERP_ORIGINALS_PROXY_NOT_CONFIGURED;

const isErpSnapshotMigrationError = (error: unknown) =>
  error instanceof Error && error.message === ERP_SNAPSHOT_MIGRATION_REQUIRED;

const getSiloConfigIdFromSourceId = (sourceId?: string | null) => {
  const match = /^silo:([^:]+):/.exec(sourceId ?? '');
  return match?.[1] ?? null;
};

type OriginalInventoryTab = 'spis' | 'kartoteki' | 'stany-erp' | 'raporty' | 'alerty' | 'do-zmielenia';

type OptimisticFixedDeviceEntry = {
  dateKey: string;
  qty: number;
  unit: string;
  requestId: number;
};

const fixedDeviceSaveKey = (deviceId: string, dateKey: string) => `${dateKey}:${deviceId}`;

const upsertOriginalInventoryEntry = (
  entries: OriginalInventoryEntry[] | undefined,
  savedEntry: OriginalInventoryEntry
) => {
  const current = entries ?? [];
  const existingIndex = current.findIndex((entry) =>
    entry.id === savedEntry.id
    || (
      String(entry.sourceType ?? '').toUpperCase() === FIXED_INVENTORY_DEVICE_SOURCE_TYPE
      && entry.sourceId === savedEntry.sourceId
    )
  );
  if (existingIndex < 0) return [...current, savedEntry];
  const next = [...current];
  next[existingIndex] = savedEntry;
  return next;
};

const getInitialTabValue = (): OriginalInventoryTab => {
  if (typeof window === 'undefined') return 'spis';
  const saved = window.localStorage.getItem(TAB_STORAGE_KEY);
  if (
    saved === 'spis' ||
    saved === 'kartoteki' ||
    saved === 'stany-erp' ||
    saved === 'raporty' ||
    saved === 'alerty' ||
    saved === 'do-zmielenia'
  ) {
    return saved;
  }
  return 'spis';
};

const getInitialAlertThresholds = (): AlertThresholdDrafts => {
  if (typeof window === 'undefined') return { ...DEFAULT_ALERT_THRESHOLDS };
  try {
    const stored = JSON.parse(window.localStorage.getItem(ALERT_THRESHOLDS_STORAGE_KEY) ?? '{}') as Partial<AlertThresholdDrafts>;
    return {
      szt: typeof stored.szt === 'string' && Number(stored.szt) >= 0 ? stored.szt : DEFAULT_ALERT_THRESHOLDS.szt,
      kg: typeof stored.kg === 'string' && Number(stored.kg) >= 0 ? stored.kg : DEFAULT_ALERT_THRESHOLDS.kg,
      l: typeof stored.l === 'string' && Number(stored.l) >= 0 ? stored.l : DEFAULT_ALERT_THRESHOLDS.l
    };
  } catch {
    return { ...DEFAULT_ALERT_THRESHOLDS };
  }
};

const parseAlertThreshold = (value: string) => {
  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
};

const getInitialWarehouseValue = () => {
  if (typeof window === 'undefined') return '';
  const warehouseIdFromUrl = new URL(window.location.href).searchParams.get(
    WAREHOUSE_QUERY_PARAM
  );
  if (warehouseIdFromUrl) return warehouseIdFromUrl;
  return window.localStorage.getItem(WAREHOUSE_STORAGE_KEY) ?? '';
};

const getInitialWarehouseName = () => {
  if (typeof window === 'undefined') return '';
  return window.localStorage.getItem(WAREHOUSE_NAME_STORAGE_KEY) ?? '';
};

const persistWarehouseValue = (warehouseId: string, warehouseName = '') => {
  if (typeof window === 'undefined' || !warehouseId) return;
  window.localStorage.setItem(WAREHOUSE_STORAGE_KEY, warehouseId);
  if (warehouseName) {
    window.localStorage.setItem(WAREHOUSE_NAME_STORAGE_KEY, warehouseName);
  }

  const url = new URL(window.location.href);
  if (url.searchParams.get(WAREHOUSE_QUERY_PARAM) === warehouseId) return;
  url.searchParams.set(WAREHOUSE_QUERY_PARAM, warehouseId);
  window.history.replaceState(
    window.history.state,
    '',
    `${url.pathname}${url.search}${url.hash}`
  );
};

const getLocalDateValue = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};


const buildEntryTimestamp = (dateKey: string) => {
  if (!dateKey) return undefined;
  const [year, month, day] = dateKey.split('-').map(Number);
  if (!year || !month || !day) return undefined;
  const now = new Date();
  const local = new Date(
    year,
    month - 1,
    day,
    now.getHours(),
    now.getMinutes(),
    now.getSeconds(),
    now.getMilliseconds()
  );
  if (Number.isNaN(local.getTime())) return undefined;
  return local.toISOString();
};

const getEntryDateKey = (value: string) => getLocalDateValue(new Date(value));

const formatCompactDate = (dateKey: string) => {
  if (!dateKey) return '-';
  const [year, month, day] = dateKey.split('-').map(Number);
  if (!year || !month || !day) return dateKey;
  const value = new Date(year, month - 1, day);
  return value.toLocaleDateString('pl-PL', {
    day: '2-digit',
    month: '2-digit'
  });
};

const formatSignedQty = (value: number | null | undefined) => {
  if (value === null || value === undefined || Number.isNaN(value)) return 'brak ERP';
  const absValue = Math.abs(value);
  const label = Number.isInteger(absValue)
    ? absValue.toLocaleString('pl-PL')
    : absValue.toLocaleString('pl-PL', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 3
      });
  if (value === 0) return '0';
  return `${value > 0 ? '+' : '-'}${label}`;
};

const formatQty = (value: number | null | undefined) => {
  if (value === null || value === undefined || Number.isNaN(value)) return '-';
  return Number.isInteger(value)
    ? value.toLocaleString('pl-PL')
    : value.toLocaleString('pl-PL', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 3
      });
};

const formatExcelQty = (value: number | null | undefined) => {
  if (value === null || value === undefined || Number.isNaN(value)) return '-';
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(3).replace(/\.?0+$/, '');
};

const formatExcelSignedQty = (value: number | null | undefined) => {
  if (value === null || value === undefined || Number.isNaN(value)) return 'brak ERP';
  if (value === 0) return '0';
  return `${value > 0 ? '+' : '-'}${formatExcelQty(Math.abs(value))}`;
};

const formatDiffHistoryCell = (point?: { dateKey: string; diffQty: number | null } | null) => {
  if (!point) return 'brak danych';
  if (point.diffQty === null) return 'brak danych';
  return formatSignedQty(point.diffQty);
};

const formatExcelDiffHistoryCell = (point?: { dateKey: string; diffQty: number | null } | null) => {
  if (!point) return 'brak danych';
  if (point.diffQty === null) return 'brak danych';
  return formatExcelSignedQty(point.diffQty);
};

const formatErpSnapshotPair = (
  realQty: number | null | undefined,
  availableQty: number | null | undefined,
  formatter: (value: number | null | undefined) => string = formatQty
) => `Rzecz: ${formatter(realQty)} | Dysp: ${formatter(availableQty)}`;

const formatDiffPair = (
  realDiffQty: number | null | undefined,
  availableDiffQty: number | null | undefined,
  formatter: (value: number | null | undefined) => string = formatSignedQty
) => `Rzecz: ${formatter(realDiffQty)} | Dysp: ${formatter(availableDiffQty)}`;

const formatDiffHistoryPair = (
  realPoint?: { dateKey: string; diffQty: number | null } | null,
  availablePoint?: { dateKey: string; diffQty: number | null } | null,
  formatter: (point?: { dateKey: string; diffQty: number | null } | null) => string = formatDiffHistoryCell
) => `Rzecz: ${formatter(realPoint)} | Dysp: ${formatter(availablePoint)}`;

const normalizeImportCell = (value: unknown) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();

const normalizeCatalogNameKey = (value: unknown) =>
  normalizeOriginalInventoryName(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[łŁ]/g, 'l')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

type InventoryIndex2Candidate = {
  name: string;
  unit?: string;
  warehouseCode?: string | null;
  indexCode?: string | null;
  indexCode2?: string | null;
};

const buildInventoryIndex2Resolver = (
  items: readonly InventoryIndex2Candidate[],
  erpEntries: readonly InventoryIndex2Candidate[]
) => {
  const erpIndices = new Set(erpEntries.map(item => normalizeOriginalInventoryIndex(item.indexCode)).filter(Boolean));
  const byName = new Map<string, Array<InventoryIndex2Candidate & { indexCode2: string; inErp: boolean }>>();
  [...items, ...erpEntries].forEach((item) => {
    const key = normalizeCatalogNameKey(item.name);
    const indexCode2 = getOriginalInventorySpisIndex2(item.indexCode, item.indexCode2).trim();
    if (!key || !indexCode2) return;
    const candidates = byName.get(key) ?? [];
    candidates.push({ ...item, indexCode2, inErp: [item.indexCode, indexCode2].some(code => erpIndices.has(normalizeOriginalInventoryIndex(code))) });
    byName.set(key, candidates);
  });
  const unitKey = (unit: string) => isPieceGrindingUnit(unit) ? 'szt' : unit.trim().toLowerCase().replace(/\.$/, '');
  const resolved = new Map<string, string>();
  return (name: string, unit: string) => {
    const nameKey = normalizeCatalogNameKey(name);
    const cacheKey = `${nameKey}|${unitKey(unit)}`;
    if (!resolved.has(cacheKey)) {
      const candidates = (byName.get(nameKey) ?? []).filter(item => !item.unit || unitKey(item.unit) === unitKey(unit));
      const preferred = rankOriginalInventorySpisSuggestions(
        candidates.map(item => ({ ...item, name }))
      )[0];
      resolved.set(cacheKey, preferred?.indexCode2 ?? '');
    }
    return resolved.get(cacheKey) ?? '';
  };
};

const isMissingDetailGrindTarget = (task: Pick<OriginalInventoryGrindTask, 'unit' | 'materialName' | 'targetMaterialName'>) =>
  isPieceGrindingUnit(task.unit) && (
    !task.targetMaterialName?.trim() ||
    normalizeCatalogNameKey(task.targetMaterialName) === normalizeCatalogNameKey(task.materialName)
  );

const tokenizeCatalogSearch = (value: unknown) =>
  normalizeCatalogNameKey(value)
    .split(/[^a-z0-9]+/)
    .map((token) => token.trim())
    .filter(Boolean);

const normalizeCatalogCodeSearchKey = (value: unknown) =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');

const matchesCatalogSearch = (
  query: unknown,
  name: unknown,
  indexCode?: unknown,
  warehouseCode?: unknown
) => {
  const normalizedQuery = normalizeCatalogNameKey(query);
  if (!normalizedQuery) return true;

  const normalizedName = normalizeCatalogNameKey(name);
  const normalizedIndex = String(indexCode ?? '')
    .trim()
    .toLowerCase();
  const normalizedWarehouse = String(warehouseCode ?? '')
    .trim()
    .toLowerCase();

  if (
    normalizedName.includes(normalizedQuery) ||
    normalizedIndex.includes(normalizedQuery) ||
    normalizedWarehouse.includes(normalizedQuery)
  ) {
    return true;
  }

  const compactQuery = normalizeCatalogCodeSearchKey(query);
  const compactCodes = [indexCode, warehouseCode].map(normalizeCatalogCodeSearchKey);
  if (
    compactQuery.length >= 2 &&
    compactCodes.some((code) => code.includes(compactQuery))
  ) {
    return true;
  }

  const haystackTokens = [
    ...tokenizeCatalogSearch(name),
    ...normalizedIndex.split(/[^a-z0-9]+/).filter(Boolean),
    ...normalizedWarehouse.split(/[^a-z0-9]+/).filter(Boolean)
  ];
  const queryTokens = tokenizeCatalogSearch(query);
  if (queryTokens.length === 0) return false;

  return queryTokens.every((queryToken) => {
    if (haystackTokens.some((haystackToken) => haystackToken.includes(queryToken))) {
      return true;
    }
    const compactToken = normalizeCatalogCodeSearchKey(queryToken);
    return (
      compactToken.length >= 2 &&
      compactCodes.some((code) => code.includes(compactToken))
    );
  });
};

const formatGrindKg = (value: number) =>
  value.toLocaleString('pl-PL', { maximumFractionDigits: 5 });

const grindingMassUnavailableLabel = (match: GrindingMassMatch) => {
  if (match.status === 'ambiguous') return 'Niejednoznaczny indeks lub więcej niż jedna technologia bazowa.';
  if (match.status === 'no-mass') return 'Technologia nie zawiera masy tworzywa lub barwnika na sztukę.';
  return 'Brak jednoznacznie dopasowanej technologii bazowej.';
};

const parseSnapshotQty = (value: unknown) => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  const normalized = normalizeImportCell(value).replace(/\s+/g, '').replace(',', '.');
  if (!normalized) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
};

const isSnapshotHeaderRow = (name: string, availableQty: unknown, realQty: unknown) => {
  const normalizedName = name.toLowerCase();
  const availableQtyText = normalizeImportCell(availableQty).toLowerCase();
  const realQtyText = normalizeImportCell(realQty).toLowerCase();
  const nameHeaders = new Set(['nazwa', 'material', 'tworzywo', 'kartoteka', 'name']);
  const availableQtyHeaders = new Set([
    'stan do dyspozycji erp',
    'stan do dyspozycji',
    'dostepne',
    'dostępne',
    'available',
    'available qty',
    'stan dostepny',
    'stan dostępny',
    'ilosc',
    'ilość',
    'qty',
    'quantity',
    'stan'
  ]);
  const realQtyHeaders = new Set(['stan rzeczywisty erp', 'stan rzeczywisty']);
  return (
    nameHeaders.has(normalizedName) &&
    availableQtyHeaders.has(availableQtyText) &&
    (realQtyText === '' || realQtyHeaders.has(realQtyText))
  );
};

const parseSnapshotImportFile = async (
  file: File
): Promise<Array<{ name: string; realQty: number; availableQty: number; unit: string }>> => {
  if (isOriginalInventoryErpSnapshotPdfFile(file)) {
    return parseOriginalInventoryErpSnapshotPdfFile(file);
  }
  const XLSX = await import('xlsx');
  const bytes = await file.arrayBuffer();
  const workbook = XLSX.read(bytes, { type: 'array', raw: false });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) return [];
  const sheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    blankrows: false,
    defval: ''
  }) as unknown[][];
  const merged = new Map<
    string,
    { name: string; realQty: number; availableQty: number; unit: string }
  >();
  rows.forEach((row, index) => {
    const name = normalizeOriginalInventoryName(row?.[0]);
    const availableQty = parseSnapshotQty(row?.[1]);
    const thirdCell = row?.[2];
    const thirdCellText = normalizeImportCell(thirdCell);
    const parsedRealQty = parseSnapshotQty(thirdCell);
    const fourthCellText = normalizeImportCell(row?.[3]);
    const usesNewLayout = fourthCellText.length > 0;
    const realQty = usesNewLayout ? parsedRealQty : parsedRealQty ?? availableQty;
    const unitCell = usesNewLayout ? fourthCellText : thirdCellText;
    if (!name) return;
    if (index === 0 && isSnapshotHeaderRow(name, row?.[1], row?.[2])) return;
    if (realQty === null || availableQty === null) return;
    const key = normalizeCatalogNameKey(name);
    const existing = merged.get(key);
    if (existing) {
      existing.realQty += realQty;
      existing.availableQty += availableQty;
      if (!existing.unit && unitCell) {
        existing.unit = unitCell;
      }
      return;
    }
    merged.set(key, {
      name,
      realQty,
      availableQty,
      unit: unitCell || 'kg'
    });
  });
  return [...merged.values()];
};

const parseCatalogImportFile = async (
  file: File
): Promise<Array<{ name: string; unit: string; indexCode: string | null; warehouseCode: string | null }>> => {
  const XLSX = await import('xlsx');
  const bytes = await file.arrayBuffer();
  const workbook = XLSX.read(bytes, { type: 'array', raw: false });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) return [];
  const sheet = workbook.Sheets[firstSheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    blankrows: false,
    defval: ''
  }) as unknown[][];
  return parseOriginalInventoryCatalogRows(rows);
};

type OriginalInventoryNameSuggestion = {
  catalogId?: string;
  catalogIds?: string[];
  name: string;
  unit: string;
  warehouseCode: string | null;
  indexCode: string | null;
  indexCode2: string | null;
  isMag55: boolean;
  previousNames?: string[];
};

const SPIS_SEARCH_DEBOUNCE_MS = 160;
const SPIS_SEARCH_MIN_LENGTH = 2;
const SPIS_SEARCH_SERVER_LIMIT = 24;

const retryOriginalInventoryNameSearch = (failureCount: number, error: unknown) => {
  if (failureCount >= 1) return false;
  const code = error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error);
  const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
  return name !== 'AbortError' && ![
    'UNAUTHORIZED', 'SESSION_EXPIRED', 'FORBIDDEN', 'PASSWORD_CHANGE_REQUIRED', 'PAYLOAD_TOO_LARGE', 'SEARCH_CANCELLED'
  ].includes(code) && !code.startsWith('MIGRATION_REQUIRED');
};

const toOriginalInventoryNameSuggestion = (item: {
  id?: string;
  catalogIds?: string[];
  name: string;
  unit: string;
  warehouseCode?: string | null;
  indexCode?: string | null;
  indexCode2?: string | null;
  previousNames?: string[];
}): OriginalInventoryNameSuggestion => {
  const warehouseCode = item.warehouseCode ? String(item.warehouseCode).trim().toUpperCase() : null;
  const indexCode = item.indexCode ? String(item.indexCode).trim() : null;
  return {
    catalogId: item.id,
    catalogIds: item.catalogIds,
    name: item.name,
    unit: item.unit,
    previousNames: item.previousNames,
    warehouseCode,
    indexCode,
    indexCode2: getOriginalInventorySpisIndex2(indexCode, item.indexCode2) || null,
    isMag55: warehouseCode === 'M-55'
  };
};

const OriginalInventoryNameSearch = ({
  value,
  existingSuggestions,
  inventoriedNames,
  erpIndexKeys,
  inputRef,
  onCommit,
  onSelect
}: {
  value: string;
  existingSuggestions: OriginalInventoryNameSuggestion[];
  inventoriedNames: string[];
  erpIndexKeys: ReadonlySet<string>;
  inputRef: RefObject<HTMLInputElement | null>;
  onCommit: (value: string) => void;
  onSelect: (suggestion: OriginalInventoryNameSuggestion) => void;
}) => {
  const [query, setQuery] = useState(value);
  const [previousValue, setPreviousValue] = useState(value);
  if (previousValue !== value) {
    setPreviousValue(value);
    // A late catalog rename must not replace a different material being typed.
    if (query === previousValue) setQuery(value);
  }
  const queryRef = useRef(value);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const suggestionsListRef = useRef<HTMLDivElement | null>(null);
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const normalizedQuery = normalizeCatalogNameKey(query);
  const remoteSearchEnabled = normalizedQuery.replace(/\s/g, '').length >= SPIS_SEARCH_MIN_LENGTH;

  useEffect(() => {
    queryRef.current = query;
  }, [query]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => setDebouncedQuery(query), SPIS_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timeoutId);
  }, [query]);

  const normalizedDebouncedQuery = normalizeCatalogNameKey(debouncedQuery);
  const priorityNames = useMemo(() => [...new Set(inventoriedNames)].sort(), [inventoriedNames]);
  const { data: remoteCatalogSuggestions = [], isFetching, isPending, isSuccess, isError, refetch } = useQuery({
    queryKey: ['spis-oryginalow-catalog-search', normalizedQuery, 'index2-or-name', priorityNames],
    queryFn: ({ signal }) => searchOriginalInventoryCatalog(
      query,
      SPIS_SEARCH_SERVER_LIMIT,
      signal,
      true,
      priorityNames,
      true
    ),
    enabled: showSuggestions && remoteSearchEnabled && normalizedDebouncedQuery === normalizedQuery,
    staleTime: searchQuery => searchQuery.state.data?.length === 0 ? 0 : 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    networkMode: 'always',
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: retryOriginalInventoryNameSearch,
    retryDelay: 350
  });

  const suggestions = useMemo(() => {
    if (!normalizedQuery) return [];
    const remoteSuggestions = remoteCatalogSuggestions.map(toOriginalInventoryNameSuggestion);
    return searchOriginalInventorySpisSuggestions(
      [...existingSuggestions, ...remoteSuggestions].map((suggestion) => ({
        ...suggestion,
        inErp: [suggestion.indexCode, suggestion.indexCode2].some(code => erpIndexKeys.has(normalizeOriginalInventoryIndex(code)))
      })),
      query,
      inventoriedNames,
      8,
      true,
      true
    );
  }, [existingSuggestions, inventoriedNames, erpIndexKeys, normalizedQuery, query, remoteCatalogSuggestions]);

  const remoteResultsPending = remoteSearchEnabled && (isPending || isFetching);
  const remoteResultsFailed = remoteSearchEnabled && isError && !isFetching;
  const remoteResultsEmpty = remoteSearchEnabled && isSuccess && !isFetching && suggestions.length === 0;
  const suggestionsOpen = showSuggestions && (suggestions.length > 0 || remoteResultsPending || remoteResultsFailed || remoteResultsEmpty);
  useEffect(() => {
    const list = suggestionsListRef.current;
    const container = searchContainerRef.current;
    if (!suggestionsOpen || !list || !container) return;
    const release = bindSuggestionListTouchScroll(list);
    const releaseDismissal = bindSuggestionListDismissal(container, () => setShowSuggestions(false));
    return () => {
      release();
      releaseDismissal();
    };
  }, [suggestionsOpen]);
  const chooseSuggestion = (suggestion: OriginalInventoryNameSuggestion) => {
    queryRef.current = suggestion.name;
    setQuery(suggestion.name);
    setShowSuggestions(false);
    onSelect(suggestion);
  };

  return (
    <div ref={searchContainerRef} className="relative">
      <Input
        ref={inputRef}
        value={query}
        title={query}
        onChange={(event) => {
          queryRef.current = event.target.value;
          setQuery(event.target.value);
          setShowSuggestions(true);
        }}
        placeholder="Nazwa lub indeks 2, np. STAREX 8178"
        className={query ? 'min-h-[46px] pr-10' : 'min-h-[46px]'}
        onFocus={() => setShowSuggestions(true)}
        onClick={() => {
          setShowSuggestions(true);
          if (remoteSearchEnabled && isSuccess && remoteCatalogSuggestions.length === 0) {
            void refetch({ cancelRefetch: false });
          }
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          if (suggestions[0]) {
            chooseSuggestion(suggestions[0]);
            return;
          }
          onCommit(queryRef.current);
        }}
        onBlur={() => {
          onCommit(queryRef.current);
        }}
      />
      {query && (
        <button
          type="button"
          aria-label="Wyczysc nazwe"
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md border border-border bg-surface2 px-2 py-1 text-xs font-semibold text-dim transition hover:border-borderStrong hover:text-title"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            queryRef.current = '';
            setQuery('');
            setShowSuggestions(false);
            onCommit('');
          }}
        >
          X
        </button>
      )}

      {suggestionsOpen && (
        <div
          ref={suggestionsListRef}
          role="region"
          aria-label="Podpowiedzi materiałów"
          className="absolute z-20 mt-2 max-h-64 w-full touch-pan-y overflow-y-auto overscroll-contain rounded-xl border border-border bg-[var(--bg-0)] shadow-[0_12px_30px_rgba(0,0,0,0.35)]"
          style={{ maxHeight: '16rem', overflowY: 'auto', overscrollBehaviorY: 'contain', WebkitOverflowScrolling: 'touch', touchAction: 'pinch-zoom' }}
        >
          {suggestions.map((suggestion) => (
            <button
              key={`${suggestion.name}|${suggestion.warehouseCode ?? ''}|${suggestion.indexCode ?? suggestion.indexCode2 ?? ''}`}
              type="button"
              onMouseDown={(event) => {
                event.preventDefault();
                chooseSuggestion(suggestion);
              }}
              onClick={() => chooseSuggestion(suggestion)}
              className={cn(
                'flex w-full items-start justify-between gap-3 px-3 py-2 text-left text-sm text-body transition hover:bg-[rgba(255,255,255,0.06)]',
                suggestion.isMag55 && 'bg-[rgba(244,114,182,0.10)] hover:bg-[rgba(244,114,182,0.16)]'
              )}
            >
              <span className="min-w-0 flex-1">
                <span className="catalog-label block whitespace-normal break-words font-bold leading-5">{suggestion.name}</span>
                {suggestion.indexCode2 && (
                  <span
                    className={cn(
                      'break-all text-xs font-semibold',
                      suggestion.indexCode2.trim() === '873'
                        ? 'mt-1 inline-flex w-fit rounded-md border border-[rgba(239,68,68,0.5)] bg-[rgba(239,68,68,0.14)] px-1.5 py-0.5 font-black text-danger'
                        : 'block text-dim'
                    )}
                  >
                    Indeks 2: {suggestion.indexCode2}
                  </span>
                )}
              </span>
            </button>
          ))}
          {remoteResultsPending && (
            <p className="px-3 py-2 text-xs font-semibold text-dim" role="status">Wyszukiwanie...</p>
          )}
          {remoteResultsEmpty && (
            <p className="px-3 py-2 text-xs font-semibold text-dim" role="status">Brak pasujących kartotek.</p>
          )}
          {remoteResultsFailed && (
            <div className="flex items-center justify-between gap-3 px-3 py-2 text-xs font-semibold text-danger" role="alert">
              <span>Nie udało się pobrać podpowiedzi. Ponów wyszukiwanie.</span>
              <button
                type="button"
                title="Ponów wyszukiwanie"
                aria-label="Ponów wyszukiwanie"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border text-body hover:border-borderStrong"
                onMouseDown={event => event.preventDefault()}
                onClick={() => { void refetch(); }}
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default function SpisRzeczywisty() {
  const toast = useToastStore((state) => state.push);
  const { user } = useUiStore();
  const readOnly = canSeeTab(
    user,
    'PLANOWANIE_ZAPOTRZEBOWANIA',
    'planowanie-zapotrzebowania'
  )
    ? isReadOnly(user, 'PLANOWANIE_ZAPOTRZEBOWANIA')
    : isReadOnly(user, 'PRZEMIALY');
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<OriginalInventoryTab>(() => getInitialTabValue());
  const [alertView, setAlertView] = useState<'active' | 'ignored'>('active');
  const [alertThresholdDrafts, setAlertThresholdDrafts] = useState<AlertThresholdDrafts>(() => getInitialAlertThresholds());
  const [selectedWarehouseId, setSelectedWarehouseId] = useState('');
  const [selectedWarehouseName, setSelectedWarehouseName] = useState('');
  const [warehouseSelectionRestored, setWarehouseSelectionRestored] = useState(false);
  const [expandedMaterialKey, setExpandedMaterialKey] = useState<string | null>(null);
  const [quickQty, setQuickQty] = useState('');
  const [quickWarehouseId, setQuickWarehouseId] = useState('');
  const [editDrafts, setEditDrafts] = useState<
    Record<string, { qty: string; warehouseId: string }>
  >({});
  const [siloDrafts, setSiloDrafts] = useState<
    Record<string, { percent: string; hopperPresent: boolean }>
  >({});
  const [fixedDevicesExpanded, setFixedDevicesExpanded] = useState(false);
  const [editingFixedDeviceId, setEditingFixedDeviceId] = useState<string | null>(null);
  const [fixedDeviceQtyDrafts, setFixedDeviceQtyDrafts] = useState<Record<string, string>>({});
  const [optimisticFixedDeviceEntries, setOptimisticFixedDeviceEntries] = useState<
    Record<string, OptimisticFixedDeviceEntry>
  >({});
  const fixedDeviceSaveSequenceRef = useRef(0);
  const latestFixedDeviceSaveRequestRef = useRef(new Map<string, number>());
  const fixedDeviceSaveQueuesRef = useRef(new Map<string, Promise<void>>());
  const entryFormRef = useRef<HTMLFormElement | null>(null);
  const entryFormViewportTopRef = useRef<number | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const qtyInputRef = useRef<HTMLInputElement | null>(null);
  const [reportQuery, setReportQuery] = useState('');
  const [showReportSuggestions, setShowReportSuggestions] = useState(false);
  const [reportQuantityMode, setReportQuantityMode] = useState<'real' | 'available'>('real');
  const [showReportUncountedItems, setShowReportUncountedItems] = useState(false);
  const [showReportIndex2, setShowReportIndex2] = useState(false);
  const [isExportingInventory, setIsExportingInventory] = useState(false);
  const [isExportingReport, setIsExportingReport] = useState(false);
  const reportExportInFlightRef = useRef(false);
  const reportFullscreenRef = useRef<HTMLDivElement | null>(null);
  const [isReportFullscreen, setIsReportFullscreen] = useState(false);
  const [isReportFullscreenFallback, setIsReportFullscreenFallback] = useState(false);
  const [grindDialogMaterial, setGrindDialogMaterial] = useState<{
    name: string;
    unit: string;
    availableQty: number | null;
  } | null>(null);
  const [grindQty, setGrindQty] = useState('');
  const [grindTargetMaterial, setGrindTargetMaterial] = useState('');
  const [grindDocumentTargetDrafts, setGrindDocumentTargetDrafts] = useState<Record<string, string>>({});
  const [editingGrindDocumentKeys, setEditingGrindDocumentKeys] = useState<Record<string, boolean>>({});
  const [grindKind, setGrindKind] = useState<'materials' | 'details'>('materials');
  const [expandedGrindDocumentKeys, setExpandedGrindDocumentKeys] = useState<Record<string, boolean>>({});
  const [spisDate, setSpisDate] = useState(getLocalDateValue());
  const [catalogSearch, setCatalogSearch] = useState('');
  const deferredCatalogSearch = useDeferredValue(catalogSearch);
  const [catalogVisibleCount, setCatalogVisibleCount] = useState(CATALOG_TABLE_INITIAL_LIMIT);
  const [catalogImportFile, setCatalogImportFile] = useState<File | null>(null);
  const [catalogImportInputKey, setCatalogImportInputKey] = useState(0);
  const [catalogImportFileName, setCatalogImportFileName] = useState('');
  const [catalogImportItems, setCatalogImportItems] = useState<
    Array<{ name: string; unit: string; indexCode: string | null; warehouseCode: string | null }>
  >(
    []
  );
  const [catalogImportSummary, setCatalogImportSummary] = useState<{
    parsed: number;
    toImport: number;
    skipped: number;
  } | null>(null);
  const [catalogImportPreparing, setCatalogImportPreparing] = useState(false);
  const [erpSnapshotImportFile, setErpSnapshotImportFile] = useState<File | null>(null);
  const [erpSnapshotImportInputKey, setErpSnapshotImportInputKey] = useState(0);
  const [erpSnapshotImportFileName, setErpSnapshotImportFileName] = useState('');
  const [erpSnapshotImportSummary, setErpSnapshotImportSummary] = useState<{
    parsed: number | null;
    currentRows: number;
  } | null>(null);
  const [erpSnapshotImportPreparing, setErpSnapshotImportPreparing] = useState(false);
  const [lastErpCatalogSync, setLastErpCatalogSync] = useState<{ date: string; result: OriginalInventoryCatalogSyncResult } | null>(null);
  const [form, setForm] = useState({
    name: '',
    qty: '',
    unit: 'kg'
  });
  const [inventoryModeOverride, setInventoryModeOverride] = useState<'pieces' | 'pallets' | null>(null);
  const [selectedCatalogId, setSelectedCatalogId] = useState('');
  const [selectedCatalogAliases, setSelectedCatalogAliases] = useState<string[]>([]);
  const [selectedErpMaterial, setSelectedErpMaterial] = useState<Pick<OriginalInventoryNameSuggestion, 'name' | 'indexCode' | 'indexCode2'> | null>(null);
  const selectedCatalogRef = useRef({ id: '', name: '' });
  const [selectedPalletSetId, setSelectedPalletSetId] = useState('');
  const [editingPalletBatchId, setEditingPalletBatchId] = useState<string | null>(null);
  const palletRequestRef = useRef<{ key: string; batchId: string } | null>(null);
  const palletSavingRef = useRef(false);
  const { data: palletSets = [] } = useQuery({
    queryKey: ['original-inventory-pallet-sets'], queryFn: getOriginalInventoryPalletSets,
    enabled: activeTab === 'spis', staleTime: 15_000, refetchOnMount: 'always', retry: false
  });
  const selectedCatalogIds = new Set([selectedCatalogId, ...selectedCatalogAliases]);
  const matchingPalletSets = palletSets.filter((set) => set.active &&
    selectedCatalogIds.has(set.primaryCatalogId) && !palletSetError(set));
  const selectedPalletSet = matchingPalletSets.find((set) => set.id === selectedPalletSetId) ?? matchingPalletSets[0];
  const inventoryMode = inventoryModeOverride ?? (selectedPalletSet ? 'pallets' : 'pieces');
  const palletPreview = selectedPalletSet ? palletSetTotals(selectedPalletSet, Number(form.qty)) : [];

  const { data: warehouses = [] } = useQuery({
    queryKey: ['warehouses'],
    queryFn: getWarehouses
  });
  const visibleWarehouses = useMemo(
    () => warehouses.filter((warehouse) => isOriginalInventoryWarehouseVisible(warehouse.name)),
    [warehouses]
  );
  // Only dates near the retention cutoff need a different cache entry in reports.
  const cutoffMargin = new Date();
  cutoffMargin.setUTCMonth(cutoffMargin.getUTCMonth() - 2);
  cutoffMargin.setUTCDate(cutoffMargin.getUTCDate() + 2);
  const retainedOnly = activeTab === 'raporty' && spisDate <= cutoffMargin.toISOString().slice(0, 10);
  const { data: entries = [], isLoading, isError: isInventoryDayError } = useQuery({
    queryKey: getOriginalInventorySpisEntriesQueryKey(retainedOnly ? 'retained:' + spisDate : spisDate),
    queryFn: () => getOriginalInventory(spisDate, retainedOnly),
    enabled: Boolean(spisDate) && activeTab !== 'kartoteki'
  });
  const reportNeedsCatalog = activeTab === 'raporty' && (showReportIndex2 || Boolean(reportQuery.trim()) || Boolean(grindDialogMaterial));
  const needsFullCatalog = activeTab === 'kartoteki' || activeTab === 'do-zmielenia' || reportNeedsCatalog;
  const { data: erpCatalogState = { items: [], sourceUnavailable: false }, error: catalogError, isLoading: isReportErpCatalogLoading } = useQuery({
    queryKey: ['spis-oryginalow-catalog-erp'],
    queryFn: async () => {
      try {
        return {
          items: await getOriginalInventoryCatalogFromErp(),
          sourceUnavailable: false
        };
      } catch (error) {
        if (isErpOriginalsSourceError(error)) {
          return {
            items: [],
            sourceUnavailable: true
          };
        }
        throw error;
      }
    },
    enabled: needsFullCatalog || activeTab === 'stany-erp',
    retry: false
  });
  const { data: localCatalog = [], isLoading: isReportLocalCatalogLoading, isError: isLocalCatalogError } = useQuery({
    queryKey: ['spis-oryginalow-catalog-local'],
    queryFn: getOriginalInventoryCatalog,
    enabled: needsFullCatalog,
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false
  });
  const { data: catalogRestrictions } = useQuery({
    queryKey: ['spis-oryginalow-catalog-restrictions'],
    queryFn: getOriginalInventoryCatalogRestrictions,
    staleTime: 5 * 60 * 1000
  });
  const blockedCatalogNames = useMemo(() => new Set((catalogRestrictions?.blockedNames ?? []).map(normalizeCatalogNameKey)), [catalogRestrictions]);
  const blockedCatalogIds = useMemo(() => new Set(catalogRestrictions?.blockedCatalogIds ?? []), [catalogRestrictions]);
  const { data: siloConfigs = [], isLoading: isSiloConfigLoading, isError: isSiloConfigError } = useQuery({
    queryKey: ['original-inventory-silos-config'],
    queryFn: getOriginalInventorySilosConfig
  });
  const { data: fixedDevices = [] } = useQuery<FixedInventoryDevice[]>({
    queryKey: ['material-planning-fixed-devices'],
    queryFn: async () => {
      const response = await fetch('/api/planowanie-zapotrzebowania?source=fixed-devices', { cache: 'no-store' });
      if (!response.ok) throw new Error('FIXED_DEVICES_LOAD_FAILED');
      const payload = await response.json() as { items?: unknown };
      return normalizeFixedInventoryDevices(payload.items);
    },
    enabled: activeTab === 'spis' || activeTab === 'raporty',
    staleTime: 30_000,
    retry: false
  });
  const { data: siloEntries = [], isLoading: isSiloDayLoading, isError: isSiloDayError } = useQuery({
    queryKey: ['original-inventory-silo-entries', spisDate],
    queryFn: () => getOriginalInventorySiloEntries(spisDate),
    enabled: Boolean(spisDate)
  });
  const {
    data: grindTasks = [],
    isLoading: isGrindTasksLoading,
    isPending: isGrindTasksPending,
    isError: isGrindTasksError,
    refetch: refetchGrindTasks
  } = useQuery({
    queryKey: ['original-inventory-grind-tasks'],
    queryFn: getOriginalInventoryGrindTasks,
    enabled: activeTab === 'spis' || activeTab === 'do-zmielenia' || activeTab === 'raporty' || activeTab === 'stany-erp' || activeTab === 'alerty',
    staleTime: activeTab === 'spis' ? 60_000 : 0,
    gcTime: 30 * 60 * 1000
  });
  const { data: grindTargetSourceMaterials = [] } = useQuery({
    queryKey: ['catalog'],
    queryFn: getCatalog,
    enabled: activeTab === 'do-zmielenia' || (activeTab === 'raporty' && Boolean(grindDialogMaterial))
  });
  const {
    data: removedGrindTargetSuggestions = [], isPending: isGrindTargetSuggestionsPending,
    isError: isGrindTargetSuggestionsError, refetch: refetchGrindTargetSuggestions
  } = useQuery({
    queryKey: GRIND_TARGET_EXCLUSIONS_QUERY_KEY,
    queryFn: async ({ signal }) => {
      const response = await fetch('/api/original-inventory-grind-target-exclusions', { cache: 'no-store', signal });
      if (!response.ok) throw new Error('GRIND_TARGET_EXCLUSIONS_LOAD_FAILED');
      const payload = await response.json() as { items?: unknown };
      return normalizeRemovedGrindingTargetSuggestions(payload.items);
    },
    enabled: activeTab === 'do-zmielenia' || (activeTab === 'raporty' && Boolean(grindDialogMaterial)),
    staleTime: 0, refetchInterval: 30_000, retry: false
  });
  const {
    data: grindingTechnologies = [],
    isLoading: isGrindingTechnologyLoading,
    isError: isGrindingTechnologyError
  } = useQuery<GrindingTechnology[]>({
    queryKey: ['original-inventory-grinding-technologies'],
    queryFn: async () => {
      const response = await fetch('/api/original-inventory-grinding-technologies', { cache: 'no-store' });
      if (!response.ok) throw new Error('GRINDING_TECHNOLOGIES_LOAD_FAILED');
      const payload = await response.json() as { items?: GrindingTechnology[] };
      return Array.isArray(payload.items) ? payload.items : [];
    },
    enabled: activeTab === 'do-zmielenia' || activeTab === 'raporty',
    staleTime: 30_000,
    retry: false
  });
  const erpCatalogItems = useMemo(
    () => (Array.isArray(erpCatalogState?.items) ? erpCatalogState.items : []),
    [erpCatalogState]
  );
  const {
    data: erpSnapshotState = { items: [] as OriginalInventoryErpSnapshotEntry[], migrationRequired: false },
    isLoading: isErpSnapshotLoading,
    isPending: isErpSnapshotPending,
    isError: isErpSnapshotError,
    refetch: refetchErpSnapshot
  } = useQuery({
    queryKey: ['spis-oryginalow-erp-snapshot', spisDate],
    queryFn: async () => {
      try {
        return {
          items: await getOriginalInventoryErpSnapshot(spisDate),
          migrationRequired: false
        };
      } catch (error) {
        if (isErpSnapshotMigrationError(error)) {
          return {
            items: [] as OriginalInventoryErpSnapshotEntry[],
            migrationRequired: true
          };
        }
        throw error;
      }
    },
    enabled: Boolean(spisDate) && (activeTab === 'spis' || activeTab === 'stany-erp' || activeTab === 'raporty' || activeTab === 'alerty'),
    // Search text is deliberately not part of this query: reuse the day's stock.
    staleTime: activeTab === 'spis' ? 5 * 60 * 1000 : 0,
    gcTime: 30 * 60 * 1000,
    retry: false
  });
  const {
    data: alertExclusions = [],
    isLoading: isAlertExclusionsLoading,
    isError: isAlertExclusionsError
  } = useQuery<OriginalInventoryAlertExclusion[]>({
    queryKey: ALERT_EXCLUSIONS_QUERY_KEY,
    queryFn: async () => {
      const response = await fetch('/api/original-inventory-alert-exclusions', { cache: 'no-store' });
      if (!response.ok) throw new Error('ALERT_EXCLUSIONS_LOAD_FAILED');
      const payload = await response.json() as { items?: unknown };
      return normalizeOriginalInventoryAlertExclusions(payload.items);
    },
    enabled: activeTab === 'alerty',
    retry: false
  });
  const alertExclusionMutation = useMutation({
    mutationFn: async (change: { action: 'ignore'; row: InventoryAlertRow } | { action: 'restore'; key: string }) => {
      const response = await fetch('/api/original-inventory-alert-exclusions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(change.action === 'ignore'
          ? { action: 'ignore', key: change.row.key, name: change.row.name, unit: change.row.unit }
          : { action: 'restore', key: change.key })
      });
      if (!response.ok) throw new Error('ALERT_EXCLUSIONS_SAVE_FAILED');
      const payload = await response.json() as { items?: unknown };
      return normalizeOriginalInventoryAlertExclusions(payload.items);
    },
    onMutate: async (change) => {
      await queryClient.cancelQueries({ queryKey: ALERT_EXCLUSIONS_QUERY_KEY });
      const previous = queryClient.getQueryData<OriginalInventoryAlertExclusion[]>(ALERT_EXCLUSIONS_QUERY_KEY) ?? [];
      const next = change.action === 'ignore'
        ? normalizeOriginalInventoryAlertExclusions([...previous, {
          key: change.row.key,
          name: change.row.name,
          unit: change.row.unit,
          createdAt: new Date().toISOString(),
          createdBy: user?.username ?? user?.name ?? ''
        }])
        : previous.filter((item) => item.key !== change.key);
      queryClient.setQueryData(ALERT_EXCLUSIONS_QUERY_KEY, next);
      return { previous };
    },
    onSuccess: (items, change) => {
      queryClient.setQueryData(ALERT_EXCLUSIONS_QUERY_KEY, items);
      toast({ title: change.action === 'ignore' ? 'Przeniesiono do ignorowanych alertów' : 'Przywrócono do alertów', tone: 'success' });
    },
    onError: (_error, _change, context) => {
      if (context) queryClient.setQueryData(ALERT_EXCLUSIONS_QUERY_KEY, context.previous);
      toast({ title: 'Nie udało się zapisać decyzji. Spróbuj ponownie.', tone: 'error' });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ALERT_EXCLUSIONS_QUERY_KEY });
    }
  });
  const catalog = useMemo(() => {
    const merged = new Map<string, (typeof localCatalog)[number]>();
    const localCatalogItems = Array.isArray(localCatalog) ? localCatalog : [];
    erpCatalogItems.forEach((item) => {
      merged.set(normalizeOriginalInventoryCatalogIdentityKey(item.name, item.indexCode), item);
    });
    localCatalogItems.forEach((item) => {
      const key = normalizeOriginalInventoryCatalogIdentityKey(item.name, item.indexCode);
      if (!merged.has(key)) {
        merged.set(key, item);
      }
    });
    return [...merged.values()].sort((a, b) => collator.compare(a.name, b.name));
  }, [erpCatalogItems, localCatalog]);
  const catalogErrorCode =
    catalogError instanceof Error && !isErpOriginalsSourceError(catalogError)
      ? catalogError.message
      : '';
  const erpSourceUnavailable = erpCatalogState.sourceUnavailable;
  const erpSnapshotEntries = useMemo(
    () => (Array.isArray(erpSnapshotState?.items) ? erpSnapshotState.items : []),
    [erpSnapshotState]
  );
  const effectiveErpSnapshotEntries = useMemo(
    () => applyPieceGrindingReservations(erpSnapshotEntries, grindTasks, spisDate, normalizeCatalogNameKey),
    [erpSnapshotEntries, grindTasks, spisDate]
  );
  const erpSnapshotMigrationRequired = Boolean(erpSnapshotState?.migrationRequired);
  const erpSnapshotMap = useMemo(() => {
    const map = new Map<
      string,
      { name: string; unit: string; realQty: number; availableQty: number }
    >();
    effectiveErpSnapshotEntries.forEach((item) => {
      const key = normalizeCatalogNameKey(item.name);
      const current = map.get(key);
      if (current) {
        current.realQty += item.realQty;
        current.availableQty += item.availableQty;
        if (!current.unit && item.unit) {
          current.unit = item.unit;
        }
      } else {
        map.set(key, {
          name: item.name,
          unit: item.unit,
          realQty: item.realQty,
          availableQty: item.availableQty
        });
      }
    });
    return map;
  }, [effectiveErpSnapshotEntries]);
  const activeSiloConfigs = useMemo(() => {
    const list = siloConfigs.filter((item) => item.isActive);
    list.sort((a, b) => {
      const order = a.orderNo - b.orderNo;
      if (order !== 0) return order;
      const name = collator.compare(a.name, b.name);
      if (name !== 0) return name;
      return collator.compare(a.chamber, b.chamber);
    });
    return list;
  }, [siloConfigs]);
  const siloEntryMap = useMemo(
    () => new Map(siloEntries.map((entry) => [entry.configId, entry])),
    [siloEntries]
  );
  const siloConfigIdByGeneratedEntryId = useMemo(
    () =>
      new Map(
        siloEntries
          .filter((entry) => entry.generatedEntryId)
          .map((entry) => [entry.generatedEntryId as string, entry.configId])
      ),
    [siloEntries]
  );
  const siloMaterialNameByConfigId = useMemo(
    () =>
      new Map(
        siloConfigs
          .map((config) => [config.id, config.materialName.trim()] as const)
          .filter(([, materialName]) => Boolean(materialName))
      ),
    [siloConfigs]
  );
  const entriesWithCurrentSiloMaterial = useMemo(
    () =>
      entries.map((entry) => {
        const configId =
          getSiloConfigIdFromSourceId(entry.sourceId) ??
          siloConfigIdByGeneratedEntryId.get(entry.id);
        const materialName = configId ? siloMaterialNameByConfigId.get(configId) : null;
        return materialName && materialName !== entry.name ? { ...entry, name: materialName } : entry;
      }),
    [entries, siloConfigIdByGeneratedEntryId, siloMaterialNameByConfigId]
  );
  const effectiveSelectedWarehouseId = useMemo(() => {
    if (selectedWarehouseId === SILOS_SELECT_VALUE) {
      return SILOS_SELECT_VALUE;
    }
    if (selectedWarehouseId && visibleWarehouses.some((warehouse) => warehouse.id === selectedWarehouseId)) {
      return selectedWarehouseId;
    }
    if (selectedWarehouseName) {
      const restoredByName = visibleWarehouses.find(
        (warehouse) =>
          normalizeWarehouseOptionName(warehouse.name) ===
          normalizeWarehouseOptionName(selectedWarehouseName)
      );
      if (restoredByName) return restoredByName.id;
    }
    return '';
  }, [selectedWarehouseId, selectedWarehouseName, visibleWarehouses]);
  const isSilosSelected = effectiveSelectedWarehouseId === SILOS_SELECT_VALUE;

  useEffect(() => {
    setFixedDevicesExpanded(false);
    setEditingFixedDeviceId(null);
  }, [effectiveSelectedWarehouseId]);

  useEffect(() => {
    setSelectedWarehouseId(getInitialWarehouseValue());
    setSelectedWarehouseName(getInitialWarehouseName());
    setWarehouseSelectionRestored(true);
  }, []);

  useEffect(() => {
    if (!warehouseSelectionRestored) return;
    const warehouseName =
      effectiveSelectedWarehouseId === SILOS_SELECT_VALUE
        ? 'Silosy'
        : visibleWarehouses.find(
            (warehouse) => warehouse.id === effectiveSelectedWarehouseId
          )?.name ?? '';
    persistWarehouseValue(effectiveSelectedWarehouseId, warehouseName);
  }, [effectiveSelectedWarehouseId, visibleWarehouses, warehouseSelectionRestored]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(TAB_STORAGE_KEY, activeTab);
  }, [activeTab]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(ALERT_THRESHOLDS_STORAGE_KEY, JSON.stringify(alertThresholdDrafts));
  }, [alertThresholdDrafts]);

  useEffect(() => {
    setCatalogVisibleCount(CATALOG_TABLE_INITIAL_LIMIT);
  }, [deferredCatalogSearch, activeTab]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsReportFullscreen(document.fullscreenElement === reportFullscreenRef.current);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  useEffect(() => {
    if (!isReportFullscreenFallback) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsReportFullscreenFallback(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isReportFullscreenFallback]);

  const addPalletMutation = useMutation({
    mutationFn: addOriginalInventoryPalletSet,
    onSuccess: () => {
      duringWriteRefresh(() => queryClient.invalidateQueries({ queryKey: ['spis-oryginalow'] }));
      setForm((prev) => ({ ...prev, name: '', qty: '' }));
      selectedCatalogRef.current = { id: '', name: '' };
      setSelectedCatalogAliases([]);
      setSelectedCatalogId(''); setSelectedPalletSetId(''); setInventoryModeOverride(null);
      palletRequestRef.current = null;
      toast({ title: 'Dodano wszystkie składniki zestawu do spisu', tone: 'success' });
      nameInputRef.current?.focus({ preventScroll: true });
    },
    onError: (err: Error) => {
      if (err.message === 'PALLET_SET_CHANGED' || err.message === 'PALLET_SET_NOT_FOUND') queryClient.invalidateQueries({ queryKey: ['original-inventory-pallet-sets'] });
      toast({ title: palletInventoryError(err.message), tone: 'error' });
    },
    onSettled: () => { palletSavingRef.current = false; }
  });
  const addMutation = useMutation({
    mutationFn: addOriginalInventory,
    onSuccess: () => {
      duringWriteRefresh(() => queryClient.invalidateQueries({ queryKey: ['spis-oryginalow'] }));
      setForm((prev) => ({ ...prev, name: '', qty: '' }));
      selectedCatalogRef.current = { id: '', name: '' };
      setSelectedCatalogAliases([]);
      setSelectedCatalogId(''); setSelectedPalletSetId(''); setInventoryModeOverride(null);
      toast({ title: 'Dodano wpis do spisu', tone: 'success' });
    },
    onError: (err: Error) => {
      entryFormViewportTopRef.current = null;
      const messageMap: Record<string, string> = {
        WAREHOUSE_REQUIRED: 'Wybierz hale do spisu.',
        NAME_REQUIRED: 'Podaj pełną nazwę tworzywa lub półproduktu.',
        CATALOG_BLOCKED: 'Ta kartoteka jest zablokowana. Wybierz aktualny indeks.',
        CATALOG_AMBIGUOUS: 'Indeks pasuje do kilku kartotek. Wybierz pozycje z aktualnej listy.',
        QTY_REQUIRED: 'Wpisz poprawną ilość.'
      };
      toast({ title: messageMap[err.message] ?? 'Nie dodano wpisu.', tone: 'error' });
    }
  });
  const updateMutation = useMutation({
    mutationFn: updateOriginalInventory,
    onSuccess: () => {
      duringWriteRefresh(() => queryClient.invalidateQueries({ queryKey: ['spis-oryginalow'] }));
      toast({ title: 'Zapisano zmiany', tone: 'success' });
    },
    onError: (err: Error) => {
      const messageMap: Record<string, string> = {
        INVENTORY_NOT_OWNER: INVENTORY_OWNER_MESSAGE,
        ENTRY_MISSING: 'Nie znaleziono wpisu.',
        WAREHOUSE_REQUIRED: 'Wybierz hale.',
        QTY_REQUIRED: 'Wpisz poprawna ilosc.'
      };
      toast({ title: messageMap[err.message] ?? 'Nie zapisano zmian.', tone: 'error' });
    }
  });
  const removeEntryMutation = useMutation({
    mutationFn: removeOriginalInventory,
    onSuccess: () => {
      duringWriteRefresh(() => queryClient.invalidateQueries({ queryKey: ['spis-oryginalow'] }));
      toast({ title: 'Usunieto wpis', tone: 'success' });
    },
    onError: (err: Error) => {
      const messageMap: Record<string, string> = {
        INVENTORY_NOT_OWNER: INVENTORY_OWNER_MESSAGE,
        ENTRY_MISSING: 'Nie znaleziono wpisu.'
      };
      toast({ title: messageMap[err.message] ?? 'Nie usunieto wpisu.', tone: 'error' });
    }
  });
  const importCatalogMutation = useMutation({
    mutationFn: importOriginalInventoryCatalogFile
  });
  const importErpSnapshotMutation = useMutation({
    mutationFn: ({ file, snapshotDate }: { file: File; snapshotDate: string }) =>
      importOriginalInventoryErpSnapshotFile(file, snapshotDate)
  });
  const removeErpSnapshotMutation = useMutation({
    mutationFn: removeOriginalInventoryErpSnapshot,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['spis-oryginalow-erp-snapshot', spisDate] });
      toast({ title: 'Usunieto stany ERP dla wybranego dnia', tone: 'success' });
    },
    onError: (err: Error) => {
      const messageMap: Record<string, string> = {
        DATE_REQUIRED: 'Wybierz poprawny dzien.',
        MIGRATION_REQUIRED_ORIGINAL_INVENTORY_ERP_SNAPSHOTS:
          'Brakuje migracji bazy dla stanow ERP. Uruchom migracje SQL.',
        MIGRATION_REQUIRED_PAINT_TAPE_INVENTORY_ARCHIVE:
          'Najpierw wymagana jest aktualizacja bazy archiwum spisow farb i tasm.'
      };
      toast({
        title: messageMap[err.message] ?? 'Nie usunieto stanow ERP.',
        tone: 'error'
      });
    }
  });
  const saveSiloMutation = useMutation({
    mutationFn: saveOriginalInventorySiloEntry,
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['original-inventory-silo-entries', variables.dateKey] });
      duringWriteRefresh(() => queryClient.invalidateQueries({ queryKey: ['spis-oryginalow'] }));
      toast({ title: 'Zapisano spis silosa', tone: 'success' });
    },
    onError: (err: Error) => {
      const messageMap: Record<string, string> = {
        INVENTORY_NOT_OWNER: INVENTORY_OWNER_MESSAGE,
        PERCENT_REQUIRED: 'Wpisz procent od 0 do 100.',
        NOT_FOUND: 'Nie znaleziono konfiguracji silosa.',
        DATE_REQUIRED: 'Wybierz dzien spisu.'
      };
      toast({ title: messageMap[err.message] ?? 'Nie zapisano silosa.', tone: 'error' });
    }
  });
  const addGrindTaskMutation = useMutation({
    mutationFn: addOriginalInventoryGrindTask,
    onSuccess: (tasks, variables) => {
      queryClient.invalidateQueries({ queryKey: ['original-inventory-grind-tasks'] });
      setGrindKind(isPieceGrindingUnit(variables.unit) ? 'details' : 'materials');
      setGrindDialogMaterial(null);
      setGrindQty('');
      setGrindTargetMaterial('');
      toast({ title: 'Dodano do zmielenia', description: tasks.length > 1
        ? `Podział ilości: ${tasks.length} części, maksymalnie ${GRIND_DOCUMENT_KG_LIMIT} kg na dokument.` : undefined, tone: 'success' });
    },
    onError: (err: Error) => {
      const messageMap: Record<string, string> = {
        MATERIAL_REQUIRED: 'Nie wybrano materialu.',
        QTY_REQUIRED: 'Wpisz poprawną ilość.',
        QTY_INTEGER_REQUIRED: 'Dla detali wpisz pełną liczbę sztuk.',
        TOO_MANY_GRIND_DOCUMENTS: `Jednorazowo można dodać maksymalnie ${GRIND_DOCUMENT_BATCH_LIMIT} dokumentów.`,
        MIGRATION_REQUIRED_ORIGINAL_INVENTORY_GRIND_TASKS:
          'Brakuje migracji bazy dla listy do zmielenia.'
      };
      toast({ title: messageMap[err.message] ?? 'Nie dodano do zmielenia.', tone: 'error' });
    }
  });
  const removeGrindTaskMutation = useMutation({
    mutationFn: removeOriginalInventoryGrindTasks,
    onSuccess: () => {
      toast({ title: 'Usunięto detale z koszyka i zwolniono rezerwację', tone: 'success' });
    },
    onError: () => {
      toast({ title: 'Nie udało się usunąć pozycji. Odśwież listę i spróbuj ponownie.', tone: 'error' });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['original-inventory-grind-tasks'] });
    }
  });
  const updateGrindTargetMutation = useMutation({
    mutationFn: updateOriginalInventoryGrindTaskTargets,
    onSuccess: (items, variables) => {
      const updated = new Map(items.map((task) => [task.id, task]));
      queryClient.setQueryData<OriginalInventoryGrindTask[]>(['original-inventory-grind-tasks'], (current) =>
        current?.map((task) => updated.get(task.id) ?? task) ?? items
      );
      queryClient.invalidateQueries({ queryKey: ['original-inventory-grind-tasks'] });
      setGrindDocumentTargetDrafts({});
      setEditingGrindDocumentKeys({});
      toast({ title: `Zapisano docelowy przemiał: ${variables.targetMaterialName}`, tone: 'success' });
    },
    onError: () => {
      queryClient.invalidateQueries({ queryKey: ['original-inventory-grind-tasks'] });
      toast({ title: 'Nie udało się zapisać docelowego przemiału.', tone: 'error' });
    }
  });
  const completeGrindDocumentMutation = useMutation({
    mutationFn: completeOriginalInventoryGrindTasks,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['original-inventory-grind-tasks'] });
      toast({ title: 'Oznaczono dokument jako zmielony', tone: 'success' });
    },
    onError: (err: Error) => {
      const messageMap: Record<string, string> = {
        NOT_FOUND: 'Nie znaleziono dokumentu.',
        MIGRATION_REQUIRED_ORIGINAL_INVENTORY_GRIND_TASKS:
          'Brakuje migracji bazy dla listy do zmielenia.'
      };
      toast({ title: messageMap[err.message] ?? 'Nie zapisano dokumentu.', tone: 'error' });
    }
  });
  const reopenGrindDocumentMutation = useMutation({
    mutationFn: reopenOriginalInventoryGrindTasks,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['original-inventory-grind-tasks'] });
      toast({ title: 'Cofnieto dokument do edycji', tone: 'success' });
    },
    onError: (err: Error) => {
      const messageMap: Record<string, string> = {
        NOT_FOUND: 'Nie znaleziono dokumentu.',
        MIGRATION_REQUIRED_ORIGINAL_INVENTORY_GRIND_TASKS:
          'Brakuje migracji bazy dla listy do zmielenia.'
      };
      toast({ title: messageMap[err.message] ?? 'Nie cofnieto dokumentu.', tone: 'error' });
    }
  });
  const resetCatalogImportState = () => {
    setCatalogImportFile(null);
    setCatalogImportFileName('');
    setCatalogImportItems([]);
    setCatalogImportSummary(null);
    setCatalogImportInputKey((prev) => prev + 1);
  };
  const handleCatalogFileChange = async (file: File | null) => {
    resetCatalogImportState();
    if (!file) return;
    if (readOnly) {
      toast({ title: 'Brak uprawnien do importu kartotek.', tone: 'error' });
      return;
    }
    setCatalogImportFileName(file.name);
    setCatalogImportFile(file);
    setCatalogImportPreparing(true);
    try {
      const items = await parseCatalogImportFile(file);
      if (items.length === 0) {
        toast({ title: 'Plik nie zawiera kartotek do importu.', tone: 'error' });
        return;
      }
      setCatalogImportItems(items);
      setCatalogImportSummary({
        parsed: items.length,
        toImport: items.length,
        skipped: 0
      });
    } catch {
      resetCatalogImportState();
      toast({ title: 'Nie odczytano pliku. Sprawdz format CSV/XLS/XLSX.', tone: 'error' });
    } finally {
      setCatalogImportPreparing(false);
    }
  };
  const handleCatalogImport = async () => {
    if (readOnly) {
      toast({ title: 'Brak uprawnien do importu kartotek.', tone: 'error' });
      return;
    }
    const file = catalogImportFile;
    if (!file || catalogImportItems.length === 0) {
      toast({ title: 'Najpierw wybierz poprawny plik z kartotekami.', tone: 'error' });
      return;
    }
    try {
      const result = await importCatalogMutation.mutateAsync(file);
      queryClient.invalidateQueries({ queryKey: ['spis-oryginalow-catalog-local'] });
      queryClient.invalidateQueries({ queryKey: ['spis-oryginalow-catalog-restrictions'] });
      queryClient.invalidateQueries({ queryKey: ['spis-oryginalow-catalog-material'] });
      queryClient.invalidateQueries({ queryKey: ['spis-oryginalow-catalog-search'] });
      queryClient.invalidateQueries({ queryKey: ['spis-oryginalow'] });
      queryClient.invalidateQueries({ queryKey: ['spis-oryginalow-erp-snapshot'] });
      queryClient.invalidateQueries({ queryKey: ['original-inventory-grind-tasks'] });
      queryClient.invalidateQueries({ queryKey: ['original-inventory-pallet-sets'] });
      queryClient.invalidateQueries({ queryKey: ['original-inventory-silos-config'] });
      resetCatalogImportState();
      toast({
        title: result.catalogSync?.failed ? 'Import kartotek wymaga uwagi' : 'Wgrano kartoteki',
        description: `Dodano: ${result.inserted}, zaktualizowano kartoteki: ${result.updated ?? 0}, pominieto: ${result.skipped}.${result.linked !== undefined ? ` Powiazane grupy: ${result.linked}. Zablokowane: ${result.blocked ?? 0}.` : ''} ${result.catalogSync?.warnings.map((warning) => warning.reason).slice(0, 2).join(' ') ?? ''}`,
        tone: result.catalogSync?.failed ? 'error' : 'success'
      });
    } catch (err) {
      const messageMap: Record<string, string> = {
        EMPTY: 'Plik nie zawiera poprawnych nazw kartotek.',
        AMBIGUOUS_INDEX_COLUMNS: 'Plik ma kilka kolumn oznaczonych jako ten sam indeks. Nie zmieniono danych.',
        CATALOG_REGISTER_UNIT_REQUIRED: 'W tabeli kartotek brakuje kolumny J.M. Nie wgrano pliku.',
        CATALOG_REGISTER_INVALID: 'Tabela kartotek ma niekompletne dane.',
        CONFLICTING_INDEX_COLUMNS: 'Ta sama kartoteka ma sprzeczne indeksy lub jednostki w pliku. Nie zmieniono powiazan.',
        REVISION_CONFLICT: 'Kartoteki zmienily sie w trakcie importu. Ponow import.',
        MIGRATION_REQUIRED_INVENTORY_INDICES: 'Zapis obu indeksów wymaga uruchomienia 11_indeksy_kartotek.sql. Nie zmieniono danych.',
        [ORIGINAL_INVENTORY_INDEX_TIMESTAMP_ERROR]: ORIGINAL_INVENTORY_INDEX_TIMESTAMP_MESSAGE,
        FORBIDDEN: 'Brak uprawnien do importu kartotek.'
      };
      const errorCode = err instanceof Error ? err.message : '';
      toast({
        title: messageMap[errorCode] ?? 'Nie wgrano kartotek.',
        description:
          !messageMap[errorCode] && errorCode
            ? `Kod błędu: ${errorCode}`
            : errorCode === ERP_ORIGINALS_PROXY_NOT_CONFIGURED
            ? 'Import lokalny nie powinien zalezec od ERP. Jesli to widzisz, trzeba sprawdzic route API.'
            : undefined,
        tone: 'error'
      });
    }
  };
  const resetErpSnapshotImportState = () => {
    setErpSnapshotImportFile(null);
    setErpSnapshotImportFileName('');
    setErpSnapshotImportSummary(null);
    setErpSnapshotImportInputKey((prev) => prev + 1);
  };
  const handleErpSnapshotFileChange = async (file: File | null) => {
    resetErpSnapshotImportState();
    setLastErpCatalogSync(null);
    if (!file) return;
    if (readOnly) {
      toast({ title: 'Brak uprawnien do importu stanow ERP.', tone: 'error' });
      return;
    }
    setErpSnapshotImportPreparing(true);
    setErpSnapshotImportFile(file);
    setErpSnapshotImportFileName(file.name);
    try {
      if (isOriginalInventoryErpSnapshotPdfFile(file)) {
        setErpSnapshotImportSummary({
          parsed: null,
          currentRows: erpSnapshotEntries.length
        });
        return;
      }
      const items = await parseSnapshotImportFile(file);
      if (items.length === 0) {
        toast({ title: 'Plik nie zawiera poprawnych stanow ERP.', tone: 'error' });
        resetErpSnapshotImportState();
        return;
      }
      setErpSnapshotImportSummary({
        parsed: items.length,
        currentRows: erpSnapshotEntries.length
      });
    } catch {
      resetErpSnapshotImportState();
      toast({
        title: 'Nie odczytano pliku stanow ERP. Sprawdz format XLS/XLSX/CSV/PDF.',
        tone: 'error'
      });
    } finally {
      setErpSnapshotImportPreparing(false);
    }
  };
  const handleErpSnapshotImport = async () => {
    if (readOnly) {
      toast({ title: 'Brak uprawnien do importu stanow ERP.', tone: 'error' });
      return;
    }
    if (!spisDate) {
      toast({ title: 'Wybierz dzien snapshotu ERP.', tone: 'error' });
      return;
    }
    if (!erpSnapshotImportFile) {
      toast({ title: 'Najpierw wybierz plik stanow ERP.', tone: 'error' });
      return;
    }
    try {
      const result = await importErpSnapshotMutation.mutateAsync({
        file: erpSnapshotImportFile,
        snapshotDate: spisDate
      });
      queryClient.invalidateQueries({ queryKey: ['spis-oryginalow-erp-snapshot', spisDate] });
      queryClient.invalidateQueries({ queryKey: ['spis-oryginalow-catalog-local'] });
      queryClient.invalidateQueries({ queryKey: ['spis-oryginalow-catalog-search'] });
      queryClient.invalidateQueries({ queryKey: ['spis-oryginalow-catalog-material'] });
      queryClient.invalidateQueries({ queryKey: ['spis-oryginalow'] });
      queryClient.invalidateQueries({ queryKey: ['original-inventory-grind-tasks'] });
      queryClient.invalidateQueries({ queryKey: ['original-inventory-pallet-sets'] });
      queryClient.invalidateQueries({ queryKey: ['original-inventory-silos-config'] });
      resetErpSnapshotImportState();
      setLastErpCatalogSync(result.catalogSync ? { date: result.snapshotDate, result: result.catalogSync } : null);
      toast({
        title: 'Wgrano stany ERP',
        description: `Pozycji: ${result.inserted}. Nowe kartoteki: ${result.catalogSync?.added ?? 0}.${result.catalogSync?.warningCount ? ' Uwagi do kartotek są pod importem.' : ''}`,
        tone: 'success'
      });
    } catch (err) {
      const messageMap: Record<string, string> = {
        DATE_REQUIRED: 'Wybierz poprawny dzien snapshotu.',
        FILE_REQUIRED: 'Wybierz plik do importu.',
        EMPTY: 'Plik nie zawiera poprawnych stanow ERP.',
        AMBIGUOUS_INDEX_COLUMNS: 'Plik ma kilka kolumn oznaczonych jako ten sam indeks. Nie zmieniono danych.',
        CONFLICTING_INDEX_COLUMNS: 'Ten sam indeks 1 ma różne indeksy 2 w pliku. Nie zmieniono stanów ERP.',
        MIGRATION_REQUIRED_INVENTORY_INDICES: 'Zapis obu indeksów wymaga uruchomienia 11_indeksy_kartotek.sql. Nie zmieniono danych.',
        [ORIGINAL_INVENTORY_INDEX_TIMESTAMP_ERROR]: ORIGINAL_INVENTORY_INDEX_TIMESTAMP_MESSAGE,
        FORBIDDEN: 'Brak uprawnien do importu stanow ERP.',
        ERP_SNAPSHOT_ARCHIVE_REQUIRED:
          'Otworz historie spisu farb i tasm dla tego dnia, aby zabezpieczyc porownanie przed ponownym importem.',
        MIGRATION_REQUIRED_ORIGINAL_INVENTORY_ERP_SNAPSHOTS:
          'Brakuje migracji bazy dla stanow ERP. Uruchom migracje SQL.'
      };
      const errorCode = err instanceof Error ? err.message : '';
      toast({
        title: messageMap[errorCode] ?? 'Nie wgrano stanow ERP.',
        description: !messageMap[errorCode] && errorCode ? `Kod błędu: ${errorCode}` : undefined,
        tone: 'error'
      });
    }
  };
  const handleAdd = () => {
    const name = form.name.trim();
    const qtyValue = parseQtyInput(form.qty);
    if (!effectiveSelectedWarehouseId) {
      toast({ title: 'Wybierz hale do spisu.', tone: 'error' });
      return;
    }
    if (isSilosSelected) {
      toast({ title: 'Dla silosow zapisz komore w sekcji silosow.', tone: 'error' });
      return;
    }
    if (!name) {
      toast({ title: 'Podaj pełną nazwę tworzywa lub półproduktu.', tone: 'error' });
      return;
    }
    if (qtyValue === null || qtyValue <= 0) {
      toast({ title: 'Wpisz poprawną ilość.', tone: 'error' });
      return;
    }
    if (inventoryMode === 'pallets') {
      if (readOnly || palletSavingRef.current) return;
      if (!selectedPalletSet || !isPalletCount(qtyValue)) {
        toast({ title: palletInventoryError(!selectedPalletSet ? 'PALLET_SET_NOT_FOUND' : 'PALLET_COUNT_REQUIRED'), tone: 'error' });
        return;
      }
      const request = { setId: selectedPalletSet.id, fingerprint: palletSetFingerprint(selectedPalletSet), count: qtyValue, dateKey: spisDate, warehouseId: effectiveSelectedWarehouseId };
      const key = JSON.stringify(request);
      if (palletRequestRef.current?.key !== key) palletRequestRef.current = { key, batchId: crypto.randomUUID() };
      palletSavingRef.current = true;
      addPalletMutation.mutate({ ...request, batchId: palletRequestRef.current.batchId });
      return;
    }
    entryFormViewportTopRef.current = entryFormRef.current?.getBoundingClientRect().top ?? null;
    addMutation.mutate(
      {
        warehouseId: effectiveSelectedWarehouseId,
        name,
        indexCode: selectedErpMaterial?.name === name ? selectedErpMaterial.indexCode : null,
        indexCode2: resolvedErpMaterial?.name === name ? resolvedErpMaterial.indexCode2 : null,
        qty: qtyValue,
        unit: form.unit.trim() || 'kg',
        at: buildEntryTimestamp(spisDate),
        user: user?.username ?? user?.name ?? 'nieznany'
      },
      {
        onSuccess: () => {
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
              const expectedTop = entryFormViewportTopRef.current;
              const entryForm = entryFormRef.current;
              if (entryForm && expectedTop !== null) {
                const currentTop = entryForm.getBoundingClientRect().top;
                const scrollDelta = currentTop - expectedTop;
                if (Math.abs(scrollDelta) > 1) {
                  window.scrollBy({ top: scrollDelta, left: 0, behavior: 'auto' });
                }
              }
              nameInputRef.current?.focus({ preventScroll: true });
              nameInputRef.current?.select();
              entryFormViewportTopRef.current = null;
            });
          });
        }
      }
    );
  };
  const getSiloDraft = (configId: string) => {
    const existing = siloEntryMap.get(configId);
    return (
      siloDrafts[configId] ?? {
        percent: existing ? String(existing.percent) : '',
        hopperPresent: existing?.hopperPresent ?? false
      }
    );
  };
  const updateSiloDraft = (
    configId: string,
    patch: Partial<{ percent: string; hopperPresent: boolean }>
  ) => {
    const current = getSiloDraft(configId);
    const next = { ...current, ...patch };
    if (patch.percent !== undefined) {
      const nextPercent = parseQtyInput(patch.percent);
      if (nextPercent !== null && nextPercent > 100) {
        next.percent = '100';
      }
      if (nextPercent !== null && nextPercent > 0) {
        next.hopperPresent = true;
      }
    }
    setSiloDrafts((prev) => ({
      ...prev,
      [configId]: next
    }));
  };
  const handleSaveSilo = (configId: string) => {
    const persisted = siloEntryMap.get(configId);
    if (persisted && persisted.canModify !== true) {
      toast({ title: INVENTORY_OWNER_MESSAGE, tone: 'error' });
      return;
    }
    if (readOnly) {
      toast({ title: 'Brak uprawnien do zapisu spisu.', tone: 'error' });
      return;
    }
    const draft = getSiloDraft(configId);
    const percent = draft.percent.trim() === '' && draft.hopperPresent ? 0 : parseQtyInput(draft.percent);
    if (percent === null || percent < 0 || percent > 100) {
      toast({ title: 'Wpisz procent od 0 do 100.', tone: 'error' });
      return;
    }
    saveSiloMutation.mutate({
      configId,
      dateKey: spisDate,
      percent,
      hopperPresent: draft.hopperPresent
    });
  };
  const handleSaveFixedDevice = (
    device: FixedInventoryDevice,
    qty: number | null,
    source: 'full' | 'manual'
  ) => {
    const persisted = fixedDeviceEntryById.get(device.id);
    if (persisted && persisted.canModify !== true) {
      toast({ title: INVENTORY_OWNER_MESSAGE, tone: 'error' });
      return;
    }
    if (readOnly) {
      toast({ title: 'Brak uprawnień do zapisu spisu.', tone: 'error' });
      return;
    }
    if (qty === null || !Number.isFinite(qty) || qty <= 0) {
      toast({ title: 'Wpisz ilość większą od zera.', tone: 'error' });
      return;
    }
    if (qty > device.fullQty) {
      toast({ title: 'Ilość nie może przekraczać pojemności urządzenia.', tone: 'error' });
      return;
    }

    const dateKey = spisDate;
    const saveKey = fixedDeviceSaveKey(device.id, dateKey);
    const requestId = ++fixedDeviceSaveSequenceRef.current;
    latestFixedDeviceSaveRequestRef.current.set(saveKey, requestId);
    setOptimisticFixedDeviceEntries((current) => ({
      ...current,
      [saveKey]: {
        dateKey,
        qty,
        unit: device.unit || 'kg',
        requestId
      }
    }));
    setEditingFixedDeviceId((current) => current === device.id ? null : current);

    const previousSave = fixedDeviceSaveQueuesRef.current.get(saveKey) ?? Promise.resolve();
    const queuedSave = previousSave
      .catch(() => undefined)
      .then(async () => {
        try {
          const savedEntry = await saveOriginalInventoryFixedDeviceEntry({
            deviceId: device.id,
            dateKey,
            qty
          });
          queryClient.setQueryData<OriginalInventoryEntry[]>(
            getOriginalInventorySpisEntriesQueryKey(dateKey),
            (current) => upsertOriginalInventoryEntry(current, savedEntry)
          );

          if (latestFixedDeviceSaveRequestRef.current.get(saveKey) === requestId) {
            latestFixedDeviceSaveRequestRef.current.delete(saveKey);
            setOptimisticFixedDeviceEntries((current) => {
              if (current[saveKey]?.requestId !== requestId) return current;
              const next = { ...current };
              delete next[saveKey];
              return next;
            });
            setFixedDeviceQtyDrafts((current) => {
              if (!(device.id in current)) return current;
              const next = { ...current };
              delete next[device.id];
              return next;
            });
            toast({
              title: source === 'full' ? 'Urządzenie oznaczone jako pełne.' : 'Zapisano ilość urządzenia.',
              tone: 'success'
            });
          }
        } catch (error) {
          if (latestFixedDeviceSaveRequestRef.current.get(saveKey) !== requestId) return;
          latestFixedDeviceSaveRequestRef.current.delete(saveKey);
          setOptimisticFixedDeviceEntries((current) => {
            if (current[saveKey]?.requestId !== requestId) return current;
            const next = { ...current };
            delete next[saveKey];
            return next;
          });
          if (source === 'manual') setEditingFixedDeviceId(device.id);

          const err = error instanceof Error ? error : new Error('UNKNOWN');
          const messageMap: Record<string, string> = {
            QTY_REQUIRED: 'Wpisz poprawną ilość.',
            INVENTORY_NOT_OWNER: INVENTORY_OWNER_MESSAGE,
            QTY_EXCEEDS_CAPACITY: 'Ilość nie może przekraczać pojemności urządzenia.',
            NOT_FOUND: 'Urządzenie nie jest już aktywne. Sprawdź ustawienia.',
            DATE_REQUIRED: 'Wybierz dzień spisu.',
            WAREHOUSE_REQUIRED: 'Nie znaleziono magazynu przypisanego do tej hali.'
          };
          toast({ title: messageMap[err.message] ?? 'Nie zapisano stanu urządzenia.', tone: 'error' });
        }
      });

    fixedDeviceSaveQueuesRef.current.set(saveKey, queuedSave);
    void queuedSave.finally(() => {
      if (fixedDeviceSaveQueuesRef.current.get(saveKey) === queuedSave) {
        fixedDeviceSaveQueuesRef.current.delete(saveKey);
      }
    });
  };
  const handleQuickAdd = () => {
    if (!selectedGroup) return;
    const qtyValue = parseQtyInput(quickQty);
    const warehouseId = quickWarehouseId || effectiveSelectedWarehouseId;
    if (!warehouseId) {
      toast({ title: 'Wybierz hale do spisu.', tone: 'error' });
      return;
    }
    if (qtyValue === null || qtyValue <= 0) {
      toast({ title: 'Wpisz poprawna ilosc.', tone: 'error' });
      return;
    }
    addMutation.mutate(
      {
        warehouseId,
        name: selectedGroup.name,
        qty: qtyValue,
        unit: selectedGroup.unit,
        at: buildEntryTimestamp(spisDate),
        user: user?.username ?? user?.name ?? 'nieznany'
      },
      {
        onSuccess: () => {
          setExpandedMaterialKey(null);
          setQuickQty('');
          setForm((prev) => ({ ...prev, name: '', qty: '' }));
        }
      }
    );
  };

  const handleEditSave = (entryId: string) => {
    if (readOnly || !entries.some(entry => entry.id === entryId && entry.canModify === true)) return;
    const entry = entries.find((item) => item.id === entryId);
    if (!entry || !editDrafts[entryId]) return;
    const draft = {
      qty: editDrafts[entryId].qty ?? String(entry.qty),
      warehouseId: editDrafts[entryId].warehouseId ?? entry.warehouseId
    };
    const qtyValue = parseQtyInput(draft.qty);
    if (qtyValue === null || qtyValue <= 0) {
      toast({ title: 'Wpisz poprawna ilosc.', tone: 'error' });
      return;
    }
    updateMutation.mutate({
      id: entryId,
      qty: qtyValue,
      warehouseId: draft.warehouseId
    });
  };
  const updateEditDraft = (entryId: string, patch: Partial<{ qty: string; warehouseId: string }>) => {
    const entry = entries.find((item) => item.id === entryId);
    if (!entry) return;
    setEditDrafts((prev) => ({
      ...prev,
      [entryId]: {
        qty: prev[entryId]?.qty ?? String(entry.qty),
        warehouseId: prev[entryId]?.warehouseId ?? entry.warehouseId,
        ...patch
      }
    }));
  };
  const handleRemoveEntry = (entryId: string, entryName: string) => {
    if (readOnly || !entries.some(entry => entry.id === entryId && entry.canModify === true)) return;
    removeEntryMutation.mutate(entryId, {
      onSuccess: () => {
        if (expandedMaterialKey === normalizeCatalogNameKey(entryName) && selectedEntries.length === 1) {
          setExpandedMaterialKey(null);
        }
      }
    });
  };

  const warehouseNameMap = useMemo(
    () => new Map(warehouses.map((warehouse) => [warehouse.id, warehouse.name])),
    [warehouses]
  );
  const warehouseNameByPlanningAreaId = useMemo(() => {
    const result = new Map<string, string>();
    warehouses.forEach((warehouse) => {
      const areaId = planningAreaIdForWarehouse(warehouse.id, warehouse.name);
      if (areaId) result.set(areaId, warehouse.name);
    });
    return result;
  }, [warehouses]);
  const fixedDeviceAreaIdById = useMemo(
    () => new Map(fixedDevices.map((device) => [device.id, device.areaId])),
    [fixedDevices]
  );
  const warehouseOrderMap = useMemo(
    () => new Map(warehouses.map((warehouse) => [warehouse.id, warehouse.orderNo])),
    [warehouses]
  );
  const entriesForDate = useMemo(() => {
    if (!spisDate) return entriesWithCurrentSiloMaterial;
    return entriesWithCurrentSiloMaterial.filter((entry) => getEntryDateKey(entry.at) === spisDate);
  }, [entriesWithCurrentSiloMaterial, spisDate]);
  const selectedWarehouse = visibleWarehouses.find((warehouse) => warehouse.id === effectiveSelectedWarehouseId);
  const selectedFixedDeviceAreaId = isSilosSelected
    ? ''
    : planningAreaIdForWarehouse(selectedWarehouse?.id, selectedWarehouse?.name);
  const activeFixedDevicesForArea = useMemo(
    () => sortFixedInventoryDevices(fixedDevices.filter((device) =>
      device.active && isFixedInventoryDeviceReady(device) && device.areaId === selectedFixedDeviceAreaId
    )),
    [fixedDevices, selectedFixedDeviceAreaId]
  );
  const fixedDeviceEntryById = useMemo(() => {
    const result = new Map<string, (typeof entriesForDate)[number]>();
    activeFixedDevicesForArea.forEach((device) => {
      const sourceId = fixedInventoryDeviceSourceId(device.id, spisDate);
      const entry = entriesForDate.find((item) =>
        String(item.sourceType ?? '').toUpperCase() === FIXED_INVENTORY_DEVICE_SOURCE_TYPE
        && item.sourceId === sourceId
        && planningAreaIdForWarehouse(item.warehouseId, warehouseNameMap.get(item.warehouseId)) === device.areaId
        && normalizeCatalogNameKey(item.name) === normalizeCatalogNameKey(device.materialName)
      );
      if (entry) result.set(device.id, entry);
    });
    return result;
  }, [activeFixedDevicesForArea, entriesForDate, spisDate, warehouseNameMap]);
  const fixedDeviceDisplayEntryById = useMemo(() => {
    const result = new Map<string, { qty: number; unit: string; saving: boolean }>();
    activeFixedDevicesForArea.forEach((device) => {
      const optimisticEntry = optimisticFixedDeviceEntries[fixedDeviceSaveKey(device.id, spisDate)];
      if (optimisticEntry) {
        result.set(device.id, {
          qty: optimisticEntry.qty,
          unit: optimisticEntry.unit,
          saving: true
        });
        return;
      }
      const persistedEntry = fixedDeviceEntryById.get(device.id);
      if (persistedEntry) {
        result.set(device.id, {
          qty: persistedEntry.qty,
          unit: persistedEntry.unit,
          saving: false
        });
      }
    });
    return result;
  }, [activeFixedDevicesForArea, fixedDeviceEntryById, optimisticFixedDeviceEntries, spisDate]);
  const inventoryExportRows = useMemo(() => {
    return buildOriginalInventoryExportRows(
      entriesForDate,
      siloConfigs,
      siloEntries,
      {
        warehouseNameById: warehouseNameMap,
        warehouseNameByPlanningAreaId,
        fixedDeviceAreaIdById
      }
    ).sort((left, right) => {
      const areaCompare = exportCatalogCollator.compare(left.areaName, right.areaName);
      if (areaCompare !== 0) return areaCompare;
      const siloOrderCompare = (left.siloOrderNo ?? Number.MAX_SAFE_INTEGER)
        - (right.siloOrderNo ?? Number.MAX_SAFE_INTEGER);
      if (siloOrderCompare !== 0) return siloOrderCompare;
      const siloCompare = exportCatalogCollator.compare(left.siloName ?? '', right.siloName ?? '');
      if (siloCompare !== 0) return siloCompare;
      const chamberCompare = exportCatalogCollator.compare(
        left.siloChamber ?? '',
        right.siloChamber ?? ''
      );
      if (chamberCompare !== 0) return chamberCompare;
      return exportCatalogCollator.compare(left.materialName, right.materialName);
    });
  }, [
    entriesForDate,
    fixedDeviceAreaIdById,
    siloConfigs,
    siloEntries,
    warehouseNameByPlanningAreaId,
    warehouseNameMap
  ]);

  const existingByName = useMemo(() => {
    const map = new Map<string, { name: string; unit: string; total: number }>();
    entriesForDate.forEach((entry) => {
      const key = normalizeCatalogNameKey(entry.name);
      const current = map.get(key);
      if (current) {
        current.total += entry.qty;
      } else {
        map.set(key, { name: entry.name, unit: entry.unit, total: entry.qty });
      }
    });
    return map;
  }, [entriesForDate]);
  const existingList = useMemo(
    () =>
      [...existingByName.values()].sort((a, b) =>
        collator.compare(a.name, b.name)
      ),
    [existingByName]
  );
  const matchedExisting = useMemo(() => {
    const needle = normalizeCatalogNameKey(form.name);
    if (!needle) return null;
    return existingByName.get(needle) ?? null;
  }, [existingByName, form.name]);
  const selectedErpIndex = selectedErpMaterial?.name === form.name ? selectedErpMaterial.indexCode : null;
  const needsErpCatalogIdentity = activeTab === 'spis' && Boolean(form.name.trim());
  const {
    data: resolvedErpMaterial,
    isPending: isErpMaterialPending,
    isError: isErpMaterialError,
    refetch: refetchErpMaterial
  } = useQuery({
    queryKey: ['spis-oryginalow-catalog-material', form.name.trim(), form.unit, selectedErpIndex],
    queryFn: ({ signal }) => resolveOriginalInventoryCatalogMaterial(form.name, form.unit, signal, selectedErpIndex),
    enabled: needsErpCatalogIdentity,
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: false
  });
  useEffect(() => {
    if (!resolvedErpMaterial || resolvedErpMaterial.name === form.name) return;
    const name = resolvedErpMaterial.name;
    selectedCatalogRef.current = { id: resolvedErpMaterial.id, name };
    setSelectedCatalogAliases(resolvedErpMaterial.catalogIds ?? []);
    setSelectedCatalogId(resolvedErpMaterial.id);
    setSelectedErpMaterial({ name, indexCode: resolvedErpMaterial.indexCode ?? null, indexCode2: resolvedErpMaterial.indexCode2 ?? null });
    setForm((current) => current.name === form.name && current.unit === form.unit
      ? { ...current, name }
      : current);
    void queryClient.invalidateQueries({ queryKey: ['spis-oryginalow'] });
  }, [resolvedErpMaterial, form.name, form.unit, queryClient]);
  const matchedErpSnapshot = useMemo(() => matchOriginalInventoryErpStock(effectiveErpSnapshotEntries, {
    name: form.name,
    unit: form.unit,
    indexCode: selectedErpIndex || resolvedErpMaterial?.indexCode,
    indexCode2: (selectedErpMaterial?.name === form.name && selectedErpMaterial.indexCode2) || resolvedErpMaterial?.indexCode2
  }, normalizeCatalogNameKey), [effectiveErpSnapshotEntries, form.name, form.unit, selectedErpIndex, selectedErpMaterial, resolvedErpMaterial]);
  const tableErpReference = useMemo(() => {
    if (matchedErpSnapshot || !matchedExisting || selectedErpMaterial?.name !== form.name) return null;
    const key = normalizeCatalogNameKey(form.name);
    const row = erpSnapshotMap.get(key);
    if (!row) return null;
    const sources = effectiveErpSnapshotEntries.filter(entry => normalizeCatalogNameKey(entry.name) === key);
    const first = sources[0];
    if (!first || sources.some(entry =>
      normalizeOriginalInventoryIndex(entry.indexCode) !== normalizeOriginalInventoryIndex(first.indexCode) ||
      normalizeOriginalInventoryIndex(entry.indexCode2) !== normalizeOriginalInventoryIndex(first.indexCode2)
    ) || !matchOriginalInventoryErpStock(sources, { name: form.name, unit: form.unit }, normalizeCatalogNameKey)) return null;
    // This is the table's balance, not a confirmed link between two catalog indices.
    return { availableQty: row.availableQty, unit: row.unit, sourceIndex: first.indexCode || first.indexCode2 || '' };
  }, [effectiveErpSnapshotEntries, erpSnapshotMap, form.name, form.unit, matchedErpSnapshot, matchedExisting, selectedErpMaterial]);
  const needsErpHintIdentity = needsErpCatalogIdentity && !tableErpReference &&
    !(matchedErpSnapshot && selectedErpMaterial?.name === form.name && (selectedErpMaterial.indexCode || selectedErpMaterial.indexCode2));
  const existingNameSuggestions = useMemo<OriginalInventoryNameSuggestion[]>(
    () =>
      !catalogRestrictions ? [] : [...palletSets.filter((set) => set.active && !palletSetError(set) && !set.components.some(part => blockedCatalogIds.has(part.catalogId))).flatMap((set) => {
        const part = set.components.find((item) => item.catalogId === set.primaryCatalogId);
        return part ? [toOriginalInventoryNameSuggestion({ ...part, id: part.catalogId })] : [];
      }), ...existingList.map((item) => ({
        name: item.name,
        unit: item.unit,
        warehouseCode: null,
        indexCode: null,
        indexCode2: null,
        isMag55: false
      }))].filter(item => !blockedCatalogNames.has(normalizeCatalogNameKey(item.name))),
    [existingList, palletSets, blockedCatalogNames, blockedCatalogIds, catalogRestrictions]
  );
  const inventoriedNameKeys = useMemo(() => [...existingByName.keys()], [existingByName]);
  const erpSuggestionIndexKeys = useMemo(
    () => new Set(erpSnapshotEntries.flatMap(item => [item.indexCode, item.indexCode2].map(normalizeOriginalInventoryIndex)).filter(Boolean)),
    [erpSnapshotEntries]
  );
  const filteredCatalog = useMemo(() => {
    if (activeTab !== 'kartoteki') return [];
    if (!normalizeCatalogNameKey(deferredCatalogSearch)) return catalog;
    return catalog
      .filter((item) =>
        matchesCatalogSearch(deferredCatalogSearch, item.name, [item.indexCode, item.indexCode2].filter(Boolean).join(' '), item.warehouseCode)
      )
      .sort((a, b) => {
        const warehousePriority =
          getOriginalInventorySpisWarehousePriority(a.warehouseCode, a.indexCode) -
          getOriginalInventorySpisWarehousePriority(b.warehouseCode, b.indexCode);
        if (warehousePriority !== 0) return warehousePriority;
        return collator.compare(a.name, b.name);
      });
  }, [activeTab, catalog, deferredCatalogSearch]);
  const visibleCatalogRows = useMemo(
    () => filteredCatalog.slice(0, catalogVisibleCount),
    [catalogVisibleCount, filteredCatalog]
  );
  const catalogTableRows = useMemo(
    () =>
      visibleCatalogRows.map((item) => [
        item.name,
        item.indexCode ?? '-',
        item.indexCode2 ?? '-',
        item.warehouseCode ?? '-',
        item.unit,
        new Date(item.createdAt).toLocaleString('pl-PL')
      ]),
    [visibleCatalogRows]
  );
  const hasMoreCatalogRows = catalogVisibleCount < filteredCatalog.length;
  const applyNameToForm = (rawName: string) => {
    const materialChanged = selectedCatalogRef.current.name !== rawName;
    if (materialChanged) {
      selectedCatalogRef.current = { id: '', name: '' };
      setSelectedCatalogAliases([]);
      setSelectedErpMaterial(null);
      setSelectedCatalogId(''); setSelectedPalletSetId(''); setInventoryModeOverride(null);
    }
    setForm((prev) => ({ ...prev, name: rawName, qty: materialChanged && inventoryMode === 'pallets' ? '' : prev.qty }));
  };
  const applyNameSuggestionToForm = (suggestion: OriginalInventoryNameSuggestion) => {
    setSelectedErpMaterial({ name: suggestion.name, indexCode: suggestion.indexCode, indexCode2: suggestion.indexCode2 });
    selectedCatalogRef.current = { id: suggestion.catalogId ?? '', name: suggestion.name };
    setSelectedCatalogAliases(suggestion.catalogIds ?? []);
    setSelectedCatalogId(suggestion.catalogId ?? '');
    setSelectedPalletSetId(''); setInventoryModeOverride(null);
    setForm((prev) => ({
      ...prev,
      name: suggestion.name,
      qty: '',
      unit: suggestion.unit || prev.unit
    }));
    qtyInputRef.current?.focus();
    qtyInputRef.current?.select();
  };

  const setEntryQuantity = (qty: string) => {
    // Keep the unit of an entered quantity even if set data arrives or refreshes later.
    if (qty.trim()) setInventoryModeOverride(inventoryMode);
    setForm((prev) => ({ ...prev, qty }));
  };
  const selectInventoryMode = (mode: typeof inventoryMode) => {
    if (mode === inventoryMode) return;
    setInventoryModeOverride(mode);
    setForm((prev) => ({ ...prev, qty: '' }));
  };

  const materialGroups = useMemo(() => {
    const map = new Map<
      string,
      { key: string; name: string; unit: string; entries: typeof entriesForDate }
    >();
    entriesForDate.forEach((entry) => {
      if (String(entry.sourceType ?? '').toUpperCase() === FIXED_INVENTORY_DEVICE_SOURCE_TYPE && entry.qty <= 0.000001) return;
      const key = normalizeCatalogNameKey(entry.name);
      const current = map.get(key);
      if (current) {
        current.entries.push(entry);
      } else {
        map.set(key, { key, name: entry.name, unit: entry.unit, entries: [entry] });
      }
    });
    return map;
  }, [entriesForDate]);

  const dailyEntries = useMemo(() => {
    if (!spisDate) return [];
    return entriesForDate
      .filter(
        (entry) => !dailyReportExcludePatterns.some((pattern) => pattern.test(entry.name))
      )
      .sort((a, b) => {
        const nameCompare = collator.compare(a.name, b.name);
        if (nameCompare !== 0) return nameCompare;
        return a.at.localeCompare(b.at);
      });
  }, [entriesForDate, spisDate]);
  const dailySummary = useMemo(() => {
    const map = new Map<string, { key: string; name: string; unit: string; qty: number }>();
    dailyEntries.forEach((entry) => {
      const materialKey = normalizeCatalogNameKey(entry.name);
      const key = `${materialKey}|${entry.unit.toLowerCase()}`;
      const current = map.get(key);
      if (current) {
        current.qty += entry.qty;
      } else {
        map.set(key, { key: materialKey, name: entry.name, unit: entry.unit, qty: entry.qty });
      }
    });
    return [...map.values()].sort((a, b) => {
      const nameCompare = exportCatalogCollator.compare(a.name.trim(), b.name.trim());
      if (nameCompare !== 0) return nameCompare;
      return exportCatalogCollator.compare(a.unit.trim(), b.unit.trim());
    });
  }, [dailyEntries]);
  const inventoryAlertRows = useMemo(() => buildOriginalInventoryAlerts(
    effectiveErpSnapshotEntries.map((entry) => ({
      key: normalizeCatalogNameKey(entry.name),
      name: entry.name,
      unit: entry.unit,
      availableQty: entry.availableQty
    })),
    entriesForDate
      .filter((entry) => !(
        String(entry.sourceType ?? '').toUpperCase() === FIXED_INVENTORY_DEVICE_SOURCE_TYPE
        && entry.qty <= 0.000001
      ))
      .map((entry) => ({
        key: normalizeCatalogNameKey(entry.name),
        name: entry.name,
        unit: entry.unit,
        qty: entry.qty
      }))
  ), [effectiveErpSnapshotEntries, entriesForDate]);
  const alertThresholds = useMemo<InventoryAlertThresholds>(() => ({
    szt: parseAlertThreshold(alertThresholdDrafts.szt),
    kg: parseAlertThreshold(alertThresholdDrafts.kg),
    l: parseAlertThreshold(alertThresholdDrafts.l)
  }), [alertThresholdDrafts]);
  const alertExclusionKeys = useMemo(() => new Set(alertExclusions.map((item) => item.key)), [alertExclusions]);
  const activeInventoryAlertRows = useMemo(
    () => inventoryAlertRows.filter((row) => !alertExclusionKeys.has(row.key)),
    [alertExclusionKeys, inventoryAlertRows]
  );
  const visibleInventoryAlertRows = useMemo(
    () => activeInventoryAlertRows.filter((row) => passesOriginalInventoryAlertThreshold(row, alertThresholds)),
    [activeInventoryAlertRows, alertThresholds]
  );
  const uncountedInventoryAlertRows = visibleInventoryAlertRows.filter((row) => row.countedQty === null);
  const countedInventoryAlertRows = visibleInventoryAlertRows.filter((row) => row.countedQty !== null);
  const reportSourceEntries = useMemo(() => {
    const rows = [...dailySummary];
    if (!showReportUncountedItems) return rows;

    const countedMaterialKeys = new Set(dailySummary.map((entry) => entry.key));
    erpSnapshotMap.forEach((entry, key) => {
      if (countedMaterialKeys.has(key)) return;
      if (dailyReportExcludePatterns.some((pattern) => pattern.test(entry.name))) return;
      rows.push({
        key,
        name: entry.name,
        unit: entry.unit,
        qty: 0
      });
    });

    return rows.sort((a, b) => {
      const nameCompare = exportCatalogCollator.compare(a.name.trim(), b.name.trim());
      if (nameCompare !== 0) return nameCompare;
      return exportCatalogCollator.compare(a.unit.trim(), b.unit.trim());
    });
  }, [dailySummary, erpSnapshotMap, showReportUncountedItems]);
  const reportHistoryScope = useMemo(() => ({
    dateKey: spisDate, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    keys: [...new Set(reportSourceEntries.map(entry => entry.key))].sort(),
    siloNames: [...siloMaterialNameByConfigId], siloEntryIds: [...siloConfigIdByGeneratedEntryId]
  }), [spisDate, reportSourceEntries, siloMaterialNameByConfigId, siloConfigIdByGeneratedEntryId]);
  const { data: inventoryHistory, isLoading: isInventoryHistoryLoading, isError: isInventoryHistoryError } = useQuery({
    queryKey: ['spis-oryginalow', 'report-comparisons', reportHistoryScope],
    queryFn: ({ signal }) => getOriginalInventoryReportHistory(reportHistoryScope, REPORT_HISTORY_DAYS_SHORT, signal),
    enabled: activeTab === 'raporty' && Boolean(spisDate) && reportHistoryScope.keys.length > 0
      && !isLoading && !isInventoryDayError && !isSiloConfigLoading && !isSiloDayLoading
      && (!showReportUncountedItems || (!isErpSnapshotLoading && !isGrindTasksLoading))
  });
  const inventoryHistoryByMaterial = useMemo(() => new Map(inventoryHistory?.totals), [inventoryHistory]);
  const reportHistoryDates = useMemo(() => inventoryHistory?.dates ?? [], [inventoryHistory]);
  const { data: reportHistoryOptions = [] } = useQuery({
    queryKey: ['spis-oryginalow', 'report-material-names'],
    queryFn: ({ signal }) => getOriginalInventoryReportOptions(signal),
    enabled: activeTab === 'raporty' && showReportSuggestions && Boolean(reportQuery.trim()),
    staleTime: 5 * 60_000
  });
  const {
    data: historicalErpSnapshotState = {
      items: [] as OriginalInventoryErpSnapshotEntry[],
      migrationRequired: false
    },
    isLoading: isHistoricalErpSnapshotLoading,
    isError: isHistoricalErpSnapshotError
  } = useQuery({
    queryKey: ['spis-oryginalow-erp-snapshot-history', reportHistoryDates],
    queryFn: async () => {
      try {
        return {
          items: await getOriginalInventoryErpSnapshotsByDates(reportHistoryDates),
          migrationRequired: false
        };
      } catch (error) {
        if (isErpSnapshotMigrationError(error)) {
          return {
            items: [] as OriginalInventoryErpSnapshotEntry[],
            migrationRequired: true
          };
        }
        throw error;
      }
    },
    enabled: activeTab === 'raporty' && reportHistoryDates.length > 0,
    retry: false
  });
  const erpSnapshotSummary = useMemo(() => {
    const map = new Map<
      string,
      { key: string; name: string; unit: string; realQty: number; availableQty: number; reservedGrindingQty: number }
    >();
    effectiveErpSnapshotEntries.forEach((entry) => {
      const key = normalizeCatalogNameKey(entry.name);
      const current = map.get(key);
      if (current) {
        current.realQty += entry.realQty;
        current.availableQty += entry.availableQty;
        current.reservedGrindingQty += entry.reservedGrindingQty;
      } else {
        map.set(key, {
          key,
          name: entry.name,
          unit: entry.unit,
          realQty: entry.realQty,
          availableQty: entry.availableQty,
          reservedGrindingQty: entry.reservedGrindingQty
        });
      }
    });
    return [...map.values()].sort((a, b) => collator.compare(a.name, b.name));
  }, [effectiveErpSnapshotEntries]);
  const historicalErpSnapshotEntries = useMemo(
    () =>
      Array.isArray(historicalErpSnapshotState?.items)
        ? historicalErpSnapshotState.items
        : [],
    [historicalErpSnapshotState]
  );
  const reportErpSnapshotMigrationRequired =
    erpSnapshotMigrationRequired || historicalErpSnapshotState.migrationRequired;
  const erpSnapshotByDateAndMaterial = useMemo(
    () => buildOriginalInventoryReportErpHistory(
      [...effectiveErpSnapshotEntries, ...historicalErpSnapshotEntries],
      normalizeCatalogNameKey
    ),
    [effectiveErpSnapshotEntries, historicalErpSnapshotEntries]
  );
  const currentErpSnapshotMeta = useMemo(() => {
    if (erpSnapshotEntries.length === 0) return null;
    const latest = [...erpSnapshotEntries].sort((a, b) => b.importedAt.localeCompare(a.importedAt))[0];
    if (!latest) return null;
    return {
      importedAt: latest.importedAt,
      importedBy: latest.importedBy,
      sourceFileName: latest.sourceFileName || null
    };
  }, [erpSnapshotEntries]);
  const reportRows = useMemo(() => buildOriginalInventoryReportRows({
    sourceEntries: reportSourceEntries,
    inventoryHistoryByMaterial,
    historyDates: reportHistoryDates,
    erpHistory: erpSnapshotByDateAndMaterial,
    currentErp: erpSnapshotMap
  }), [erpSnapshotByDateAndMaterial, erpSnapshotMap, inventoryHistoryByMaterial, reportHistoryDates, reportSourceEntries]);
  const resolveReportIndex2 = useMemo(
    () => buildInventoryIndex2Resolver([...localCatalog, ...erpCatalogItems], erpSnapshotEntries),
    [localCatalog, erpCatalogItems, erpSnapshotEntries]
  );
  const dailyComparison = useMemo(
    () =>
      reportRows.map((row) => ({
        name: row.name,
        unit: row.unit,
        realErpQty: row.currentRealErpQty,
        availableErpQty: row.currentAvailableErpQty,
        spisQty: row.currentSpisQty,
        realDiffQty: row.currentRealDiffQty,
        availableDiffQty: row.currentAvailableDiffQty
      })),
    [reportRows]
  );
  const reportOptions = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        name: string;
        unit: string;
        indexCodes: Set<string>;
        warehouseCodes: Set<string>;
        inReport: boolean;
        hasHistory: boolean;
      }
    >();

    const ensureOption = (name: string, unit?: string) => {
      const key = normalizeCatalogNameKey(name);
      if (!key) return null;
      const current = map.get(key);
      if (current) {
        if (!current.unit && unit) {
          current.unit = unit;
        }
        return current;
      }
      const next = {
        key,
        name,
        unit: unit ?? '',
        indexCodes: new Set<string>(),
        warehouseCodes: new Set<string>(),
        inReport: false,
        hasHistory: false
      };
      map.set(key, next);
      return next;
    };

    const addCatalogMeta = (
      name: string,
      unit?: string,
      indexCode?: string | null,
      warehouseCode?: string | null
    ) => {
      const option = ensureOption(name, unit);
      if (!option) return;
      const normalizedIndex = String(indexCode ?? '').trim();
      const normalizedWarehouse = String(warehouseCode ?? '').trim().toUpperCase();
      if (normalizedIndex) option.indexCodes.add(normalizedIndex);
      if (normalizedWarehouse) option.warehouseCodes.add(normalizedWarehouse);
    };

    reportRows.forEach((row) => {
      const option = ensureOption(row.name, row.unit);
      if (option) option.inReport = true;
    });
    [...entries, ...reportHistoryOptions].forEach((entry) => {
      const option = ensureOption(entry.name, entry.unit);
      if (option) option.hasHistory = true;
    });
    erpSnapshotEntries.forEach((item) =>
      addCatalogMeta(item.name, item.unit, item.indexCode ?? null, item.warehouseCode ?? null)
    );
    erpCatalogItems.forEach((item) =>
      addCatalogMeta(item.name, item.unit, item.indexCode ?? null, item.warehouseCode ?? null)
    );
    catalog.forEach((item) =>
      addCatalogMeta(item.name, item.unit, item.indexCode ?? null, item.warehouseCode ?? null)
    );

    return [...map.values()]
      .map((option) => ({
        ...option,
        indexCodes: [...option.indexCodes].sort((a, b) => collator.compare(a, b)),
        warehouseCodes: [...option.warehouseCodes].sort((a, b) => collator.compare(a, b))
      }))
      .sort((a, b) => {
        if (a.inReport !== b.inReport) return a.inReport ? -1 : 1;
        if (a.hasHistory !== b.hasHistory) return a.hasHistory ? -1 : 1;
        return collator.compare(a.name, b.name);
      });
  }, [catalog, entries, erpCatalogItems, erpSnapshotEntries, reportRows, reportHistoryOptions]);
  const selectedReportOption = useMemo(() => {
    const normalizedQuery = normalizeCatalogNameKey(reportQuery);
    const rawQuery = reportQuery.trim().toLowerCase();
    if (!normalizedQuery || reportOptions.length === 0) return null;
    return (
      reportOptions.find(
        (option) =>
          option.key === normalizedQuery ||
          normalizeCatalogNameKey(option.name) === normalizedQuery ||
          option.indexCodes.some((code) => code.toLowerCase() === rawQuery) ||
          option.warehouseCodes.some((code) => code.toLowerCase() === rawQuery)
      ) ?? null
    );
  }, [reportOptions, reportQuery]);
  const selectedReportMaterialKey = selectedReportOption?.key ?? '';
  const selectedReportRows = useMemo(() => {
    if (!selectedReportMaterialKey) return [];
    return reportRows.filter((row) => row.key === selectedReportMaterialKey);
  }, [reportRows, selectedReportMaterialKey]);
  const pendingGrindQtyByMaterial = useMemo(
    () => getPendingGrindingQuantities(grindTasks, spisDate, normalizeCatalogNameKey),
    [grindTasks, spisDate]
  );
  const reportSuggestions = useMemo(() => {
    if (!normalizeCatalogNameKey(reportQuery)) return [];
    return reportOptions
      .filter((option) =>
        matchesCatalogSearch(
          reportQuery,
          option.name,
          option.indexCodes.join(' '),
          option.warehouseCodes.join(' ')
        )
      )
      .sort((a, b) => {
        const priorityA = Math.min(
          ...[...a.warehouseCodes, ...a.indexCodes].map((value) =>
            getOriginalInventorySpisWarehousePriority(value)
          )
        );
        const priorityB = Math.min(
          ...[...b.warehouseCodes, ...b.indexCodes].map((value) =>
            getOriginalInventorySpisWarehousePriority(value)
          )
        );
        return priorityA - priorityB;
      })
      .slice(0, 8);
  }, [reportOptions, reportQuery]);

  const isReportDataLoading = isLoading || isErpSnapshotLoading || isGrindTasksLoading
    || isSiloConfigLoading || isSiloDayLoading || isInventoryHistoryLoading
    || (showReportIndex2 && (isReportErpCatalogLoading || isReportLocalCatalogLoading));
  const isReportDataError = isErpSnapshotError || isGrindTasksError || isInventoryDayError
    || isSiloConfigError || isSiloDayError || isInventoryHistoryError
    || (showReportIndex2 && (isLocalCatalogError || Boolean(catalogError)));
  const handleExportDaily = async () => {
    if (!spisDate || reportSourceEntries.length === 0 || reportExportInFlightRef.current
      || isReportDataLoading || isReportDataError || reportErpSnapshotMigrationRequired) return;
    reportExportInFlightRef.current = true;
    setIsExportingReport(true);
    try {
      const wide = await getOriginalInventoryReportHistory(reportHistoryScope, REPORT_HISTORY_DAYS_TWO_MONTHS);
      const reportHistoryDatesForExport = wide.dates;
      const exportHistory = reportHistoryDatesForExport.length > 0
        ? await queryClient.fetchQuery({
            queryKey: ['spis-oryginalow-erp-snapshot-history', reportHistoryDatesForExport],
            queryFn: async () => ({
              items: await getOriginalInventoryErpSnapshotsByDates(reportHistoryDatesForExport),
              migrationRequired: false
            }),
            staleTime: 0,
            gcTime: 0,
            retry: false
          })
        : { items: [] as OriginalInventoryErpSnapshotEntry[], migrationRequired: false };
      if (exportHistory.migrationRequired) throw new Error(ERP_SNAPSHOT_MIGRATION_REQUIRED);
      const reportRowsForExport = buildOriginalInventoryReportRows({
        sourceEntries: reportSourceEntries,
        inventoryHistoryByMaterial: new Map(wide.totals),
        historyDates: reportHistoryDatesForExport,
        erpHistory: buildOriginalInventoryReportErpHistory(
          [...effectiveErpSnapshotEntries, ...exportHistory.items], normalizeCatalogNameKey
        ),
        currentErp: erpSnapshotMap
      });
      const reportExportHistoryDateLabels = reportHistoryDatesForExport.map(formatCompactDate);
      const ExcelJSModule = await import('exceljs');
      const ExcelJS = ExcelJSModule.default ?? ExcelJSModule;
      const generatedAt = new Date().toLocaleString('pl-PL');
      const fitWidth = (
        values: string[],
        minWidth: number,
        maxWidth: number,
        multiplier = 1,
        padding = 2
      ) => {
        const longest = values.reduce((max, value) => {
          const lineMax = String(value)
            .split('\n')
            .reduce((innerMax, line) => Math.max(innerMax, line.length), 0);
          return Math.max(max, lineMax);
        }, 0);
        return Math.min(maxWidth, Math.max(minWidth, Math.ceil(longest * multiplier) + padding));
      };
      const getExcelColumnLetter = (index: number) => {
        let value = index;
        let result = '';
        while (value > 0) {
          const remainder = (value - 1) % 26;
          result = String.fromCharCode(65 + remainder) + result;
          value = Math.floor((value - 1) / 26);
        }
        return result;
      };
      type ExportColumn = {
        key: string;
        header: string;
        wrap: boolean;
        align: 'left' | 'center' | 'right';
        minWidth: number;
        maxWidth: number;
        multiplier?: number;
        padding?: number;
        getValue: (row: (typeof reportRowsForExport)[number]) => string;
      };
      const exportReportModes = visibleReportModes;
      const exportColumns: ExportColumn[] = [
        ...(showReportIndex2 ? [{
          key: 'index2',
          header: 'Indeks 2',
          wrap: true,
          align: 'left' as const,
          minWidth: 12,
          maxWidth: 30,
          getValue: (row: (typeof reportRowsForExport)[number]) => resolveReportIndex2(row.name, row.unit)
        }] : []),
        {
          key: 'name',
          header: 'Material',
          wrap: true,
          align: 'left' as const,
          minWidth: 34,
          maxWidth: 80,
          multiplier: 1.12,
          padding: 4,
          getValue: (row: (typeof reportRowsForExport)[number]) => row.name
        },
        ...exportReportModes.map((mode) => ({
            key: `erpToday-${mode.key}`,
            header: `ERP dzis (${mode.shortLabel})`,
            wrap: false,
            align: 'center' as const,
            minWidth: 14,
            maxWidth: 18,
            getValue: (row: (typeof reportRowsForExport)[number]) =>
              formatExcelQty(mode.key === 'real' ? row.currentRealErpQty : row.currentAvailableErpQty)
        })),
        {
          key: 'spisToday',
          header: 'Spis dzis',
          wrap: false,
          align: 'center' as const,
          minWidth: 12,
          maxWidth: 18,
          getValue: (row: (typeof reportRowsForExport)[number]) => formatExcelQty(row.currentSpisQty)
        },
        ...exportReportModes.map((mode) => ({
            key: `diffToday-${mode.key}`,
            header: `Roznica dzis (${mode.shortLabel})`,
            wrap: false,
            align: 'right' as const,
            minWidth: 16,
            maxWidth: 20,
            getValue: (row: (typeof reportRowsForExport)[number]) =>
              formatExcelSignedQty(
                mode.key === 'real' ? row.currentRealDiffQty : row.currentAvailableDiffQty
              )
        })),
        ...Array.from({ length: reportExportHistoryDateLabels.length }, (_, index) =>
            exportReportModes.map((mode) => ({
              key: `diffPrev${index + 1}-${mode.key}`,
              header: `Roznica ${reportExportHistoryDateLabels[index]} (${mode.shortLabel})`,
              wrap: false,
              align: 'left' as const,
              minWidth: 16,
              maxWidth: 22,
              getValue: (row: (typeof reportRowsForExport)[number]) =>
                formatExcelDiffHistoryCell(
                  mode.key === 'real'
                    ? row.previousRealDiffs[index]
                    : row.previousAvailableDiffs[index]
                )
            }))
          ).flat(),
        {
          key: 'unit',
          header: 'Jedn.',
          wrap: false,
          align: 'center' as const,
          minWidth: 8,
          maxWidth: 12,
          getValue: (row: (typeof reportRowsForExport)[number]) => row.unit
        }
      ];
      const columnWidths = Object.fromEntries(
        exportColumns.map((column) => [
          column.key,
          fitWidth(
            [column.header, ...reportRowsForExport.map((row) => column.getValue(row))],
            column.minWidth,
            column.maxWidth,
            column.multiplier ?? 1,
            column.padding ?? 2
          )
        ])
      ) as Record<string, number>;
      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'APKA DLA KAMILA';
      workbook.created = new Date();

      const worksheet = workbook.addWorksheet('Raport', {
        views: [{ state: 'frozen', ySplit: 4 }]
      });

      worksheet.columns = exportColumns.map((column) => ({
        header: column.header,
        key: column.key,
        width: columnWidths[column.key]
      }));

      const lastColumnLetter = getExcelColumnLetter(exportColumns.length);
      worksheet.mergeCells(`A1:${lastColumnLetter}1`);
      worksheet.mergeCells(`A2:${lastColumnLetter}2`);
      worksheet.mergeCells(`A3:${lastColumnLetter}3`);
      worksheet.getCell('A1').value = 'Raport kontroli rozjazdow - spis rzeczywisty';
      worksheet.getCell('A2').value = currentErpSnapshotMeta
        ? `Dzien raportu: ${spisDate} | ERP wgrane: ${new Date(currentErpSnapshotMeta.importedAt).toLocaleString('pl-PL')}`
        : `Dzien raportu: ${spisDate} | ERP wgrane: brak`;
      worksheet.getCell('A3').value =
        `Wygenerowano: ${generatedAt} | Dane ERP: ${exportReportModes.map((mode) => mode.fullLabel).join(', ')} | ` +
        `Historia: ${reportExportHistoryDateLabels.length} dni | Kolumny XLSX: ${exportColumns.length}`;

      worksheet.getRow(1).height = 26;
      worksheet.getRow(2).height = 22;
      worksheet.getRow(3).height = 38;
      worksheet.getRow(4).values = exportColumns.map((column) => column.header);
      worksheet.autoFilter = `A4:${lastColumnLetter}4`;

      const border = {
        top: { style: 'thin', color: { argb: '33FFFFFF' } },
        left: { style: 'thin', color: { argb: '22FFFFFF' } },
        bottom: { style: 'thin', color: { argb: '33FFFFFF' } },
        right: { style: 'thin', color: { argb: '22FFFFFF' } }
      } as const;

      const applyDarkCell = (cell: Cell, fillColor: string) => {
        cell.font = { color: { argb: 'FFFFFBF7' }, size: 11, name: 'Segoe UI' };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillColor } };
        cell.border = border;
        cell.alignment = { vertical: 'middle', horizontal: 'left' };
      };

      const titleCell = worksheet.getCell('A1');
      titleCell.font = { bold: true, size: 16, color: { argb: 'FFFFF8F1' }, name: 'Segoe UI Semibold' };
      titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF121212' } };
      titleCell.alignment = { horizontal: 'center', vertical: 'middle' };

      ['A2', 'A3'].forEach((cellRef) => {
        const cell = worksheet.getCell(cellRef);
        cell.font = { bold: true, size: 10, color: { argb: 'FFFFC58A' }, name: 'Segoe UI Semibold' };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1A1A1A' } };
        cell.alignment = { vertical: 'middle', wrapText: true };
      });

      worksheet.getRow(4).eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FF111111' }, size: 11, name: 'Segoe UI Semibold' };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFF8C32' } };
        cell.border = border;
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      });

      reportRowsForExport.forEach((row, rowIndex) => {
        const excelRow = worksheet.addRow(
          exportColumns.reduce<Record<string, string>>((accumulator, column) => {
            accumulator[column.key] = column.getValue(row);
            return accumulator;
          }, {})
        );
        excelRow.height = exportColumns.some((column) => column.wrap) ? 42 : 26;
        const baseFill = rowIndex % 2 === 0 ? 'FF111111' : 'FF1A1A1A';
        excelRow.eachCell((cell, columnNumber) => {
          applyDarkCell(cell, baseFill);
          const column = exportColumns[columnNumber - 1];
          if (!column) return;
          if (column.key === 'name') {
            cell.font = {
              color: { argb: 'FFFFC58A' },
              size: 11,
              bold: true,
              name: 'Segoe UI Semibold'
            };
          }
          if (column.wrap) {
            cell.font = {
              color: { argb: column.key === 'name' ? 'FFFFC58A' : 'FFF7ED' },
              size: column.key === 'name' ? 11 : 10,
              bold: column.key === 'name',
              name: column.key === 'name' ? 'Segoe UI Semibold' : 'Segoe UI'
            };
          }
          cell.alignment = {
            horizontal: column.align,
            vertical: 'middle',
            wrapText: column.wrap
          };
        });

        exportReportModes.forEach((mode) => {
          const diffTodayColumnIndex =
            exportColumns.findIndex((column) => column.key === `diffToday-${mode.key}`) + 1;
          const diffHighlightValue =
            mode.key === 'real' ? row.currentRealDiffQty : row.currentAvailableDiffQty;
          if (
            diffTodayColumnIndex <= 0 ||
            diffHighlightValue === null ||
            !Number.isFinite(diffHighlightValue)
          ) {
            return;
          }
          const diffTodayCell = excelRow.getCell(diffTodayColumnIndex);
          diffTodayCell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: {
              argb:
                diffHighlightValue === 0
                  ? 'FF173A2A'
                  : Math.abs(diffHighlightValue) >= 10
                    ? 'FF7A2600'
                    : 'FF4E1B00'
            }
          };
          diffTodayCell.font = { color: { argb: 'FFFFF4EA' }, bold: true, name: 'Segoe UI Semibold' };
        });
      });

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `spis-rzeczywisty-raport-${spisDate}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      toast({ title: 'Nie udalo sie wyeksportowac raportu XLSX.', tone: 'error' });
    } finally {
      reportExportInFlightRef.current = false;
      setIsExportingReport(false);
    }
  };
  const handleExportInventoryByLocation = async () => {
    if (!spisDate || inventoryExportRows.length === 0 || isExportingInventory) return;
    setIsExportingInventory(true);
    try {
      // The full catalog is not loaded on the inventory tab until it is needed.
      const exportCatalog = await queryClient.fetchQuery({
        queryKey: ['spis-oryginalow-catalog-local'],
        queryFn: getOriginalInventoryCatalog,
        staleTime: 5 * 60 * 1000
      });
      const resolveIndex2 = buildInventoryIndex2Resolver([...exportCatalog, ...erpCatalogItems], erpSnapshotEntries);
      const ExcelJSModule = await import('exceljs');
      const ExcelJS = ExcelJSModule.default ?? ExcelJSModule;
      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'APKA DLA KAMILA';
      workbook.created = new Date();
      const worksheet = workbook.addWorksheet('Spis sumaryczny', {
        views: [{ state: 'frozen', ySplit: 1 }]
      });
      worksheet.columns = [
        { header: 'Indeks 2', key: 'index2', width: 24 },
        { header: 'Tworzywo', key: 'material', width: 48 },
        { header: 'Obszar', key: 'area', width: 14 },
        { header: 'Komora', key: 'siloChamber', width: 16 },
        { header: 'Napełnienie silosa [%]', key: 'siloPercent', width: 22 },
        { header: 'Przelicznik 1% [kg]', key: 'siloPercentKg', width: 20 },
        { header: 'Lejek [kg]', key: 'siloHopperKg', width: 14 },
        { header: 'Ilość', key: 'qty', width: 14 },
        { header: 'Jednostka', key: 'unit', width: 12 }
      ];
      worksheet.autoFilter = 'A1:I1';
      const headerRow = worksheet.getRow(1);
      headerRow.height = 34;
      headerRow.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB45309' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      });
      inventoryExportRows.forEach((row) => {
        const excelRow = worksheet.addRow({
          index2: resolveIndex2(row.materialName, row.unit),
          material: row.materialName,
          area: row.areaName,
          siloChamber: row.siloChamber ?? null,
          siloPercent: row.siloPercent === undefined ? null : row.siloPercent / 100,
          siloPercentKg: row.siloPercentKg ?? null,
          siloHopperKg: row.siloHopperKg ?? null,
          qty: Math.round(row.qty * 1000) / 1000,
          unit: row.unit
        });
        excelRow.getCell('index2').numFmt = '@';
        excelRow.getCell('index2').alignment = { vertical: 'middle', wrapText: true };
        excelRow.getCell('siloPercent').numFmt = '0.##%';
        excelRow.getCell('siloPercentKg').numFmt = '0.###';
        excelRow.getCell('siloHopperKg').numFmt = '0.###';
        excelRow.getCell('qty').numFmt = '0.###';
      });

      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `spis-rzeczywisty-podsumowanie-${spisDate}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      toast({ title: 'Nie udalo sie wyeksportowac spisu XLSX.', tone: 'error' });
    } finally {
      setIsExportingInventory(false);
    }
  };
  const materialGroupList = useMemo(() => {
    const list = [...materialGroups.values()].map((group) => {
      const total = group.entries.reduce((sum, entry) => sum + entry.qty, 0);
      const lastEntry = [...group.entries].sort((a, b) => b.at.localeCompare(a.at))[0];
      const hallIds = Array.from(
        new Set(group.entries.filter((entry) => entry.sourceType !== 'SILO').map((entry) => entry.warehouseId))
      );
      hallIds.sort((a, b) => {
        const orderA = warehouseOrderMap.get(a) ?? 0;
        const orderB = warehouseOrderMap.get(b) ?? 0;
        if (orderA !== orderB) return orderA - orderB;
        return (warehouseNameMap.get(a) ?? '').localeCompare(warehouseNameMap.get(b) ?? '');
      });
      const halls = hallIds
        .map((id) => warehouseNameMap.get(id))
        .filter(Boolean)
        .join(', ');
      return {
        key: group.key,
        name: group.name,
        unit: lastEntry?.unit ?? group.unit,
        total,
        erpRealQty: erpSnapshotMap.get(group.key)?.realQty ?? null,
        erpAvailableQty: erpSnapshotMap.get(group.key)?.availableQty ?? null,
        halls,
        lastUser: lastEntry?.user ?? '-'
      };
    });
    return list.sort((a, b) => collator.compare(a.name, b.name));
  }, [erpSnapshotMap, materialGroups, warehouseNameMap, warehouseOrderMap]);
  const selectedGroup = expandedMaterialKey ? materialGroups.get(expandedMaterialKey) ?? null : null;
  const selectedEntries = selectedGroup
    ? [...selectedGroup.entries].sort((a, b) => b.at.localeCompare(a.at))
    : [];
  const historyLine = selectedGroup
    ? [...selectedGroup.entries]
        .sort((a, b) => a.at.localeCompare(b.at))
        .map((entry) => {
          if (entry.sourceType === 'SILO') {
            return `${entry.qty} (Silos)`;
          }
          if (String(entry.sourceType ?? '').toUpperCase() === FIXED_INVENTORY_DEVICE_SOURCE_TYPE) {
            return `${entry.qty} (${entry.location || "urządzenie stałe"})`;
          }
          const warehouseLabel = warehouseNameMap.get(entry.warehouseId);
          return warehouseLabel ? `${entry.qty} (${warehouseLabel})` : String(entry.qty);
        })
        .join(' + ')
    : '';
  const currentReportDateLabel = formatCompactDate(spisDate);
  const reportHistoryDateLabels = Array.from({ length: reportHistoryDates.length }, (_, index) =>
    reportHistoryDates[index] ? formatCompactDate(reportHistoryDates[index]) : '-'
  );
  const visibleReportModes = [
    reportQuantityMode === 'real'
      ? {
          key: 'real' as const,
          shortLabel: 'rzecz.',
          fullLabel: 'stan rzeczywisty'
        }
      : {
          key: 'available' as const,
          shortLabel: 'dysp.',
          fullLabel: 'stan do dyspozycji'
        }
  ];
  const handleReportRealQtyToggle = (checked: boolean) => {
    if (checked) setReportQuantityMode('real');
  };
  const handleReportAvailableQtyToggle = (checked: boolean) => {
    if (checked) setReportQuantityMode('available');
  };
  const isReportFullscreenActive = isReportFullscreen || isReportFullscreenFallback;
  const toggleReportFullscreen = async () => {
    if (isReportFullscreenFallback) {
      setIsReportFullscreenFallback(false);
      return;
    }
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } finally {
        setIsReportFullscreen(false);
      }
      return;
    }
    const element = reportFullscreenRef.current;
    if (!element) return;
    if (element.requestFullscreen) {
      try {
        await element.requestFullscreen();
        setIsReportFullscreen(true);
        return;
      } catch {
        // Fall back to an in-app maximized table when browser fullscreen is blocked.
      }
    }
    setIsReportFullscreenFallback(true);
  };
  const reportColumns = [
    showReportIndex2 ? 'Indeks 2 / Material' : 'Material',
    ...visibleReportModes.map((mode) => `ERP ${currentReportDateLabel} (${mode.shortLabel})`),
    `Spis ${currentReportDateLabel}`,
    ...visibleReportModes.map((mode) => `Roznica ${currentReportDateLabel} (${mode.shortLabel})`),
    ...reportHistoryDateLabels.flatMap((dateLabel) =>
      visibleReportModes.map((mode) => `Roznica ${dateLabel} (${mode.shortLabel})`)
    ),
    'Jedn.'
  ];
  const renderReportMaterialCell = (row: (typeof reportRows)[number]) => {
    const grindQty = pendingGrindQtyByMaterial.get(grindingMaterialKey(row.name, row.unit, normalizeCatalogNameKey)) ?? 0;
    const materialName = showReportIndex2 ? (
      <span className="flex min-w-0 items-baseline gap-3">
        <span className="w-[100px] shrink-0 break-all text-xs font-semibold text-dim" title="Indeks 2">
          {resolveReportIndex2(row.name, row.unit) || '—'}
        </span>
        <span className="min-w-0 break-words">{row.name}</span>
      </span>
    ) : row.name;
    if (grindQty <= 0) return materialName;
    return (
      <div className="min-w-0 space-y-1">
        <div className="break-words">{materialName}</div>
        <div className={cn('text-xs font-semibold', isPieceGrindingUnit(row.unit)
          ? 'text-[color:color-mix(in_srgb,#a855f7_75%,var(--t-title))]'
          : 'text-[color:color-mix(in_srgb,#3b82f6_75%,var(--t-title))]')}>
          Do mielenia: {formatQty(grindQty)} {isPieceGrindingUnit(row.unit) ? 'szt.' : 'kg'}
        </div>
      </div>
    );
  };
  const getReportRowClassName = (row: Pick<(typeof reportRows)[number], 'name' | 'unit'>) => {
    if ((pendingGrindQtyByMaterial.get(grindingMaterialKey(row.name, row.unit, normalizeCatalogNameKey)) ?? 0) <= 0) return '';
    return isPieceGrindingUnit(row.unit)
      ? 'text-[var(--t-title)] border-[rgba(168,85,247,0.42)] bg-[linear-gradient(90deg,rgba(168,85,247,0.22),rgba(88,28,135,0.10))] !shadow-[inset_3px_0_0_#a855f7] hover:bg-[rgba(168,85,247,0.16)]'
      : 'text-[var(--t-title)] border-[rgba(59,130,246,0.42)] bg-[linear-gradient(90deg,rgba(59,130,246,0.22),rgba(29,78,216,0.10))] !shadow-[inset_3px_0_0_#3b82f6] hover:bg-[rgba(59,130,246,0.16)]';
  };
  const reportActionButtonBaseClassName =
    'report-action-button rounded-xl px-4 transition active:translate-y-px disabled:translate-y-0';
  const reportExportButtonClassName = cn(
    reportActionButtonBaseClassName,
    'report-action-button-export'
  );
  const reportFullscreenButtonClassName = cn(
    reportActionButtonBaseClassName,
    'report-action-button-fullscreen'
  );
  const reportTableRows = reportRows.map((row) => [
    renderReportMaterialCell(row),
    ...visibleReportModes.map((mode) =>
      formatQty(mode.key === 'real' ? row.currentRealErpQty : row.currentAvailableErpQty)
    ),
    formatQty(row.currentSpisQty),
    ...visibleReportModes.map((mode) =>
      formatSignedQty(mode.key === 'real' ? row.currentRealDiffQty : row.currentAvailableDiffQty)
    ),
    ...Array.from({ length: reportHistoryDateLabels.length }, (_, index) =>
      visibleReportModes.map((mode) =>
        formatDiffHistoryCell(
          mode.key === 'real' ? row.previousRealDiffs[index] : row.previousAvailableDiffs[index]
        )
      )
    ).flat(),
    row.unit
  ]);
  const selectedReportTableRows = selectedReportRows.map((row) => [
    renderReportMaterialCell(row),
    ...visibleReportModes.map((mode) =>
      formatQty(mode.key === 'real' ? row.currentRealErpQty : row.currentAvailableErpQty)
    ),
    formatQty(row.currentSpisQty),
    ...visibleReportModes.map((mode) =>
      formatSignedQty(mode.key === 'real' ? row.currentRealDiffQty : row.currentAvailableDiffQty)
    ),
    ...Array.from({ length: reportHistoryDateLabels.length }, (_, index) =>
      visibleReportModes.map((mode) =>
        formatDiffHistoryCell(
          mode.key === 'real' ? row.previousRealDiffs[index] : row.previousAvailableDiffs[index]
        )
      )
    ).flat(),
    row.unit
  ]);
  const dailyComparisonColumns = [
    'Material',
    ...visibleReportModes.map((mode) => `ERP ${currentReportDateLabel} (${mode.shortLabel})`),
    `Spis ${currentReportDateLabel}`,
    ...visibleReportModes.map((mode) => `Roznica ${currentReportDateLabel} (${mode.shortLabel})`),
    'Jedn.'
  ];
  const dailyComparisonRows = dailyComparison.map((row) => [
    row.name,
    ...visibleReportModes.map((mode) =>
      formatQty(mode.key === 'real' ? row.realErpQty : row.availableErpQty)
    ),
    formatQty(row.spisQty),
    ...visibleReportModes.map((mode) =>
      formatSignedQty(mode.key === 'real' ? row.realDiffQty : row.availableDiffQty)
    ),
    row.unit
  ]);

  const grindTargetOptions = useMemo(() => {
    const options = new Map<string, string>();
    const removed = new Set(removedGrindTargetSuggestions.map((item) => grindingTargetSuggestionKey(item.name)));
    grindTargetSourceMaterials
      .filter((material) => material.isActive)
      .forEach((material) => {
        const value = material.code.trim();
        const key = normalizeCatalogNameKey(value);
        if (key && !options.has(key)) options.set(key, value);
      });
    grindTasks.forEach((task) => {
      const value = task.targetMaterialName?.trim() ?? '';
      const key = normalizeCatalogNameKey(value);
      if (key && key !== normalizeCatalogNameKey(task.materialName) && !options.has(key)) options.set(key, value);
    });
    return [...options.values()].filter((name) => !removed.has(grindingTargetSuggestionKey(name)))
      .sort((a, b) => collator.compare(a, b));
  }, [grindTargetSourceMaterials, grindTasks, removedGrindTargetSuggestions]);
  const grindIdentifiersByName = useMemo(() => {
    const byName = new Map<string, Map<string, { indexCode2: string | null; code: string | null }>>();
    catalog.forEach((item) => {
      if (!isPieceGrindingUnit(item.unit)) return;
      const nameKey = normalizeCatalogNameKey(item.name);
      const code = item.indexCode?.trim() || null;
      const indexCode2 = getOriginalInventorySpisIndex2(code, item.indexCode2) || null;
      if (!nameKey || (!indexCode2 && !code)) return;
      const identifiers = byName.get(nameKey) ?? new Map<string, { indexCode2: string | null; code: string | null }>();
      identifiers.set(`${indexCode2 ?? ''}|${code ?? ''}`.toLowerCase(), { indexCode2, code });
      byName.set(nameKey, identifiers);
    });
    return new Map([...byName].map(([name, identifiers]) => [
      name,
      [...identifiers.values()].sort((left, right) =>
        collator.compare(left.code ?? '', right.code ?? '') || collator.compare(left.indexCode2 ?? '', right.indexCode2 ?? '')
      )
    ]));
  }, [catalog]);
  const grindMassByName = useMemo(() => {
    const indicesByName = new Map<string, Set<string>>();
    catalog.forEach((item) => {
      const key = normalizeCatalogNameKey(item.name);
      const index = item.indexCode?.trim();
      if (!key || !index) return;
      const indices = indicesByName.get(key) ?? new Set<string>();
      indices.add(index);
      indicesByName.set(key, indices);
    });
    const names = new Map<string, string>();
    grindTasks.filter((task) => isPieceGrindingUnit(task.unit)).forEach((task) => {
      names.set(normalizeCatalogNameKey(task.materialName), task.materialName);
    });
    if (grindDialogMaterial && isPieceGrindingUnit(grindDialogMaterial.unit)) {
      names.set(normalizeCatalogNameKey(grindDialogMaterial.name), grindDialogMaterial.name);
    }
    const estimates = new Map<string, GrindingMassMatch>();
    names.forEach((name, key) => {
      estimates.set(key, matchGrindingTechnologyMass(name, [...(indicesByName.get(key) ?? [])], grindingTechnologies));
    });
    return estimates;
  }, [catalog, grindDialogMaterial, grindTasks, grindingTechnologies]);
  const grindMassForName = (name: string): GrindingMassMatch =>
    grindMassByName.get(normalizeCatalogNameKey(name)) ?? { status: 'not-found' };
  const grindDocumentEstimatedKg = (tasks: typeof grindTasks) => {
    let totalKg = 0;
    for (const task of tasks) {
      const match = grindMassForName(task.materialName);
      if (match.status !== 'ready') return null;
      totalKg += match.kgPerPiece * task.qty;
    }
    return totalKg;
  };
  const grindTaskMassLabel = (task: OriginalInventoryGrindTask) => {
    if (isGrindingTechnologyLoading) return 'Wczytywanie technologii...';
    if (isGrindingTechnologyError) return 'Nie udało się wczytać technologii.';
    const match = grindMassForName(task.materialName);
    return match.status === 'ready'
      ? `Szacowany przemiał: ${formatGrindKg(match.kgPerPiece * task.qty)} kg (${formatGrindKg(match.kgPerPiece * 1000)} g/szt.)`
      : grindingMassUnavailableLabel(match);
  };
  const grindTargetSuggestions = useMemo(() => {
    if (!normalizeCatalogNameKey(grindTargetMaterial)) return grindTargetOptions.slice(0, 8);
    return grindTargetOptions
      .filter((option) => matchesCatalogSearch(grindTargetMaterial, option))
      .slice(0, 8);
  }, [grindTargetMaterial, grindTargetOptions]);
  const isVisibleGrindTask = (unit: string) => grindKind === 'details' ? isPieceGrindingUnit(unit) : !isPieceGrindingUnit(unit);
  const pendingGrindTasks = grindTasks.filter((task) => task.status !== 'DONE' && isVisibleGrindTask(task.unit));
  const doneGrindTasks = grindTasks.filter((task) => task.status === 'DONE' && isVisibleGrindTask(task.unit));
  const buildGrindDocuments = (
    tasks: typeof grindTasks,
    mode: 'pending' | 'done'
  ) => {
    const documents: Array<{
      key: string;
      targetMaterialName: string;
      tasks: typeof grindTasks;
      totalQty: number;
      createdAt: string;
      completedAt?: string | null;
      completedBy?: string | null;
    }> = [];
    const sorted = [...tasks].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || b.qty - a.qty);

    sorted.forEach((task) => {
      const savedTarget = task.targetMaterialName?.trim() ?? '';
      const missingDetailTarget = isMissingDetailGrindTarget(task);
      const targetMaterialName = missingDetailTarget
        ? `Nie wybrano docelowego przemiału · ${task.materialName}`
        : savedTarget || 'Brak docelowej kartoteki';
      const targetKey = normalizeCatalogNameKey(targetMaterialName) || targetMaterialName.toLowerCase();
      const doneKey = mode === 'done' ? `${task.completedAt ?? task.createdAt}|${task.completedBy ?? ''}` : '';
      const candidate =
        mode === 'pending'
          ? [...documents]
              .reverse()
              .find(
                (document) =>
                  normalizeCatalogNameKey(document.targetMaterialName) === targetKey &&
                  (grindKind === 'details' || document.totalQty + task.qty <= GRIND_DOCUMENT_KG_LIMIT)
              )
          : documents.find(
              (document) =>
                document.key === `${targetKey}|${doneKey}`
            );

      if (candidate) {
        candidate.tasks.push(task);
        candidate.totalQty += task.qty;
        return;
      }

      documents.push({
        key:
          mode === 'pending'
            ? `${targetKey}|${documents.filter((document) => normalizeCatalogNameKey(document.targetMaterialName) === targetKey).length + 1}`
            : `${targetKey}|${doneKey}`,
        targetMaterialName,
        tasks: [task],
        totalQty: task.qty,
        createdAt: task.createdAt,
        completedAt: task.completedAt,
        completedBy: task.completedBy
      });
    });

    return documents.sort((a, b) => {
      if (mode === 'done') {
        return String(b.completedAt ?? b.createdAt).localeCompare(String(a.completedAt ?? a.createdAt));
      }
      return a.createdAt.localeCompare(b.createdAt);
    });
  };
  const pendingGrindDocuments = buildGrindDocuments(pendingGrindTasks, 'pending');
  const doneGrindDocuments = buildGrindDocuments(doneGrindTasks, 'done');
  const parsedGrindQty = parseQtyInput(grindQty);
  const isGrindDialogDetail = isPieceGrindingUnit(grindDialogMaterial?.unit);
  const grindDialogMass = grindDialogMaterial && isGrindDialogDetail
    ? grindMassForName(grindDialogMaterial.name)
    : null;
  const grindQtyLimitMessage =
    isGrindDialogDetail && parsedGrindQty !== null && !Number.isSafeInteger(parsedGrindQty)
      ? 'Dla detalu wpisz pełną liczbę sztuk.'
      : parsedGrindQty !== null && isKilogramGrindingUnit(grindDialogMaterial?.unit) && parsedGrindQty > GRIND_DOCUMENT_KG_LIMIT * GRIND_DOCUMENT_BATCH_LIMIT
        ? `Jednorazowo można dodać maksymalnie ${GRIND_DOCUMENT_BATCH_LIMIT} dokumentów.`
        : '';
  const grindQuantityParts = parsedGrindQty !== null && Number.isFinite(parsedGrindQty) && parsedGrindQty > 0 && !grindQtyLimitMessage
    ? splitGrindingQuantity(parsedGrindQty, grindDialogMaterial?.unit ?? 'kg') : [];
  const grindSplitSummary = grindQuantityParts.length > 1
    ? `Podział: ${grindQuantityParts.slice(0, 4).map((qty) => `${formatQty(qty)} kg`).join(' + ')}${grindQuantityParts.length > 4 ? ` + … (${grindQuantityParts.length} części)` : ''}` : '';
  const openGrindDialog = (row: (typeof reportRows)[number]) => {
    if (!isKilogramGrindingUnit(row.unit) && !isPieceGrindingUnit(row.unit)) {
      toast({ title: `Mielenie obsługuje tylko kg i sztuki (ta pozycja ma jednostkę ${row.unit || 'brak'}).`, tone: 'error' });
      return;
    }
    setGrindDialogMaterial({
      name: row.name,
      unit: row.unit || 'kg',
      availableQty: row.currentAvailableErpQty
    });
    setGrindQty('');
    setGrindTargetMaterial('');
  };
  const closeGrindDialog = () => {
    if (addGrindTaskMutation.isPending) return;
    setGrindDialogMaterial(null);
    setGrindQty('');
    setGrindTargetMaterial('');
  };
  const handleAddGrindTask = () => {
    if (!grindDialogMaterial) return;
    if (addGrindTaskMutation.isPending) return;
    const isDetail = isPieceGrindingUnit(grindDialogMaterial.unit);
    const qty = parseQtyInput(grindQty);
    if (qty === null || !Number.isFinite(qty) || qty <= 0) {
      toast({ title: `Wpisz poprawną ilość ${isDetail ? 'sztuk' : 'kilogramów'}.`, tone: 'error' });
      return;
    }
    if (isDetail && !Number.isSafeInteger(qty)) {
      toast({ title: 'Dla detalu wpisz pełną liczbę sztuk.', tone: 'error' });
      return;
    }
    if (grindQtyLimitMessage) {
      toast({ title: grindQtyLimitMessage, tone: 'error' });
      return;
    }
    const targetMaterialName = grindTargetMaterial.trim();
    if (!targetMaterialName) {
      toast({ title: isDetail ? 'Wybierz docelowy przemiał dla detalu.' : 'Wybierz docelową kartotekę.', tone: 'error' });
      return;
    }
    if (isDetail && normalizeCatalogNameKey(targetMaterialName) === normalizeCatalogNameKey(grindDialogMaterial.name)) {
      toast({ title: 'Docelowy przemiał musi być inną kartoteką niż detal.', tone: 'error' });
      return;
    }
    addGrindTaskMutation.mutate({
      materialName: grindDialogMaterial.name,
      targetMaterialName,
      qty,
      unit: isDetail ? 'szt.' : 'kg',
      sourceReportDate: spisDate
    });
  };

  return (
    <div className="space-y-4">
      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="space-y-4">
        <TabsList className="grid w-full grid-cols-1 gap-2 rounded-none border-0 bg-transparent p-0 shadow-none sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <TabsTrigger
            value="spis"
            className={cn(
              originalInventoryTabTileClassName,
              'original-inventory-tab-spis'
            )}
          >
            <ClipboardList className={originalInventoryTabIconClassName} />
            <span>Spis</span>
          </TabsTrigger>
          <TabsTrigger
            value="kartoteki"
            className={cn(
              originalInventoryTabTileClassName,
              'original-inventory-tab-kartoteki'
            )}
          >
            <Search className={originalInventoryTabIconClassName} />
            <span>Kartoteki</span>
          </TabsTrigger>
          <TabsTrigger
            value="stany-erp"
            className={cn(
              originalInventoryTabTileClassName,
              'original-inventory-tab-stany-erp'
            )}
          >
            <Database className={originalInventoryTabIconClassName} />
            <span>Stany ERP</span>
          </TabsTrigger>
          <TabsTrigger
            value="raporty"
            className={cn(
              originalInventoryTabTileClassName,
              'original-inventory-tab-raporty'
            )}
          >
            <BarChart3 className={originalInventoryTabIconClassName} />
            <span>Raporty</span>
          </TabsTrigger>
          <TabsTrigger
            value="alerty"
            className={cn(
              originalInventoryTabTileClassName,
              'original-inventory-tab-alerty'
            )}
          >
            <AlertTriangle className={originalInventoryTabIconClassName} />
            <span>Alerty</span>
          </TabsTrigger>
          <TabsTrigger
            value="do-zmielenia"
            className={cn(
              originalInventoryTabTileClassName,
              'original-inventory-tab-do-zmielenia'
            )}
          >
            <Factory className={originalInventoryTabIconClassName} />
            <span>Do zmielenia</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="spis" className="space-y-4">
          <Card className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-dim">Spis rzeczywisty</p>
            <div className="flex flex-wrap items-end gap-4">
              <div>
                <label className="text-xs uppercase tracking-wide text-dim">Dzien spisu</label>
                <Input
                  type="date"
                  value={spisDate}
                  onChange={(event) => setSpisDate(event.target.value)}
                  className="min-h-[46px]"
                />
              </div>
              <p className="text-xs text-dim">Spis i raport dzienny liczone dla wybranego dnia (00:00-24:00).</p>
            </div>
            <form
              ref={entryFormRef}
              onSubmit={(event) => {
                event.preventDefault();
                handleAdd();
              }}
              className="grid gap-3 md:grid-cols-2 lg:grid-cols-6"
            >
              <div className="lg:col-span-2">
                <label className="text-xs uppercase tracking-wide text-dim">Hala</label>
                <SelectField
                  value={effectiveSelectedWarehouseId}
                  onChange={(event) => {
                    const warehouseId = event.target.value;
                    const warehouseName =
                      warehouseId === SILOS_SELECT_VALUE
                        ? 'Silosy'
                        : visibleWarehouses.find(
                            (warehouse) => warehouse.id === warehouseId
                          )?.name ?? '';
                    persistWarehouseValue(warehouseId, warehouseName);
                    setSelectedWarehouseId(warehouseId);
                    setSelectedWarehouseName(warehouseName);
                  }}
                  disabled={visibleWarehouses.length === 0 && activeSiloConfigs.length === 0}
                >
                  {!effectiveSelectedWarehouseId && <option value="">Wybierz hale</option>}
                  {visibleWarehouses.map((warehouse) => (
                    <option key={warehouse.id} value={warehouse.id}>
                      {warehouse.name}
                    </option>
                  ))}
                  <option value={SILOS_SELECT_VALUE}>Silosy</option>
                </SelectField>
              </div>
              {!isSilosSelected && (
              <>
              <div className="lg:col-span-2">
                <label className="text-xs uppercase tracking-wide text-dim">
                  Wyszukiwarka / nazwa / indeks 2
                </label>
                <OriginalInventoryNameSearch
                  value={form.name}
                  existingSuggestions={existingNameSuggestions}
                  inventoriedNames={inventoriedNameKeys}
                  erpIndexKeys={erpSuggestionIndexKeys}
                  inputRef={nameInputRef}
                  onCommit={applyNameToForm}
                  onSelect={applyNameSuggestionToForm}
                />
                {(matchingPalletSets.length > 0 || inventoryMode === 'pallets') && <div className="mt-2 space-y-2">
                  <div className="inline-flex max-w-full rounded-md border border-border p-1" role="group" aria-label="Sposób spisu">
                    {(['pallets', 'pieces'] as const).map((mode) => <button key={mode} type="button" aria-pressed={inventoryMode === mode} disabled={addPalletMutation.isPending}
                      className={cn('min-h-10 rounded px-3 py-2 text-sm font-semibold', inventoryMode === mode ? 'bg-[var(--brand)] text-black' : 'text-muted')}
                      onClick={() => selectInventoryMode(mode)}>{mode === 'pieces' ? 'Sztuki' : 'Zestawy paletowe'}</button>)}
                  </div>
                  {inventoryMode === 'pallets' && matchingPalletSets.length > 1 && <SelectField aria-label="Wariant zestawu paletowego" value={selectedPalletSet?.id ?? ''} onChange={(event) => setSelectedPalletSetId(event.target.value)}>
                    {matchingPalletSets.map((set) => <option key={set.id} value={set.id}>{set.name}</option>)}
                  </SelectField>}
                  {inventoryMode === 'pallets' && !selectedPalletSet && <p className="text-sm text-danger" role="alert">Zestaw jest niedostępny. Wybierz indeks ponownie.</p>}
                </div>}
                {matchedExisting && (
                  <p className="mt-1 text-xs text-dim">
                    Aktualnie spisane: {matchedExisting.total} {matchedExisting.unit}
                  </p>
                )}
                <SpisErpAvailability
                  name={form.name}
                  date={spisDate}
                  snapshot={matchedErpSnapshot ?? tableErpReference}
                  tableSourceIndex={tableErpReference?.sourceIndex}
                  hasTableRow={Boolean(matchedExisting && erpSnapshotMap.has(normalizeCatalogNameKey(form.name)))}
                  hasSnapshot={erpSnapshotEntries.length > 0}
                  loading={isErpSnapshotPending || (needsErpHintIdentity && isErpMaterialPending)}
                  error={isErpSnapshotError || (needsErpHintIdentity && isErpMaterialError)}
                  migrationRequired={erpSnapshotMigrationRequired}
                  reservationsLoading={isGrindTasksPending}
                  reservationsError={isGrindTasksError}
                  onRetry={() => {
                    void refetchErpSnapshot();
                    void refetchGrindTasks();
                    if (needsErpCatalogIdentity) void refetchErpMaterial();
                  }}
                />
              </div>
              <div>
                <label className="text-xs uppercase tracking-wide text-dim">{inventoryMode === 'pallets' ? 'Liczba pełnych zestawów' : 'Ilosc'}</label>
                <Input
                  ref={qtyInputRef}
                  value={form.qty}
                  onChange={(event) => setEntryQuantity(event.target.value)}
                  placeholder="0"
                  inputMode={inventoryMode === 'pallets' ? 'numeric' : 'decimal'}
                  className="min-h-[46px]"
                />
              </div>
              <div>
                <label className="text-xs uppercase tracking-wide text-dim">Jednostka</label>
                {inventoryMode === 'pallets' ? <div className="flex min-h-[46px] items-center text-sm font-semibold">zestaw paletowy</div> : <Input
                  value={form.unit}
                  onChange={(event) => setForm((prev) => ({ ...prev, unit: event.target.value }))}
                  placeholder="kg"
                  className="min-h-[46px]"
                />}
              </div>
              {inventoryMode === 'pallets' && selectedPalletSet && <div className="divide-y divide-border border-y border-border lg:col-span-6 md:col-span-2" aria-label="Zawartość zestawu">
                <p className="py-2 text-xs font-semibold text-muted">{palletPreview.length ? `DO SPISU: ${form.qty} ZESTAWÓW` : 'SKŁAD JEDNEGO ZESTAWU'}</p>
                {(palletPreview.length ? palletPreview : selectedPalletSet.components.map((item) => ({ ...item, total: item.qty }))).map((part) => <div key={part.catalogId} className="flex items-start justify-between gap-3 py-2 text-sm"><span className="min-w-0 break-words">{part.indexCode2 || part.indexCode} · {part.name}</span><strong className="shrink-0 text-title">{part.total} {part.unit}</strong></div>)}
              </div>}
              <div className="flex items-end justify-end lg:col-span-6">
                <Button
                  variant="secondary"
                  type="submit"
                  disabled={readOnly || addMutation.isPending || addPalletMutation.isPending || (inventoryMode === 'pallets' && !selectedPalletSet)}
                  className="w-full"
                >
                  {addPalletMutation.isPending ? 'Zapisywanie zestawu...' : inventoryMode === 'pallets' ? 'Dodaj zestawy do spisu' : matchedExisting ? 'Dodaj ilosc' : 'Dodaj wpis'}
                </Button>
              </div>
              </>
              )}
            </form>
          </Card>

          {!isSilosSelected && selectedFixedDeviceAreaId ? (
            <Card className="overflow-hidden p-0">
              <button
                type="button"
                className="flex min-h-[64px] w-full items-center justify-between gap-3 px-4 py-3 text-left"
                onClick={() => setFixedDevicesExpanded((current) => !current)}
                aria-expanded={fixedDevicesExpanded}
              >
                <span className="min-w-0">
                  <span className="block text-xs font-black uppercase tracking-wide text-brand">Stałe urządzenia hali</span>
                  <span className="mt-1 block text-sm text-muted">
                    {fixedDeviceDisplayEntryById.size} z {activeFixedDevicesForArea.length} potwierdzonych dla dnia {spisDate}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="rounded-full border border-border px-2.5 py-1 text-xs font-bold text-title">{selectedWarehouse?.name}</span>
                  {fixedDevicesExpanded ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
                </span>
              </button>
              {fixedDevicesExpanded ? (
                activeFixedDevicesForArea.length ? (
                  <div className="grid gap-3 border-t border-border p-3 sm:p-4 lg:grid-cols-2 xl:grid-cols-3">
                    {activeFixedDevicesForArea.map((device) => {
                      const entry = fixedDeviceDisplayEntryById.get(device.id);
                      const isEmpty = Boolean(entry) && entry!.qty <= 0.000001;
                      const isFull = Boolean(entry) && Math.abs(entry!.qty - device.fullQty) <= 0.000001;
                      const isManual = Boolean(entry) && !isEmpty && !isFull;
                      const persistedEntry = fixedDeviceEntryById.get(device.id);
                      const deviceReadOnly = readOnly || Boolean(persistedEntry && persistedEntry.canModify !== true);
                      const isRemoving = removeEntryMutation.isPending && removeEntryMutation.variables === persistedEntry?.id;
                      const isSaving = (entry?.saving ?? false) || isRemoving;
                      const isEditing = editingFixedDeviceId === device.id;
                      const statusLabel = !entry ? 'Niepotwierdzone' : isFull ? 'Pełny' : isEmpty ? 'Pusty' : `${formatQty(entry.qty)} ${entry.unit}`;
                      return <div key={device.id} className={cn('space-y-3 rounded-2xl border p-4 transition-[border-color,background-color,box-shadow] duration-150', entry ? 'border-[rgba(34,197,94,0.8)] bg-[rgba(34,197,94,0.13)] shadow-[0_0_0_1px_rgba(34,197,94,0.28),0_0_28px_rgba(34,197,94,0.27),inset_0_0_24px_rgba(34,197,94,0.09)]' : 'border-border bg-[var(--surface-faint)]')}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-[11px] font-black uppercase tracking-wide text-brand">{fixedInventoryDeviceTypeLabel(device.type)}</p>
                            <h3 className="mt-1 break-words text-lg font-black text-title">{device.name}</h3>
                            {device.location ? <p className="mt-1 text-xs text-muted">{device.location}</p> : null}
                          </div>
                          <span aria-live="polite" className={cn('shrink-0 rounded-full border px-2.5 py-1 text-xs font-black', entry ? 'border-[rgba(34,197,94,0.55)] bg-[rgba(34,197,94,0.08)] text-success' : 'border-border text-muted')}>
                            {entry ? <Check className="mr-1 inline h-3.5 w-3.5" /> : null}{statusLabel}{isSaving ? <span className="ml-1 opacity-75">· {isRemoving ? 'cofam' : 'zapisuję'}</span> : null}
                          </span>
                        </div>
                        <div className="rounded-xl border border-border bg-[rgba(255,255,255,0.025)] p-3">
                          <p className="catalog-label break-words text-lg font-black leading-snug">{device.materialName}</p>
                          <p className="mt-3 text-xl font-black leading-none text-title sm:text-2xl">
                            {entry && !isFull ? 'Potwierdzona ilość:' : 'Pełne urządzenie:'}{' '}
                            <span className={cn('tabular-nums', entry && 'catalog-label [text-shadow:0_0_18px_rgba(255,106,0,0.62)]')}>
                              {formatQty(entry?.qty ?? device.fullQty)} {entry?.unit ?? device.unit}
                            </span>
                          </p>
                          {isManual ? <p className="mt-2 text-xs font-semibold text-muted">Pełna pojemność: {formatQty(device.fullQty)} {device.unit}</p> : null}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <Button type="button" variant={isFull ? 'secondary' : 'outline'} className="min-h-[44px] px-2" aria-pressed={isFull} disabled={deviceReadOnly || isSaving} onClick={() => {
                            if (deviceReadOnly) return;
                            if (!isFull) {
                              handleSaveFixedDevice(device, device.fullQty, 'full');
                              return;
                            }
                            if (!persistedEntry) return;
                            removeEntryMutation.mutate(persistedEntry.id, {
                              onSuccess: () => {
                                queryClient.setQueryData<OriginalInventoryEntry[]>(
                                  getOriginalInventorySpisEntriesQueryKey(spisDate),
                                  (current) => current?.filter((item) => item.id !== persistedEntry.id)
                                );
                              }
                            });
                          }}>Pełny</Button>
                          <Button type="button" variant={isManual || isEditing ? 'secondary' : 'outline'} className="min-h-[44px] px-2" title="Wpisz dokładną ilość" aria-label={`Wpisz dokładną ilość dla ${device.name}`} aria-pressed={isManual || isEditing} disabled={deviceReadOnly || isSaving} onClick={() => {
                            setEditingFixedDeviceId(isEditing ? null : device.id);
                            setFixedDeviceQtyDrafts((current) => ({ ...current, [device.id]: current[device.id] ?? String(entry?.qty ?? '') }));
                          }}><PencilLine className="h-4 w-4" /><span className="sr-only">Ilość</span></Button>
                        </div>
                        {isEditing ? <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 border-t border-border pt-3">
                          <Input value={fixedDeviceQtyDrafts[device.id] ?? ''} inputMode="decimal" placeholder={`Powyżej 0 do ${device.fullQty} kg`} autoFocus onChange={(event) => setFixedDeviceQtyDrafts((current) => ({ ...current, [device.id]: event.target.value }))} />
                          <Button type="button" disabled={deviceReadOnly || isSaving} onClick={() => handleSaveFixedDevice(device, parseQtyInput(fixedDeviceQtyDrafts[device.id] ?? ''), 'manual')}>Zapisz</Button>
                        </div> : null}
                      </div>;
                    })}
                  </div>
                ) : (
                  <p className="border-t border-border px-4 py-5 text-sm text-muted">Brak aktywnych urządzeń dla tej hali. Dodaj je w kaflu „Ustawienia” modułu Planowanie zapotrzebowania.</p>
                )
              ) : null}
            </Card>
          ) : null}

          {isSilosSelected ? (
            activeSiloConfigs.length === 0 ? (
              <EmptyState
                title="Brak aktywnych silosow"
                description="Admin musi najpierw dodac komory silosow w zarzadzaniu modulem."
              />
            ) : (
              <div className="grid gap-3 lg:grid-cols-2">
                {activeSiloConfigs.map((config) => {
                  const siloReadOnly = readOnly || Boolean(siloEntryMap.get(config.id) && siloEntryMap.get(config.id)?.canModify !== true);
                  const draft = getSiloDraft(config.id);
                  const percent = parseQtyInput(draft.percent);
                  const calculatedQty =
                    percent === null && !draft.hopperPresent
                      ? siloEntryMap.get(config.id)?.calculatedQty ?? 0
                      : Math.round(
                          ((percent ?? 0) * config.percentKg + (draft.hopperPresent ? config.hopperKg : 0)) * 1000
                        ) / 1000;
                  const fillPercent = Math.max(0, Math.min(100, percent ?? 0));
                  return (
                    <Card key={config.id} className="space-y-3 p-3 sm:p-4">
                      <div className="grid gap-3 border-b border-border pb-3 min-[430px]:grid-cols-[minmax(0,1fr)_70px] min-[430px]:items-center">
                        <div className="min-w-0">
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-dim">Komora</p>
                          <h3 className="mt-0.5 text-xl font-semibold leading-tight text-title">
                            {config.chamber}
                          </h3>
                          <p className="mt-1 break-words text-sm font-semibold leading-snug text-[var(--brand)]">
                            {config.materialName}
                          </p>
                        </div>
                        <div className="mx-auto flex w-[66px] flex-col items-center gap-1">
                          <div className="relative h-[96px] w-[54px]">
                            <div className="absolute left-1/2 top-0 h-[66px] w-[46px] -translate-x-1/2 overflow-hidden rounded-t-md border border-[rgba(180,190,205,0.42)] bg-[linear-gradient(90deg,rgba(210,218,230,0.20),rgba(210,218,230,0.055),rgba(210,218,230,0.16))] shadow-[inset_0_0_12px_rgba(0,0,0,0.42)]">
                              <div
                                className="absolute inset-x-0 bottom-0 bg-[linear-gradient(180deg,#ffbd73,#ff7a1a)] shadow-[0_0_12px_rgba(255,106,0,0.35)] transition-[height] duration-300"
                                style={{ height: `${fillPercent}%` }}
                              />
                              <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(255,255,255,0.12),transparent_34%,transparent_70%,rgba(0,0,0,0.18))]" />
                              <div className="absolute inset-y-0 left-[12px] w-px bg-[rgba(255,255,255,0.08)]" />
                              <div className="absolute inset-y-0 right-[12px] w-px bg-[rgba(0,0,0,0.20)]" />
                            </div>
                            <div className="absolute left-1/2 top-[65px] h-[27px] w-[46px] -translate-x-1/2 overflow-hidden [clip-path:polygon(0_0,100%_0,60%_100%,40%_100%)] border-x border-t border-[rgba(180,190,205,0.42)] bg-[linear-gradient(90deg,rgba(210,218,230,0.18),rgba(210,218,230,0.045),rgba(210,218,230,0.14))] shadow-[inset_0_0_9px_rgba(0,0,0,0.42)]">
                              <div
                                className="absolute inset-x-0 bottom-0 bg-[linear-gradient(180deg,#ffbd73,#ff7a1a)] shadow-[0_0_12px_rgba(255,106,0,0.34)] transition-[height] duration-300"
                                style={{ height: draft.hopperPresent ? '100%' : '0%' }}
                              />
                              <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(255,255,255,0.10),transparent_38%,rgba(0,0,0,0.20))]" />
                            </div>
                            <div className="absolute bottom-[1px] left-1/2 h-2 w-4 -translate-x-1/2 rounded-b-sm border border-[rgba(180,190,205,0.42)] bg-[rgba(210,218,230,0.08)]" />
                          </div>
                          <span className="text-[11px] font-black tabular-nums text-[var(--brand)]">
                            {Math.round(fillPercent)}%
                          </span>
                        </div>
                      </div>

                      <div className="grid gap-2">
                        <div>
                          <label className="text-[11px] uppercase tracking-wide text-dim">
                            Procent w komorze
                          </label>
                          <Input
                            value={draft.percent}
                            onChange={(event) => updateSiloDraft(config.id, { percent: event.target.value })}
                            placeholder="np. 80"
                            inputMode="decimal"
                            max={100}
                            disabled={siloReadOnly}
                            className="min-h-[42px]"
                          />
                        </div>
                        <div className="grid grid-cols-3 gap-1.5 min-[380px]:gap-2">
                          <div className="flex min-h-[44px] flex-col justify-center rounded-lg border border-[rgba(255,122,26,0.26)] bg-[rgba(255,122,26,0.07)] px-2 py-1.5 text-center">
                            <p className="text-[9px] font-semibold uppercase tracking-wide text-dim">
                              Wychodzi
                            </p>
                            <p className="mt-0.5 text-base font-black leading-none text-[var(--brand)]">
                              {formatQty(calculatedQty)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => updateSiloDraft(config.id, { hopperPresent: !draft.hopperPresent })}
                            disabled={siloReadOnly}
                            className="flex min-h-[44px] min-w-0 items-center justify-center gap-1 rounded-lg border border-border bg-[rgba(255,255,255,0.025)] px-1 text-[11px] font-semibold text-body min-[380px]:gap-1.5 min-[380px]:text-xs"
                          >
                            <span
                              className={`relative h-6 w-10 shrink-0 rounded-full border transition ${
                                draft.hopperPresent
                                  ? 'border-[rgba(255,122,26,0.95)] bg-[linear-gradient(180deg,rgba(255,186,122,0.55),rgba(255,122,26,0.55))]'
                                  : 'border-[rgba(255,122,26,0.45)] bg-[rgba(10,10,12,0.65)]'
                              }`}
                            >
                              <span
                                className={`absolute top-1 h-4 w-4 rounded-full bg-[rgba(255,255,255,0.9)] shadow-[0_2px_6px_rgba(0,0,0,0.45)] transition ${
                                  draft.hopperPresent ? 'left-[19px] bg-[#FF7A1A]' : 'left-1'
                                }`}
                              />
                            </span>
                            <span className="whitespace-nowrap">Lejek</span>
                          </button>
                          <Button
                            onClick={() => handleSaveSilo(config.id)}
                            disabled={siloReadOnly || saveSiloMutation.isPending}
                            className="min-h-[44px] w-full min-w-0 px-1.5 text-sm min-[380px]:px-2"
                          >
                            Zapisz
                          </Button>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )
          ) : isLoading ? (
            <p className="text-sm text-dim">Wczytywanie...</p>
          ) : (
            <Card className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-dim">
                  Spis dnia {spisDate}
                </p>
                <Button
                  variant="secondary"
                  onClick={() => {
                    void handleExportInventoryByLocation();
                  }}
                  disabled={inventoryExportRows.length === 0 || isExportingInventory}
                >
                  <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                  <span>Eksportuj spis do Excel</span>
                </Button>
              </div>
              <DataTable
                columns={['Nazwa', 'Suma', 'ERP rzecz.', 'ERP dysp.', 'Jedn.', 'Hale', 'Kto']}
                rows={materialGroupList.map((group) => {
                  return [
                    <span
                      key={`${group.key}-name`}
                      className="text-sm font-semibold transition"
                      style={{ color: 'var(--brand)' }}
                    >
                      {group.name}
                    </span>,
                    group.total,
                    group.erpRealQty ?? '-',
                    group.erpAvailableQty ?? '-',
                    group.unit,
                    group.halls || '-',
                    group.lastUser
                  ];
                })}
                onRowClick={(rowIndex) => {
                  const group = materialGroupList[rowIndex];
                  if (!group) return;
                  const nextKey = expandedMaterialKey === group.key ? null : group.key;
                  setExpandedMaterialKey(nextKey);
                  if (nextKey) {
                    setQuickQty('');
                    setQuickWarehouseId(effectiveSelectedWarehouseId || '');
                  }
                }}
                renderRowDetails={(rowIndex) => {
                  const group = materialGroupList[rowIndex];
                  if (!group || expandedMaterialKey !== group.key || !selectedGroup) {
                    return null;
                  }
                  return (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-xs font-semibold uppercase tracking-wide text-dim">
                            Wybrany material
                          </p>
                          <p className="text-lg font-semibold text-title">{selectedGroup.name}</p>
                          <p className="text-xs text-dim">
                            ERP na dzien {spisDate}: stan rzeczywisty{' '}
                            {formatQty(erpSnapshotMap.get(selectedGroup.key)?.realQty ?? 0)}{' '}
                            {erpSnapshotMap.get(selectedGroup.key)?.unit ?? selectedGroup.unit}, stan do
                            dyspozycji{' '}
                            {formatQty(erpSnapshotMap.get(selectedGroup.key)?.availableQty ?? 0)}{' '}
                            {erpSnapshotMap.get(selectedGroup.key)?.unit ?? selectedGroup.unit}
                          </p>
                          {historyLine && (
                            <p className="text-xs text-dim">Historia: {historyLine}</p>
                          )}
                        </div>
                        <Button variant="outline" onClick={() => setExpandedMaterialKey(null)}>
                          Zamknij
                        </Button>
                      </div>

                      <form
                        onSubmit={(event) => {
                          event.preventDefault();
                          handleQuickAdd();
                        }}
                        className="grid gap-3 md:grid-cols-3"
                      >
                        <div>
                          <label className="text-xs uppercase tracking-wide text-dim">
                            Dopisz ilosc
                          </label>
                          <Input
                            value={quickQty}
                            onChange={(event) => setQuickQty(event.target.value)}
                            placeholder="0"
                            inputMode="decimal"
                            className="min-h-[46px]"
                          />
                        </div>
                        <div>
                          <label className="text-xs uppercase tracking-wide text-dim">Hala</label>
                          <SelectField
                            value={quickWarehouseId || effectiveSelectedWarehouseId}
                            onChange={(event) => setQuickWarehouseId(event.target.value)}
                            disabled={visibleWarehouses.length === 0}
                          >
                            {!quickWarehouseId && !effectiveSelectedWarehouseId && (
                              <option value="">Wybierz hale</option>
                            )}
                            {visibleWarehouses.map((warehouse) => (
                              <option key={warehouse.id} value={warehouse.id}>
                                {warehouse.name}
                              </option>
                            ))}
                          </SelectField>
                        </div>
                        <div className="flex items-end">
                          <Button type="submit" disabled={addMutation.isPending} className="w-full">
                            Dopisz do materialu
                          </Button>
                        </div>
                      </form>

                      <DataTable
                        columns={['Data', 'Ilosc', 'Jedn.', 'Hala', 'Kto', 'Akcje']}
                        rows={selectedEntries.map((entry) => {
                          const canModifyEntry = !readOnly && entry.canModify === true;
                          const draft = {
                            qty: editDrafts[entry.id]?.qty ?? String(entry.qty),
                            warehouseId: editDrafts[entry.id]?.warehouseId ?? entry.warehouseId
                          };
                          const isFixedDeviceEntry = String(entry.sourceType ?? '').toUpperCase() === FIXED_INVENTORY_DEVICE_SOURCE_TYPE;
                          const palletSource = parsePalletSource(entry.sourceId);
                          return [
                            new Date(entry.at).toLocaleString('pl-PL'),
                            isFixedDeviceEntry || palletSource || !canModifyEntry ? <span key={`${entry.id}-qty-fixed`} className="font-black text-title">{entry.qty}{palletSource && <span className="mt-1 block text-xs font-normal text-muted">{entry.qty / palletSource.qtyPerSet} zest. paletowych</span>}</span> : <Input
                              key={`${entry.id}-qty`}
                              value={draft.qty}
                              onChange={(event) =>
                                updateEditDraft(entry.id, { qty: event.target.value })
                              }
                              inputMode="decimal"
                              className="min-h-[40px] w-28"
                            />,
                            entry.unit,
                            isFixedDeviceEntry || palletSource || !canModifyEntry ? <span key={`${entry.id}-warehouse-fixed`} className="text-sm font-semibold text-title">{warehouseNameMap.get(entry.warehouseId) ?? entry.warehouseId}</span> : <SelectField
                              key={`${entry.id}-warehouse`}
                              value={draft.warehouseId}
                              onChange={(event) =>
                                updateEditDraft(entry.id, { warehouseId: event.target.value })
                              }
                            >
                              {visibleWarehouses.map((warehouse) => (
                                <option key={warehouse.id} value={warehouse.id}>
                                  {warehouse.name}
                                </option>
                              ))}
                            </SelectField>,
                            entry.user,
                            palletSource ? <Button key={`${entry.id}-pallet`} variant="outline" onClick={() => setEditingPalletBatchId(palletSource.batchId)}>{canModifyEntry ? 'Edytuj zestaw' : 'Pokaż zestaw'}</Button> : !canModifyEntry ? <span key={`${entry.id}-owner`} className="text-xs text-muted">Tylko autor może zmienić wpis</span> : isFixedDeviceEntry ? <span key={`${entry.id}-actions-fixed`} className="rounded-full border border-border px-2.5 py-1 text-xs font-semibold text-muted">Edytuj w kaflu urządzenia</span> : <div key={`${entry.id}-actions`} className="flex items-center gap-2">
                              <Button
                                variant="secondary"
                                onClick={() => handleEditSave(entry.id)}
                                disabled={updateMutation.isPending}
                              >
                                Zapisz
                              </Button>
                              <Button
                                variant="outline"
                                onClick={() => handleRemoveEntry(entry.id, entry.name)}
                                disabled={removeEntryMutation.isPending}
                                className="h-8 w-8 border-[rgba(170,24,24,0.45)] text-danger hover:bg-[color:color-mix(in_srgb,var(--danger)_14%,transparent)]"
                              >
                                X
                              </Button>
                            </div>
                          ];
                        })}
                      />
                    </div>
                  );
                }}
              />
            </Card>
          )}
          {editingPalletBatchId && <PalletInventoryEditor key={editingPalletBatchId} batchId={editingPalletBatchId} entries={entries} warehouses={visibleWarehouses} readOnly={readOnly || entries.filter(entry => parsePalletSource(entry.sourceId)?.batchId === editingPalletBatchId).some(entry => entry.canModify !== true)}
            onClose={() => setEditingPalletBatchId(null)} onSaved={() => { duringWriteRefresh(() => queryClient.invalidateQueries({ queryKey: ['spis-oryginalow'] })); toast({ title: 'Zaktualizowano cały wpis zestawu', tone: 'success' }); }} />}
        </TabsContent>

        <TabsContent value="kartoteki" className="hidden">
          <Card className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-dim">Integracja ERP</p>
            <p className="text-sm text-dim">
              Kartoteki sa pobierane z ERP, ale mozesz tez recznie dograc brakujace pozycje
              z pliku CSV/XLS/XLSX.
            </p>
            {erpSourceUnavailable && (
              <p className="text-xs text-dim">
                Zrodlo ERP nie jest skonfigurowane. Import lokalny i lista recznie wgranych
                kartotek nadal dzialaja.
              </p>
            )}
            {readOnly && (
              <p className="text-xs text-danger">
                To konto ma tylko podglad. Import kartotek wymaga prawa zapisu w module
                Planowanie zapotrzebowania.
              </p>
            )}
            {catalogErrorCode && (
              <p className="text-xs text-danger">
                Blad zrodla ERP: {catalogErrorCode}
              </p>
            )}
            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
              <div className="space-y-1">
                <label className="text-xs uppercase tracking-wide text-dim">
                  Import kartotek
                </label>
                <Input
                  key={catalogImportInputKey}
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  onChange={(event) => {
                    const file = event.target.files?.[0] ?? null;
                    void handleCatalogFileChange(file);
                  }}
                  disabled={readOnly || catalogImportPreparing || importCatalogMutation.isPending}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  onClick={handleCatalogImport}
                  disabled={
                    readOnly ||
                    catalogImportPreparing ||
                    importCatalogMutation.isPending ||
                    catalogImportItems.length === 0
                  }
                >
                  Wgraj kartoteki
                </Button>
                {catalogImportFileName && (
                  <Button variant="outline" onClick={resetCatalogImportState}>
                    Wyczyść
                  </Button>
                )}
              </div>
            </div>
            {catalogImportSummary && (
              <div className="rounded-lg border border-border bg-surface2 p-3 text-sm text-body">
                Plik: <span className="font-semibold">{catalogImportFileName}</span> | odczytano:{' '}
                {catalogImportSummary.parsed} | do importu: {catalogImportSummary.toImport}
              </div>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="kartoteki" className="space-y-4">
          <Card className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-dim">Integracja ERP</p>
            <p className="text-sm text-dim">
              Kartoteki sa pobierane z ERP, ale mozesz tez recznie dograc brakujace pozycje
              z pliku CSV/XLS/XLSX.
            </p>
            {erpSourceUnavailable && (
              <p className="text-xs text-dim">
                Zrodlo ERP nie jest skonfigurowane. Import lokalny i lista recznie wgranych
                kartotek nadal dzialaja.
              </p>
            )}
            {readOnly && (
              <p className="text-xs text-danger">
                To konto ma tylko podglad. Import kartotek wymaga prawa zapisu w module
                Planowanie zapotrzebowania.
              </p>
            )}
            {catalogErrorCode && (
              <p className="text-xs text-danger">
                Blad zrodla ERP: {catalogErrorCode}
              </p>
            )}
            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
              <div className="space-y-1">
                <label className="text-xs uppercase tracking-wide text-dim">
                  Import kartotek
                </label>
                <Input
                  key={catalogImportInputKey}
                  type="file"
                  accept=".csv,.xls,.xlsx"
                  onChange={async (event) => {
                    const file = event.target.files?.[0] ?? null;
                    await handleCatalogFileChange(file);
                  }}
                  disabled={readOnly || catalogImportPreparing || importCatalogMutation.isPending}
                />
                {catalogImportFileName && (
                  <p className="text-xs text-dim">Wybrany plik: {catalogImportFileName}</p>
                )}
                {catalogImportPreparing && (
                  <p className="text-xs text-dim">Analiza pliku...</p>
                )}
                {catalogImportSummary && (
                  <p className="text-xs text-dim">
                    W pliku: {catalogImportSummary.parsed}. Do importu: {catalogImportSummary.toImport}.
                  </p>
                )}
                {importCatalogMutation.isPending && (
                  <p className="text-xs text-dim">Wgrywanie pliku...</p>
                )}
              </div>
              <Button
                variant="secondary"
                onClick={handleCatalogImport}
                disabled={
                  readOnly ||
                  catalogImportPreparing ||
                  catalogImportItems.length === 0 ||
                  importCatalogMutation.isPending
                }
              >
                {importCatalogMutation.isPending ? 'Wgrywanie...' : 'Wgraj kartoteki'}
              </Button>
            </div>
            <section aria-label="Struktura pliku kartotek" className="min-w-0 space-y-2 border-t border-border pt-3">
              <h3 className="text-sm font-semibold text-title">Struktura pliku Excel</h3>
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full min-w-[720px] text-left text-xs">
                  <thead className="bg-surface2 text-title">
                    <tr className="border-b border-border">
                      <th scope="col" className="px-3 py-2 font-semibold">
                        <span className="mb-1 block text-dim">A: Indeks 1</span>
                        Indeks [+]
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold">
                        <span className="mb-1 block text-dim">B: Indeks 2</span>
                        Indeks 2
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold">
                        <span className="mb-1 block text-dim">C: Nazwa</span>
                        Nazwa artykułu (materiału)
                      </th>
                      <th scope="col" className="px-3 py-2 font-semibold">
                        <span className="mb-1 block text-dim">D: Jednostka</span>
                        J.M.
                      </th>
                    </tr>
                  </thead>
                  <tbody className="text-body">
                    <tr>
                      <td className="px-3 py-2">M-1-TW-BSHL-5607-00</td>
                      <td className="px-3 py-2">527-002</td>
                      <td className="px-3 py-2">HOSTACOM M2 N01 L304698</td>
                      <td className="px-3 py-2">kg</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-dim">
                Wiersz 1: nagłówki kolumn. Kolejne wiersze: kartoteki, jak w przykładzie powyżej.
                {' '}Indeks 1, nazwa i jednostka są wymagane. Indeks 2 może być pusty.
              </p>
            </section>
            <div className="rounded-xl border border-[rgba(255,122,26,0.35)] bg-[rgba(255,122,26,0.08)] p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-dim">
                Pole dla kolejnego programisty
              </p>
              <p className="mt-2 whitespace-pre-line font-mono text-xs text-body">
                {ERP_ORIGINALS_INTEGRATION_PLACEHOLDER}
              </p>
            </div>
          </Card>

          <Card className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-dim">
              Kartoteki (ERP + recznie wgrane)
            </p>
            <Input
              value={catalogSearch}
              onChange={(event) => setCatalogSearch(event.target.value)}
              placeholder="Szukaj po nazwie lub indeksie"
            />
            <DataTable
              columns={['Nazwa', 'Indeks 1', 'Indeks 2', 'Mag.', 'Jedn.', 'Utworzono']}
              rows={catalogTableRows}
            />
            <div className="flex flex-col gap-2 text-xs text-dim sm:flex-row sm:items-center sm:justify-between">
              <span>
                Pokazano {visibleCatalogRows.length} z {filteredCatalog.length} kartotek.
              </span>
              {hasMoreCatalogRows && (
                <Button
                  variant="outline"
                  onClick={() =>
                    setCatalogVisibleCount((count) => count + CATALOG_TABLE_INCREMENT)
                  }
                >
                  Pokaz kolejne
                </Button>
              )}
            </div>
          </Card>
        </TabsContent>

        <TabsContent value="stany-erp" className="space-y-4">
          <Card className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-dim">Stany ERP</p>
            <p className="text-sm text-dim">
              Wgraj dzienny snapshot stanow z ERP. Snapshot jest jeden na wybrany dzien i nadpisuje
              poprzedni import z tego samego dnia.
              {' '}Nowe kartoteki z poprawnym indeksem są dopisywane na stałe do bazy.
            </p>
            {erpSnapshotMigrationRequired && (
              <p className="text-xs text-danger">
                Brakuje migracji bazy dla stanow ERP. Uruchom plik `supabase/04_spis_rzeczywisty_i_stany_erp.sql`.
              </p>
            )}
            {readOnly && (
              <p className="text-xs text-danger">
                To konto ma tylko podglad. Import stanow ERP wymaga prawa zapisu w module
                Planowanie zapotrzebowania.
              </p>
            )}
            <div className="grid gap-3 md:grid-cols-[220px_minmax(0,1fr)_auto] md:items-end">
              <div>
                <label className="text-xs uppercase tracking-wide text-dim">Dzien snapshotu</label>
                <Input
                  type="date"
                  value={spisDate}
                  onChange={(event) => setSpisDate(event.target.value)}
                  className="min-h-[46px]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs uppercase tracking-wide text-dim">
                  Import stanow ERP (kolumna A: nazwa, kolumna B: stan do dyspozycji ERP, kolumna C:
                  stan rzeczywisty ERP, kolumna D: jednostka, kolumna E: indeks — wymagany do dodania kartoteki; PDF: nazwa + stan
                  rzeczywisty + stan do dyspozycji)
                </label>
                <Input
                  key={erpSnapshotImportInputKey}
                  type="file"
                  accept=".csv,.xls,.xlsx,.pdf"
                  onChange={async (event) => {
                    const file = event.target.files?.[0] ?? null;
                    await handleErpSnapshotFileChange(file);
                  }}
                  disabled={
                    readOnly ||
                    erpSnapshotMigrationRequired ||
                    erpSnapshotImportPreparing ||
                    importErpSnapshotMutation.isPending
                  }
                />
                {erpSnapshotImportFileName && (
                  <p className="text-xs text-dim">Wybrany plik: {erpSnapshotImportFileName}</p>
                )}
                {erpSnapshotImportPreparing && (
                  <p className="text-xs text-dim">Analiza pliku stanow ERP...</p>
                )}
                {erpSnapshotImportSummary && (
                  <p className="text-xs text-dim">
                    {erpSnapshotImportSummary.parsed === null
                      ? `PDF gotowy do importu. Aktualnie zapisane dla dnia ${spisDate}: ${erpSnapshotImportSummary.currentRows}.`
                      : `W pliku: ${erpSnapshotImportSummary.parsed}. Aktualnie zapisane dla dnia ${spisDate}: ${erpSnapshotImportSummary.currentRows}.`}
                  </p>
                )}
                {importErpSnapshotMutation.isPending && (
                  <p className="text-xs text-dim">Wgrywanie snapshotu ERP...</p>
                )}
                {lastErpCatalogSync && (
                  <ErpCatalogImportNotice result={lastErpCatalogSync.result} date={lastErpCatalogSync.date} />
                )}
              </div>
              <div className="flex items-end gap-3">
                <Button
                  variant="secondary"
                  onClick={handleErpSnapshotImport}
                  disabled={
                    readOnly ||
                    erpSnapshotMigrationRequired ||
                    erpSnapshotImportPreparing ||
                    !erpSnapshotImportFile ||
                    importErpSnapshotMutation.isPending
                  }
                >
                  {importErpSnapshotMutation.isPending ? 'Wgrywanie...' : 'Wgraj stany ERP'}
                </Button>
                <Button
                  variant="outline"
                  onClick={resetErpSnapshotImportState}
                  disabled={
                    readOnly ||
                    !erpSnapshotImportFile ||
                    erpSnapshotImportPreparing ||
                    importErpSnapshotMutation.isPending
                  }
                >
                  Usun wybrany plik
                </Button>
                <Button
                  variant="outline"
                  onClick={() => removeErpSnapshotMutation.mutate(spisDate)}
                  disabled={
                    readOnly ||
                    erpSnapshotMigrationRequired ||
                    erpSnapshotEntries.length === 0 ||
                    removeErpSnapshotMutation.isPending
                  }
                >
                  Usun wgrany plik i stany dnia
                </Button>
              </div>
            </div>
            {currentErpSnapshotMeta && (
              <div className="rounded-xl border border-border bg-surface2 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-dim">
                  Aktualnie wgrany snapshot dnia
                </p>
                <p className="mt-2 text-sm text-body">
                  Plik: {currentErpSnapshotMeta.sourceFileName ?? 'brak nazwy pliku'}
                </p>
                <p className="text-xs text-dim">
                  Wgrano: {new Date(currentErpSnapshotMeta.importedAt).toLocaleString('pl-PL')} przez{' '}
                  {currentErpSnapshotMeta.importedBy}
                </p>
              </div>
            )}
          </Card>

          <Card className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-dim">
                Snapshot ERP dla dnia {spisDate}
              </p>
              <span className="text-xs text-dim">{erpSnapshotSummary.length} poz.</span>
            </div>
            {isGrindTasksError ? (
              <p className="text-sm text-danger">Nie udało się pobrać rezerwacji mielenia. Stan do dyspozycji mógłby być zawyżony.</p>
            ) : isGrindTasksLoading ? (
              <p className="text-sm text-dim">Wczytywanie rezerwacji mielenia...</p>
            ) : erpSnapshotSummary.length === 0 ? (
              <p className="text-sm text-dim">Brak wgranych stanow ERP dla wybranego dnia.</p>
            ) : (
              <DataTable
                columns={['Nazwa', 'Stan rzeczywisty ERP', 'Import ERP — do dyspozycji', 'Rezerwacja mielenia', 'Do dyspozycji ERP po rezerwacji', 'Jedn.']}
                rows={erpSnapshotSummary.map((row) => [
                  row.name,
                  row.realQty,
                  row.availableQty + row.reservedGrindingQty,
                  row.reservedGrindingQty > 0 ? `−${formatQty(row.reservedGrindingQty)}` : '—',
                  row.availableQty,
                  row.unit
                ])}
              />
            )}
          </Card>
        </TabsContent>

        <TabsContent value="raporty" className="space-y-4">
          <Card className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-dim">
              Historia kartoteki
            </p>
            <div className="grid gap-3 md:grid-cols-3">
              <div className="md:col-span-2">
                <label className="text-xs uppercase tracking-wide text-dim">Wyszukiwarka kartotek</label>
                <div className="relative">
                  <Input
                    value={reportQuery}
                    onChange={(event) => {
                      setReportQuery(event.target.value);
                      setShowReportSuggestions(true);
                    }}
                    placeholder="np. TATREN 5046"
                    className={reportQuery ? 'min-h-[46px] pr-10' : 'min-h-[46px]'}
                    onFocus={() => setShowReportSuggestions(true)}
                    onBlur={() => {
                      setTimeout(() => setShowReportSuggestions(false), 120);
                    }}
                  />
                  {reportQuery && (
                    <button
                      type="button"
                      aria-label="Wyczysc wyszukiwanie"
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md border border-border bg-surface2 px-2 py-1 text-xs font-semibold text-dim transition hover:border-borderStrong hover:text-title"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setReportQuery('');
                        setShowReportSuggestions(false);
                      }}
                    >
                      X
                    </button>
                  )}

                  {showReportSuggestions && reportSuggestions.length > 0 && (
                    <div className="absolute z-20 mt-2 w-full rounded-xl border border-border bg-[var(--bg-0)] shadow-[0_12px_30px_rgba(0,0,0,0.35)]">
                      {reportSuggestions.map((option) => (
                        <button
                          key={option.key}
                          type="button"
                          onMouseDown={(event) => {
                            event.preventDefault();
                            setReportQuery(option.name);
                            setShowReportSuggestions(false);
                          }}
                          className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm text-body transition hover:bg-[rgba(255,255,255,0.06)]"
                        >
                          <span>{option.name}</span>
                          {(option.indexCodes.length > 0 || option.warehouseCodes.length > 0) && (
                            <span className="shrink-0 text-xs text-dim">
                              {[...option.indexCodes.slice(0, 2), ...option.warehouseCodes.slice(0, 2)].join(' / ')}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
            {selectedReportMaterialKey && (
              selectedReportTableRows.length > 0 ? (
                <div className="[&_tbody]:font-semibold [&_tbody_td:first-child]:font-bold">
                  <DataTable
                    columns={reportColumns}
                    rows={selectedReportTableRows}
                    onRowClick={(rowIndex) => openGrindDialog(selectedReportRows[rowIndex])}
                    getRowClassName={(rowIndex) => getReportRowClassName(selectedReportRows[rowIndex])}
                  />
                </div>
              ) : (
                <p className="text-sm text-dim">Brak tej pozycji w raporcie dla wybranego dnia.</p>
              )
            )}
          </Card>
          <Card className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-dim">
              Raport kontroli rozjazdów
            </p>
            <p className="text-sm text-dim">
              Raport obejmuje tylko pozycje spisane w wybranym dniu i pokazuje rozjazd na tle 4 poprzednich dni.
            </p>
            <div className="flex flex-wrap items-center gap-4">
              <Toggle
                checked={reportQuantityMode === 'real'}
                onCheckedChange={handleReportRealQtyToggle}
                label="Pokaz stan rzeczywisty"
              />
              <Toggle
                checked={reportQuantityMode === 'available'}
                onCheckedChange={handleReportAvailableQtyToggle}
                label="Pokaz stan do dyspozycji"
              />
              <Toggle
                checked={showReportUncountedItems}
                onCheckedChange={setShowReportUncountedItems}
                label="Pokaz pozycje nie spisane"
              />
              <Toggle
                checked={showReportIndex2}
                onCheckedChange={setShowReportIndex2}
                label="Pokaż indeks 2"
              />
            </div>
            <div className="grid gap-3 md:grid-cols-3 md:items-end">
              <div>
                <label className="text-xs uppercase tracking-wide text-dim">Dzień</label>
                <Input
                  type="date"
                  value={spisDate}
                  onChange={(event) => setSpisDate(event.target.value)}
                  className="min-h-[46px]"
                />
              </div>
              <div className="md:col-span-2 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-end">
                <Button
                  variant="secondary"
                  onClick={handleExportDaily}
                  disabled={reportRows.length === 0 || isExportingReport || isReportDataLoading || isReportDataError || reportErpSnapshotMigrationRequired}
                  aria-busy={isExportingReport}
                  className={reportExportButtonClassName}
                >
                  {isExportingReport ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{isExportingReport ? 'Przygotowywanie...' : 'Eksportuj do Excel'}</span>
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    void toggleReportFullscreen();
                  }}
                  disabled={reportRows.length === 0}
                  className={reportFullscreenButtonClassName}
                >
                  {isReportFullscreenActive ? (
                    <Minimize2 className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Maximize2 className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{isReportFullscreenActive ? 'Wroc do normalnego widoku' : 'Pelny ekran tabeli'}</span>
                </Button>
              </div>
            </div>
            <p className="text-xs text-dim">Dla detali w sztukach kolumna „dysp.” uwzględnia pozycje z koszyka mielenia. Oryginalny import ERP pozostaje bez zmian.</p>
            {isGrindTasksError ? (
              <p className="text-sm text-danger">Nie udało się pobrać rezerwacji mielenia. Odśwież raport przed sprawdzeniem dostępności ERP.</p>
            ) : isInventoryDayError || isInventoryHistoryError || isSiloConfigError || isSiloDayError ? (
              <p className="text-sm text-danger">Nie udało się pobrać danych spisu. Odśwież raport.</p>
            ) : isErpSnapshotError || isHistoricalErpSnapshotError ? (
              <p className="text-sm text-danger">Nie udalo sie pobrac stanow ERP. Odswiez raport przed porownaniem.</p>
            ) : isReportDataLoading || isHistoricalErpSnapshotLoading ? (
              <p className="text-sm text-dim">Wczytywanie raportu...</p>
            ) : reportErpSnapshotMigrationRequired ? (
              <p className="text-sm text-dim">
                Brakuje migracji bazy dla stanów ERP. Uruchom plik `supabase/04_spis_rzeczywisty_i_stany_erp.sql`.
              </p>
            ) : reportRows.length === 0 ? (
              <p className="text-sm text-dim">Brak wpisów dla wybranego dnia.</p>
            ) : (
              <>
                {false && (
                  <DataTable
                columns={[
                  'Material',
                  'ERP dziś (rzecz./dysp.)',
                  'Spis dziś',
                  'Różnica dziś (rzecz./dysp.)',
                  'Różnica -1',
                  'Różnica -2',
                  'Różnica -3',
                  'Różnica -4',
                  'Jedn.'
                ]}
                rows={reportRows.map((row) => [
                  row.name,
                  formatErpSnapshotPair(row.currentRealErpQty, row.currentAvailableErpQty),
                  formatQty(row.currentSpisQty),
                  formatDiffPair(row.currentRealDiffQty, row.currentAvailableDiffQty),
                  formatDiffHistoryPair(row.previousRealDiffs[0], row.previousAvailableDiffs[0]),
                  formatDiffHistoryPair(row.previousRealDiffs[1], row.previousAvailableDiffs[1]),
                  formatDiffHistoryPair(row.previousRealDiffs[2], row.previousAvailableDiffs[2]),
                  formatDiffHistoryPair(row.previousRealDiffs[3], row.previousAvailableDiffs[3]),
                  row.unit
                ])}
                  />
                )}
                <div
                  ref={reportFullscreenRef}
                  className={cn(
                    'space-y-3 [&_tbody]:font-semibold [&_tbody_td:first-child]:font-bold',
                    isReportFullscreenActive && 'bg-[var(--bg-0)] p-4 md:p-5',
                    isReportFullscreen && 'h-screen overflow-auto',
                    isReportFullscreenFallback && 'fixed inset-0 z-50 overflow-auto'
                  )}
                >
                  {isReportFullscreenActive && (
                    <div className="flex justify-end">
                      <Button
                        variant="secondary"
                        onClick={() => {
                          void toggleReportFullscreen();
                        }}
                        className={reportFullscreenButtonClassName}
                      >
                        <Minimize2 className="h-4 w-4" aria-hidden="true" />
                        <span>Wroc do normalnego widoku</span>
                      </Button>
                    </div>
                  )}
                  <DataTable
                    columns={reportColumns}
                    rows={reportTableRows}
                    onRowClick={(rowIndex) => openGrindDialog(reportRows[rowIndex])}
                    getRowClassName={(rowIndex) => getReportRowClassName(reportRows[rowIndex])}
                    stickyHeader
                    desktopMaxHeightClassName={isReportFullscreenActive ? 'max-h-[calc(100vh-104px)]' : 'max-h-[82vh]'}
                  />
                  {isReportFullscreenActive && grindDialogMaterial && (
                    <div className="fixed inset-0 z-50">
                      <div className="absolute inset-0 bg-[var(--scrim)]" onClick={closeGrindDialog} />
                      <div className="fixed left-1/2 top-1/2 z-10 max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[rgba(255,122,26,0.35)] bg-[var(--surface-1)] p-5 shadow-[0_24px_80px_rgba(0,0,0,0.55),inset_0_1px_0_var(--inner-highlight)]">
                        <button
                          type="button"
                          onClick={closeGrindDialog}
                          className="absolute right-4 top-4 text-dim hover:text-title"
                          aria-label="Zamknij"
                        >
                          X
                        </button>
                        <div className="space-y-4">
                          <div>
                            <p className="text-xs font-semibold uppercase tracking-wide text-dim">
                              Dodaj do zmielenia
                            </p>
                            <h3 className="mt-1 break-words text-lg font-black text-title">
                              {grindDialogMaterial.name}
                            </h3>
                          </div>
                          <div>
                            <label className="text-xs uppercase tracking-wide text-dim">
                              Ile {isPieceGrindingUnit(grindDialogMaterial.unit) ? 'sztuk' : 'kg'} do wpisania
                            </label>
                            <Input
                              value={grindQty}
                              onChange={(event) => setGrindQty(event.target.value)}
                              inputMode={isPieceGrindingUnit(grindDialogMaterial.unit) ? 'numeric' : 'decimal'}
                              placeholder="np. 20"
                              className="mt-1 min-h-[54px] text-xl font-black"
                              aria-invalid={Boolean(grindQtyLimitMessage)}
                              autoFocus
                            />
                            {grindQtyLimitMessage && (
                              <p className="mt-2 rounded-lg bg-[rgba(239,68,68,0.12)] px-3 py-2 text-sm font-semibold text-red-300">
                                {grindQtyLimitMessage}
                              </p>
                            )}
                            {grindSplitSummary && <p className="mt-2 text-sm font-semibold text-brand" role="status">{grindSplitSummary}</p>}
                            <Button
                              type="button"
                              onClick={() => {
                                if (
                                  grindDialogMaterial.availableQty === null ||
                                  grindDialogMaterial.availableQty <= 0
                                ) {
                                  toast({ title: 'Brak stanu do dyspozycji dla tej pozycji.', tone: 'error' });
                                  return;
                                }
                                setGrindQty(formatQty(grindDialogMaterial.availableQty));
                              }}
                              disabled={
                                grindDialogMaterial.availableQty === null ||
                                grindDialogMaterial.availableQty <= 0
                              }
                              variant="outline"
                              className="grinding-quick-fill mt-3 flex min-h-[60px] w-full items-center justify-between gap-3 rounded-lg px-3 text-left"
                            >
                              <span className="min-w-0">
                                <span className="grinding-quick-fill-caption block text-[10px] font-bold uppercase">
                                  Szybkie uzupelnienie
                                </span>
                                <span className="block text-sm font-bold">
                                  Dodaj caly stan do dyspozycji
                                </span>
                              </span>
                              <span className="grinding-quick-fill-quantity shrink-0 whitespace-nowrap rounded-md border px-3 py-2 text-base font-bold">
                                {grindDialogMaterial.availableQty !== null
                                  ? `${formatQty(grindDialogMaterial.availableQty)} ${grindDialogMaterial.unit}`
                                  : '-'}
                              </span>
                            </Button>
                          </div>
                          {isGrindDialogDetail && (
                            <div className="rounded-xl border border-[rgba(255,122,26,0.35)] bg-[rgba(255,122,26,0.07)] p-3 text-sm">
                              <p className="font-bold text-brand">Szacowana masa przemiału</p>
                              {isGrindingTechnologyLoading ? <p className="mt-1 text-dim">Wczytywanie technologii...</p>
                                : isGrindingTechnologyError ? <p className="mt-1 text-danger">Nie udało się wczytać biblioteki technologii.</p>
                                : grindDialogMass?.status === 'ready' ? (
                                  <p className="mt-1 font-semibold text-title">
                                    {formatGrindKg(grindDialogMass.kgPerPiece * 1000)} g/szt.
                                    {parsedGrindQty !== null && Number.isSafeInteger(parsedGrindQty) && parsedGrindQty > 0
                                      ? ` × ${formatQty(parsedGrindQty)} szt. = około ${formatGrindKg(grindDialogMass.kgPerPiece * parsedGrindQty)} kg`
                                      : ''}
                                  </p>
                                ) : <p className="mt-1 text-dim">{grindingMassUnavailableLabel(grindDialogMass ?? { status: 'not-found' })}</p>}
                              <p className="mt-1 text-xs text-dim">Szacunek z receptury tworzywa i barwnika, nie pomiar uzysku z młyna.</p>
                            </div>
                          )}
                          <div>
                            <label className="text-xs uppercase tracking-wide text-dim">
                              {isGrindDialogDetail ? 'Na jaki przemiał zmielić detal' : 'Na jaką kartotekę zmielić'}
                            </label>
                            <GrindingTargetInput value={grindTargetMaterial} onChange={setGrindTargetMaterial}
                              suggestions={grindTargetSuggestions} removed={removedGrindTargetSuggestions} readOnly={readOnly}
                              loading={isGrindTargetSuggestionsPending} loadError={isGrindTargetSuggestionsError}
                              onRetry={() => { void refetchGrindTargetSuggestions(); }} />
                          </div>
                          <div className="grid grid-cols-2 gap-3">
                            <Button variant="outline" onClick={closeGrindDialog}>
                              Anuluj
                            </Button>
                            <Button
                              onClick={handleAddGrindTask}
                              disabled={readOnly || addGrindTaskMutation.isPending}
                            >
                              Zatwierdz
                            </Button>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </Card>
          <Card className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-dim">
              Porównanie bieżące ERP vs Spis
            </p>
            {isGrindTasksError ? (
              <p className="text-sm text-danger">Nie udało się pobrać rezerwacji mielenia.</p>
            ) : isGrindTasksLoading ? (
              <p className="text-sm text-dim">Wczytywanie rezerwacji mielenia...</p>
            ) : reportErpSnapshotMigrationRequired ? (
              <p className="text-sm text-dim">
                Brakuje migracji bazy dla stanów ERP. Uruchom plik `supabase/04_spis_rzeczywisty_i_stany_erp.sql`.
              </p>
            ) : dailyComparison.length === 0 ? (
              <p className="text-sm text-dim">Brak danych ERP i spisu dla wybranego dnia.</p>
            ) : (
              <>
                <div className="[&_tbody]:font-semibold [&_tbody_td:first-child]:font-bold">
                  <DataTable
                    columns={dailyComparisonColumns}
                    rows={dailyComparisonRows}
                    getRowClassName={(rowIndex) => getReportRowClassName(dailyComparison[rowIndex])}
                    stickyHeader
                    desktopMaxHeightClassName="max-h-[82vh]"
                  />
                </div>
                {false && (
                  <DataTable
                columns={['Material', 'ERP (rzecz./dysp.)', 'Spis', 'Różnica (rzecz./dysp.)', 'Jedn.']}
                rows={dailyComparison.map((row) => [
                  row.name,
                  formatErpSnapshotPair(row.realErpQty, row.availableErpQty),
                  formatQty(row.spisQty),
                  formatDiffPair(row.realDiffQty, row.availableDiffQty),
                  row.unit
                ])}
                  />
                )}
              </>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="alerty" className="space-y-4">
          <Card className="space-y-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-dim">Alerty spisu</p>
              <h2 className="mt-1 text-xl font-black text-title">Pozycje do sprawdzenia</h2>
              <p className="mt-1 text-sm text-dim">
                Niespisane saldo ERP nie oznacza potwierdzonego braku. Różnica powstaje dopiero wtedy,
                gdy materiał ma wpisaną ilość w spisie tego samego dnia.
              </p>
            </div>
            <div className="flex flex-wrap gap-2" aria-label="Widok alertów">
              <Button variant={alertView === 'active' ? 'secondary' : 'outline'} onClick={() => setAlertView('active')}>
                Do sprawdzenia
              </Button>
              <Button variant={alertView === 'ignored' ? 'secondary' : 'outline'} onClick={() => setAlertView('ignored')}>
                <Archive className="mr-2 h-4 w-4" />Ignorowane ({alertExclusions.length})
              </Button>
            </div>
            {alertView === 'active' ? <>
            <div className="grid gap-3 sm:grid-cols-[220px_minmax(0,1fr)] sm:items-end">
              <div>
                <label className="text-xs font-semibold uppercase tracking-wide text-dim" htmlFor="inventory-alert-date">Dzień</label>
                <Input
                  id="inventory-alert-date"
                  type="date"
                  value={spisDate}
                  onChange={(event) => setSpisDate(event.target.value)}
                  className="min-h-[46px]"
                />
              </div>
              <p className="text-xs text-dim">
                Źródło: stan do dyspozycji z wgranego snapshotu ERP dla wybranego dnia. Po zwrocie wgraj aktualny plik w „Stany ERP”,
                aby zobaczyć nowe saldo. Dane nie są pobierane z ERP na żywo.
                {currentErpSnapshotMeta ? ` Ostatni import: ${new Date(currentErpSnapshotMeta.importedAt).toLocaleString('pl-PL')}.` : ''}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-surface2 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-title">Progi widoku</h3>
                  <p className="mt-1 text-xs text-dim">
                    Próg dotyczy salda ERP do dyspozycji przy braku spisu lub bezwzględnej różnicy spis − ERP do dyspozycji.
                    Zmiany filtrują listę od razu i zapamiętują się na tym urządzeniu. Wpisz 0, aby pokazać każdą dodatnią ilość.
                  </p>
                </div>
                <Button variant="outline" onClick={() => setAlertThresholdDrafts({ ...DEFAULT_ALERT_THRESHOLDS })}>
                  Przywróć progi
                </Button>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                {([
                  ['szt', 'Sztuki', 'szt.'],
                  ['kg', 'Kilogramy', 'kg'],
                  ['l', 'Litry', 'l']
                ] as const).map(([unit, label, suffix]) => (
                  <div key={unit}>
                    <label htmlFor={`inventory-alert-threshold-${unit}`} className="text-xs font-semibold uppercase tracking-wide text-dim">
                      {label} — od ilu
                    </label>
                    <div className="relative mt-1">
                      <Input
                        id={`inventory-alert-threshold-${unit}`}
                        type="number"
                        min="0"
                        step="any"
                        inputMode="decimal"
                        value={alertThresholdDrafts[unit]}
                        onChange={(event) => {
                          const value = event.target.value;
                          if (!/^\d*(?:[.,]\d*)?$/.test(value)) return;
                          setAlertThresholdDrafts((current) => ({ ...current, [unit]: value }));
                        }}
                        className="min-h-[46px] pr-14 text-base font-bold"
                      />
                      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-dim">{suffix}</span>
                    </div>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-xs text-dim">Inne jednostki pokazujemy bez progu; różnych jednostek nie odejmujemy od siebie.</p>
            </div>
            </> : <p className="text-sm text-dim">Ignorowane pozycje są ukryte tylko w Alertach — pozostają w spisie, stanach ERP i raportach. Możesz je przywrócić w dowolnym dniu.</p>}
          </Card>

          {isAlertExclusionsError ? (
            <Card><p className="text-sm text-danger">Nie udało się wczytać listy ignorowanych. Odśwież stronę i spróbuj ponownie.</p></Card>
          ) : isAlertExclusionsLoading ? (
            <Card><p className="text-sm text-dim">Wczytywanie listy ignorowanych...</p></Card>
          ) : alertView === 'ignored' ? (
            <Card className="space-y-3">
              <div>
                <h3 className="text-lg font-black text-title">Ignorowane w Alertach</h3>
                <p className="text-sm text-dim">Lista wspólna dla wszystkich użytkowników i dni. Ignorowanie dotyczy nazwy materiału i jednostki.</p>
              </div>
              {alertExclusions.length === 0 ? (
                <p className="rounded-xl border border-border p-4 text-sm text-dim">Nie ma jeszcze ignorowanych pozycji.</p>
              ) : (
                <DataTable
                  columns={['Materiał', 'Jedn.', 'Dodano', 'Decyzja']}
                  rows={alertExclusions.map((exclusion) => [
                    <span key={exclusion.key} className="font-bold text-brand">{exclusion.name}</span>,
                    exclusion.unit,
                    <span key={exclusion.key} className="text-xs text-dim">
                      {exclusion.createdAt ? new Date(exclusion.createdAt).toLocaleString('pl-PL') : '—'}
                      {exclusion.createdBy ? ` · ${exclusion.createdBy}` : ''}
                    </span>,
                    <Button
                      key={exclusion.key}
                      variant="outline"
                      className="min-h-[40px]"
                      disabled={readOnly || alertExclusionMutation.isPending}
                      onClick={() => alertExclusionMutation.mutate({ action: 'restore', key: exclusion.key })}
                      aria-label={`Przywróć ${exclusion.name} do alertów`}
                    >
                      <Undo2 className="mr-2 h-4 w-4" />Przywróć
                    </Button>
                  ])}
                />
              )}
            </Card>
          ) : erpSnapshotMigrationRequired ? (
            <Card><p className="text-sm text-danger">Brakuje migracji bazy dla stanów ERP. Uruchom plik `supabase/04_spis_rzeczywisty_i_stany_erp.sql`.</p></Card>
          ) : isErpSnapshotError || isGrindTasksError ? (
            <Card><p className="text-sm text-danger">Nie udało się pobrać stanów ERP lub rezerwacji mielenia. Spróbuj ponownie za chwilę.</p></Card>
          ) : isErpSnapshotLoading || isLoading || isGrindTasksLoading ? (
            <Card><p className="text-sm text-dim">Wczytywanie stanów ERP i spisu...</p></Card>
          ) : erpSnapshotEntries.length === 0 ? (
            <Card><p className="text-sm text-dim">Brak snapshotu ERP dla wybranego dnia. Wgraj go w zakładce „Stany ERP”.</p></Card>
          ) : (
            <>
              <Card className="space-y-3">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-black text-title">Niespisane — do sprawdzenia</h3>
                    <p className="text-sm text-dim">Stan do dyspozycji jest w ERP, ale nie ma porównywalnej ilości w spisie tego dnia.</p>
                  </div>
                  <span className="text-sm font-bold text-title">{uncountedInventoryAlertRows.length} z {activeInventoryAlertRows.filter((row) => row.countedQty === null).length}</span>
                </div>
                {uncountedInventoryAlertRows.length === 0 ? (
                  <p className="rounded-xl border border-border p-4 text-sm text-dim">Brak niespisanych pozycji przy tych progach.</p>
                ) : (
                  <DataTable
                    columns={['Materiał', 'ERP do dyspozycji', 'Status', 'Decyzja']}
                    rows={uncountedInventoryAlertRows.map((row) => [
                      <span key={row.key} className="font-bold text-brand">{row.name}</span>,
                      <span key={row.key} className="font-bold text-title">{formatQty(row.availableErpQty)} {row.unit}</span>,
                      <span key={row.key} className="font-semibold text-warning">
                        {row.hasIncompatibleCount ? 'Spisane w innej jednostce — sprawdź' : 'Niespisane — sprawdź na hali'}
                      </span>,
                      <Button
                        key={row.key}
                        variant="outline"
                        className="min-h-[40px]"
                        disabled={readOnly || alertExclusionMutation.isPending}
                        onClick={() => alertExclusionMutation.mutate({ action: 'ignore', row })}
                        aria-label={`Ignoruj w alertach: ${row.name}`}
                      >
                        <Archive className="mr-2 h-4 w-4" />Ignoruj
                      </Button>
                    ])}
                  />
                )}
              </Card>
              <Card className="space-y-3">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-black text-title">Spisane — różnica spisu i ERP do dyspozycji</h3>
                    <p className="text-sm text-dim">Różnica = spis − ERP do dyspozycji. Ujemna oznacza brak fizyczny, dodatnia nadwyżkę.</p>
                  </div>
                  <span className="text-sm font-bold text-title">{countedInventoryAlertRows.length} z {activeInventoryAlertRows.filter((row) => row.countedQty !== null).length}</span>
                </div>
                {countedInventoryAlertRows.length === 0 ? (
                  <p className="rounded-xl border border-border p-4 text-sm text-dim">Brak różnic przy tych progach.</p>
                ) : (
                  <DataTable
                    columns={['Materiał', 'ERP do dyspozycji', 'Spis', 'Spis − ERP do dysp.', 'Decyzja']}
                    rows={countedInventoryAlertRows.map((row) => [
                      <span key={row.key} className="font-bold text-brand">{row.name}</span>,
                      `${formatQty(row.availableErpQty)} ${row.unit}`,
                      `${formatQty(row.countedQty)} ${row.unit}`,
                      <span key={row.key} className={cn('font-bold', (row.differenceQty ?? 0) < 0 ? 'text-danger' : 'text-warning')}>
                        {formatSignedQty(row.differenceQty)} {row.unit}
                      </span>,
                      <Button
                        key={row.key}
                        variant="outline"
                        className="min-h-[40px]"
                        disabled={readOnly || alertExclusionMutation.isPending}
                        onClick={() => alertExclusionMutation.mutate({ action: 'ignore', row })}
                        aria-label={`Ignoruj w alertach: ${row.name}`}
                      >
                        <Archive className="mr-2 h-4 w-4" />Ignoruj
                      </Button>
                    ])}
                  />
                )}
              </Card>
            </>
          )}
        </TabsContent>

        <TabsContent value="do-zmielenia" className="space-y-4">
          <div className="space-y-4 rounded-2xl bg-white/[0.025] p-1 sm:p-2">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-dim">
                  Do zmielenia
                </p>
                <p className="text-sm text-dim">
                  Pozycje dodane z raportu. Detale w sztukach rezerwują stan do dyspozycji w aplikacji.
                </p>
              </div>
              <div className="rounded-lg bg-white/6 px-3 py-1.5 text-sm font-semibold text-title">
                Aktywne dokumenty: {pendingGrindDocuments.length}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Rodzaj pozycji do zmielenia">
              <button
                type="button"
                aria-pressed={grindKind === 'materials'}
                onClick={() => setGrindKind('materials')}
                className={cn('rounded-xl border px-4 py-3 text-sm font-bold transition', grindKind === 'materials' ? 'border-brand bg-[rgba(255,122,26,0.16)] text-brand' : 'border-border text-dim hover:text-title')}
              >
                Tworzywa / barwniki · kg
              </button>
              <button
                type="button"
                aria-pressed={grindKind === 'details'}
                onClick={() => setGrindKind('details')}
                className={cn('rounded-xl border px-4 py-3 text-sm font-bold transition', grindKind === 'details' ? 'border-brand bg-[rgba(255,122,26,0.16)] text-brand' : 'border-border text-dim hover:text-title')}
              >
                Detale · szt.
              </button>
            </div>
            {grindKind === 'details' && (
              <>
                <p className="text-xs text-dim">
                  Rezerwacja pomniejsza dostępność ERP tylko w aplikacji. Szacowana masa wynika z aktualnej technologii bazowej, nie z pomiaru uzysku.
                </p>
                <datalist id="grind-target-material-options">
                  {grindTargetOptions.map((option) => <option key={option} value={option} />)}
                </datalist>
              </>
            )}

            {pendingGrindDocuments.length === 0 ? (
              <p className="rounded-xl bg-white/5 p-4 text-sm text-dim">
                  Brak {grindKind === 'details' ? 'detali' : 'tworzyw'} do zmielenia.
              </p>
            ) : (
              <div className="space-y-3">
                {pendingGrindDocuments.map((document, index) => (
                  <div
                    key={document.key}
                    className="rounded-2xl border border-[var(--table-frame-border)] bg-[image:var(--table-card-bg)] p-4 shadow-[var(--table-card-shadow)]"
                  >
                    {grindKind === 'details' ? (
                      <button
                        type="button"
                        aria-expanded={Boolean(expandedGrindDocumentKeys[document.key])}
                        onClick={() => setExpandedGrindDocumentKeys((current) => ({
                          ...current,
                          [document.key]: !current[document.key],
                        }))}
                        className="flex w-full items-center justify-between gap-4 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand"
                      >
                        <span className="min-w-0">
                          <span className="block text-[10px] font-semibold uppercase tracking-wide text-dim">Dokument #{index + 1}</span>
                          <span className="mt-1 block break-words text-lg font-black text-brand">
                            {isMissingDetailGrindTarget(document.tasks[0])
                              ? 'Nie wybrano docelowego przemiału'
                              : `Przemiał: ${document.targetMaterialName}`}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-3">
                          <span className="text-2xl font-black text-title">{formatQty(document.totalQty)} szt.</span>
                          {expandedGrindDocumentKeys[document.key]
                            ? <ChevronUp className="h-5 w-5 text-dim" aria-hidden="true" />
                            : <ChevronDown className="h-5 w-5 text-dim" aria-hidden="true" />}
                        </span>
                      </button>
                    ) : (
                      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_160px_150px] md:items-center">
                        <div className="min-w-0">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-dim">Dokument #{index + 1}</p>
                          <h3 className="mt-1 break-words text-lg font-black text-brand">{document.targetMaterialName}</h3>
                          <p className="mt-1 text-xs text-dim">{document.tasks.length} poz. | limit dokumentu 500 kg</p>
                        </div>
                        <div>
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-dim">Suma</p>
                          <p className="text-2xl font-black text-title">{formatQty(document.totalQty)} kg</p>
                        </div>
                        <Button
                          onClick={() => completeGrindDocumentMutation.mutate(document.tasks.map((task) => task.id))}
                          disabled={readOnly || completeGrindDocumentMutation.isPending}
                          className="w-full bg-[var(--success)] text-bg hover:bg-[var(--success)]"
                        >
                          Zmielone
                        </Button>
                      </div>
                    )}
                    {grindKind === 'details' && expandedGrindDocumentKeys[document.key] && (
                      <div className="mt-4 flex flex-wrap items-center gap-3">
                        <p className="min-w-0 flex-1 text-xs font-semibold text-brand">
                          {isGrindingTechnologyLoading ? 'Wczytywanie technologii...'
                            : isGrindingTechnologyError ? 'Nie udało się wczytać technologii.'
                            : grindDocumentEstimatedKg(document.tasks) !== null
                              ? `Szacowany przemiał: ${formatGrindKg(grindDocumentEstimatedKg(document.tasks)!)} kg`
                              : 'Masa nieustalona dla wszystkich detali'}
                        </p>
                        {!isMissingDetailGrindTarget(document.tasks[0]) && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={readOnly || updateGrindTargetMutation.isPending}
                            onClick={() => {
                              if (editingGrindDocumentKeys[document.key]) {
                                setGrindDocumentTargetDrafts((current) => {
                                  const next = { ...current };
                                  delete next[document.key];
                                  return next;
                                });
                              }
                              setEditingGrindDocumentKeys((current) => ({
                                ...current,
                                [document.key]: !current[document.key],
                              }));
                            }}
                            className="w-full sm:w-auto"
                          >
                            <PencilLine className="mr-1 h-4 w-4" aria-hidden="true" />
                            {editingGrindDocumentKeys[document.key] ? 'Anuluj zmianę' : 'Zmień przemiał'}
                          </Button>
                        )}
                        <Button
                          onClick={() => completeGrindDocumentMutation.mutate(document.tasks.map((task) => task.id))}
                          disabled={readOnly || completeGrindDocumentMutation.isPending || document.tasks.some(isMissingDetailGrindTarget)}
                          className="w-full bg-[var(--success)] text-bg hover:bg-[var(--success)] sm:w-auto sm:min-w-[150px]"
                        >
                          Zmielone
                        </Button>
                      </div>
                    )}
                    {grindKind === 'details' && expandedGrindDocumentKeys[document.key] &&
                      (isMissingDetailGrindTarget(document.tasks[0]) || editingGrindDocumentKeys[document.key]) && (
                      <div className="mt-4 rounded-xl border border-[rgba(255,122,26,0.3)] bg-[rgba(255,122,26,0.06)] p-3">
                        <label className="text-xs font-bold uppercase tracking-wide text-brand" htmlFor={`grind-target-${index}`}>
                          Docelowy przemiał dla tego dokumentu
                        </label>
                        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                          <Input
                            id={`grind-target-${index}`}
                            list="grind-target-material-options"
                            value={grindDocumentTargetDrafts[document.key] ?? (isMissingDetailGrindTarget(document.tasks[0]) ? '' : document.targetMaterialName)}
                            onChange={(event) => setGrindDocumentTargetDrafts((current) => ({ ...current, [document.key]: event.target.value }))}
                            placeholder="Wybierz lub wpisz nazwę przemiału"
                            className="min-h-[44px] flex-1 font-semibold"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            disabled={readOnly || updateGrindTargetMutation.isPending}
                            onClick={() => {
                              const targetMaterialName = (grindDocumentTargetDrafts[document.key] ?? (isMissingDetailGrindTarget(document.tasks[0]) ? '' : document.targetMaterialName)).trim();
                              if (!targetMaterialName || document.tasks.some((task) => normalizeCatalogNameKey(targetMaterialName) === normalizeCatalogNameKey(task.materialName))) {
                                toast({ title: 'Wybierz przemiał inny niż nazwa detalu.', tone: 'error' });
                                return;
                              }
                              updateGrindTargetMutation.mutate({ ids: document.tasks.map((task) => task.id), targetMaterialName });
                            }}
                            className="min-h-[44px]"
                          >
                            Zapisz przemiał
                          </Button>
                        </div>
                        {document.tasks.some(isMissingDetailGrindTarget) && (
                          <p className="mt-2 text-xs font-semibold text-brand">Pozycje z wcześniejszego koszyka wymagają przypisania przemiału przed oznaczeniem jako zmielone.</p>
                        )}
                      </div>
                    )}
                    {(grindKind === 'materials' || expandedGrindDocumentKeys[document.key]) && <div className="mt-4 overflow-hidden rounded-xl border border-border">
                      {(grindKind === 'details'
                        ? groupGrindingTasksByMaterial(document.tasks, normalizeCatalogNameKey)
                        : document.tasks.map((task) => ({ key: task.id, qty: task.qty, tasks: [task] }))
                      ).map((group) => (
                        <div
                          key={group.key}
                            className="grid gap-2 border-t border-border px-3 py-2 first:border-t-0 md:grid-cols-[minmax(0,1fr)_120px_auto] md:items-center"
                        >
                          <div className="min-w-0">
                            <p className="break-words text-sm font-semibold text-title">
                              {group.tasks[0].materialName}
                            </p>
                            {grindKind === 'details' && grindIdentifiersByName.get(normalizeCatalogNameKey(group.tasks[0].materialName))?.map((identifiers) => (
                              <p key={`${identifiers.indexCode2 ?? ''}|${identifiers.code ?? ''}`} className="mt-1 break-all text-xs text-dim">
                                {identifiers.indexCode2 && <>Indeks 2: <span className="font-semibold text-title">{identifiers.indexCode2}</span></>}
                                {identifiers.indexCode2 && identifiers.code && ' · '}
                                {identifiers.code && <>Kod: <span className="font-semibold text-title">{identifiers.code}</span></>}
                              </p>
                            ))}
                            <p className="text-xs text-dim">
                              Dodał: {[...new Set(group.tasks.map((task) => task.createdBy))].join(', ')}
                            </p>
                            {grindKind === 'details' && <p className="mt-1 text-xs font-semibold text-brand">{grindTaskMassLabel({ ...group.tasks[0], qty: group.qty })}</p>}
                          </div>
                          <p className="font-black text-brand md:text-right">
                            {formatQty(group.qty)} {grindKind === 'details' ? 'szt.' : group.tasks[0].unit}
                          </p>
                          {grindKind === 'details' && (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => removeGrindTaskMutation.mutate(group.tasks.map((task) => task.id))}
                              disabled={readOnly || removeGrindTaskMutation.isPending}
                              className="w-full md:w-auto"
                              aria-label={`Usuń ${formatQty(group.qty)} szt. ${group.tasks[0].materialName} z koszyka`}
                            >
                              <Trash2 className="mr-1 h-4 w-4" aria-hidden="true" /> Usuń {formatQty(group.qty)} szt.
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>}
                  </div>
                ))}
              </div>
            )}
          </div>

          {doneGrindDocuments.length > 0 && (
            <div className="space-y-3 rounded-2xl bg-white/[0.025] p-1 sm:p-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-dim">
                Zmielone
              </p>
              <div className="space-y-2">
                {doneGrindDocuments.slice(0, 30).map((document) => (
                  <div
                    key={document.key}
                    className="rounded-xl border border-[rgba(34,197,94,0.22)] bg-[rgba(34,197,94,0.08)] p-3 text-sm"
                  >
                    <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_170px_170px] md:items-center">
                      <div>
                        <p className="font-black text-success">
                          {grindKind === 'details' && !isMissingDetailGrindTarget(document.tasks[0])
                            ? `Przemiał: ${document.targetMaterialName}`
                            : document.targetMaterialName}
                        </p>
                        <p className="text-xs text-dim">
                          Zmielone:{' '}
                          {document.completedAt
                            ? new Date(document.completedAt).toLocaleString('pl-PL')
                            : 'brak daty'}{' '}
                          przez {document.completedBy ?? 'nieznany'}
                        </p>
                      </div>
                      <p className="font-black text-success md:text-right">
                        {formatQty(document.totalQty)} {grindKind === 'details' ? 'szt.' : 'kg'}
                        {grindKind === 'details' && !isGrindingTechnologyLoading && !isGrindingTechnologyError && grindDocumentEstimatedKg(document.tasks) !== null && (
                          <span className="block text-xs">około {formatGrindKg(grindDocumentEstimatedKg(document.tasks)!)} kg</span>
                        )}
                      </p>
                      <Button
                        variant="outline"
                        onClick={() =>
                          reopenGrindDocumentMutation.mutate(document.tasks.map((task) => task.id))
                        }
                        disabled={readOnly || reopenGrindDocumentMutation.isPending}
                        className="w-full border-[rgba(255,122,26,0.55)] text-title"
                      >
                        Cofnij do edycji
                      </Button>
                    </div>
                    <div className="mt-3 space-y-1 border-t border-[rgba(34,197,94,0.18)] pt-3">
                      {(grindKind === 'details'
                        ? groupGrindingTasksByMaterial(document.tasks, normalizeCatalogNameKey)
                        : document.tasks.map((task) => ({ key: task.id, qty: task.qty, tasks: [task] }))
                      ).map((group) => (
                        <div
                          key={group.key}
                          className="grid gap-1 text-xs md:grid-cols-[minmax(0,1fr)_100px]"
                        >
                          <span className="break-words text-title">
                            {group.tasks[0].materialName}
                            {grindKind === 'details' && grindIdentifiersByName.get(normalizeCatalogNameKey(group.tasks[0].materialName))?.map((identifiers) => (
                              <span key={`${identifiers.indexCode2 ?? ''}|${identifiers.code ?? ''}`} className="mt-1 block break-all text-[10px] text-dim">
                                {identifiers.indexCode2 && <>Indeks 2: {identifiers.indexCode2}</>}
                                {identifiers.indexCode2 && identifiers.code && ' · '}
                                {identifiers.code && <>Kod: {identifiers.code}</>}
                              </span>
                            ))}
                          </span>
                          <span className="font-semibold text-success md:text-right">
                            {formatQty(group.qty)} {grindKind === 'details' ? 'szt.' : group.tasks[0].unit}
                            {grindKind === 'details' && <span className="block text-[10px] text-dim">{grindTaskMassLabel({ ...group.tasks[0], qty: group.qty })}</span>}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </TabsContent>
      </Tabs>

      {!isReportFullscreenActive && grindDialogMaterial && (
        <div className="fixed inset-0 z-50">
          <div className="absolute inset-0 bg-[var(--scrim)]" onClick={closeGrindDialog} />
          <div className="fixed left-1/2 top-1/2 z-10 max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-[rgba(255,122,26,0.35)] bg-[var(--surface-1)] p-5 shadow-[0_24px_80px_rgba(0,0,0,0.55),inset_0_1px_0_var(--inner-highlight)]">
            <button
              type="button"
              onClick={closeGrindDialog}
              className="absolute right-4 top-4 text-dim hover:text-title"
              aria-label="Zamknij"
            >
              X
            </button>
            <div className="space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-dim">
                  Dodaj do zmielenia
                </p>
                <h3 className="mt-1 break-words text-lg font-black text-title">
                  {grindDialogMaterial.name}
                </h3>
              </div>
              <div>
                <label className="text-xs uppercase tracking-wide text-dim">
                  Ile {isPieceGrindingUnit(grindDialogMaterial.unit) ? 'sztuk' : 'kg'} do wpisania
                </label>
                <Input
                  value={grindQty}
                  onChange={(event) => setGrindQty(event.target.value)}
                  inputMode={isPieceGrindingUnit(grindDialogMaterial.unit) ? 'numeric' : 'decimal'}
                  placeholder="np. 20"
                  className="mt-1 min-h-[54px] text-xl font-black"
                  aria-invalid={Boolean(grindQtyLimitMessage)}
                  autoFocus
                />
                {grindQtyLimitMessage && (
                  <p className="mt-2 rounded-lg bg-[rgba(239,68,68,0.12)] px-3 py-2 text-sm font-semibold text-red-300">
                    {grindQtyLimitMessage}
                  </p>
                )}
                {grindSplitSummary && <p className="mt-2 text-sm font-semibold text-brand" role="status">{grindSplitSummary}</p>}
                <Button
                  type="button"
                  onClick={() => {
                    if (
                      grindDialogMaterial.availableQty === null ||
                      grindDialogMaterial.availableQty <= 0
                    ) {
                      toast({ title: 'Brak stanu do dyspozycji dla tej pozycji.', tone: 'error' });
                      return;
                    }
                    setGrindQty(formatQty(grindDialogMaterial.availableQty));
                  }}
                  disabled={
                    grindDialogMaterial.availableQty === null ||
                    grindDialogMaterial.availableQty <= 0
                  }
                  variant="outline"
                  className="grinding-quick-fill mt-3 flex min-h-[60px] w-full items-center justify-between gap-3 rounded-lg px-3 text-left"
                >
                  <span className="min-w-0">
                    <span className="grinding-quick-fill-caption block text-[10px] font-bold uppercase">
                      Szybkie uzupelnienie
                    </span>
                    <span className="block text-sm font-bold">
                      Dodaj caly stan do dyspozycji
                    </span>
                  </span>
                  <span className="grinding-quick-fill-quantity shrink-0 whitespace-nowrap rounded-md border px-3 py-2 text-base font-bold">
                    {grindDialogMaterial.availableQty !== null
                      ? `${formatQty(grindDialogMaterial.availableQty)} ${grindDialogMaterial.unit}`
                      : '-'}
                  </span>
                </Button>
              </div>
              {isGrindDialogDetail && (
                <div className="rounded-xl border border-[rgba(255,122,26,0.35)] bg-[rgba(255,122,26,0.07)] p-3 text-sm">
                  <p className="font-bold text-brand">Szacowana masa przemiału</p>
                  {isGrindingTechnologyLoading ? <p className="mt-1 text-dim">Wczytywanie technologii...</p>
                    : isGrindingTechnologyError ? <p className="mt-1 text-danger">Nie udało się wczytać biblioteki technologii.</p>
                    : grindDialogMass?.status === 'ready' ? (
                      <p className="mt-1 font-semibold text-title">
                        {formatGrindKg(grindDialogMass.kgPerPiece * 1000)} g/szt.
                        {parsedGrindQty !== null && Number.isSafeInteger(parsedGrindQty) && parsedGrindQty > 0
                          ? ` × ${formatQty(parsedGrindQty)} szt. = około ${formatGrindKg(grindDialogMass.kgPerPiece * parsedGrindQty)} kg`
                          : ''}
                      </p>
                    ) : <p className="mt-1 text-dim">{grindingMassUnavailableLabel(grindDialogMass ?? { status: 'not-found' })}</p>}
                  <p className="mt-1 text-xs text-dim">Szacunek z receptury tworzywa i barwnika, nie pomiar uzysku z młyna.</p>
                </div>
              )}
              <div>
                <label className="text-xs uppercase tracking-wide text-dim">
                  {isGrindDialogDetail ? 'Na jaki przemiał zmielić detal' : 'Na jaką kartotekę zmielić'}
                </label>
                <GrindingTargetInput value={grindTargetMaterial} onChange={setGrindTargetMaterial}
                  suggestions={grindTargetSuggestions} removed={removedGrindTargetSuggestions} readOnly={readOnly}
                  loading={isGrindTargetSuggestionsPending} loadError={isGrindTargetSuggestionsError}
                  onRetry={() => { void refetchGrindTargetSuggestions(); }} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Button variant="outline" onClick={closeGrindDialog}>
                  Anuluj
                </Button>
                <Button
                  onClick={handleAddGrindTask}
                  disabled={readOnly || addGrindTaskMutation.isPending}
                >
                  Zatwierdz
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
