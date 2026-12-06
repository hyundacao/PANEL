/* eslint-disable @typescript-eslint/no-explicit-any */

import { randomUUID } from 'crypto';
import { loadInventoryOwnership, INVENTORY_OWNER_ERROR } from '@/lib/utils/originalInventoryOwnership';
import { PALLET_SET_SOURCE_TYPE, normalizePalletSets, refreshPalletSetCatalogNames } from '@/lib/planowanie-zapotrzebowania/palletSets';
import { addPalletInventory, updatePalletInventory, removePalletInventory } from '@/lib/planowanie-zapotrzebowania/palletInventoryServer';
import { after, NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { withActualTrafficAction, withTrafficSource } from '@/lib/supabase/trafficMeter';
import { formatDate } from '@/lib/utils/format';
import { isRegrindStatsWarehouse } from '@/lib/utils/regrindStats';
import { expandTransferStatsRows, isActiveTransferForStats } from '@/lib/utils/transferCancellation';
import {
  canAccessWarehouse,
  canUsePaintTapePermission,
  canSeeTab,
  getPaintTapePermissions,
  isHeadAdmin,
  isReadOnly,
  isWarehouseAdmin
} from '@/lib/auth/access';
import { clearSessionCookie, getAuthenticatedUser } from '@/lib/auth/session';
import { normalizeOriginalInventoryCatalogIdentityKey } from '@/lib/utils/originalInventoryCatalog';
import { normalizeOriginalInventoryName, normalizeOriginalInventoryNameKey } from '@/lib/utils/originalInventoryName';
import { inventoryCalendar, readInventoryComparisons, type ReportHistoryScope } from '@/lib/utils/originalInventoryReadWindow';
import { normalizeOriginalInventorySearchText } from '@/lib/utils/originalInventorySpisSearch';
import { buildOriginalInventoryNameResolver, findOriginalInventoryCatalogMaterial } from '@/lib/utils/originalInventoryErpMatch';
import { splitGrindingQuantity } from '@/lib/utils/originalInventoryGrinding';
import { matchRegrindCatalogErpStocks } from '@/lib/utils/regrindCatalogErp';
import { syncOriginalInventoryCatalogFromSnapshot } from '@/lib/utils/originalInventoryCatalogSync';
import { applyOriginalInventoryCatalogRegister } from '@/lib/utils/originalInventoryCatalogRegister';
import { readOriginalInventoryCatalogRegister, assertOriginalInventoryCatalogAllowed } from '@/lib/utils/originalInventoryCatalogRegisterServer';
import { linkOriginalInventoryM10Indices } from '@/lib/utils/originalInventoryM10Indices';
import { inventoryLookupKeys, readOriginalInventoryLookup, mapOriginalInventoryCatalogEntry, readOriginalInventorySearchCandidates, refreshOriginalInventorySearchProjection } from '@/lib/utils/originalInventorySearchProjection';
import { assertOriginalInventoryImportIndices } from '@/lib/utils/originalInventoryIndex';
import {
  getOriginalInventorySpisIndex2,
  originalInventorySearchPriorityNames,
  searchOriginalInventorySpisSuggestions
} from '@/lib/utils/originalInventorySpisSearch';
import {
  FIXED_INVENTORY_DEVICE_SOURCE_TYPE,
  fixedInventoryDeviceSourceId,
  isFixedInventoryDeviceReady,
  normalizeFixedInventoryDevices,
  planningAreaIdForWarehouse
} from '@/lib/planowanie-zapotrzebowania/fixedInventoryDevices';
import { PAINT_TAPE_INVENTORY_SEED } from '@/lib/data/paintTapeInventorySeed';
import { fetchPaintTapeInventoryComments, savePaintTapeInventoryComment } from '@/lib/utils/paintTapeInventoryCommentsServer';
import {
  archivePaintTapeInventorySession,
  purgeOriginalErpHistory
} from '@/lib/utils/paintTapeInventoryArchiveServer';
import {
  sendWarehouseTransferDocumentCreatedPush,
  sendWarehouseTransferDocumentIssuedPush,
  sendWarehouseTransferPackageRequestedPush
} from '@/lib/push/server';
import type {
  AuditEvent,
  AppUser,
  CatalogTotal,
  DailyTotals,
  DashboardMonthStats,
  DashboardSummary,
  Dryer,
  ErpTargetLocation,
  InventoryAdjustment,
  InventoryTotalPoint,
  Location,
  LocationDetailItem,
  LocationOption,
  LocationOverview,
  Material,
  MaterialCatalog,
  MaterialLocationsMap,
  MaterialReportRow,
  MaterialTotal,
  MixedMaterial,
  MonthlyDelta,
  MonthlyMaterialBreakdown,
  OriginalInventoryCatalogEntry,
  OriginalInventoryErpSnapshotEntry,
  OriginalInventoryEntry,
  OriginalInventoryGrindTask,
  OriginalInventorySiloConfig,
  OriginalInventorySiloEntry,
  PaintTapeSettlementIssue,
  PaintTapeSettlement,
  PaintTapeTechnologyUsage,
  PaintTapeInventoryCatalogItem,
  PaintTapeInventoryCategory,
  PaintTapeInventoryEntry,
  PaintTapeInventoryComparison,
  PaintTapeInventorySession,
  PaintTapePermissionKey,
  PaintTapeSettlementStatus,
  PeriodReport,
  RaportZmianowyEntry,
  RaportZmianowyEntryLog,
  RaportZmianowyItem,
  RaportZmianowySession,
  RaportZmianowySessionData,
  ReportRow,
  SparePart,
  SparePartHistory,
  Transfer,
  TransferKind,
  WarehouseTransferDocument,
  WarehouseTransferDocumentDetails,
  WarehouseTransferDocumentItem,
  WarehouseTransferDocumentStatus,
  WarehouseTransferDocumentSummary,
  WarehouseTransferItemIssue,
  WarehouseTransferItemPriority,
  WarehouseTransferItemReceipt,
  WarehouseTransferItemStatus,
  Warehouse,
  WarehouseKey,
  WarehouseTab,
  YearlyReport,
  YearlyReportRow
} from '@/lib/api/types';

export const dynamic = 'force-dynamic';

type EntryMap = Record<string, Record<string, { qty: number; confirmed: boolean; comment?: string }>>;
type EntriesByDate = Record<string, EntryMap>;
type TransferAdjustment = { added: number; removed: number };
type TransferAdjustmentsByDate = Record<string, Record<string, TransferAdjustment>>;
type TransferAdjustmentsByWarehouse = Record<string, Record<string, TransferAdjustment>>;
type TransferCommentsByDate = Record<string, Record<string, string[]>>;
type TransferDeltasByDate = Record<string, Record<string, Record<string, number>>>;
type InventoryDeltasByDate = Record<string, Record<string, Record<string, number>>>;
type WarehouseAdminScope = 'PRZEMIALY' | 'ERP';
type WarehouseTransferDocumentItemBase = Omit<
  WarehouseTransferDocumentItem,
  'issuedQty' | 'receivedQty' | 'diffQty' | 'status' | 'issues' | 'receipts'
>;

const warehouseTransferPriorityOrder: WarehouseTransferItemPriority[] = [
  'CRITICAL',
  'HIGH',
  'NORMAL',
  'LOW'
];

const normalizeWarehouseTransferItemPriority = (value: unknown): WarehouseTransferItemPriority => {
  const normalized = String(value ?? '')
    .trim()
    .toUpperCase();
  if (warehouseTransferPriorityOrder.includes(normalized as WarehouseTransferItemPriority)) {
    return normalized as WarehouseTransferItemPriority;
  }
  return 'NORMAL';
};

const toNumber = (value: unknown) => {
  if (typeof value === 'number') return value;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? 0 : parsed;
};

const firstNonEmptyText = (...values: unknown[]) => {
  for (const value of values) {
    const text = String(value ?? '').trim();
    if (text) return text;
  }
  return '';
};

const normalizeOriginalUnit = (value: unknown) => {
  const unit = String(value ?? '').trim();
  return unit || 'kg';
};

const toIsoOrNow = (value: unknown) => {
  const text = String(value ?? '').trim();
  if (!text) return new Date().toISOString();
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return new Date().toISOString();
  return parsed.toISOString();
};

const buildErpOriginalCatalogId = (rawId: unknown, name: string, fallbackIndex: number) => {
  const provided = String(rawId ?? '').trim();
  if (provided) return `erp-orig-${provided}`;
  const normalized = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (normalized) return `erp-orig-${normalized}`;
  return `erp-orig-${fallbackIndex + 1}`;
};

const normalizeTargetLocationFilterToken = (value: string | null | undefined) =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

const isPaczkaTargetLocation = (value: string | null | undefined) =>
  normalizeTargetLocationFilterToken(value).includes('paczka');

const PACZKA_REQUEST_NOTE_TAG_REGEX = /\[PACZKA_REQUESTED\|([^|\]]+)\|([^|\]]*)\]/i;

const stripWarehouseTransferFlowKindFromNote = (note: string | null | undefined) =>
  String(note ?? '')
    .replace(PACZKA_REQUEST_NOTE_TAG_REGEX, '')
    .replace(/\bFLOW_KIND\s*:\s*(?:WYDANIE|ZWROT)\b\s*(?:[|,;:-]\s*)?/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

const hasPaczkaRequestNoteTag = (note: string | null | undefined) =>
  PACZKA_REQUEST_NOTE_TAG_REGEX.test(String(note ?? ''));

const sanitizePaczkaRequestActorName = (value: string) =>
  String(value)
    .replace(/[\[\]|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const buildPaczkaRequestNoteTag = (requestedAtIso: string, requestedByName: string) =>
  `[PACZKA_REQUESTED|${requestedAtIso}|${requestedByName}]`;

const appendPaczkaRequestNoteTag = (note: string | null | undefined, tag: string) => {
  const trimmed = String(note ?? '').trim();
  if (!trimmed) return tag;
  return `${trimmed} ${tag}`.trim();
};

const parseDateKey = (dateKey: string) => {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(year, month - 1, day);
};

const addDays = (dateKey: string, delta: number) => {
  const date = parseDateKey(dateKey);
  date.setDate(date.getDate() + delta);
  return formatDate(date);
};

const buildDateKeys = (fromKey: string, toKey: string) => {
  const start = parseDateKey(fromKey);
  const end = parseDateKey(toKey);
  const keys: string[] = [];
  for (let cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
    keys.push(formatDate(cursor));
  }
  return keys;
};

const ensureAdjustment = (target: Record<string, TransferAdjustment>, key: string) => {
  if (!target[key]) {
    target[key] = { added: 0, removed: 0 };
  }
  return target[key];
};

const addTransferDelta = (
  target: TransferDeltasByDate,
  dateKey: string,
  locationId: string,
  materialId: string,
  delta: number
) => {
  if (!target[dateKey]) target[dateKey] = {};
  if (!target[dateKey][locationId]) target[dateKey][locationId] = {};
  target[dateKey][locationId][materialId] =
    (target[dateKey][locationId][materialId] ?? 0) + delta;
};

const mapWarehouse = (row: any): Warehouse => ({
  id: row.id,
  name: row.name,
  orderNo: row.order_no ?? 0,
  includeInSpis: row.include_in_spis ?? true,
  includeInStats: row.include_in_stats ?? true,
  isActive: row.is_active ?? true
});

const mapLocation = (row: any): Location => ({
  id: row.id,
  warehouseId: row.warehouse_id,
  name: row.name,
  orderNo: row.order_no ?? 0,
  type: row.type,
  isActive: row.is_active ?? true
});

const mapErpTargetLocation = (row: any): ErpTargetLocation => ({
  id: String(row.id),
  name: String(row.name ?? '').trim(),
  orderNo: toNumber(row.order_no),
  isActive: row.is_active ?? true,
  createdAt: row.created_at ?? new Date().toISOString(),
  updatedAt: row.updated_at ?? row.created_at ?? new Date().toISOString()
});

const ERP_WAREHOUSE_ID_PREFIX = 'erp-wh-';
const ERP_LOCATION_ID_PREFIX = 'erp-loc-';
const WAREHOUSE_INVENTORY_LOCATION_PREFIX = 'warehouse-inventory-';
const ERP_ORIGINALS_PROXY_URL = String(process.env.ERP_ORIGINALS_PROXY_URL ?? '').trim();
const ERP_ORIGINALS_PROXY_TOKEN = String(process.env.ERP_ORIGINALS_PROXY_TOKEN ?? '').trim();
const ERP_ORIGINALS_PROXY_TIMEOUT_MS = (() => {
  const parsed = Number(process.env.ERP_ORIGINALS_PROXY_TIMEOUT_MS ?? 10000);
  if (!Number.isFinite(parsed)) return 10000;
  return Math.min(30000, Math.max(1000, Math.trunc(parsed)));
})();

const normalizeWarehouseAdminScope = (value: unknown): WarehouseAdminScope =>
  String(value ?? '')
    .trim()
    .toUpperCase() === 'ERP'
    ? 'ERP'
    : 'PRZEMIALY';

const isErpWarehouseId = (id: string) => id.startsWith(ERP_WAREHOUSE_ID_PREFIX);
const isErpLocationId = (id: string) => id.startsWith(ERP_LOCATION_ID_PREFIX);
const getWarehouseInventoryLocationId = (warehouseId: string) =>
  `${WAREHOUSE_INVENTORY_LOCATION_PREFIX}${normalizeMaterialWarehouseId(warehouseId)}`;
const isWarehouseInventoryLocationId = (id: string) =>
  id.startsWith(WAREHOUSE_INVENTORY_LOCATION_PREFIX);
const legacyMaterialWarehouseAlias: Record<string, string> = {
  'wh-1777286268671-64d70582': 'mill-pp'
};
const normalizeMaterialWarehouseId = (warehouseId: string) =>
  legacyMaterialWarehouseAlias[warehouseId] ?? warehouseId;

const isWarehouseInScope = (
  warehouse: Pick<Warehouse, 'id'>,
  scope: WarehouseAdminScope
) => (scope === 'ERP' ? isErpWarehouseId(warehouse.id) : !isErpWarehouseId(warehouse.id));

const isLocationInScope = (
  location: Pick<Location, 'id' | 'warehouseId'>,
  scope: WarehouseAdminScope
) =>
  scope === 'ERP'
    ? isErpLocationId(location.id) || isErpWarehouseId(location.warehouseId)
    : !isErpLocationId(location.id) && !isErpWarehouseId(location.warehouseId);

const mapMaterial = (row: any): Material => ({
  id: row.id,
  code: row.material_catalogs?.name ?? 'Brak kartoteki',
  name: row.name,
  catalogId: row.catalog_id ?? null,
  catalogName: row.material_catalogs?.name ?? null,
  isActive: row.is_active ?? true
});

const mapMaterialCatalog = (row: any): MaterialCatalog => ({
  id: row.id,
  name: row.name,
  isActive: row.is_active ?? true
});

const mapDryer = (row: any): Dryer => ({
  id: row.id,
  name: row.name,
  orderNo: row.order_no ?? 0,
  isActive: row.is_active ?? true,
  materialId: row.material_id
});

const mapTransfer = (row: any): Transfer => ({
  id: row.id,
  at: row.at,
  kind: row.kind,
  materialId: row.material_id,
  qty: toNumber(row.qty),
  fromLocationId: row.from_location_id ?? undefined,
  toLocationId: row.to_location_id ?? undefined,
  partner: row.partner ?? undefined,
  note: row.note ?? undefined,
  cancelledAt: row.cancelled_at ?? undefined,
  cancelledBy: row.cancelled_by ?? undefined
});

const mapTransferForWarehouses = (row: any, locations: Location[]): Transfer => {
  const locationWarehouseMap = new Map(
    locations.map((loc) => [loc.id, normalizeMaterialWarehouseId(loc.warehouseId)])
  );
  const transfer = mapTransfer(row);
  return {
    ...transfer,
    fromLocationId: transfer.fromLocationId
      ? locationWarehouseMap.get(transfer.fromLocationId) ?? transfer.fromLocationId
      : undefined,
    toLocationId: transfer.toLocationId
      ? locationWarehouseMap.get(transfer.toLocationId) ?? transfer.toLocationId
      : undefined
  };
};

const mapWarehouseTransferDocument = (row: any): WarehouseTransferDocument => {
  const status: WarehouseTransferDocumentStatus =
    row.status === 'CLOSED' ? 'CLOSED' : row.status === 'ISSUED' ? 'ISSUED' : 'OPEN';
  return {
    id: row.id,
    createdAt: row.created_at,
    createdById: row.created_by_id ?? null,
    createdByName: row.created_by_name ?? 'nieznany',
    documentNumber: row.document_number ?? '',
    sourceWarehouse: row.source_warehouse ?? undefined,
    targetWarehouse: row.target_warehouse ?? undefined,
    note: row.note ?? undefined,
    status,
    closedAt: row.closed_at ?? null,
    closedByName: row.closed_by_name ?? null
  };
};

const isPaczkaWarehouseTransferDocument = (
  document: Pick<WarehouseTransferDocument, 'targetWarehouse' | 'note'>
) =>
  isPaczkaTargetLocation(document.targetWarehouse) ||
  isPaczkaTargetLocation(stripWarehouseTransferFlowKindFromNote(document.note));

const mapWarehouseTransferDocumentItem = (row: any): WarehouseTransferDocumentItemBase => ({
  id: row.id,
  documentId: row.document_id,
  lineNo: toNumber(row.line_no),
  priority: normalizeWarehouseTransferItemPriority(row.priority),
  indexCode: row.index_code ?? '',
  indexCode2: row.index_code2 ?? undefined,
  name: row.name ?? '',
  batch: row.batch ?? undefined,
  location: row.location ?? undefined,
  unit: row.unit ?? 'kg',
  plannedQty: toNumber(row.planned_qty),
  note: row.note ?? undefined
});

const mapWarehouseTransferItemIssue = (row: any): WarehouseTransferItemIssue => ({
  id: row.id,
  itemId: row.item_id,
  createdAt: row.created_at,
  issuerId: row.issuer_id ?? null,
  issuerName: row.issuer_name ?? 'nieznany',
  qty: toNumber(row.qty),
  note: row.note ?? undefined
});

const mapWarehouseTransferItemReceipt = (row: any): WarehouseTransferItemReceipt => ({
  id: row.id,
  itemId: row.item_id,
  createdAt: row.created_at,
  receiverId: row.receiver_id ?? null,
  receiverName: row.receiver_name ?? 'nieznany',
  qty: toNumber(row.qty),
  note: row.note ?? undefined
});

const mapInventoryAdjustment = (row: any): InventoryAdjustment => ({
  id: row.id,
  at: row.at,
  locationId: row.location_id,
  materialId: row.material_id,
  prevQty: toNumber(row.prev_qty),
  nextQty: toNumber(row.next_qty),
  note: row.note ?? undefined
});

const mapMixedMaterial = (row: any): MixedMaterial => ({
  id: row.id,
  name: row.name,
  qty: toNumber(row.qty),
  locationId: row.location_id
});

const mapSparePart = (row: any): SparePart => ({
  id: row.id,
  code: row.code,
  name: row.name,
  unit: row.unit,
  qty: toNumber(row.qty),
  location: row.location ?? undefined
});

const mapSparePartHistory = (row: any): SparePartHistory => ({
  id: row.id,
  at: row.at,
  user: row.user_name,
  partId: row.part_id,
  partName: row.part_name,
  qty: toNumber(row.qty),
  kind: row.kind,
  note: row.note ?? undefined
});

const mapOriginalInventoryEntry = (row: any): OriginalInventoryEntry => ({
  id: row.id,
  at: row.at,
  warehouseId: row.warehouse_id,
  name: row.name,
  qty: toNumber(row.qty),
  unit: row.unit,
  location: row.location ?? undefined,
  note: row.note ?? undefined,
  sourceType: row.source_type ?? null,
  sourceId: row.source_id ?? null,
  user: row.user_name
});

const mapOriginalInventorySiloConfig = (row: any): OriginalInventorySiloConfig => ({
  id: row.id,
  name: row.name,
  chamber: row.chamber,
  materialName: row.material_name,
  warehouseId: row.warehouse_id ?? null,
  percentKg: toNumber(row.percent_kg),
  hopperKg: toNumber(row.hopper_kg),
  isActive: Boolean(row.is_active),
  orderNo: Number(row.order_no ?? 0),
  updatedAt: row.updated_at
});

const mapOriginalInventorySiloEntry = (row: any): OriginalInventorySiloEntry => ({
  id: row.id,
  configId: row.config_id,
  dateKey: row.date_key,
  percent: toNumber(row.percent),
  hopperPresent: Boolean(row.hopper_present),
  calculatedQty: toNumber(row.calculated_qty),
  generatedEntryId: row.generated_entry_id ?? null,
  user: row.user_name ?? 'nieznany',
  updatedAt: row.updated_at
});

const mapOriginalInventoryGrindTask = (row: any): OriginalInventoryGrindTask => ({
  id: String(row.id),
  materialName: String(row.material_name ?? '').trim(),
  targetMaterialName: row.target_material_name ? String(row.target_material_name).trim() : null,
  qty: toNumber(row.qty),
  unit: String(row.unit ?? '').trim() || 'kg',
  status: row.status === 'DONE' ? 'DONE' : 'PENDING',
  sourceReportDate: row.source_report_date ?? null,
  createdBy: String(row.created_by ?? '').trim() || 'nieznany',
  createdAt: row.created_at ?? new Date().toISOString(),
  completedBy: row.completed_by ?? null,
  completedAt: row.completed_at ?? null
});

const calculatePaintTapeStatus = (
  endQty: number | null | undefined,
  producedQty: number | null | undefined
): PaintTapeSettlementStatus => {
  if (endQty === null || endQty === undefined) return 'OPEN';
  if (producedQty === null || producedQty === undefined || producedQty <= 0) {
    return 'DETAILS_REQUIRED';
  }
  return 'DONE';
};

const normalizePaintTapeStatus = (
  status: unknown,
  endQty: number | null | undefined,
  producedQty: number | null | undefined
): PaintTapeSettlementStatus => {
  if (status === 'OPEN' || status === 'DETAILS_REQUIRED' || status === 'DONE') {
    return status;
  }
  return calculatePaintTapeStatus(endQty, producedQty);
};

const mapPaintTapeSettlementIssue = (row: any): PaintTapeSettlementIssue => ({
  id: String(row.id),
  createdAt: row.created_at ?? new Date().toISOString(),
  createdBy: String(row.created_by ?? '').trim() || 'nieznany',
  qty: toNumber(row.qty)
});

const mapPaintTapeTechnologyUsage = (row: any): PaintTapeTechnologyUsage => ({
  indexCode: String(row.index_code ?? '').trim(),
  itemName: String(row.item_name ?? '').trim(),
  usagePerPiece: toNumber(row.usage_per_piece),
  unit: String(row.unit ?? '').trim() || 'kg',
  updatedAt: row.updated_at ?? new Date().toISOString(),
  updatedBy: String(row.updated_by ?? '').trim() || 'nieznany'
});

const paintTapeInventoryCategories: PaintTapeInventoryCategory[] = [
  'FARBY',
  'FOLIE',
  'ROZCIENCZALNIKI',
  'TASMY',
  'DODATKI'
];

const normalizePaintTapeInventoryCategory = (value: unknown): PaintTapeInventoryCategory => {
  const normalized = String(value ?? '').trim().toUpperCase();
  return paintTapeInventoryCategories.includes(normalized as PaintTapeInventoryCategory)
    ? (normalized as PaintTapeInventoryCategory)
    : 'DODATKI';
};

const mapPaintTapeInventoryCatalogItem = (row: any): PaintTapeInventoryCatalogItem => ({
  id: String(row.id),
  itemIndex: String(row.item_index ?? '').trim(),
  itemCode: row.item_code ? String(row.item_code).trim() : null,
  name: String(row.name ?? '').trim(),
  category: normalizePaintTapeInventoryCategory(row.category),
  unit: String(row.unit ?? '').trim() || 'szt.',
  sortOrder: toNumber(row.sort_order),
  isActive: row.is_active !== false,
  createdAt: row.created_at ?? new Date().toISOString(),
  createdBy: String(row.created_by ?? '').trim() || 'nieznany'
});

const mapPaintTapeInventorySession = (row: any): PaintTapeInventorySession => ({
  id: String(row.id),
  inventoryDate: String(row.inventory_date),
  status: row.status === 'CLOSED' ? 'CLOSED' : 'OPEN',
  expectedCount: toNumber(row.expected_count),
  checkedCount: toNumber(row.checked_count),
  createdAt: row.created_at ?? new Date().toISOString(),
  createdBy: String(row.created_by ?? '').trim() || 'nieznany',
  completedAt: row.completed_at ?? null,
  completedBy: row.completed_by ? String(row.completed_by).trim() : null
});

const mapPaintTapeInventoryEntry = (row: any): PaintTapeInventoryEntry => ({
  id: String(row.id),
  sessionId: String(row.session_id),
  catalogItemId: String(row.catalog_item_id),
  qty: toNumber(row.qty),
  location: row.location ? String(row.location) : null,
  note: row.note ? String(row.note) : null,
  checkedAt: row.checked_at ?? new Date().toISOString(),
  checkedBy: String(row.checked_by ?? '').trim() || 'nieznany'
});

const mapPaintTapeSettlement = (
  row: any,
  issueRows: any[] = []
): PaintTapeSettlement => {
  const startQty = toNumber(row.start_qty);
  const warehouseIssuedIssues = issueRows.map(mapPaintTapeSettlementIssue);
  const warehouseIssuedQty =
    warehouseIssuedIssues.length > 0
      ? warehouseIssuedIssues.reduce((sum, issue) => sum + issue.qty, 0)
      : toNumber(row.warehouse_issued_qty);
  const endQty = row.end_qty === null || row.end_qty === undefined ? null : toNumber(row.end_qty);
  const producedQty =
    row.produced_qty === null || row.produced_qty === undefined ? null : toNumber(row.produced_qty);
  const usageQty = endQty === null ? null : Math.max(0, startQty + warehouseIssuedQty - endQty);
  const usagePerPiece =
    usageQty !== null && producedQty !== null && producedQty > 0 ? usageQty / producedQty : null;

  return {
    id: String(row.id),
    createdAt: row.created_at ?? new Date().toISOString(),
    updatedAt: row.updated_at ?? row.created_at ?? new Date().toISOString(),
    createdBy: String(row.created_by ?? '').trim() || 'nieznany',
    orderNumber: String(row.order_number ?? '').trim(),
    detailName: String(row.detail_name ?? '').trim(),
    itemName: String(row.item_name ?? '').trim(),
    itemIndexCode: row.item_index_code ? String(row.item_index_code).trim() : null,
    unit: String(row.unit ?? '').trim() || 'kg',
    startQty,
    warehouseIssuedQty,
    warehouseIssuedIssues,
    endQty,
    producedQty,
    usageQty,
    usagePerPiece,
    orderNote: row.order_note ? String(row.order_note) : null,
    usageCheckNote: row.usage_check_note ? String(row.usage_check_note) : null,
    status: normalizePaintTapeStatus(row.status, endQty, producedQty),
    productionCompletedAt: row.production_completed_at ?? null,
    erpArchive: row.erp_archive ? {
      date: String(row.erp_archive.date),
      entry: row.erp_archive.entry ? mapOriginalInventoryErpSnapshotEntry(row.erp_archive.entry) : null
    } : null,
    accountedAt: row.accounted_at ?? null,
    accountedBy: row.accounted_by ? String(row.accounted_by).trim() : null
  };
};

const mapRaportZmianowySession = (row: any): RaportZmianowySession => ({
  id: row.id,
  createdAt: row.created_at,
  createdBy: row.created_by,
  dateKey: row.session_date ?? formatDate(new Date(row.created_at)),
  planSheet: row.plan_sheet ?? '',
  fileName: row.file_name ?? null
});

const mapRaportZmianowyItem = (row: any): RaportZmianowyItem => ({
  id: row.id,
  sessionId: row.session_id,
  indexCode: row.index_code,
  description: row.description ?? null,
  station: row.station ?? null,
  createdAt: row.created_at
});

const mapRaportZmianowyEntry = (row: any): RaportZmianowyEntry => ({
  id: row.id,
  itemId: row.item_id,
  note: row.note ?? '',
  createdAt: row.created_at,
  authorId: row.author_id ?? null,
  authorName: row.author_name ?? 'nieznany',
  editedAt: row.edited_at ?? null,
  editedById: row.edited_by_id ?? null,
  editedByName: row.edited_by_name ?? null
});

const mapAuditEvent = (row: any): AuditEvent => ({
  id: row.id,
  at: row.at,
  user: row.user_name,
  action: row.action,
  warehouse: row.warehouse ?? undefined,
  location: row.location ?? undefined,
  material: row.material ?? undefined,
  prevQty: row.prev_qty ?? null,
  nextQty: row.next_qty ?? null
});

const AUDIT_DOCUMENT_LOCATION_REGEX =
  /^dokument:([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const AUDIT_ITEM_MATERIAL_REGEX =
  /^pozycja:([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;

const extractDocumentIdFromAuditLocation = (value: string | undefined) => {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const match = text.match(AUDIT_DOCUMENT_LOCATION_REGEX);
  return match?.[1] ?? null;
};

const extractItemIdFromAuditMaterial = (value: string | undefined) => {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const match = text.match(AUDIT_ITEM_MATERIAL_REGEX);
  return match?.[1] ?? null;
};

const enrichAuditEventsForDisplay = async (events: AuditEvent[]) => {
  const documentIds = new Set<string>();
  const itemIds = new Set<string>();

  events.forEach((event) => {
    const documentId = extractDocumentIdFromAuditLocation(event.location);
    if (documentId) {
      documentIds.add(documentId);
    }
    const itemId = extractItemIdFromAuditMaterial(event.material);
    if (itemId) {
      itemIds.add(itemId);
    }
  });

  const documentNumberById = new Map<string, string>();
  const indexCodeByItemId = new Map<string, string>();

  const chunkSize = 400;
  const documentIdList = [...documentIds];
  for (let i = 0; i < documentIdList.length; i += chunkSize) {
    const chunk = documentIdList.slice(i, i + chunkSize);
    const { data, error } = await supabaseAdmin
      .from('warehouse_transfer_documents')
      .select('id, document_number')
      .in('id', chunk);
    if (error) throw error;
    (data ?? []).forEach((row: any) => {
      const id = String(row.id ?? '').trim();
      const number = String(row.document_number ?? '').trim();
      if (id && number) {
        documentNumberById.set(id, number);
      }
    });
  }

  const itemIdList = [...itemIds];
  for (let i = 0; i < itemIdList.length; i += chunkSize) {
    const chunk = itemIdList.slice(i, i + chunkSize);
    const { data, error } = await supabaseAdmin
      .from('warehouse_transfer_document_items')
      .select('id, index_code')
      .in('id', chunk);
    if (error) throw error;
    (data ?? []).forEach((row: any) => {
      const id = String(row.id ?? '').trim();
      const indexCode = String(row.index_code ?? '').trim();
      if (id && indexCode) {
        indexCodeByItemId.set(id, indexCode);
      }
    });
  }

  return events.map((event) => {
    const documentId = extractDocumentIdFromAuditLocation(event.location);
    const itemId = extractItemIdFromAuditMaterial(event.material);
    const location =
      documentId && documentNumberById.has(documentId)
        ? `Dokument ${documentNumberById.get(documentId)}`
        : event.location;
    const material =
      itemId && indexCodeByItemId.has(itemId) ? indexCodeByItemId.get(itemId) : event.material;
    return {
      ...event,
      location: location ?? undefined,
      material: material ?? undefined
    };
  });
};

const buildEntriesByDate = (rows: any[]): EntriesByDate => {
  const result: EntriesByDate = {};
  rows.forEach((row) => {
    const dateKey = row.date_key;
    if (!result[dateKey]) {
      result[dateKey] = {};
    }
    const dateBucket = result[dateKey];
    if (!dateBucket[row.location_id]) {
      dateBucket[row.location_id] = {};
    }
    dateBucket[row.location_id][row.material_id] = {
      qty: toNumber(row.qty),
      confirmed: row.confirmed ?? false,
      comment: row.comment ?? undefined
    };
  });
  return result;
};

const mergeEntryBuckets = (
  base: Record<string, { qty: number; confirmed: boolean; comment?: string }>,
  override: Record<string, { qty: number; confirmed: boolean; comment?: string }>
) => ({
  ...base,
  ...override
});

const statusCodeFromError = (code: string) => {
  if (code === 'UNAUTHORIZED' || code === 'SESSION_EXPIRED') return 401;
  if (code === 'FORBIDDEN' || code === INVENTORY_OWNER_ERROR) return 403;
  if (code === 'ERP_ORIGINALS_PROXY_NOT_CONFIGURED') return 503;
  if (code === 'ERP_ORIGINALS_PROXY_UNAUTHORIZED') return 403;
  if (code === 'MIGRATION_REQUIRED_ORIGINAL_INVENTORY_ERP_SNAPSHOTS') return 503;
  if (code === 'MIGRATION_REQUIRED_PAINT_TAPE_SETTLEMENTS') return 503;
  if (code === 'MIGRATION_REQUIRED_PAINT_TAPE_SETTLEMENT_ACCOUNTING') return 503;
  if (code === 'SETTLEMENT_DONE_LOCKED') return 409;
  if (code === 'INVENTORY_COMMENT_CONFLICT') return 409;
  if (code === 'MIGRATION_REQUIRED_PAINT_TAPE_INVENTORY_COMMENTS') return 503;
  if (
    code === 'ERP_ORIGINALS_PROXY_UNAVAILABLE' ||
    code === 'ERP_ORIGINALS_PROXY_TIMEOUT' ||
    code === 'ERP_ORIGINALS_PROXY_BAD_RESPONSE'
  ) {
    return 502;
  }
  if (code === 'NOT_FOUND' || code === 'ENTRY_MISSING') return 404;
  if (code === 'DUPLICATE') return 409;
  if (code === 'INVALID_CREDENTIALS') return 401;
  if (code === 'INACTIVE') return 403;
  return 400;
};

const errorCodeFromError = (error: unknown) => {
  if (error && typeof error === 'object') {
    const maybeCode = (error as { code?: string }).code;
    if (maybeCode === '23505') return 'DUPLICATE';
    if (maybeCode === '23514') return 'CHECK_VIOLATION';
    if (typeof maybeCode === 'string') return maybeCode;
  }
  if (error instanceof Error) return error.message || 'UNKNOWN';
  return 'UNKNOWN';
};

const ALL_PRZEMIALY_TABS: WarehouseTab[] = [
  'dashboard',
  'spis',
  'spis-oryginalow',
  'przesuniecia',
  'raporty',
  'kartoteka',
  'wymieszane',
  'suszarki'
];

const ERP_MODULE_TABS: WarehouseTab[] = [
  'erp-wypisz-dokument',
  'erp-magazynier',
  'erp-rozdzielca',
  'erp-rozdzielca-zmianowy',
  'erp-historia-dokumentow'
];

const requireWarehouseAccess = (user: AppUser, warehouse: WarehouseKey) => {
  if (!canAccessWarehouse(user, warehouse)) {
    throw new Error('FORBIDDEN');
  }
};

const requireAnyTabAccess = (
  user: AppUser,
  warehouse: WarehouseKey,
  tabs: WarehouseTab[]
) => {
  requireWarehouseAccess(user, warehouse);
  if (!tabs.some((tab) => canSeeTab(user, warehouse, tab))) {
    throw new Error('FORBIDDEN');
  }
};

const requireWarehouseWriteAccess = (user: AppUser, warehouse: WarehouseKey) => {
  requireWarehouseAccess(user, warehouse);
  if (isReadOnly(user, warehouse)) {
    throw new Error('FORBIDDEN');
  }
};

const requireTabWriteAccess = (
  user: AppUser,
  warehouse: WarehouseKey,
  tabs: WarehouseTab[]
) => {
  requireAnyTabAccess(user, warehouse, tabs);
  if (isReadOnly(user, warehouse)) {
    throw new Error('FORBIDDEN');
  }
};

const canAccessOriginalInventoryInPlanning = (user: AppUser) =>
  canSeeTab(
    user,
    'PLANOWANIE_ZAPOTRZEBOWANIA',
    'planowanie-zapotrzebowania'
  );

const requireOriginalInventoryReadAccess = (user: AppUser) => {
  if (canAccessOriginalInventoryInPlanning(user)) return;
  requireAnyTabAccess(user, 'PRZEMIALY', ['spis-oryginalow']);
};

const requireOriginalInventoryWriteAccess = (
  user: AppUser,
  przemialyTabs: WarehouseTab[] = ['spis-oryginalow']
) => {
  if (canAccessOriginalInventoryInPlanning(user)) {
    if (isReadOnly(user, 'PLANOWANIE_ZAPOTRZEBOWANIA')) {
      throw new Error('FORBIDDEN');
    }
    return;
  }
  requireTabWriteAccess(user, 'PRZEMIALY', przemialyTabs);
};

const requireOriginalInventoryOrPaintTapeReadAccess = (
  user: AppUser,
  przemialyTabs: WarehouseTab[] = ['spis-oryginalow']
) => {
  if (canAccessOriginalInventoryInPlanning(user)) return;
  if (canSeeTab(user, 'FARBY_TASMY', 'rozliczanie-farb-tasm')) return;
  requireAnyTabAccess(user, 'PRZEMIALY', przemialyTabs);
};

const requireWarehouseAdminAccess = (user: AppUser, warehouse: WarehouseKey) => {
  if (!isWarehouseAdmin(user, warehouse)) {
    throw new Error('FORBIDDEN');
  }
};

const getActorName = (user: AppUser) =>
  user.name?.trim() || user.username?.trim() || 'nieznany';

const isErpWarehouseManagementAction = (action: string, payload: any) => {
  switch (action) {
    case 'addWarehouse':
    case 'addLocation':
    case 'getWarehousesAdmin':
    case 'getLocationsAdmin':
      return normalizeWarehouseAdminScope(payload?.scope) === 'ERP';
    case 'updateWarehouse':
    case 'removeWarehouse':
      return (
        normalizeWarehouseAdminScope(payload?.scope) === 'ERP' ||
        isErpWarehouseId(String(payload?.id ?? '').trim())
      );
    case 'updateLocation':
    case 'removeLocation':
      return (
        normalizeWarehouseAdminScope(payload?.scope) === 'ERP' ||
        isErpLocationId(String(payload?.id ?? '').trim())
      );
    default:
      return false;
  }
};

const ensureActionAccess = (action: string, user: AppUser, payload: any) => {
  const requirePaintTapeWriteAccess = (permission: PaintTapePermissionKey) => {
    requireTabWriteAccess(user, 'FARBY_TASMY', ['rozliczanie-farb-tasm']);
    if (!canUsePaintTapePermission(user, permission)) {
      throw new Error('FORBIDDEN');
    }
  };
  const requirePaintTapeUpdatePermissions = () => {
    const fields: Record<string, PaintTapePermissionKey> = {
      accounted: 'accounting', reopen: 'accounting', orderNote: 'accounting', usageCheckNote: 'accounting',
      producedQty: 'details', moveToOpen: 'details',
      orderNumber: 'open', detailName: 'open', itemName: 'open', itemIndexCode: 'open', unit: 'open',
      startQty: 'open', warehouseIssuedQty: 'open', endQty: 'open', completeProduction: 'open', productionCompletedAt: 'open'
    };
    const keys = Object.keys(payload ?? {}).filter(key => key !== 'id');
    if (keys.length === 0) requirePaintTapeWriteAccess('open');
    for (const key of keys) {
      if (!Object.prototype.hasOwnProperty.call(fields, key)) throw new Error('FORBIDDEN');
      requirePaintTapeWriteAccess(fields[key]);
    }
  };

  switch (action) {
    case 'getDashboard':
    case 'getTotalsHistory':
    case 'getMonthlyDelta':
    case 'getDashboardMonthStats':
    case 'getMonthlyMaterialBreakdown':
    case 'getTopCatalogTotal':
      requireAnyTabAccess(user, 'PRZEMIALY', ['dashboard']);
      return;
    case 'getReports':
    case 'getDailyHistory':
    case 'getPeriodReport':
    case 'getYearlyReport':
      requireAnyTabAccess(user, 'PRZEMIALY', ['raporty']);
      return;
    case 'getCurrentMaterialTotals':
      if (payload?.scope === 'all') {
        requireAnyTabAccess(user, 'PRZEMIALY', ['kartoteka']);
      } else {
        requireAnyTabAccess(user, 'PRZEMIALY', ['dashboard', 'kartoteka']);
      }
      return;
    case 'getMaterialLocations':
    case 'getRegrindCatalogErpComparison':
      requireAnyTabAccess(user, 'PRZEMIALY', ['kartoteka']);
      return;
    case 'getLocationsOverview':
    case 'getLocationDetail':
      requireAnyTabAccess(user, 'PRZEMIALY', ['spis']);
      return;
    case 'upsertEntry':
    case 'addInventoryMeasure':
    case 'updateInventoryMeasure':
    case 'deleteInventoryMeasure':
    case 'confirmNoChangeEntry':
    case 'confirmNoChangeLocation':
    case 'closeSpis':
      requireTabWriteAccess(user, 'PRZEMIALY', ['spis']);
      return;
    case 'getTransfers':
      requireAnyTabAccess(user, 'PRZEMIALY', ['przesuniecia']);
      return;
    case 'getWarehouseTransferDocuments':
    case 'getWarehouseTransferDocument':
    case 'getErpTargetLocations':
      requireAnyTabAccess(user, 'PRZESUNIECIA_ERP', ERP_MODULE_TABS);
      return;
    case 'addTransfer':
    case 'cancelTransfer':
      requireTabWriteAccess(user, 'PRZEMIALY', ['przesuniecia']);
      return;
    case 'createWarehouseTransferDocument':
      requireTabWriteAccess(user, 'PRZESUNIECIA_ERP', ['erp-wypisz-dokument']);
      return;
    case 'addWarehouseTransferItemIssue':
    case 'updateWarehouseTransferItemIssue':
    case 'removeWarehouseTransferItemIssue':
      requireTabWriteAccess(user, 'PRZESUNIECIA_ERP', ['erp-magazynier']);
      return;
    case 'markWarehouseTransferDocumentIssued':
      requireTabWriteAccess(user, 'PRZESUNIECIA_ERP', ['erp-magazynier']);
      return;
    case 'requestWarehouseTransferPackage':
      requireTabWriteAccess(user, 'PRZESUNIECIA_ERP', ['erp-rozdzielca-zmianowy']);
      return;
    case 'addWarehouseTransferItemReceipt':
    case 'updateWarehouseTransferItemReceipt':
    case 'removeWarehouseTransferItemReceipt':
      requireTabWriteAccess(user, 'PRZESUNIECIA_ERP', ['erp-rozdzielca']);
      return;
    case 'closeWarehouseTransferDocument':
      requireTabWriteAccess(user, 'PRZESUNIECIA_ERP', [
        'erp-rozdzielca',
        'erp-rozdzielca-zmianowy',
        'erp-historia-dokumentow'
      ]);
      return;
    case 'removeWarehouseTransferDocument':
      requireTabWriteAccess(user, 'PRZESUNIECIA_ERP', [
        'erp-magazynier',
        'erp-rozdzielca',
        'erp-historia-dokumentow'
      ]);
      return;
    case 'addErpTargetLocation':
    case 'updateErpTargetLocation':
    case 'removeErpTargetLocation':
      requireWarehouseAdminAccess(user, 'PRZESUNIECIA_ERP');
      return;
    case 'getMixedMaterials':
      requireAnyTabAccess(user, 'PRZEMIALY', ['wymieszane']);
      return;
    case 'addMixedMaterial':
    case 'removeMixedMaterial':
    case 'deleteMixedMaterial':
    case 'transferMixedMaterial':
      requireTabWriteAccess(user, 'PRZEMIALY', ['wymieszane']);
      return;
    case 'getDryers':
      requireAnyTabAccess(user, 'PRZEMIALY', ['suszarki']);
      return;
    case 'setDryerMaterial':
      requireTabWriteAccess(user, 'PRZEMIALY', ['suszarki']);
      return;
    case 'getOriginalInventoryReportHistory':
    case 'getOriginalInventoryReportOptions':
    case 'getOriginalInventory':
      requireOriginalInventoryReadAccess(user);
      return;
    case 'getOriginalInventoryCatalog':
    case 'getOriginalInventoryCatalogRestrictions':
    case 'searchOriginalInventoryCatalog':
    case 'resolveOriginalInventoryCatalogMaterial':
    case 'getOriginalInventoryPalletSets':
    case 'getOriginalInventorySilosConfig':
    case 'getOriginalInventorySiloEntries':
    case 'getOriginalInventoryGrindTasks':
      requireOriginalInventoryOrPaintTapeReadAccess(user, [
        'spis-oryginalow',
        'suszarki'
      ]);
      return;
    case 'getPaintTapeSettlements':
    case 'getPaintTapeTechnologyUsages':
    case 'getPaintTapeInventory':
    case 'getProductionDetailSuggestions':
      if (canSeeTab(user, 'FARBY_TASMY', 'rozliczanie-farb-tasm')) return;
      requireAnyTabAccess(user, 'PRZEMIALY', ['spis-oryginalow', 'suszarki']);
      return;
    case 'getOriginalInventoryCatalogFromErp':
      requireOriginalInventoryOrPaintTapeReadAccess(user);
      return;
    case 'getPaintTapeInventoryCatalogAdmin':
    case 'getPaintTapeInventorySessionsAdmin':
    case 'setPaintTapeInventoryCatalogItemActive':
      requireWarehouseAdminAccess(user, 'FARBY_TASMY');
      return;
    case 'removePaintTapeInventorySession':
      if (!isHeadAdmin(user)) throw new Error('FORBIDDEN');
      return;
    case 'getPaintTapeInventoryComments':
      requireAnyTabAccess(user, 'FARBY_TASMY', ['rozliczanie-farb-tasm']);
      if (!getPaintTapePermissions(user).inventoryComments) throw new Error('FORBIDDEN');
      return;
    case 'savePaintTapeInventoryComment':
      requirePaintTapeWriteAccess('inventoryComments');
      return;
    case 'getOriginalInventoryErpSnapshot':
      requireOriginalInventoryOrPaintTapeReadAccess(user);
      return;
    case 'getOriginalInventoryErpSnapshotsByDates':
      requireOriginalInventoryOrPaintTapeReadAccess(user);
      return;
    case 'addOriginalInventory':
    case 'addOriginalInventoryPalletSet':
    case 'updateOriginalInventoryPalletSet':
    case 'removeOriginalInventoryPalletSet':
    case 'saveOriginalInventorySiloEntry':
    case 'saveOriginalInventoryFixedDeviceEntry':
    case 'addOriginalInventoryGrindTask':
    case 'removeOriginalInventoryGrindTask':
    case 'removeOriginalInventoryGrindTasks':
    case 'updateOriginalInventoryGrindTaskTargets':
    case 'completeOriginalInventoryGrindTask':
    case 'completeOriginalInventoryGrindTasks':
    case 'reopenOriginalInventoryGrindTasks':
      requireOriginalInventoryWriteAccess(user);
      return;
    case 'createPaintTapeSettlement':
      requirePaintTapeWriteAccess('create');
      return;
    case 'updatePaintTapeSettlement':
      requirePaintTapeUpdatePermissions();
      return;
    case 'addPaintTapeSettlementIssue':
    case 'removePaintTapeSettlement':
    case 'upsertPaintTapeTechnologyUsages':
    case 'savePaintTapeInventoryEntry':
    case 'updatePaintTapeInventoryEntry':
    case 'removePaintTapeInventoryEntry':
    case 'addPaintTapeInventoryCatalogItem':
    case 'closePaintTapeInventorySession':
    case 'reopenPaintTapeInventorySession':
      requirePaintTapeWriteAccess('open');
      return;
    case 'addOriginalInventoryCatalog':
      requireOriginalInventoryWriteAccess(user, [
        'spis-oryginalow',
        'suszarki'
      ]);
      return;
    case 'addOriginalInventoryCatalogBulk':
    case 'updateOriginalInventory':
    case 'removeOriginalInventory':
    case 'removeOriginalInventoryCatalog':
    case 'removeOriginalInventoryErpSnapshot':
      requireOriginalInventoryWriteAccess(user);
      return;
    case 'getCatalog':
      if (canAccessOriginalInventoryInPlanning(user)) return;
      requireAnyTabAccess(user, 'PRZEMIALY', ALL_PRZEMIALY_TABS);
      return;
    case 'addMaterial':
      requireTabWriteAccess(user, 'PRZEMIALY', ['suszarki']);
      return;
    case 'getWarehouses':
      if (canAccessOriginalInventoryInPlanning(user)) return;
      requireWarehouseAccess(user, 'PRZEMIALY');
      return;
    case 'getLocations':
    case 'getWarehouse':
    case 'getLocation':
    case 'getMaterials':
      requireWarehouseAccess(user, 'PRZEMIALY');
      return;
    case 'getLocationsAdmin':
    case 'getWarehousesAdmin':
    case 'addWarehouse':
    case 'updateWarehouse':
    case 'removeWarehouse':
    case 'addLocation':
    case 'updateLocation':
    case 'removeLocation': {
      if (isErpWarehouseManagementAction(action, payload)) {
        requireWarehouseAdminAccess(user, 'PRZESUNIECIA_ERP');
        return;
      }
      requireWarehouseAdminAccess(user, 'PRZEMIALY');
      return;
    }
    case 'getAudit':
    case 'upsertOriginalInventorySiloConfig':
    case 'removeOriginalInventorySiloConfig':
    case 'addCatalog':
    case 'addMaterialCatalogBulk':
    case 'getCatalogs':
    case 'addMaterialBulk':
    case 'removeMaterial':
    case 'updateMaterialCatalog':
    case 'updateMaterial':
    case 'removeCatalog':
    case 'applyInventoryAdjustment':
    case 'getInventoryAdjustments':
    case 'addDryer':
    case 'updateDryer':
    case 'removeDryer':
      requireWarehouseAdminAccess(user, 'PRZEMIALY');
      return;
    case 'getSpareParts':
      requireAnyTabAccess(user, 'CZESCI', ['stany', 'pobierz', 'uzupelnij']);
      return;
    case 'getSparePartHistory':
      requireAnyTabAccess(user, 'CZESCI', ['historia']);
      return;
    case 'adjustSparePart':
      requireWarehouseWriteAccess(user, 'CZESCI');
      if (payload?.kind === 'OUT') {
        requireAnyTabAccess(user, 'CZESCI', ['pobierz']);
      } else {
        requireAnyTabAccess(user, 'CZESCI', ['uzupelnij']);
      }
      return;
    case 'addSparePart':
    case 'updateSparePart':
    case 'removeSparePart':
    case 'setSparePartQty':
      requireWarehouseAdminAccess(user, 'CZESCI');
      return;
    case 'getRaportZmianowySessions':
    case 'getRaportZmianowySession':
    case 'getRaportZmianowyEntries':
      requireAnyTabAccess(user, 'RAPORT_ZMIANOWY', ['raport-zmianowy']);
      return;
    case 'createRaportZmianowySession':
    case 'addRaportZmianowyItem':
    case 'updateRaportZmianowyItem':
    case 'addRaportZmianowyEntry':
    case 'updateRaportZmianowyEntry':
      requireTabWriteAccess(user, 'RAPORT_ZMIANOWY', ['raport-zmianowy']);
      return;
    case 'removeRaportZmianowySession':
    case 'removeRaportZmianowyEntry':
      requireWarehouseAdminAccess(user, 'RAPORT_ZMIANOWY');
      return;
    default:
      return;
  }
};

const AUDITABLE_ACTIONS = new Set<string>([
  'upsertEntry',
  'addInventoryMeasure',
  'updateInventoryMeasure',
  'deleteInventoryMeasure',
  'confirmNoChangeEntry',
  'confirmNoChangeLocation',
  'closeSpis',
  'addCatalog',
  'addMaterialCatalogBulk',
  'addMaterial',
  'addMaterialBulk',
  'removeMaterial',
  'updateMaterialCatalog',
  'updateMaterial',
  'removeCatalog',
  'addWarehouse',
  'updateWarehouse',
  'removeWarehouse',
  'addLocation',
  'updateLocation',
  'removeLocation',
  'addTransfer',
  'cancelTransfer',
  'createWarehouseTransferDocument',
  'addWarehouseTransferItemIssue',
  'updateWarehouseTransferItemIssue',
  'removeWarehouseTransferItemIssue',
  'markWarehouseTransferDocumentIssued',
  'requestWarehouseTransferPackage',
  'addWarehouseTransferItemReceipt',
  'updateWarehouseTransferItemReceipt',
  'removeWarehouseTransferItemReceipt',
  'closeWarehouseTransferDocument',
  'removeWarehouseTransferDocument',
  'addErpTargetLocation',
  'updateErpTargetLocation',
  'removeErpTargetLocation',
  'applyInventoryAdjustment',
  'addMixedMaterial',
  'removeMixedMaterial',
  'deleteMixedMaterial',
  'transferMixedMaterial',
  'addDryer',
  'updateDryer',
  'removeDryer',
  'setDryerMaterial',
  'addOriginalInventory',
  'addOriginalInventoryPalletSet',
  'updateOriginalInventoryPalletSet',
  'removeOriginalInventoryPalletSet',
  'saveOriginalInventorySiloEntry',
  'saveOriginalInventoryFixedDeviceEntry',
  'addOriginalInventoryCatalog',
  'addOriginalInventoryCatalogBulk',
  'upsertOriginalInventorySiloConfig',
  'removeOriginalInventorySiloConfig',
  'removeOriginalInventoryErpSnapshot',
  'updateOriginalInventory',
  'removeOriginalInventory',
  'removeOriginalInventoryCatalog',
  'createPaintTapeSettlement',
  'updatePaintTapeSettlement',
  'addPaintTapeSettlementIssue',
  'removePaintTapeSettlement',
  'upsertPaintTapeTechnologyUsages',
  'savePaintTapeInventoryEntry',
  'savePaintTapeInventoryComment',
  'removePaintTapeInventoryEntry',
  'addPaintTapeInventoryCatalogItem',
  'setPaintTapeInventoryCatalogItemActive',
  'removePaintTapeInventorySession',
  'closePaintTapeInventorySession',
  'reopenPaintTapeInventorySession',
  'addSparePart',
  'updateSparePart',
  'removeSparePart',
  'setSparePartQty',
  'adjustSparePart',
  'createRaportZmianowySession',
  'removeRaportZmianowySession',
  'addRaportZmianowyItem',
  'updateRaportZmianowyItem',
  'addRaportZmianowyEntry',
  'updateRaportZmianowyEntry',
  'removeRaportZmianowyEntry'
]);

const CZESCI_AUDIT_ACTIONS = new Set<string>([
  'addSparePart',
  'updateSparePart',
  'removeSparePart',
  'setSparePartQty',
  'adjustSparePart'
]);

const RAPORT_ZMIANOWY_AUDIT_ACTIONS = new Set<string>([
  'createRaportZmianowySession',
  'removeRaportZmianowySession',
  'addRaportZmianowyItem',
  'updateRaportZmianowyItem',
  'addRaportZmianowyEntry',
  'updateRaportZmianowyEntry',
  'removeRaportZmianowyEntry'
]);

const PAINT_TAPE_AUDIT_ACTIONS = new Set<string>([
  'savePaintTapeInventoryComment',
  'createPaintTapeSettlement',
  'updatePaintTapeSettlement',
  'addPaintTapeSettlementIssue',
  'removePaintTapeSettlement',
  'upsertPaintTapeTechnologyUsages',
  'savePaintTapeInventoryEntry',
  'removePaintTapeInventoryEntry',
  'addPaintTapeInventoryCatalogItem',
  'setPaintTapeInventoryCatalogItemActive',
  'removePaintTapeInventorySession',
  'closePaintTapeInventorySession',
  'reopenPaintTapeInventorySession'
]);

const ERP_AUDIT_ACTIONS = new Set<string>([
  'createWarehouseTransferDocument',
  'addWarehouseTransferItemIssue',
  'updateWarehouseTransferItemIssue',
  'removeWarehouseTransferItemIssue',
  'markWarehouseTransferDocumentIssued',
  'requestWarehouseTransferPackage',
  'addWarehouseTransferItemReceipt',
  'updateWarehouseTransferItemReceipt',
  'removeWarehouseTransferItemReceipt',
  'closeWarehouseTransferDocument',
  'removeWarehouseTransferDocument',
  'addErpTargetLocation',
  'updateErpTargetLocation',
  'removeErpTargetLocation'
]);

const AUDIT_ACTION_LABELS: Partial<Record<string, string>> = {
  upsertEntry: 'Spis: zapis pozycji',
  addInventoryMeasure: 'Spis: dodanie pomiaru',
  updateInventoryMeasure: 'Spis: korekta pomiaru',
  deleteInventoryMeasure: 'Spis: usuni臋cie pomiaru',
  confirmNoChangeEntry: 'Spis: potwierdzenie bez zmian',
  confirmNoChangeLocation: 'Spis: potwierdzenie lokalizacji',
  addTransfer: 'Przesuniecia: nowy ruch',
  cancelTransfer: 'Przesuniecia: cofniecie ruchu',
  createWarehouseTransferDocument: 'Przesuniecia magazynowe: nowy dokument',
  addWarehouseTransferItemIssue: 'Przesuniecia magazynowe: wydanie pozycji',
  updateWarehouseTransferItemIssue: 'Przesuniecia magazynowe: edycja wydania',
  removeWarehouseTransferItemIssue: 'Przesuniecia magazynowe: usuniecie wydania',
  markWarehouseTransferDocumentIssued: 'Przesuniecia magazynowe: wydano wszystkie pozycje',
  requestWarehouseTransferPackage: 'Przesuniecia magazynowe: prosba o paczke',
  addWarehouseTransferItemReceipt: 'Przesuniecia magazynowe: przyjecie pozycji',
  updateWarehouseTransferItemReceipt: 'Przesuniecia magazynowe: edycja przyjecia',
  removeWarehouseTransferItemReceipt: 'Przesuniecia magazynowe: usuniecie przyjecia',
  closeWarehouseTransferDocument: 'Przesuniecia magazynowe: zamkniecie dokumentu',
  removeWarehouseTransferDocument: 'Przesuniecia magazynowe: usuniecie dokumentu',
  addErpTargetLocation: 'Przesuniecia magazynowe: dodanie lokalizacji docelowej',
  updateErpTargetLocation: 'Przesuniecia magazynowe: edycja lokalizacji docelowej',
  removeErpTargetLocation: 'Przesuniecia magazynowe: usuniecie lokalizacji docelowej',
  addWarehouse: 'Administracja: dodanie magazynu',
  updateWarehouse: 'Administracja: edycja magazynu',
  removeWarehouse: 'Administracja: usuniecie magazynu',
  addLocation: 'Administracja: dodanie lokalizacji',
  updateLocation: 'Administracja: edycja lokalizacji',
  removeLocation: 'Administracja: usuniecie lokalizacji',
  addCatalog: 'Kartoteki: dodanie kartoteki',
  addMaterialCatalogBulk: 'Kartoteki: import kartotek',
  removeCatalog: 'Kartoteki: usuniecie kartoteki',
  addMaterialBulk: 'Kartoteki: import przemialow',
  removeMaterial: 'Kartoteki: usuniecie przemialu',
  updateMaterialCatalog: 'Kartoteki: przypisanie przemialu do kartoteki',
  updateMaterial: 'Kartoteki: edycja nazwy przemialu',
  addDryer: 'Suszarki: dodanie suszarki',
  updateDryer: 'Suszarki: edycja suszarki',
  removeDryer: 'Suszarki: usuniecie suszarki',
  deleteMixedMaterial: 'Wymieszane: usuniecie pozycji',
  addOriginalInventoryCatalog: 'Spis oryginalow: dodanie pozycji slownika',
  addOriginalInventoryCatalogBulk: 'Spis oryginalow: import slownika',
  upsertOriginalInventorySiloConfig: 'Spis oryginalow: konfiguracja silosa',
  removeOriginalInventorySiloConfig: 'Spis oryginalow: usuniecie konfiguracji silosa',
  removeOriginalInventoryCatalog: 'Spis oryginalow: usuniecie pozycji slownika',
  removeOriginalInventoryErpSnapshot: 'Spis oryginalow: usuniecie snapshotu ERP',
  applyInventoryAdjustment: 'Inwentaryzacja: korekta stanu',
  addMixedMaterial: 'Wymieszane: dodanie',
  removeMixedMaterial: 'Wymieszane: rozchod',
  transferMixedMaterial: 'Wymieszane: transfer',
  setDryerMaterial: 'Suszarki: przypisanie tworzywa',
  addOriginalInventory: 'Spis oryginalow: dodanie wpisu',
  addOriginalInventoryPalletSet: 'Spis rzeczywisty: dodanie zestawu paletowego',
  updateOriginalInventoryPalletSet: 'Spis rzeczywisty: zmiana zestawu paletowego',
  removeOriginalInventoryPalletSet: 'Spis rzeczywisty: usuniecie zestawu paletowego',
  saveOriginalInventorySiloEntry: 'Spis oryginalow: zapis silosa',
  saveOriginalInventoryFixedDeviceEntry: 'Spis oryginalow: zapis suszarki lub bufora CS',
  updateOriginalInventory: 'Spis oryginalow: aktualizacja wpisu',
  removeOriginalInventory: 'Spis oryginalow: usuniecie wpisu',
  createPaintTapeSettlement: 'Rozliczanie farb i rozcienczalnikow: nowe zlecenie',
  updatePaintTapeSettlement: 'Rozliczanie farb i rozcienczalnikow: aktualizacja zlecenia',
  addPaintTapeSettlementIssue: 'Rozliczanie farb i rozcienczalnikow: ruch pobrania z magazynu',
  removePaintTapeSettlement: 'Rozliczanie farb i rozcienczalnikow: usuniecie zlecenia',
  upsertPaintTapeTechnologyUsages: 'Rozliczanie farb i rozcienczalnikow: import norm technologicznych',
  savePaintTapeInventoryEntry: 'Spis farb i tasm: zapis pozycji',
  savePaintTapeInventoryComment: 'Spis farb i tasm: zapis komentarza',
  updatePaintTapeInventoryEntry: 'Spis farb i tasm: korekta pomiaru',
  removePaintTapeInventoryEntry: 'Spis farb i tasm: usuniecie pomiaru',
  addPaintTapeInventoryCatalogItem: 'Spis farb i tasm: nowa kartoteka',
  setPaintTapeInventoryCatalogItemActive: 'Spis farb i tasm: zmiana aktywnosci kartoteki',
  removePaintTapeInventorySession: 'Spis farb i tasm: usuniecie calego spisu',
  closePaintTapeInventorySession: 'Spis farb i tasm: zamkniecie spisu',
  reopenPaintTapeInventorySession: 'Spis farb i tasm: ponowne otwarcie spisu',
  addSparePart: 'Czesci: dodanie pozycji',
  updateSparePart: 'Czesci: aktualizacja pozycji',
  removeSparePart: 'Czesci: usuniecie pozycji',
  setSparePartQty: 'Czesci: ustawienie stanu',
  adjustSparePart: 'Czesci: ruch magazynowy',
  createRaportZmianowySession: 'Raport zmianowy: utworzenie sesji',
  addRaportZmianowyEntry: 'Raport zmianowy: dodanie wpisu',
  updateRaportZmianowyEntry: 'Raport zmianowy: edycja wpisu',
  removeRaportZmianowyEntry: 'Raport zmianowy: usuniecie wpisu'
};

const toAuditText = (value: unknown) => {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  if (!text) return null;
  return text.slice(0, 240);
};

const toAuditNumber = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const getAuditWarehouse = (action: string, payload: any): WarehouseKey => {
  if (
    (action === 'addWarehouse' ||
      action === 'updateWarehouse' ||
      action === 'removeWarehouse' ||
      action === 'addLocation' ||
      action === 'updateLocation' ||
      action === 'removeLocation') &&
    isErpWarehouseManagementAction(action, payload)
  ) {
    return 'PRZESUNIECIA_ERP';
  }
  if (CZESCI_AUDIT_ACTIONS.has(action)) return 'CZESCI';
  if (RAPORT_ZMIANOWY_AUDIT_ACTIONS.has(action)) return 'RAPORT_ZMIANOWY';
  if (PAINT_TAPE_AUDIT_ACTIONS.has(action)) return 'FARBY_TASMY';
  if (ERP_AUDIT_ACTIONS.has(action)) return 'PRZESUNIECIA_ERP';
  return 'PRZEMIALY';
};

const formatAuditDocumentLocationLabel = (value: unknown) => {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const normalized = text.replace(/^dokument[:\s]*/i, '').trim();
  if (!normalized) return null;
  const isUuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      normalized
    );
  if (isUuid) {
    return `Dokument #${normalized.slice(0, 8)}`;
  }
  return `Dokument ${normalized}`;
};

const getAuditLocation = (payload: any) => {
  const directLocation =
    toAuditText(payload?.locationId) ??
    toAuditText(payload?.location) ??
    toAuditText(payload?.warehouseId);
  if (directLocation) return directLocation;

  const fromLocation = toAuditText(payload?.fromLocationId);
  const toLocation = toAuditText(payload?.toLocationId);
  if (fromLocation || toLocation) {
    return `${fromLocation ?? '-'} -> ${toLocation ?? '-'}`;
  }

  const documentNumber = toAuditText(payload?.documentNumber);
  if (documentNumber) {
    return formatAuditDocumentLocationLabel(documentNumber);
  }

  const documentId = toAuditText(payload?.documentId);
  if (documentId) {
    return formatAuditDocumentLocationLabel(documentId);
  }

  const sessionId = toAuditText(payload?.sessionId);
  if (sessionId) return `sesja:${sessionId}`;
  const itemId = toAuditText(payload?.itemId);
  if (itemId) return `pozycja:${itemId}`;
  const entryId = toAuditText(payload?.entryId);
  if (entryId) return `wpis:${entryId}`;

  return null;
};

const getAuditMaterial = (action: string, payload: any) => {
  const materialId = toAuditText(payload?.materialId);
  if (materialId) return materialId;

  const partId = toAuditText(payload?.partId);
  if (partId) return `czesc:${partId}`;

  const indexCode = toAuditText(payload?.indexCode);
  if (indexCode) return indexCode;

  const transferItemId = toAuditText(payload?.itemId);
  if (transferItemId) return `pozycja:${transferItemId}`;

  const documentNumber = toAuditText(payload?.documentNumber);
  if (documentNumber) return `dok:${documentNumber}`;

  const name = toAuditText(payload?.name);
  if (name) return name;

  if (action === 'setDryerMaterial' && payload?.materialId === null) {
    return 'wyczyszczono';
  }

  return null;
};

const getAuditQty = (action: string, payload: any, data: unknown) => {
  const dataQty = toAuditNumber((data as { qty?: unknown } | null | undefined)?.qty);

  if (action === 'applyInventoryAdjustment') {
    const entry = data as InventoryAdjustment | null | undefined;
    return {
      prevQty: toAuditNumber(entry?.prevQty),
      nextQty: toAuditNumber(entry?.nextQty)
    };
  }

  if (action === 'adjustSparePart') {
    const entry = data as SparePart | null | undefined;
    const delta = toAuditNumber(payload?.qty);
    const nextQty = toAuditNumber(entry?.qty);
    if (delta === null || nextQty === null) {
      return { prevQty: null, nextQty };
    }
    const prevQty = payload?.kind === 'OUT' ? nextQty + delta : nextQty - delta;
    return { prevQty, nextQty };
  }

  if (
    action === 'addWarehouseTransferItemIssue' ||
    action === 'addWarehouseTransferItemReceipt'
  ) {
    return {
      prevQty: null,
      nextQty: dataQty ?? toAuditNumber(payload?.qty)
    };
  }

  if (
    action === 'updateWarehouseTransferItemIssue' ||
    action === 'updateWarehouseTransferItemReceipt'
  ) {
    return {
      prevQty: toAuditNumber(payload?.prevQty),
      nextQty: dataQty ?? toAuditNumber(payload?.qty)
    };
  }

  if (
    action === 'removeWarehouseTransferItemIssue' ||
    action === 'removeWarehouseTransferItemReceipt'
  ) {
    return {
      prevQty: dataQty ?? toAuditNumber(payload?.qty),
      nextQty: null
    };
  }

  if (action === 'setSparePartQty') {
    return { prevQty: null, nextQty: toAuditNumber(payload?.qty) };
  }

  if (
    action === 'upsertEntry' ||
    action === 'addInventoryMeasure' ||
    action === 'updateInventoryMeasure' ||
    action === 'deleteInventoryMeasure' ||
    action === 'addTransfer' ||
    action === 'addMixedMaterial' ||
    action === 'removeMixedMaterial' ||
    action === 'addOriginalInventory' ||
    action === 'saveOriginalInventoryFixedDeviceEntry' ||
    action === 'updateOriginalInventory'
  ) {
    return { prevQty: null, nextQty: toAuditNumber(payload?.qty) };
  }

  return { prevQty: null, nextQty: null };
};

const writeAuditLog = async (
  action: string,
  payload: any,
  data: unknown,
  user: AppUser
) => {
  if (!AUDITABLE_ACTIONS.has(action)) return;

  const warehouse = getAuditWarehouse(action, payload);
  const auditInput = action === 'cancelTransfer' ? data : payload;
  const location = getAuditLocation(auditInput);
  const material = getAuditMaterial(action, auditInput);
  const qty = action === 'cancelTransfer'
    ? { prevQty: toAuditNumber((data as Transfer).qty), nextQty: 0 }
    : getAuditQty(action, payload, data);
  const actionLabel = action === 'cancelTransfer'
    ? `${AUDIT_ACTION_LABELS[action]} (${(data as Transfer).id})`
    : AUDIT_ACTION_LABELS[action] ?? action;

  const auditPayload = {
    at: new Date().toISOString(),
    user_name: getActorName(user),
    action: actionLabel,
    warehouse,
    location,
    material,
    prev_qty: qty.prevQty,
    next_qty: qty.nextQty
  };

  const { error } = await supabaseAdmin.from('audit_logs').insert(auditPayload);
  if (error) {
    console.error('AUDIT_LOG_WRITE_FAILED', {
      action,
      message: error.message
    });
  }
};

const getActiveStatsLocations = (warehouses: Warehouse[], locations: Location[]) => {
  const allowed = new Set(
    warehouses.filter(isRegrindStatsWarehouse).map((item) => item.id)
  );
  return locations.filter(
    (loc) =>
      loc.isActive &&
      isWarehouseInventoryLocationId(loc.id) &&
      allowed.has(loc.warehouseId)
  );
};

const getActiveCompanyLocations = (warehouses: Warehouse[], locations: Location[]) => {
  const allowed = new Set(
    warehouses
      .filter(
        (warehouse) => warehouse.isActive && isWarehouseInScope(warehouse, 'PRZEMIALY')
      )
      .map((item) => item.id)
  );
  return locations.filter(
    (loc) =>
      loc.isActive &&
      isWarehouseInventoryLocationId(loc.id) &&
      isLocationInScope(loc, 'PRZEMIALY') &&
      allowed.has(loc.warehouseId)
  );
};

const addComment = (target: Map<string, string[]>, label: string, comment?: string) => {
  const trimmed = comment?.trim();
  if (!trimmed) return;
  const existing = target.get(label) ?? [];
  if (!existing.includes(trimmed)) {
    existing.push(trimmed);
  }
  target.set(label, existing);
};

const applyExternalTransferTotalsToDiffs = (
  diffs: {
    addedTotals: Map<string, number>;
    removedTotals: Map<string, number>;
  },
  externalTotals: Record<string, TransferAdjustment> | undefined,
  materialMap: Map<string, Material>
) => {
  if (!externalTotals) return;
  Object.entries(externalTotals).forEach(([materialId, totals]) => {
    const label = materialMap.get(materialId)?.name ?? 'Nieznany';
    if (totals.added) {
      diffs.addedTotals.set(label, (diffs.addedTotals.get(label) ?? 0) + totals.added);
    }
    if (totals.removed) {
      diffs.removedTotals.set(label, (diffs.removedTotals.get(label) ?? 0) + totals.removed);
    }
  });
};

const buildTransferDeltasByDate = (
  transfers: Array<{
    at: string;
    kind: string;
    material_id: string;
    qty: number;
    from_location_id?: string | null;
    to_location_id?: string | null;
  }>
): TransferDeltasByDate => {
  const result: TransferDeltasByDate = {};
  transfers.forEach((transfer) => {
    const qty = toNumber(transfer.qty);
    if (!qty) return;
    const dateKey = formatDate(new Date(transfer.at));
    const materialId = String(transfer.material_id);
    if (
      (transfer.kind === 'INTERNAL' || transfer.kind === 'EXTERNAL_OUT') &&
      transfer.from_location_id
    ) {
      addTransferDelta(result, dateKey, transfer.from_location_id, materialId, -qty);
    }
    if (
      (transfer.kind === 'INTERNAL' || transfer.kind === 'EXTERNAL_IN') &&
      transfer.to_location_id
    ) {
      addTransferDelta(result, dateKey, transfer.to_location_id, materialId, qty);
    }
  });
  return result;
};

const buildExternalTotalsByDate = (
  transfers: Array<{
    cancelled_at?: string | null;
    at: string;
    kind: string;
    material_id: string;
    qty: number;
    from_location_id?: string | null;
    to_location_id?: string | null;
  }>
): TransferAdjustmentsByDate => {
  const result: TransferAdjustmentsByDate = {};
  transfers.forEach((transfer) => {
    if (!isActiveTransferForStats(transfer)) return;
    const qty = toNumber(transfer.qty);
    if (!qty) return;
    const dateKey = formatDate(new Date(transfer.at));
    const materialId = String(transfer.material_id);
    if (transfer.kind === 'EXTERNAL_OUT' && transfer.from_location_id) {
      if (!result[dateKey]) result[dateKey] = {};
      const adjustment = ensureAdjustment(result[dateKey], materialId);
      adjustment.removed += qty;
    }
    if (transfer.kind === 'EXTERNAL_IN' && transfer.to_location_id) {
      if (!result[dateKey]) result[dateKey] = {};
      const adjustment = ensureAdjustment(result[dateKey], materialId);
      adjustment.added += qty;
    }
  });
  return result;
};

const buildExternalTotalsByWarehouse = (
  transfers: Array<{
    cancelled_at?: string | null;
    at: string;
    kind: string;
    material_id: string;
    qty: number;
    from_location_id?: string | null;
    to_location_id?: string | null;
  }>,
  locationWarehouseMap: Map<string, string>
): TransferAdjustmentsByWarehouse => {
  const result: TransferAdjustmentsByWarehouse = {};
  transfers.forEach((transfer) => {
    if (!isActiveTransferForStats(transfer)) return;
    const qty = toNumber(transfer.qty);
    if (!qty) return;
    const dateKey = formatDate(new Date(transfer.at));
    if (transfer.kind === 'EXTERNAL_OUT' && transfer.from_location_id) {
      const warehouseId = locationWarehouseMap.get(transfer.from_location_id);
      if (!warehouseId) return;
      if (!result[dateKey]) result[dateKey] = {};
      const adjustment = ensureAdjustment(result[dateKey], warehouseId);
      adjustment.removed += qty;
    }
    if (transfer.kind === 'EXTERNAL_IN' && transfer.to_location_id) {
      const warehouseId = locationWarehouseMap.get(transfer.to_location_id);
      if (!warehouseId) return;
      if (!result[dateKey]) result[dateKey] = {};
      const adjustment = ensureAdjustment(result[dateKey], warehouseId);
      adjustment.added += qty;
    }
  });
  return result;
};

const buildExternalOutCommentsByDate = (
  transfers: Array<{
    cancelled_at?: string | null;
    at: string;
    kind: string;
    material_id: string;
    from_location_id?: string | null;
    partner?: string | null;
    note?: string | null;
  }>
): TransferCommentsByDate => {
  const result: TransferCommentsByDate = {};
  transfers.forEach((transfer) => {
    if (!isActiveTransferForStats(transfer)) return;
    if (transfer.kind !== 'EXTERNAL_OUT') return;
    if (!transfer.from_location_id) return;
    const dateKey = formatDate(new Date(transfer.at));
    const materialId = String(transfer.material_id);
    const commentParts = [];
    if (transfer.partner && String(transfer.partner).trim()) {
      commentParts.push(`Kontrahent: ${String(transfer.partner).trim()}`);
    }
    if (transfer.note && String(transfer.note).trim()) {
      commentParts.push(String(transfer.note).trim());
    }
    if (commentParts.length === 0) return;
    if (!result[dateKey]) result[dateKey] = {};
    const list = result[dateKey][materialId] ?? [];
    commentParts.forEach((part) => {
      if (!list.includes(part)) list.push(part);
    });
    result[dateKey][materialId] = list;
  });
  return result;
};

const fetchInventoryAdjustmentsForStats = async (fromKey: string, toKey: string) => {
  const start = `${fromKey}T00:00:00.000Z`;
  const end = `${addDays(toKey, 1)}T00:00:00.000Z`;
  const { data, error } = await supabaseAdmin
    .from('inventory_adjustments')
    .select('at, location_id, material_id, prev_qty, next_qty')
    .gte('at', start)
    .lt('at', end);
  if (error) throw error;
  return data ?? [];
};

const buildInventoryDeltasByDate = (
  rows: Array<{
    at: string;
    location_id: string;
    material_id: string;
    prev_qty: number | null;
    next_qty: number | null;
  }>
): InventoryDeltasByDate => {
  const result: InventoryDeltasByDate = {};
  rows.forEach((row) => {
    const locationId = String(row.location_id ?? '');
    const materialId = String(row.material_id ?? '');
    if (!locationId || !materialId) return;
    const correctionDateKey = addDays(formatDate(new Date(row.at)), -1);
    const delta = toNumber(row.next_qty) - toNumber(row.prev_qty);
    if (!result[correctionDateKey]) result[correctionDateKey] = {};
    if (!result[correctionDateKey][locationId]) result[correctionDateKey][locationId] = {};
    result[correctionDateKey][locationId][materialId] =
      (result[correctionDateKey][locationId][materialId] ?? 0) + delta;
  });
  return result;
};

const collectConfirmedDiffs = (
  dateKey: string,
  entriesByDate: EntriesByDate,
  materialMap: Map<string, Material>,
  activeLocations: Location[],
  transferDeltasByDate?: TransferDeltasByDate,
  inventoryDeltasByDate?: InventoryDeltasByDate,
  baselineEntries?: EntryMap
) => {
  const addedTotals = new Map<string, number>();
  const removedTotals = new Map<string, number>();
  const addedComments = new Map<string, string[]>();
  const removedComments = new Map<string, string[]>();
  const todayEntries = entriesByDate[dateKey] ?? {};
  const yesterdayEntries = buildPreviousEntriesForStats(
    dateKey,
    entriesByDate,
    activeLocations,
    baselineEntries
  );
  const dayDeltas = transferDeltasByDate?.[dateKey] ?? {};
  const inventoryDeltas = inventoryDeltasByDate?.[dateKey] ?? {};

  activeLocations.forEach((loc) => {
    const today = todayEntries[loc.id] ?? {};
    const yesterday = yesterdayEntries[loc.id] ?? {};
    const union = new Set([...Object.keys(yesterday), ...Object.keys(today)]);
    union.forEach((materialId) => {
      const todayEntry = today[materialId];
      if (!todayEntry?.confirmed) return;
      if (todayEntry.comment?.trimStart().startsWith('Stan bazowy po ')) return;
      if (Object.prototype.hasOwnProperty.call(inventoryDeltas[loc.id] ?? {}, materialId)) return;
      const label = materialMap.get(materialId)?.name ?? 'Nieznany';
      const todayQty = todayEntry.qty ?? 0;
      const delta = dayDeltas[loc.id]?.[materialId] ?? 0;
      const inventoryDelta = inventoryDeltas[loc.id]?.[materialId] ?? 0;
      const adjustedTodayQty = todayQty - delta - inventoryDelta;
      const yesterdayQty = yesterday[materialId]?.qty ?? 0;
      const diff = adjustedTodayQty - yesterdayQty;
      if (diff > 0) {
        addedTotals.set(label, (addedTotals.get(label) ?? 0) + diff);
        addComment(addedComments, label, todayEntry.comment);
      }
      if (diff < 0) {
        removedTotals.set(label, (removedTotals.get(label) ?? 0) + Math.abs(diff));
        addComment(removedComments, label, todayEntry.comment);
      }
    });
  });

  return { addedTotals, removedTotals, addedComments, removedComments };
};

const cloneEntryBucket = (
  bucket: Record<string, { qty: number; confirmed: boolean; comment?: string }> = {}
) =>
  Object.fromEntries(
    Object.entries(bucket).map(([materialId, entry]) => [materialId, { ...entry }])
  );

const buildPreviousEntriesForStats = (
  dateKey: string,
  entriesByDate: EntriesByDate,
  activeLocations: Location[],
  baselineEntries?: EntryMap
) => {
  const result: EntryMap = {};
  activeLocations.forEach((loc) => {
    result[loc.id] = cloneEntryBucket(baselineEntries?.[loc.id]);
  });

  Object.keys(entriesByDate)
    .filter((key) => key < dateKey)
    .sort()
    .forEach((key) => {
      const day = entriesByDate[key] ?? {};
      activeLocations.forEach((loc) => {
        const entries = day[loc.id];
        if (!entries) return;
        result[loc.id] = {
          ...(result[loc.id] ?? {}),
          ...cloneEntryBucket(entries)
        };
      });
    });

  return result;
};

const fetchWarehouses = async () => {
  const { data, error } = await supabaseAdmin.from('warehouses').select('*');
  if (error) throw error;
  return (data ?? []).map(mapWarehouse);
};

const fetchLocations = async () => {
  const { data, error } = await supabaseAdmin.from('locations').select('*');
  if (error) throw error;
  return (data ?? []).map(mapLocation);
};

const SIMPLIFIED_SPIS_AREAS = [
  { warehouseId: 'hall-1', warehouseName: 'Hala 1', locationId: 'hall-1-spis', orderNo: 1, legacyWarehouseIds: [] },
  { warehouseId: 'hall-2', warehouseName: 'Hala 2', locationId: 'hall-2-spis', orderNo: 2, legacyWarehouseIds: [] },
  { warehouseId: 'hall-3', warehouseName: 'Hala 3', locationId: 'hall-3-spis', orderNo: 3, legacyWarehouseIds: [] },
  {
    warehouseId: 'mill-pp',
    warehouseName: 'Pomieszczenie z m艂ynem PP',
    locationId: 'mill-pp-spis',
    orderNo: 4,
    legacyWarehouseIds: ['wh-1777286268671-64d70582']
  }
] as const;

let simplifiedSpisStructurePromise: Promise<void> | null = null;

const ensureSimplifiedSpisStructure = async () => {
  if (!simplifiedSpisStructurePromise) {
    simplifiedSpisStructurePromise = (async () => {
      const { error: warehousesError } = await supabaseAdmin.from('warehouses').upsert(
        SIMPLIFIED_SPIS_AREAS.map((area) => ({
          id: area.warehouseId,
          name: area.warehouseName,
          order_no: area.orderNo,
          include_in_spis: true,
          include_in_stats: true,
          is_active: true
        })),
        { onConflict: 'id' }
      );
      if (warehousesError) throw warehousesError;

      const deactivateResults = await Promise.all(
        SIMPLIFIED_SPIS_AREAS.flatMap((area) =>
          [area.warehouseId, ...area.legacyWarehouseIds].map((warehouseId) =>
            supabaseAdmin
              .from('locations')
              .update({ is_active: false })
              .eq('warehouse_id', warehouseId)
              .neq('id', area.locationId)
          )
        )
      );
      const deactivateError = deactivateResults.find((result) => result.error)?.error;
      if (deactivateError) throw deactivateError;

      const { error: locationsError } = await supabaseAdmin.from('locations').upsert(
        SIMPLIFIED_SPIS_AREAS.map((area) => ({
          id: area.locationId,
          warehouse_id: area.warehouseId,
          name: area.warehouseName,
          order_no: 1,
          type: 'pole',
          is_active: true
        })),
        { onConflict: 'id' }
      );
      if (locationsError) throw locationsError;

      const baselineDateKey = addDays(getTodayKey(), -1);
      const { data: areaLocationRows, error: areaLocationsError } = await supabaseAdmin
        .from('locations')
        .select('id, warehouse_id')
        .in(
          'warehouse_id',
          SIMPLIFIED_SPIS_AREAS.flatMap((area) => [area.warehouseId, ...area.legacyWarehouseIds])
        );
      if (areaLocationsError) throw areaLocationsError;

      for (const area of SIMPLIFIED_SPIS_AREAS) {
        const canonicalEntries = await fetchLatestEntriesByLocation(
          [area.locationId],
          baselineDateKey
        );
        if (Object.keys(canonicalEntries[area.locationId] ?? {}).length > 0) continue;

        const legacyLocationIds = (areaLocationRows ?? [])
          .filter(
            (location) =>
              [area.warehouseId, ...area.legacyWarehouseIds].includes(location.warehouse_id) &&
              location.id !== area.locationId
          )
          .map((location) => String(location.id));
        const legacyEntries = await fetchLatestEntriesByLocation(
          legacyLocationIds,
          baselineDateKey
        );
        const totalsByMaterial = new Map<string, number>();
        Object.values(legacyEntries).forEach((entries) => {
          Object.entries(entries).forEach(([materialId, entry]) => {
            totalsByMaterial.set(
              materialId,
              (totalsByMaterial.get(materialId) ?? 0) + (entry?.qty ?? 0)
            );
          });
        });

        const baselineRows = [...totalsByMaterial.entries()]
          .filter(([, qty]) => qty > 0)
          .map(([materialId, qty]) => ({
            date_key: baselineDateKey,
            location_id: area.locationId,
            material_id: materialId,
            qty,
            confirmed: true,
            comment: 'Stan bazowy po przej艣ciu na spis zbiorczy',
            updated_at: new Date().toISOString()
          }));
        if (baselineRows.length > 0) {
          const { error: baselineError } = await supabaseAdmin
            .from('daily_entries')
            .upsert(baselineRows, { onConflict: 'date_key,location_id,material_id' });
          if (baselineError) throw baselineError;
        }
      }

      const legacyWarehouseIds = SIMPLIFIED_SPIS_AREAS.flatMap(
        (area) => area.legacyWarehouseIds
      );
      if (legacyWarehouseIds.length > 0) {
        const { error: legacyWarehousesError } = await supabaseAdmin
          .from('warehouses')
          .update({ is_active: false, include_in_spis: false, include_in_stats: false })
          .in('id', legacyWarehouseIds);
        if (legacyWarehousesError) throw legacyWarehousesError;
      }
    })();
  }

  try {
    await simplifiedSpisStructurePromise;
  } catch (error) {
    simplifiedSpisStructurePromise = null;
    throw error;
  }
};
void ensureSimplifiedSpisStructure;

let warehouseInventoryStructurePromise: Promise<void> | null = null;

const ensureWarehouseInventoryStructure = async () => {
  if (!warehouseInventoryStructurePromise) {
    warehouseInventoryStructurePromise = (async () => {
      const warehouses = (await fetchWarehouses()).filter(
        (warehouse) => warehouse.isActive && isWarehouseInScope(warehouse, 'PRZEMIALY')
      );
      if (warehouses.length === 0) return;
      const { error } = await supabaseAdmin.from('locations').upsert(
        warehouses.map((warehouse) => ({
          id: getWarehouseInventoryLocationId(warehouse.id),
          warehouse_id: warehouse.id,
          name: warehouse.name,
          order_no: 0,
          type: 'pole',
          is_active: true
        })),
        { onConflict: 'id' }
      );
      if (error) throw error;
    })();
  }

  try {
    await warehouseInventoryStructurePromise;
  } catch (error) {
    warehouseInventoryStructurePromise = null;
    throw error;
  }
};

const resolveInventoryLocationId = async (warehouseOrLocationId: string) => {
  const id = String(warehouseOrLocationId ?? '').trim();
  if (!id) return '';
  if (isWarehouseInventoryLocationId(id)) return id;
  const warehouses = await fetchWarehouses();
  const warehouse = warehouses.find((item) => item.id === id);
  if (warehouse) {
    await ensureWarehouseInventoryStructure();
    return getWarehouseInventoryLocationId(warehouse.id);
  }
  const locations = await fetchLocations();
  const location = locations.find((item) => item.id === id);
  if (!location) return id;
  await ensureWarehouseInventoryStructure();
  return getWarehouseInventoryLocationId(location.warehouseId);
};

const isMissingErpTargetLocationsTableError = (error: unknown) => {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: unknown; message?: unknown; details?: unknown };
  const code = String(candidate.code ?? '').trim();
  if (code === '42P01') return true;
  const text = [String(candidate.message ?? ''), String(candidate.details ?? '')]
    .join(' ')
    .toLowerCase();
  return text.includes('erp_target_locations');
};

const fetchErpTargetLocations = async (): Promise<ErpTargetLocation[]> => {
  const { data, error } = await supabaseAdmin
    .from('erp_target_locations')
    .select('*')
    .eq('is_active', true)
    .order('order_no', { ascending: true })
    .order('name', { ascending: true });
  if (error) {
    if (isMissingErpTargetLocationsTableError(error)) {
      throw new Error('MIGRATION_REQUIRED_ERP_TARGET_LOCATIONS');
    }
    throw error;
  }
  return (data ?? []).map(mapErpTargetLocation);
};

const fetchMaterials = async () => {
  const { data, error } = await supabaseAdmin
    .from('materials')
    .select('*, material_catalogs(name)');
  if (error) throw error;
  return (data ?? []).map(mapMaterial);
};

const fetchCatalogs = async () => {
  const { data, error } = await supabaseAdmin.from('material_catalogs').select('*');
  if (error) throw error;
  return (data ?? []).map(mapMaterialCatalog);
};

const ORIGINAL_CATALOG_PAGE_SIZE = 1000;
const ORIGINAL_CATALOG_PAGE_CONCURRENCY = 4;
const ORIGINAL_ERP_SNAPSHOT_PAGE_SIZE = 1000;
const ORIGINAL_INVENTORY_ENTRY_PAGE_SIZE = 1000;
const ORIGINAL_LARGE_READ_PAGE_CONCURRENCY = 4;
const ORIGINAL_CATALOG_CACHE_MS = 5 * 60 * 1000;
const ORIGINAL_ERP_CATALOG_CACHE_MS = 5 * 60 * 1000;
const ORIGINAL_INVENTORY_PURGE_INTERVAL_MS = 6 * 60 * 60 * 1000;

let originalErpCatalogCache: { items: OriginalInventoryCatalogEntry[]; expiresAt: number } | null = null;
let originalErpCatalogLoad: Promise<OriginalInventoryCatalogEntry[]> | null = null;
type OriginalCatalogSnapshot = { items: OriginalInventoryCatalogEntry[]; version: number | null };
let originalCatalogCache: (OriginalCatalogSnapshot & { expiresAt: number }) | null = null;
let originalCatalogLoad: Promise<OriginalCatalogSnapshot> | null = null;
let originalRegisterRead: { version: number; value: ReturnType<typeof readOriginalInventoryCatalogRegister> } | null = null;
type InventoryRestrictions = { blockedNames: string[]; blockedCatalogIds: string[] };
let originalRestrictionsCache: { version: number; value: InventoryRestrictions } | null = null;
let originalCatalogGeneration = 0;
let originalSearchSourceGeneration = '';
let originalSearchPrepareAt = 0;
let originalSearchProjectionRetryAt = 0;
const originalCatalogRefreshTokens = new Set<string>();
let originalCatalogSpisSearchSource: OriginalInventoryCatalogEntry[] | null = null;
let originalCatalogSpisSearchItems: OriginalInventoryCatalogEntry[] = [];
const originalCatalogSpisSearchResults = new Map<string, OriginalInventoryCatalogEntry[]>();
let originalInventoryPurgeAt = 0;
let originalInventoryPurge: Promise<void> | null = null;

const scheduleOriginalInventoryPurge = (retentionCutoffIso: string) => {
  if (originalInventoryPurge || Date.now() - originalInventoryPurgeAt < ORIGINAL_INVENTORY_PURGE_INTERVAL_MS) return;
  originalInventoryPurgeAt = Date.now();
  originalInventoryPurge = (async () => {
    const { error } = await supabaseAdmin
      .from('original_inventory_entries')
      .delete()
      .lt('at', retentionCutoffIso);
    if (error) throw error;
  })()
    .catch((error) => {
      originalInventoryPurgeAt = 0;
      console.error('ORIGINAL_INVENTORY_RETENTION_PURGE_FAILED', error);
    })
    .finally(() => {
      originalInventoryPurge = null;
    });
};

const fetchAllOriginalCatalogRows = async () => {
  const rows: any[] = [];
  const firstResult = await supabaseAdmin
    .from('original_inventory_catalog')
    .select('*', { count: 'exact' })
    .range(0, ORIGINAL_CATALOG_PAGE_SIZE - 1);
  if (firstResult.error) throw firstResult.error;
  rows.push(...(firstResult.data ?? []));

  const total = firstResult.count;
  if (total === null) {
    for (let from = ORIGINAL_CATALOG_PAGE_SIZE; rows.length === from; from += ORIGINAL_CATALOG_PAGE_SIZE) {
      const { data, error } = await supabaseAdmin
        .from('original_inventory_catalog')
        .select('*')
        .range(from, from + ORIGINAL_CATALOG_PAGE_SIZE - 1);
      if (error) throw error;
      rows.push(...(data ?? []));
    }
  } else {
    const pageCount = Math.ceil(total / ORIGINAL_CATALOG_PAGE_SIZE);
    for (let firstPage = 1; firstPage < pageCount; firstPage += ORIGINAL_CATALOG_PAGE_CONCURRENCY) {
      const pages = await Promise.all(Array.from(
        { length: Math.min(ORIGINAL_CATALOG_PAGE_CONCURRENCY, pageCount - firstPage) },
        async (_, offset) => {
          const from = (firstPage + offset) * ORIGINAL_CATALOG_PAGE_SIZE;
          const { data, error } = await supabaseAdmin
            .from('original_inventory_catalog')
            .select('*')
            .range(from, from + ORIGINAL_CATALOG_PAGE_SIZE - 1);
          if (error) throw error;
          return data ?? [];
        }
      ));
      pages.forEach((page) => rows.push(...page));
    }
  }
  return rows;
};

// SQL 12 advances this row on changes to either the catalog or its register.
// Without a trustworthy version, retain the original full-read behavior.
const readOriginalCatalogVersion = async (): Promise<number | null> => {
  try {
    const { data, error } = await supabaseAdmin.from('original_inventory_search_meta')
      .select('generation').eq('id', true).abortSignal(AbortSignal.timeout(1500)).maybeSingle();
    const version = Number(data?.generation);
    if (!error && Number.isSafeInteger(version) && version > 0) return version;
  } catch { /* Optional metadata; the normal catalog read still enforces its own errors. */ }
  return null;
};

const readRegisterAtVersion = (version: number | null) => {
  if (version === null) {
    originalRegisterRead = null;
    return readOriginalInventoryCatalogRegister(supabaseAdmin);
  }
  if (originalRegisterRead?.version === version) return originalRegisterRead.value;
  const value = readOriginalInventoryCatalogRegister(supabaseAdmin);
  originalRegisterRead = { version, value };
  void value.catch(() => { if (originalRegisterRead?.value === value) originalRegisterRead = null; });
  return value;
};

const fetchOriginalCatalog = async (): Promise<OriginalCatalogSnapshot> => {
  const version = await readOriginalCatalogVersion();
  if (version !== null && originalCatalogCache?.version === version) return originalCatalogCache;
  const data = await fetchAllOriginalCatalogRows();
  const { state } = await readRegisterAtVersion(version);
  const mapped = data
    .filter((row) => String(row.index_code ?? '').trim().length > 0)
    .map(mapOriginalInventoryCatalogEntry);
  return { version, items: state ? applyOriginalInventoryCatalogRegister(mapped, state) : linkOriginalInventoryM10Indices(mapped) };
};

const loadOriginalCatalog = async (): Promise<OriginalInventoryCatalogEntry[]> => {
  if (originalCatalogCache && originalCatalogCache.expiresAt > Date.now()) {
    return originalCatalogCache.items;
  }
  if (!originalCatalogLoad) originalCatalogLoad = fetchOriginalCatalog();
  const loading = originalCatalogLoad;
  const generation = originalCatalogGeneration;
  try {
    const snapshot = await loading;
    if (generation !== originalCatalogGeneration) return loadOriginalCatalog();
    originalCatalogCache = { ...snapshot, expiresAt: Date.now() + ORIGINAL_CATALOG_CACHE_MS };
    return snapshot.items;
  } finally {
    if (originalCatalogLoad === loading) originalCatalogLoad = null;
  }
};

const inventoryLookup = async (materials: readonly { name: string; indexCode?: string | null }[], ids?: readonly string[]) => {
  if (originalCatalogCache && originalCatalogCache.expiresAt > Date.now()) return originalCatalogCache.items;
  const items = await readOriginalInventoryLookup(supabaseAdmin, inventoryLookupKeys(materials, ids));
  return items ?? loadOriginalCatalog();
};

const withCurrentInventoryNames = async <T extends { name: string; unit: string; indexCode?: string | null }>(items: T[]) => {
  if (!items.length) return items;
  const resolveName = buildOriginalInventoryNameResolver(await inventoryLookup(items));
  return items.map((item) => ({ ...item, name: resolveName(item) }));
};

const loadOriginalCatalogSpisSearchItems = async () => {
  const catalog = await loadOriginalCatalog();
  if (originalCatalogSpisSearchSource === catalog) return originalCatalogSpisSearchItems;
  originalCatalogSpisSearchSource = catalog;
  originalCatalogSpisSearchItems = catalog.map((item) => ({
    ...item,
    indexCode2: getOriginalInventorySpisIndex2(item.indexCode, item.indexCode2) || null
  }));
  originalCatalogSpisSearchResults.clear();
  return originalCatalogSpisSearchItems;
};

const searchOriginalCatalogForSpis = async (
  rawQuery: unknown, rawLimit: unknown, rawOnlyIndex2: unknown = false, rawInventoriedNames: unknown = [],
  rawAllowMissingIndex2: unknown = false
) => {
  const query = String(rawQuery ?? '').replace(/\s+/g, ' ').trim();
  if (query.replace(/\s/g, '').length < 2) return [];
  const requestedLimit = Math.floor(Number(rawLimit));
  const limit = Number.isFinite(requestedLimit) ? Math.min(32, Math.max(1, requestedLimit)) : 24;
  const onlyIndex2 = rawOnlyIndex2 === true;
  const allowMissingIndex2 = onlyIndex2 && rawAllowMissingIndex2 === true;
  const inventoriedNames = originalInventorySearchPriorityNames(Array.isArray(rawInventoriedNames) ? rawInventoriedNames : []);
  if (Date.now() >= originalSearchProjectionRetryAt) {
    try {
      const candidates = await readOriginalInventorySearchCandidates(supabaseAdmin, query, onlyIndex2 && !allowMissingIndex2, generation => {
        if (originalSearchSourceGeneration !== generation) {
          originalSearchSourceGeneration = generation;
          originalSearchPrepareAt = 0;
          invalidateOriginalCatalogCache();
        }
        if (originalSearchPrepareAt > Date.now()) return;
        originalSearchPrepareAt = Date.now() + 30_000;
        after(async () => { await refreshOriginalInventorySearchProjection(supabaseAdmin); });
      });
      if (candidates) return searchOriginalInventorySpisSuggestions(candidates, query, inventoriedNames, limit, onlyIndex2, allowMissingIndex2);
    } catch {
      // One failed RPC must not make concurrent keystrokes discard/restart the same full read.
      if (Date.now() >= originalSearchProjectionRetryAt) {
        invalidateOriginalCatalogCache();
        originalSearchProjectionRetryAt = Date.now() + 30_000;
        console.warn('ORIGINAL_INVENTORY_SEARCH_FALLBACK');
      }
    }
  }
  const cacheKey = JSON.stringify([query.toLocaleLowerCase('pl'), limit, onlyIndex2, allowMissingIndex2, inventoriedNames]);
  const items = await loadOriginalCatalogSpisSearchItems();
  const cached = originalCatalogSpisSearchResults.get(cacheKey);
  if (cached) return cached;

  const result = searchOriginalInventorySpisSuggestions(items, query, inventoriedNames, limit, onlyIndex2, allowMissingIndex2);
  if (originalCatalogSpisSearchResults.size >= 100) {
    const oldestKey = originalCatalogSpisSearchResults.keys().next().value;
    if (oldestKey) originalCatalogSpisSearchResults.delete(oldestKey);
  }
  originalCatalogSpisSearchResults.set(cacheKey, result);
  return result;
};

const invalidateOriginalCatalogCache = () => {
  originalSearchProjectionRetryAt = 0;
  originalCatalogGeneration++;
  originalCatalogLoad = null;
  originalCatalogCache = null;
  originalRegisterRead = null;
  originalRestrictionsCache = null;
  originalCatalogSpisSearchSource = null;
  originalCatalogSpisSearchItems = [];
  originalCatalogSpisSearchResults.clear();
};

// A successful import carries this token on subsequent reads. Each server worker
// refreshes once, so an import handled by another route/instance is visible too.
const acknowledgeOriginalCatalogRefresh = (value: unknown) => {
  const token = String(value ?? '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token) || originalCatalogRefreshTokens.has(token)) return;
  if (originalCatalogRefreshTokens.size >= 100) originalCatalogRefreshTokens.delete(originalCatalogRefreshTokens.values().next().value!);
  originalCatalogRefreshTokens.add(token);
  invalidateOriginalCatalogCache();
};

const isMissingOriginalInventoryErpSnapshotsTableError = (error: unknown) => {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: unknown; message?: unknown; details?: unknown };
  const code = String(candidate.code ?? '').trim();
  if (code === '42P01') return true;
  const text = [String(candidate.message ?? ''), String(candidate.details ?? '')]
    .join(' ')
    .toLowerCase();
  return (
    text.includes('original_inventory_erp_snapshots') ||
    text.includes('real_qty') ||
    text.includes('available_qty')
  );
};

const isMissingOriginalInventorySilosTableError = (error: unknown) => {
  const text =
    error instanceof Error ? error.message : typeof error === 'object' ? JSON.stringify(error) : String(error ?? '');
  return text.includes('original_inventory_silos') || text.includes('original_inventory_silo_entries');
};

const isMissingOriginalInventoryGrindTasksTableError = (error: unknown) => {
  const text =
    error instanceof Error ? error.message : typeof error === 'object' ? JSON.stringify(error) : String(error ?? '');
  return text.includes('original_inventory_grind_tasks');
};

const isMissingPaintTapeSettlementsTableError = (error: unknown) => {
  const text =
    error instanceof Error ? error.message : typeof error === 'object' ? JSON.stringify(error) : String(error ?? '');
  return (
    text.includes('paint_tape_settlements') ||
    text.includes('paint_tape_settlement_issues') ||
    text.includes('42P01')
  );
};

const isMissingPaintTapeTechnologyUsageTableError = (error: unknown) => {
  const text =
    error instanceof Error ? error.message : typeof error === 'object' ? JSON.stringify(error) : String(error ?? '');
  return text.includes('paint_tape_technology_usages') || text.includes('42P01');
};

const isMissingPaintTapeInventoryTableError = (error: unknown) => {
  const text =
    error instanceof Error ? error.message : typeof error === 'object' ? JSON.stringify(error) : String(error ?? '');
  return (
    text.includes('paint_tape_inventory_catalog') ||
    text.includes('paint_tape_inventory_sessions') ||
    text.includes('paint_tape_inventory_entries') ||
    text.includes('42P01') ||
    text.includes('PGRST205')
  );
};

const ensurePaintTapeInventorySeeded = async () => {
  const { data, error } = await supabaseAdmin
    .from('paint_tape_inventory_catalog')
    .select('item_index');
  if (error) {
    if (isMissingPaintTapeInventoryTableError(error)) {
      throw new Error('MIGRATION_REQUIRED_PAINT_TAPE_INVENTORY');
    }
    throw error;
  }

  const existing = new Set((data ?? []).map((row: any) => String(row.item_index ?? '').toLowerCase()));
  const missing = PAINT_TAPE_INVENTORY_SEED.filter(
    (item) => !existing.has(item.itemIndex.toLowerCase())
  ).map((item) => ({
    item_index: item.itemIndex,
    item_code: item.itemCode || null,
    name: item.name,
    category: item.category,
    unit: item.unit,
    sort_order: item.sortOrder,
    is_active: true,
    created_by: 'import: grafika lista.xlsx'
  }));

  if (missing.length === 0) return;
  const { error: insertError } = await supabaseAdmin
    .from('paint_tape_inventory_catalog')
    .upsert(missing, { onConflict: 'item_index', ignoreDuplicates: true });
  if (insertError) throw insertError;
};

const refreshPaintTapeInventorySessionCount = async (
  sessionId: string,
  expectedCount?: number
) => {
  const { data: entryRows, error: entryError } = await supabaseAdmin
    .from('paint_tape_inventory_entries')
    .select('catalog_item_id')
    .eq('session_id', sessionId);
  if (entryError) throw entryError;
  const checkedCount = new Set(
    (entryRows ?? []).map((row: any) => String(row.catalog_item_id ?? '')).filter(Boolean)
  ).size;
  const updates: Record<string, number> = { checked_count: checkedCount };
  if (expectedCount !== undefined) updates.expected_count = expectedCount;
  const { data, error } = await supabaseAdmin
    .from('paint_tape_inventory_sessions')
    .update(updates)
    .eq('id', sessionId)
    .select('*')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('NOT_FOUND');
  return data;
};

const isMissingPaintTapeSettlementAccountingColumnsError = (error: unknown) => {
  const text =
    error instanceof Error ? error.message : typeof error === 'object' ? JSON.stringify(error) : String(error ?? '');
  return (
    text.includes('accounted_at') ||
    text.includes('accounted_by') ||
    text.includes('production_completed_at') ||
    text.includes('PGRST204')
  );
};

const isMissingOptionalDetailSourceTableError = (error: unknown) => {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: unknown };
  if (String(candidate.code ?? '').trim() === '42P01') return true;
  const text =
    error instanceof Error ? error.message : typeof error === 'object' ? JSON.stringify(error) : String(error ?? '');
  return (
    text.includes('paint_tape_settlements') ||
    text.includes('raport_zmianowy_items') ||
    text.includes('warehouse_transfer_document_items') ||
    text.includes('PGRST205')
  );
};

const isFormIndexLikeDetail = (value: unknown) =>
  String(value ?? '').trim().toUpperCase().startsWith('FW');

const isFwpIndex = (value: unknown) =>
  String(value ?? '').trim().toUpperCase().startsWith('FWP');

const cleanProductionDetailSuggestion = (value: unknown) =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^FWP?[-\s]+/i, '')
    .replace(/^FW[-\s]+/i, '')
    .trim();

const addProductionDetailSuggestion = (
  target: Map<string, string>,
  value: unknown,
  indexCode?: unknown
) => {
  const text = cleanProductionDetailSuggestion(value);
  if (!text || isFormIndexLikeDetail(text)) return;
  const index = String(indexCode ?? '').replace(/\s+/g, ' ').trim();
  if (isFwpIndex(index)) return;
  const label =
    index && !normalizeTargetLocationFilterToken(text).includes(normalizeTargetLocationFilterToken(index))
      ? `${text} (${index})`
      : text;
  if (!isSingleDetailSuggestion(label)) return;
  const key = label.toLocaleLowerCase('pl-PL');
  if (!target.has(key)) target.set(key, label);
};

const countDetailIndices = (value: string) => {
  const matches = value.match(/\([^)]+\)/g) ?? [];
  return matches.filter((match) => /\d/.test(match)).length;
};

const isSingleDetailSuggestion = (value: string) => {
  if (value.includes(' / ')) return false;
  return countDetailIndices(value) <= 1;
};

const hasLowPriorityToolingMarker = (value: string) => /\bM[-\s]?(1|10|13)\b/i.test(value);

const compareProductionDetailSuggestions = (a: string, b: string) => {
  const aLowPriority = hasLowPriorityToolingMarker(a);
  const bLowPriority = hasLowPriorityToolingMarker(b);
  if (aLowPriority !== bLowPriority) return aLowPriority ? 1 : -1;
  return a.localeCompare(b, 'pl', { sensitivity: 'base', numeric: true });
};

const getPaintTapeSettlementIssueMap = async (settlementIds: string[]) => {
  const issueMap = new Map<string, any[]>();
  if (settlementIds.length === 0) return issueMap;
  const { data, error } = await supabaseAdmin
    .from('paint_tape_settlement_issues')
    .select('*')
    .in('settlement_id', settlementIds)
    .order('created_at', { ascending: true });
  if (error) {
    if (isMissingPaintTapeSettlementsTableError(error)) return issueMap;
    throw error;
  }
  (data ?? []).forEach((row: any) => {
    const settlementId = String(row.settlement_id ?? '');
    if (!settlementId) return;
    const list = issueMap.get(settlementId) ?? [];
    list.push(row);
    issueMap.set(settlementId, list);
  });
  return issueMap;
};

const isWarehouseIdNotNullError = (error: unknown) => {
  const text =
    error instanceof Error ? error.message : typeof error === 'object' ? JSON.stringify(error) : String(error ?? '');
  return text.includes('warehouse_id') && (text.includes('null value') || text.includes('not-null'));
};

const getOriginalInventoryFallbackWarehouseId = async () => {
  const { data, error } = await supabaseAdmin
    .from('warehouses')
    .select('id')
    .eq('is_active', true)
    .eq('include_in_spis', true)
    .not('id', 'like', `${ERP_WAREHOUSE_ID_PREFIX}%`)
    .order('order_no', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data?.id ? String(data.id) : null;
};

const mapOriginalInventoryErpSnapshotEntry = (row: any): OriginalInventoryErpSnapshotEntry => ({
  id: String(row.id),
  snapshotDate: String(row.snapshot_date),
  name: String(row.name ?? '').trim(),
  realQty: toNumber(row.real_qty ?? row.qty),
  availableQty: toNumber(row.available_qty ?? row.qty),
  unit: String(row.unit ?? '').trim() || 'kg',
  indexCode: row.index_code ? String(row.index_code).trim() : null,
  indexCode2: row.index_code2 ? String(row.index_code2).trim() : null,
  warehouseCode: row.warehouse_code ? String(row.warehouse_code).trim() : null,
  importedAt: row.imported_at ?? row.created_at ?? new Date().toISOString(),
  importedBy: String(row.imported_by ?? '').trim() || 'nieznany',
  sourceFileName: row.source_file_name ? String(row.source_file_name) : null
});

const fetchOriginalInventoryErpSnapshot = async (snapshotDate: string) => {
  return fetchOriginalInventoryErpSnapshotsByDates([snapshotDate]);
};

const fetchOriginalInventoryErpSnapshotsByDates = async (snapshotDates: string[]) => {
  if (snapshotDates.length === 0) return [];
  const uniqueDates = Array.from(
    new Set(
      snapshotDates
        .map((value) => String(value ?? '').trim())
        .filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))
    )
  );
  if (uniqueDates.length === 0) return [];

  const fetchPage = async (pageIndex: number, includeCount = false) => {
    const from = pageIndex * ORIGINAL_ERP_SNAPSHOT_PAGE_SIZE;
    const to = from + ORIGINAL_ERP_SNAPSHOT_PAGE_SIZE - 1;
    const selection = includeCount
      ? supabaseAdmin.from('original_inventory_erp_snapshots').select('*', { count: 'exact' })
      : supabaseAdmin.from('original_inventory_erp_snapshots').select('*');
    const { data, error, count } = await selection
      .in('snapshot_date', uniqueDates)
      .order('snapshot_date', { ascending: false })
      .order('name', { ascending: true })
      .range(from, to);
    if (error) {
      if (isMissingOriginalInventoryErpSnapshotsTableError(error)) {
        throw new Error('MIGRATION_REQUIRED_ORIGINAL_INVENTORY_ERP_SNAPSHOTS');
      }
      throw error;
    }
    return { page: data ?? [], count };
  };

  const rows: any[] = [];
  const firstResult = await fetchPage(0, true);
  rows.push(...firstResult.page);
  if (firstResult.count === null) {
    for (let pageIndex = 1; rows.length === pageIndex * ORIGINAL_ERP_SNAPSHOT_PAGE_SIZE; pageIndex += 1) {
      const result = await fetchPage(pageIndex);
      rows.push(...result.page);
    }
  } else {
    const pageCount = Math.ceil(firstResult.count / ORIGINAL_ERP_SNAPSHOT_PAGE_SIZE);
    for (let firstPage = 1; firstPage < pageCount; firstPage += ORIGINAL_LARGE_READ_PAGE_CONCURRENCY) {
      const pages = await Promise.all(Array.from(
        { length: Math.min(ORIGINAL_LARGE_READ_PAGE_CONCURRENCY, pageCount - firstPage) },
        (_, offset) => fetchPage(firstPage + offset)
      ));
      pages.forEach(({ page }) => rows.push(...page));
    }
  }

  return rows.map(mapOriginalInventoryErpSnapshotEntry);
};

const paintTapeArchiveMappers = {
  catalog: mapPaintTapeInventoryCatalogItem,
  entry: mapPaintTapeInventoryEntry,
  snapshots: fetchOriginalInventoryErpSnapshot
};
let erpHistoryPurgeAt = 0;
let erpHistoryPurge: Promise<unknown> | null = null;
const scheduleOriginalErpHistoryPurge = () => {
  if (erpHistoryPurge || Date.now() - erpHistoryPurgeAt < 60 * 60 * 1000) return;
  erpHistoryPurgeAt = Date.now();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
  after(async () => {
    erpHistoryPurge = purgeOriginalErpHistory(supabaseAdmin, today, paintTapeArchiveMappers)
      .catch((error) => console.error('ORIGINAL_ERP_HISTORY_PURGE_FAILED', error))
      .finally(() => { erpHistoryPurge = null; });
    await erpHistoryPurge;
  });
};

const extractErpOriginalCatalogItems = (payload: unknown): Array<Record<string, unknown>> => {
  if (Array.isArray(payload)) {
    return payload.filter((item): item is Record<string, unknown> =>
      Boolean(item && typeof item === 'object')
    );
  }
  if (!payload || typeof payload !== 'object') return [];
  const record = payload as Record<string, unknown>;
  const keys = ['items', 'data', 'catalog', 'results', 'rows', 'materials', 'originals'];
  for (const key of keys) {
    const value = record[key];
    if (Array.isArray(value)) {
      return value.filter((item): item is Record<string, unknown> =>
        Boolean(item && typeof item === 'object')
      );
    }
  }
  return [];
};

const extractOriginalInventoryWarehouseCode = (value: unknown) => {
  const text = firstNonEmptyText(value);
  if (!text) return null;
  const match = text.match(/M[-\s]?\d+/i);
  if (!match) return null;
  return match[0].replace(/\s+/g, '-').toUpperCase();
};

const fetchOriginalCatalogFromErpProxy = async (): Promise<OriginalInventoryCatalogEntry[]> => {
  if (!ERP_ORIGINALS_PROXY_URL) throw new Error('ERP_ORIGINALS_PROXY_NOT_CONFIGURED');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ERP_ORIGINALS_PROXY_TIMEOUT_MS);

  try {
    const response = await fetch(ERP_ORIGINALS_PROXY_URL, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        ...(ERP_ORIGINALS_PROXY_TOKEN
          ? {
              Authorization: `Bearer ${ERP_ORIGINALS_PROXY_TOKEN}`,
              'X-API-Key': ERP_ORIGINALS_PROXY_TOKEN
            }
          : {})
      },
      signal: controller.signal
    });

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new Error('ERP_ORIGINALS_PROXY_UNAUTHORIZED');
      }
      throw new Error('ERP_ORIGINALS_PROXY_UNAVAILABLE');
    }

    const payload = (await response.json().catch(() => null)) as unknown;
    if (!payload) throw new Error('ERP_ORIGINALS_PROXY_BAD_RESPONSE');
    const rows = extractErpOriginalCatalogItems(payload);
    if (rows.length === 0) return [];

    const deduped = new Map<string, OriginalInventoryCatalogEntry>();
    rows.forEach((row, index) => {
      const name = firstNonEmptyText(
        row.name,
        row.nazwa,
        row.materialName,
        row.material,
        row.label,
        row.description,
        row.indexName,
        row.index
      );
      if (!name) return;
      const unit = normalizeOriginalUnit(
        row.unit ?? row.jednostka ?? row.uom ?? row.measureUnit ?? row.unitCode
      );
      const indexCode = firstNonEmptyText(
        row.indexCode,
        row.index_code,
        row.indeks,
        row.index,
        row.symbol,
        row.code,
        row.kod,
        row.materialCode,
        row.material_code,
        row.itemCode,
        row.item_code,
        row.sku
      );
      const indexCode2 = firstNonEmptyText(
        row.indexCode2,
        row.index_code2,
        row.index2,
        row.index_2,
        row.indeks2,
        row.indeks_2,
        row.INDEKS2,
        row.INDEKS_2,
        row['Indeks 2'],
        row.secondaryIndex,
        row.secondary_index
      );
      const warehouseCode =
        extractOriginalInventoryWarehouseCode(
          firstNonEmptyText(
            row.warehouseCode,
            row.warehouse_code,
            row.warehouse,
            row.magazyn,
            row.mag,
            row.storageCode,
            row.storage_code
          )
        ) ?? extractOriginalInventoryWarehouseCode(indexCode);
      const id = buildErpOriginalCatalogId(
        row.id ?? row.materialId ?? row.erpId ?? row.code ?? row.indexCode2 ?? indexCode2 ?? row.indexCode ?? indexCode,
        name,
        index
      );
      const createdAt = toIsoOrNow(
        row.createdAt ?? row.updatedAt ?? row.timestamp ?? row.date ?? row.modifiedAt
      );
      const key = `${name.toLowerCase()}|${unit.toLowerCase()}|${indexCode2?.toLowerCase() ?? ''}|${indexCode?.toLowerCase() ?? ''}`;
      if (deduped.has(key)) return;
      deduped.set(key, {
        id,
        name,
        unit,
        createdAt,
        indexCode: indexCode ?? null,
        indexCode2: indexCode2 ?? null,
        warehouseCode: warehouseCode ?? null
      });
    });

    return [...deduped.values()].sort((a, b) =>
      a.name.localeCompare(b.name, 'pl', { sensitivity: 'base' })
    );
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('ERP_ORIGINALS_PROXY_TIMEOUT');
    }
    if (error instanceof Error && error.message) throw error;
    throw new Error('ERP_ORIGINALS_PROXY_UNAVAILABLE');
  } finally {
    clearTimeout(timeout);
  }
};

const loadOriginalCatalogFromErpProxy = async (): Promise<OriginalInventoryCatalogEntry[]> => {
  if (originalErpCatalogCache && originalErpCatalogCache.expiresAt > Date.now()) {
    return originalErpCatalogCache.items;
  }
  if (!originalErpCatalogLoad) originalErpCatalogLoad = fetchOriginalCatalogFromErpProxy();
  try {
    const items = await originalErpCatalogLoad;
    originalErpCatalogCache = {
      items,
      expiresAt: Date.now() + ORIGINAL_ERP_CATALOG_CACHE_MS
    };
    return items;
  } finally {
    originalErpCatalogLoad = null;
  }
};

const isWarehouseTransferItemCompleted = (plannedQty: number, receivedQty: number) => {
  if (plannedQty <= 0) return receivedQty > 0;
  return receivedQty >= plannedQty;
};

const resolveWarehouseTransferItemStatus = (
  plannedQty: number,
  receivedQty: number
): WarehouseTransferItemStatus => {
  if (receivedQty <= 0) return 'PENDING';
  if (plannedQty <= 0) return 'OVER';
  const delta = receivedQty - plannedQty;
  if (Math.abs(delta) < 0.000001) return 'DONE';
  if (delta < 0) return 'PARTIAL';
  return 'OVER';
};

const buildWarehouseTransferDocumentSearchText = (
  document: WarehouseTransferDocument,
  items: WarehouseTransferDocumentItemBase[]
) => {
  const chunks: Array<string | null | undefined> = [
    document.documentNumber,
    document.sourceWarehouse,
    document.targetWarehouse,
    stripWarehouseTransferFlowKindFromNote(document.note)
  ];
  items.forEach((item) => {
    chunks.push(
      item.indexCode,
      item.indexCode2,
      item.name,
      item.batch,
      item.location,
      item.note
    );
  });
  return chunks
    .map((chunk) => String(chunk ?? '').trim())
    .filter((chunk) => chunk.length > 0)
    .join(' ');
};

const buildWarehouseTransferDocumentSummary = (
  document: WarehouseTransferDocument,
  items: WarehouseTransferDocumentItemBase[],
  issuedByItem: Map<string, number>,
  receivedByItem: Map<string, number>
): WarehouseTransferDocumentSummary => {
  let plannedQtyTotal = 0;
  let issuedQtyTotal = 0;
  let receivedQtyTotal = 0;
  let completedItemsCount = 0;

  items.forEach((item) => {
    const issuedQty = issuedByItem.get(item.id) ?? 0;
    const receivedQty = receivedByItem.get(item.id) ?? 0;
    plannedQtyTotal += item.plannedQty;
    issuedQtyTotal += issuedQty;
    receivedQtyTotal += receivedQty;
    if (isWarehouseTransferItemCompleted(item.plannedQty, receivedQty)) {
      completedItemsCount += 1;
    }
  });

  return {
    ...document,
    itemsCount: items.length,
    completedItemsCount,
    plannedQtyTotal,
    issuedQtyTotal,
    receivedQtyTotal,
    searchText: buildWarehouseTransferDocumentSearchText(document, items)
  };
};

const fetchWarehouseTransferItemsByDocumentIds = async (
  documentIds: string[]
): Promise<WarehouseTransferDocumentItemBase[]> => {
  if (documentIds.length === 0) return [];
  const items: WarehouseTransferDocumentItemBase[] = [];
  const chunkSize = 500;
  for (let i = 0; i < documentIds.length; i += chunkSize) {
    const chunk = documentIds.slice(i, i + chunkSize);
    const { data, error } = await supabaseAdmin
      .from('warehouse_transfer_document_items')
      .select('*')
      .in('document_id', chunk)
      .order('line_no', { ascending: true });
    if (error) throw error;
    items.push(...(data ?? []).map(mapWarehouseTransferDocumentItem));
  }
  return items;
};

const fetchWarehouseTransferIssuesByItemIds = async (
  itemIds: string[]
): Promise<WarehouseTransferItemIssue[]> => {
  if (itemIds.length === 0) return [];
  const issues: WarehouseTransferItemIssue[] = [];
  const chunkSize = 500;
  for (let i = 0; i < itemIds.length; i += chunkSize) {
    const chunk = itemIds.slice(i, i + chunkSize);
    const { data, error } = await supabaseAdmin
      .from('warehouse_transfer_item_issues')
      .select('*')
      .in('item_id', chunk)
      .order('created_at', { ascending: true });
    if (error) {
      if (error.code === '42P01') {
        return [];
      }
      throw error;
    }
    issues.push(...(data ?? []).map(mapWarehouseTransferItemIssue));
  }
  return issues;
};

const fetchWarehouseTransferReceiptsByItemIds = async (
  itemIds: string[]
): Promise<WarehouseTransferItemReceipt[]> => {
  if (itemIds.length === 0) return [];
  const receipts: WarehouseTransferItemReceipt[] = [];
  const chunkSize = 500;
  for (let i = 0; i < itemIds.length; i += chunkSize) {
    const chunk = itemIds.slice(i, i + chunkSize);
    const { data, error } = await supabaseAdmin
      .from('warehouse_transfer_item_receipts')
      .select('*')
      .in('item_id', chunk)
      .order('created_at', { ascending: true });
    if (error) throw error;
    receipts.push(...(data ?? []).map(mapWarehouseTransferItemReceipt));
  }
  return receipts;
};

const fetchWarehouseTransferDocumentDetails = async (
  documentId: string
): Promise<WarehouseTransferDocumentDetails> => {
  const { data: documentRow, error: documentError } = await supabaseAdmin
    .from('warehouse_transfer_documents')
    .select('*')
    .eq('id', documentId)
    .maybeSingle();
  if (documentError) throw documentError;
  if (!documentRow) throw new Error('NOT_FOUND');
  const document = mapWarehouseTransferDocument(documentRow);

  const { data: itemRows, error: itemsError } = await supabaseAdmin
    .from('warehouse_transfer_document_items')
    .select('*')
    .eq('document_id', documentId)
    .order('line_no', { ascending: true });
  if (itemsError) throw itemsError;
  const itemBases = (itemRows ?? []).map(mapWarehouseTransferDocumentItem);
  const itemIds = itemBases.map((item) => item.id);
  const issues = await fetchWarehouseTransferIssuesByItemIds(itemIds);
  const receipts = await fetchWarehouseTransferReceiptsByItemIds(itemIds);

  const issueByItem = new Map<string, WarehouseTransferItemIssue[]>();
  const issuedByItem = new Map<string, number>();
  issues.forEach((issue) => {
    const existing = issueByItem.get(issue.itemId) ?? [];
    existing.push(issue);
    issueByItem.set(issue.itemId, existing);
    issuedByItem.set(issue.itemId, (issuedByItem.get(issue.itemId) ?? 0) + issue.qty);
  });

  const receiptByItem = new Map<string, WarehouseTransferItemReceipt[]>();
  const receivedByItem = new Map<string, number>();
  receipts.forEach((receipt) => {
    const existing = receiptByItem.get(receipt.itemId) ?? [];
    existing.push(receipt);
    receiptByItem.set(receipt.itemId, existing);
    receivedByItem.set(receipt.itemId, (receivedByItem.get(receipt.itemId) ?? 0) + receipt.qty);
  });

  const items: WarehouseTransferDocumentItem[] = itemBases.map((item) => {
    const itemIssues = issueByItem.get(item.id) ?? [];
    const itemReceipts = receiptByItem.get(item.id) ?? [];
    const issuedQty = issuedByItem.get(item.id) ?? 0;
    const receivedQty = receivedByItem.get(item.id) ?? 0;
    return {
      ...item,
      issuedQty,
      receivedQty,
      diffQty: receivedQty - item.plannedQty,
      status: resolveWarehouseTransferItemStatus(item.plannedQty, receivedQty),
      issues: itemIssues,
      receipts: itemReceipts
    };
  });

  return {
    document: buildWarehouseTransferDocumentSummary(
      document,
      itemBases,
      issuedByItem,
      receivedByItem
    ),
    items
  };
};

const fetchWarehouseTransferDocumentSummaries = async (): Promise<
  WarehouseTransferDocumentSummary[]
> => {
  const { data: documentRows, error: documentError } = await supabaseAdmin
    .from('warehouse_transfer_documents')
    .select('*')
    .order('created_at', { ascending: false });
  if (documentError) throw documentError;
  const documents = (documentRows ?? []).map(mapWarehouseTransferDocument);
  if (documents.length === 0) return [];

  const documentIds = documents.map((document) => document.id);
  const items = await fetchWarehouseTransferItemsByDocumentIds(documentIds);
  const itemIds = items.map((item) => item.id);
  const issues = await fetchWarehouseTransferIssuesByItemIds(itemIds);
  const receipts = await fetchWarehouseTransferReceiptsByItemIds(itemIds);

  const itemsByDocumentId = new Map<string, WarehouseTransferDocumentItemBase[]>();
  items.forEach((item) => {
    const existing = itemsByDocumentId.get(item.documentId) ?? [];
    existing.push(item);
    itemsByDocumentId.set(item.documentId, existing);
  });

  const issuedByItem = new Map<string, number>();
  issues.forEach((issue) => {
    issuedByItem.set(issue.itemId, (issuedByItem.get(issue.itemId) ?? 0) + issue.qty);
  });

  const receivedByItem = new Map<string, number>();
  receipts.forEach((receipt) => {
    receivedByItem.set(receipt.itemId, (receivedByItem.get(receipt.itemId) ?? 0) + receipt.qty);
  });

  return documents.map((document) =>
    buildWarehouseTransferDocumentSummary(
      document,
      itemsByDocumentId.get(document.id) ?? [],
      issuedByItem,
      receivedByItem
    )
  );
};

const fetchEntries = async (fromKey: string, toKey?: string) => {
  let query = supabaseAdmin.from('daily_entries').select('*');
  query = toKey ? query.gte('date_key', fromKey).lte('date_key', toKey) : query.eq('date_key', fromKey);
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
};

const isMissingDailyMeasurementsTableError = (error: any) =>
  error?.code === '42P01' ||
  error?.code === 'PGRST205' ||
  String(error?.message ?? '').includes('daily_entry_measurements');

const fetchEntryMeasurements = async (dateKey: string, locationId: string) => {
  const { data, error } = await supabaseAdmin
    .from('daily_entry_measurements')
    .select('id, date_key, location_id, material_id, qty, comment, created_at')
    .eq('date_key', dateKey)
    .eq('location_id', locationId)
    .order('created_at', { ascending: true });
  if (error) {
    if (isMissingDailyMeasurementsTableError(error)) {
      return [];
    }
    throw error;
  }
  return data ?? [];
};

const deleteEntryMeasurementsIfAvailable = async (
  dateKey: string,
  locationId: string,
  materialId?: string
) => {
  let query = supabaseAdmin
    .from('daily_entry_measurements')
    .delete()
    .eq('date_key', dateKey)
    .eq('location_id', locationId);
  if (materialId) {
    query = query.eq('material_id', materialId);
  }
  const { error } = await query;
  if (error && !isMissingDailyMeasurementsTableError(error)) throw error;
};

const insertEntryMeasurementsIfAvailable = async (rows: any[]) => {
  if (rows.length === 0) return;
  const { error } = await supabaseAdmin.from('daily_entry_measurements').insert(rows);
  if (error && !isMissingDailyMeasurementsTableError(error)) throw error;
};

const ensureMeasurementRowsForEntry = async (
  dateKey: string,
  locationId: string,
  materialId: string,
  actorName: string
) => {
  const { data: measurementRows, error: measurementError } = await supabaseAdmin
    .from('daily_entry_measurements')
    .select('id')
    .eq('date_key', dateKey)
    .eq('location_id', locationId)
    .eq('material_id', materialId)
    .limit(1);
  if (measurementError) {
    if (isMissingDailyMeasurementsTableError(measurementError)) return;
    throw measurementError;
  }
  if ((measurementRows ?? []).length > 0) return;

  const { data: entry, error: entryError } = await supabaseAdmin
    .from('daily_entries')
    .select('qty, comment, confirmed')
    .eq('date_key', dateKey)
    .eq('location_id', locationId)
    .eq('material_id', materialId)
    .maybeSingle();
  if (entryError) throw entryError;
  if (!entry || toNumber(entry.qty) <= 0) return;

  const { error: insertError } = await supabaseAdmin.from('daily_entry_measurements').insert({
    date_key: dateKey,
    location_id: locationId,
    material_id: materialId,
    qty: toNumber(entry.qty),
    comment: entry.comment ?? null,
    created_by: actorName
  });
  if (insertError && !isMissingDailyMeasurementsTableError(insertError)) throw insertError;
};

const syncEntryFromMeasurements = async (
  dateKey: string,
  locationId: string,
  materialId: string
) => {
  const { data: measurements, error: measurementsError } = await supabaseAdmin
    .from('daily_entry_measurements')
    .select('qty, comment')
    .eq('date_key', dateKey)
    .eq('location_id', locationId)
    .eq('material_id', materialId);
  if (measurementsError) throw measurementsError;

  const totalQty = (measurements ?? []).reduce((sum, row: any) => sum + toNumber(row.qty), 0);
  const comments = (measurements ?? [])
    .map((row: any) => String(row.comment ?? '').trim())
    .filter(Boolean);
  const combinedComment = comments.length > 0 ? comments.join(' | ') : null;

  const { error } = await supabaseAdmin
    .from('daily_entries')
    .upsert(
      {
        date_key: dateKey,
        location_id: locationId,
        material_id: materialId,
        qty: totalQty,
        confirmed: true,
        comment: combinedComment,
        updated_at: new Date().toISOString()
      },
      { onConflict: 'date_key,location_id,material_id' }
    );
  if (error) throw error;
};

const fetchLatestEntriesByLocation = async (
  locationIds: string[],
  upToDateKey: string
): Promise<EntryMap> => {
  if (locationIds.length === 0) return {};
  const result: EntryMap = {};
  const chunkSize = 500;

  for (let i = 0; i < locationIds.length; i += chunkSize) {
    const chunk = locationIds.slice(i, i + chunkSize);
    const { data, error } = await supabaseAdmin
      .from('daily_entries')
      .select('date_key, location_id, material_id, qty, confirmed, comment')
      .in('location_id', chunk)
      .lte('date_key', upToDateKey)
      .order('date_key', { ascending: false });
    if (error) throw error;

    const seen = new Set<string>();
    (data ?? []).forEach((row: any) => {
      const locationId = String(row.location_id ?? '');
      const materialId = String(row.material_id ?? '');
      if (!locationId || !materialId) return;
      const key = `${locationId}::${materialId}`;
      if (seen.has(key)) return;
      seen.add(key);
      if (!result[locationId]) {
        result[locationId] = {};
      }
      result[locationId][materialId] = {
        qty: toNumber(row.qty),
        confirmed: row.confirmed ?? false,
        comment: row.comment ?? undefined
      };
    });
  }

  return result;
};

const fetchTransfers = async (fromKey: string, toKey: string) => {
  // Query a UTC envelope, then select Warsaw calendar days (including DST).
  const start = `${addDays(fromKey, -1)}T00:00:00.000Z`;
  const end = `${addDays(toKey, 2)}T00:00:00.000Z`;
  let { data, error } = await supabaseAdmin
    .from('transfers')
    .select('*')
    .or(`and(at.gte.${start},at.lt.${end}),and(cancelled_at.gte.${start},cancelled_at.lt.${end})`);
  if (error && ['42703', 'PGRST204'].includes(error.code) && error.message.includes('cancelled_at')) {
    // Existing databases keep working until the cancellation migration is applied.
    ({ data, error } = await supabaseAdmin.from('transfers').select('*').gte('at', start).lt('at', end));
  }
  if (error) throw error;
  return expandTransferStatsRows(data ?? []).filter((transfer) => {
    const day = formatDate(new Date(transfer.at));
    return day >= fromKey && day <= toKey;
  });
};

const fetchLocationStatus = async (fromKey: string, toKey?: string) => {
  let query = supabaseAdmin.from('daily_location_status').select('*');
  query = toKey ? query.gte('date_key', fromKey).lte('date_key', toKey) : query.eq('date_key', fromKey);
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
};

const normalizeLocationName = (value: string, type: Location['type']) => {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (type === 'wtr') {
    const numericOnly = trimmed.match(/^\d+$/);
    if (numericOnly) {
      return `WTR ${numericOnly[0]}`;
    }
    const normalized = trimmed.replace(/^wtr\s*/i, '').trim();
    return normalized ? `WTR ${normalized}` : trimmed;
  }
  return trimmed;
};

const normalizeMixedName = (value: string) => value.trim().toLowerCase();

const getTodayKey = () => formatDate(new Date());

const upsertTransferEntry = async (
  dateKey: string,
  locationId: string,
  materialId: string,
  delta: number
) => {
  const { data: todayEntry, error: todayError } = await supabaseAdmin
    .from('daily_entries')
    .select('qty, confirmed, comment')
    .eq('date_key', dateKey)
    .eq('location_id', locationId)
    .eq('material_id', materialId)
    .maybeSingle();
  if (todayError) throw todayError;
  let baseQty: number | null = todayEntry ? toNumber(todayEntry.qty) : null;
  let confirmed = todayEntry?.confirmed ?? false;
  let comment = todayEntry?.comment ?? null;
  if (baseQty === null) {
    const yesterdayKey = addDays(dateKey, -1);
    const latestPreviousEntries = await fetchLatestEntriesByLocation([locationId], yesterdayKey);
    baseQty = latestPreviousEntries[locationId]?.[materialId]?.qty ?? 0;
    confirmed = false;
    comment = null;
  }
  const nextQty = Math.max(0, baseQty + delta);
  const { error: upsertError } = await supabaseAdmin
    .from('daily_entries')
    .upsert(
      {
        date_key: dateKey,
        location_id: locationId,
        material_id: materialId,
        qty: nextQty,
        confirmed,
        comment,
        updated_at: new Date().toISOString()
      },
      { onConflict: 'date_key,location_id,material_id' }
    );
  if (upsertError) throw upsertError;
  await supabaseAdmin
    .from('daily_location_status')
    .delete()
    .eq('date_key', dateKey)
    .eq('location_id', locationId);
};

const handleAction = async (action: string, payload: any, currentUser: AppUser) => {
  acknowledgeOriginalCatalogRefresh(payload?.catalogRefreshToken);
  let ownership: ReturnType<typeof loadInventoryOwnership> | undefined;
  const inventoryOwner = () => ownership ??= loadInventoryOwnership(supabaseAdmin, currentUser);
  switch (action) {
    case 'getDashboard': {
      await ensureWarehouseInventoryStructure();
      const dateKey = String(payload?.date ?? getTodayKey());
      const [warehouses, locations, materials] = await Promise.all([
        fetchWarehouses(),
        fetchLocations(),
        fetchMaterials()
      ]);
      const activeStatsLocations = getActiveStatsLocations(warehouses, locations);
      const activeCompanyLocations = getActiveCompanyLocations(warehouses, locations);
      const yesterdayKey = addDays(dateKey, -1);
      const [
        todayEntriesRows,
        yesterdayEntriesRows,
        todayStatusRows,
        yesterdayStatusRows,
        transferRows,
        inventoryRows,
        latestPreviousEntries
      ] = await Promise.all([
          fetchEntries(dateKey),
          fetchEntries(yesterdayKey),
          fetchLocationStatus(dateKey),
          fetchLocationStatus(yesterdayKey),
          fetchTransfers(dateKey, dateKey),
          fetchInventoryAdjustmentsForStats(dateKey, addDays(dateKey, 1)),
          fetchLatestEntriesByLocation(
            activeCompanyLocations.map((loc) => loc.id),
            yesterdayKey
          )
        ]);
      const todayEntriesByDate = buildEntriesByDate(todayEntriesRows);
      const todayEntries = todayEntriesByDate[dateKey] ?? {};
      const entriesByDate = {
        ...buildEntriesByDate(yesterdayEntriesRows),
        ...todayEntriesByDate
      };
      const previousEntries = buildPreviousEntriesForStats(
        dateKey,
        entriesByDate,
        activeStatsLocations,
        latestPreviousEntries
      );
      const emptyConfirmedToday = new Set(todayStatusRows.map((row) => row.location_id));
      const emptyConfirmedYesterday = new Set(yesterdayStatusRows.map((row) => row.location_id));
      const locationWarehouseMap = new Map(activeStatsLocations.map((loc) => [loc.id, loc.warehouseId]));
      const transferDeltasByDate = buildTransferDeltasByDate(transferRows);
      const externalTotalsByWarehouse = buildExternalTotalsByWarehouse(
        transferRows,
        locationWarehouseMap
      );
      const externalTotalsForDay = externalTotalsByWarehouse[dateKey] ?? {};
      const dayDeltas = transferDeltasByDate[dateKey] ?? {};
      const inventoryDeltasByDate = buildInventoryDeltasByDate(inventoryRows);
      const inventoryDeltas = inventoryDeltasByDate[dateKey] ?? {};
      const warehouseSummaries = warehouses
        .filter(isRegrindStatsWarehouse)
        .map((warehouse) => {
          const locs = activeStatsLocations.filter((loc) => loc.warehouseId === warehouse.id);
          let added = 0;
          let removed = 0;
          let confirmed = 0;

          locs.forEach((loc) => {
            const today = todayEntries[loc.id] ?? {};
            const yesterday = previousEntries[loc.id] ?? {};
            const todayMaterialIds = Object.keys(today);
            const allTodayEntriesConfirmed =
              todayMaterialIds.length > 0 &&
              todayMaterialIds.every((id) => today[id]?.confirmed);
            const isConfirmed =
              emptyConfirmedToday.has(loc.id) ||
              allTodayEntriesConfirmed ||
              (todayMaterialIds.length === 0 && emptyConfirmedYesterday.has(loc.id));

            if (isConfirmed) {
              confirmed += 1;
            }

            todayMaterialIds.forEach((materialId) => {
              if (!today[materialId]?.confirmed) return;
              if (Object.prototype.hasOwnProperty.call(inventoryDeltas[loc.id] ?? {}, materialId)) return;
              const todayQty = today[materialId]?.qty ?? 0;
              const delta = dayDeltas[loc.id]?.[materialId] ?? 0;
              const inventoryDelta = inventoryDeltas[loc.id]?.[materialId] ?? 0;
              const adjustedTodayQty = todayQty - delta - inventoryDelta;
              const yesterdayQty = yesterday[materialId]?.qty ?? 0;
              const diff = adjustedTodayQty - yesterdayQty;
              if (diff > 0) added += diff;
              if (diff < 0) removed += Math.abs(diff);
            });
          });

          const externalTotals = externalTotalsForDay[warehouse.id];
          if (externalTotals) {
            added += externalTotals.added;
            removed += externalTotals.removed;
          }

          return {
            warehouseId: warehouse.id,
            warehouseName: warehouse.name,
            added,
            removed,
            confirmed,
            total: locs.length
          } satisfies DashboardSummary;
        });

      const materialMap = new Map(materials.map((material) => [material.id, material]));
      const regranulateMaterials = materials.filter(
        (material) =>
          material.isActive && material.name.trim().toLocaleUpperCase('pl-PL').startsWith('REGRANULAT')
      );
      const regranulateLabels = new Set(regranulateMaterials.map((material) => material.name));
      const regranulateDiffs = collectConfirmedDiffs(
        dateKey,
        entriesByDate,
        materialMap,
        activeCompanyLocations,
        transferDeltasByDate,
        inventoryDeltasByDate,
        latestPreviousEntries
      );
      const regranulateAdded = [...regranulateDiffs.addedTotals.entries()]
        .filter(([label]) => regranulateLabels.has(label))
        .reduce((sum, [, qty]) => sum + qty, 0);
      const regranulateRemoved = [...regranulateDiffs.removedTotals.entries()]
        .filter(([label]) => regranulateLabels.has(label))
        .reduce((sum, [, qty]) => sum + qty, 0);
      const confirmedRegranulates = regranulateMaterials.filter((material) =>
        activeCompanyLocations.some(
          (location) => todayEntries[location.id]?.[material.id]?.confirmed
        )
      ).length;

      return [
        ...warehouseSummaries,
        {
          warehouseId: 'regranulates-summary',
          warehouseName: 'Regranulaty',
          added: regranulateAdded,
          removed: regranulateRemoved,
          confirmed: confirmedRegranulates,
          total: regranulateMaterials.length
        } satisfies DashboardSummary
      ];
    }
    case 'getLocationsOverview': {
      await ensureWarehouseInventoryStructure();
      const warehouseId = String(payload?.warehouseId ?? '');
      const dateKey = String(payload?.date ?? getTodayKey());
      if (!warehouseId) throw new Error('WAREHOUSE_MISSING');
      const [warehouses, locations, materials] = await Promise.all([fetchWarehouses(), fetchLocations(), fetchMaterials()]);
      const warehouse = warehouses.find(
        (item) => item.id === warehouseId && item.isActive && isWarehouseInScope(item, 'PRZEMIALY')
      );
      if (!warehouse) throw new Error('WAREHOUSE_MISSING');
      const inventoryLocationId = getWarehouseInventoryLocationId(warehouseId);
      const activeLocations = locations.filter((loc) => loc.id === inventoryLocationId && loc.isActive);
      const yesterdayKey = addDays(dateKey, -1);
      const locationIds = activeLocations.map((loc) => loc.id);
      const [
        todayEntriesRows,
        yesterdayEntriesRows,
        latestPreviousEntries,
        todayStatusRows,
        yesterdayStatusRows
      ] = await Promise.all([
        fetchEntries(dateKey),
        fetchEntries(yesterdayKey),
        fetchLatestEntriesByLocation(locationIds, yesterdayKey),
        fetchLocationStatus(dateKey),
        fetchLocationStatus(yesterdayKey)
      ]);
      const todayEntries = buildEntriesByDate(todayEntriesRows)[dateKey] ?? {};
      const yesterdayEntries = buildEntriesByDate(yesterdayEntriesRows)[yesterdayKey] ?? {};
      const emptyConfirmedToday = new Set(todayStatusRows.map((row) => row.location_id));
      const emptyConfirmedYesterday = new Set(yesterdayStatusRows.map((row) => row.location_id));
      const materialMap = new Map(materials.map((mat) => [mat.id, mat]));

      return activeLocations
        .map((loc) => {
          const today = todayEntries[loc.id] ?? {};
          const latestPrevious = latestPreviousEntries[loc.id] ?? yesterdayEntries[loc.id] ?? {};
          const mergedCurrent = mergeEntryBuckets(latestPrevious, today);
          const union = new Set([...Object.keys(today), ...Object.keys(latestPrevious)]);
          const hasTodayEntries = Object.keys(today).length > 0;
          const confirmed = emptyConfirmedToday.has(loc.id)
            ? true
            : hasTodayEntries &&
              Object.keys(today).every((id) => today[id]?.confirmed);
          const source = confirmed || hasTodayEntries ? 'TODAY' : 'LAST';
          const previewSource = source === 'TODAY' ? mergedCurrent : latestPrevious;
          const preview = Object.entries(previewSource)
            .filter(([, entry]) => (entry?.qty ?? 0) > 0)
            .slice(0, 2)
            .map(([id, entry]) => ({
              label: materialMap.get(id)?.name ?? 'Nieznany',
              qty: entry?.qty ?? 0
            }));
          const lastTotal = Object.values(latestPrevious).reduce((sum, entry) => sum + (entry?.qty ?? 0), 0);
          const lastItems = Object.entries(latestPrevious)
            .filter(([, entry]) => (entry?.qty ?? 0) > 0)
            .map(([id, entry]) => ({
              label: materialMap.get(id)?.name ?? 'Nieznany',
              qty: entry?.qty ?? 0
            }));
          const currentSource = hasTodayEntries ? mergedCurrent : latestPrevious;
          const currentItems = Object.entries(currentSource)
            .filter(([, entry]) => (entry?.qty ?? 0) > 0)
            .map(([id, entry]) => ({
              label: materialMap.get(id)?.name ?? 'Nieznany',
              qty: entry?.qty ?? 0
            }));
          const allZeroConfirmed =
            union.size > 0 &&
            [...union].every(
              (id) => today[id]?.confirmed && (today[id]?.qty ?? 0) === 0
            );
          const empty =
            preview.length === 0 &&
            (emptyConfirmedToday.has(loc.id) ||
              emptyConfirmedYesterday.has(loc.id) ||
              allZeroConfirmed);

          return {
            id: warehouse.id,
            name: warehouse.name,
            status: confirmed ? 'DONE' : 'PENDING',
            source,
            preview,
            lastTotal,
            lastItems,
            currentItems,
            empty
          } satisfies LocationOverview;
        });
    }
    case 'getLocationDetail': {
      await ensureWarehouseInventoryStructure();
      const locationId = await resolveInventoryLocationId(String(payload?.locationId ?? payload?.warehouseId ?? ''));
      const dateKey = String(payload?.date ?? getTodayKey());
      if (!locationId) throw new Error('NOT_FOUND');
      const yesterdayKey = addDays(dateKey, -1);
      const [materials, todayEntriesRows, latestPreviousEntries, measurementRows] = await Promise.all([
        fetchMaterials(),
        fetchEntries(dateKey),
        fetchLatestEntriesByLocation([locationId], yesterdayKey),
        fetchEntryMeasurements(dateKey, locationId)
      ]);
      const materialMap = new Map(materials.map((mat) => [mat.id, mat]));
      const todayEntries = buildEntriesByDate(todayEntriesRows)[dateKey]?.[locationId] ?? {};
      const measurementsByMaterial = new Map<string, Array<{ id: string; qty: number; comment?: string; createdAt: string }>>();
      measurementRows.forEach((row: any) => {
        const materialId = String(row.material_id ?? '');
        if (!materialId) return;
        const bucket = measurementsByMaterial.get(materialId) ?? [];
        bucket.push({
          id: String(row.id),
          qty: toNumber(row.qty),
          comment: row.comment ?? undefined,
          createdAt: row.created_at
        });
        measurementsByMaterial.set(materialId, bucket);
      });
      const previousEntries = Object.fromEntries(
        Object.entries(latestPreviousEntries[locationId] ?? {}).filter(([, entry]) => (entry?.qty ?? 0) > 0)
      );
      const union = new Set(materials.filter((material) => material.isActive).map((material) => material.id));
      Object.keys(todayEntries).forEach((materialId) => union.add(materialId));
      Object.keys(previousEntries).forEach((materialId) => union.add(materialId));
      measurementRows.forEach((row: any) => union.add(String(row.material_id)));
      return [...union].map((materialId) => {
        const material = materialMap.get(materialId);
        return {
          materialId,
          code: material?.code ?? 'Brak kartoteki',
          name: material?.name ?? 'Nieznany przemial',
          yesterdayQty: previousEntries[materialId]?.qty ?? 0,
          todayQty: todayEntries[materialId]?.qty ?? null,
          confirmed: todayEntries[materialId]?.confirmed ?? false,
          comment: todayEntries[materialId]?.comment,
          measurements: measurementsByMaterial.get(materialId) ?? []
        } satisfies LocationDetailItem;
      });
    }
    case 'upsertEntry': {
      await ensureWarehouseInventoryStructure();
      const locationId = await resolveInventoryLocationId(String(payload?.locationId ?? payload?.warehouseId ?? ''));
      const materialId = String(payload?.materialId ?? '');
      const qty = toNumber(payload?.qty);
      if (!locationId || !materialId) throw new Error('NOT_FOUND');
      const dateKey = getTodayKey();
      const { data: existing, error: existingError } = await supabaseAdmin
        .from('daily_entries')
        .select('comment')
        .eq('date_key', dateKey)
        .eq('location_id', locationId)
        .eq('material_id', materialId)
        .maybeSingle();
      if (existingError) throw existingError;
      let nextComment: string | null = existing?.comment ?? null;
      if (payload?.comment !== undefined) {
        const trimmed = String(payload.comment ?? '').trim();
        nextComment = trimmed ? trimmed : null;
      }
      const { error } = await supabaseAdmin
        .from('daily_entries')
        .upsert(
          {
            date_key: dateKey,
            location_id: locationId,
            material_id: materialId,
            qty,
            confirmed: true,
            comment: nextComment,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'date_key,location_id,material_id' }
        );
      if (error) throw error;
      await deleteEntryMeasurementsIfAvailable(dateKey, locationId, materialId);
      if (qty > 0) {
        await insertEntryMeasurementsIfAvailable([
          {
            date_key: dateKey,
            location_id: locationId,
            material_id: materialId,
            qty,
            comment: nextComment,
            created_by: getActorName(currentUser)
          }
        ]);
      }
      await supabaseAdmin
        .from('daily_location_status')
        .delete()
        .eq('date_key', dateKey)
        .eq('location_id', locationId);
      return { ok: true };
    }
    case 'addInventoryMeasure': {
      await ensureWarehouseInventoryStructure();
      const locationId = await resolveInventoryLocationId(String(payload?.locationId ?? payload?.warehouseId ?? ''));
      const materialId = String(payload?.materialId ?? '');
      const qty = toNumber(payload?.qty);
      if (!locationId || !materialId) throw new Error('NOT_FOUND');
      if (qty <= 0) throw new Error('INVALID_QTY');
      const dateKey = getTodayKey();
      const trimmedComment = String(payload?.comment ?? '').trim();
      await ensureMeasurementRowsForEntry(dateKey, locationId, materialId, getActorName(currentUser));
      const { error: insertError } = await supabaseAdmin.from('daily_entry_measurements').insert({
        date_key: dateKey,
        location_id: locationId,
        material_id: materialId,
        qty,
        comment: trimmedComment || null,
        created_by: getActorName(currentUser)
      });
      if (insertError && !isMissingDailyMeasurementsTableError(insertError)) throw insertError;
      if (insertError) {
        const { data: existing, error: existingError } = await supabaseAdmin
          .from('daily_entries')
          .select('qty, comment')
          .eq('date_key', dateKey)
          .eq('location_id', locationId)
          .eq('material_id', materialId)
          .maybeSingle();
        if (existingError) throw existingError;
        const existingComment = String(existing?.comment ?? '').trim();
        const comment = [existingComment, trimmedComment].filter(Boolean).join(' | ') || null;
        const { error: fallbackError } = await supabaseAdmin.from('daily_entries').upsert(
          {
            date_key: dateKey,
            location_id: locationId,
            material_id: materialId,
            qty: toNumber(existing?.qty) + qty,
            confirmed: true,
            comment,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'date_key,location_id,material_id' }
        );
        if (fallbackError) throw fallbackError;
      } else {
        await syncEntryFromMeasurements(dateKey, locationId, materialId);
      }
      await supabaseAdmin
        .from('daily_location_status')
        .delete()
        .eq('date_key', dateKey)
        .eq('location_id', locationId);
      return { ok: true };
    }
    case 'updateInventoryMeasure': {
      const locationId = await resolveInventoryLocationId(String(payload?.locationId ?? payload?.warehouseId ?? ''));
      const materialId = String(payload?.materialId ?? '');
      const measurementId = String(payload?.measurementId ?? '');
      const qty = toNumber(payload?.qty);
      if (!locationId || !materialId || !measurementId) throw new Error('NOT_FOUND');
      if (qty <= 0) throw new Error('INVALID_QTY');
      const dateKey = getTodayKey();
      const comment = String(payload?.comment ?? '').trim() || null;
      const { data: measurement, error: measurementError } = await supabaseAdmin
        .from('daily_entry_measurements')
        .select('id')
        .eq('id', measurementId)
        .eq('date_key', dateKey)
        .eq('location_id', locationId)
        .eq('material_id', materialId)
        .maybeSingle();
      if (measurementError) throw measurementError;
      if (!measurement) throw new Error('NOT_FOUND');
      const { error: updateError } = await supabaseAdmin
        .from('daily_entry_measurements')
        .update({ qty, comment })
        .eq('id', measurementId);
      if (updateError) throw updateError;
      await syncEntryFromMeasurements(dateKey, locationId, materialId);
      return { ok: true };
    }
    case 'deleteInventoryMeasure': {
      const locationId = await resolveInventoryLocationId(String(payload?.locationId ?? payload?.warehouseId ?? ''));
      const materialId = String(payload?.materialId ?? '');
      const measurementId = String(payload?.measurementId ?? '');
      if (!locationId || !materialId || !measurementId) throw new Error('NOT_FOUND');
      const dateKey = getTodayKey();
      const { error: deleteError } = await supabaseAdmin
        .from('daily_entry_measurements')
        .delete()
        .eq('id', measurementId)
        .eq('date_key', dateKey)
        .eq('location_id', locationId)
        .eq('material_id', materialId);
      if (deleteError) throw deleteError;
      await syncEntryFromMeasurements(dateKey, locationId, materialId);
      return { ok: true };
    }
    case 'confirmNoChangeEntry': {
      const locationId = await resolveInventoryLocationId(String(payload?.locationId ?? payload?.warehouseId ?? ''));
      const materialId = String(payload?.materialId ?? '');
      if (!locationId || !materialId) throw new Error('NOT_FOUND');
      const dateKey = getTodayKey();
      const yesterdayKey = addDays(dateKey, -1);
      const latestPreviousEntries = await fetchLatestEntriesByLocation([locationId], yesterdayKey);
      const previousEntry = latestPreviousEntries[locationId]?.[materialId] ?? null;
      const { data: existing, error: existingError } = await supabaseAdmin
        .from('daily_entries')
        .select('comment')
        .eq('date_key', dateKey)
        .eq('location_id', locationId)
        .eq('material_id', materialId)
        .maybeSingle();
      if (existingError) throw existingError;
      const { error } = await supabaseAdmin
        .from('daily_entries')
        .upsert(
          {
            date_key: dateKey,
            location_id: locationId,
            material_id: materialId,
            qty: previousEntry?.qty ?? 0,
            confirmed: true,
            comment: existing?.comment ?? null,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'date_key,location_id,material_id' }
        );
      if (error) throw error;
      await deleteEntryMeasurementsIfAvailable(dateKey, locationId, materialId);
      if ((previousEntry?.qty ?? 0) > 0) {
        await insertEntryMeasurementsIfAvailable([
          {
            date_key: dateKey,
            location_id: locationId,
            material_id: materialId,
            qty: previousEntry?.qty ?? 0,
            comment: existing?.comment ?? null,
            created_by: getActorName(currentUser)
          }
        ]);
      }
      return { ok: true };
    }
    case 'confirmNoChangeLocation': {
      const locationId = await resolveInventoryLocationId(String(payload?.locationId ?? payload?.warehouseId ?? ''));
      if (!locationId) throw new Error('NOT_FOUND');
      const dateKey = getTodayKey();
      const yesterdayKey = addDays(dateKey, -1);
      const latestPreviousEntries = await fetchLatestEntriesByLocation([locationId], yesterdayKey);
      const previousEntries = latestPreviousEntries[locationId] ?? {};
      if (Object.keys(previousEntries).length === 0) {
        const { error } = await supabaseAdmin
          .from('daily_location_status')
          .upsert(
            {
              date_key: dateKey,
              location_id: locationId,
              is_confirmed: true
            },
            { onConflict: 'date_key,location_id' }
          );
        if (error) throw error;
        return { ok: true };
      }
      await supabaseAdmin
        .from('daily_entries')
        .delete()
        .eq('date_key', dateKey)
        .eq('location_id', locationId);
      await deleteEntryMeasurementsIfAvailable(dateKey, locationId);
      const { error: insertError } = await supabaseAdmin.from('daily_entries').insert(
        Object.entries(previousEntries).map(([materialId, entry]) => ({
          date_key: dateKey,
          location_id: locationId,
          material_id: materialId,
          qty: entry?.qty ?? 0,
          confirmed: true,
          comment: null,
          updated_at: new Date().toISOString()
        }))
      );
      if (insertError) throw insertError;
      const previousMeasurementRows = Object.entries(previousEntries)
        .filter(([, entry]) => (entry?.qty ?? 0) > 0)
        .map(([materialId, entry]) => ({
          date_key: dateKey,
          location_id: locationId,
          material_id: materialId,
          qty: entry?.qty ?? 0,
          comment: null,
          created_by: getActorName(currentUser)
        }));
      await insertEntryMeasurementsIfAvailable(previousMeasurementRows);
      await supabaseAdmin
        .from('daily_location_status')
        .delete()
        .eq('date_key', dateKey)
        .eq('location_id', locationId);
      return { ok: true };
    }
    case 'closeSpis': {
      return true;
    }
    case 'getReports': {
      const dateKey = getTodayKey();
      const [materials, warehouses, locations] = await Promise.all([
        fetchMaterials(),
        fetchWarehouses(),
        fetchLocations()
      ]);
      const activeMaterials = materials.filter((mat) => mat.isActive);
      const activeLocations = getActiveStatsLocations(warehouses, locations);
      const fromKey = addDays(dateKey, -1);
      const rows = await fetchEntries(fromKey, dateKey);
      const entriesByDate = buildEntriesByDate(rows);
      const baselineEntries = await fetchLatestEntriesByLocation(
        activeLocations.map((loc) => loc.id),
        addDays(dateKey, -1)
      );
      const materialMap = new Map(materials.map((mat) => [mat.id, mat]));
      const transferRows = await fetchTransfers(fromKey, dateKey);
      const inventoryDeltasByDate = buildInventoryDeltasByDate(
        await fetchInventoryAdjustmentsForStats(fromKey, addDays(dateKey, 1))
      );
      const transferDeltasByDate = buildTransferDeltasByDate(transferRows);
      const externalTotalsByDate = buildExternalTotalsByDate(transferRows);
      const diffs = collectConfirmedDiffs(
        dateKey,
        entriesByDate,
        materialMap,
        activeLocations,
        transferDeltasByDate,
        inventoryDeltasByDate,
        baselineEntries
      );
      applyExternalTransferTotalsToDiffs(diffs, externalTotalsByDate[dateKey], materialMap);
      const result: ReportRow[] = activeMaterials.map((mat) => {
        const added = diffs.addedTotals.get(mat.name) ?? 0;
        const removed = diffs.removedTotals.get(mat.name) ?? 0;
        return {
          materialId: mat.id,
          code: mat.code,
          name: mat.name,
          added,
          removed,
          net: added - removed
        };
      });
      return result.filter((row) => row.added !== 0 || row.removed !== 0);
    }
    case 'getCatalog': {
      const materials = await fetchMaterials();
      return materials.filter((mat) => mat.isActive);
    }
    case 'getRegrindCatalogErpComparison': {
      const { data: latest, error } = await supabaseAdmin
        .from('original_inventory_erp_snapshots')
        .select('snapshot_date, imported_at')
        .order('snapshot_date', { ascending: false })
        .order('imported_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!latest) return { snapshotDate: null, importedAt: null, items: [] };
      const materials = await fetchMaterials();
      const snapshots = await fetchOriginalInventoryErpSnapshot(String(latest.snapshot_date));
      const inventoryCatalog = await loadOriginalCatalog();
      return {
        snapshotDate: String(latest.snapshot_date),
        importedAt: latest.imported_at ?? null,
        items: matchRegrindCatalogErpStocks(materials.filter((item) => item.isActive).map((item) => item.code), snapshots, inventoryCatalog)
      };
    }
    case 'getCatalogs': {
      const catalogs = await fetchCatalogs();
      return catalogs
        .filter((item) => item.isActive)
        .sort((a, b) => a.name.localeCompare(b.name, 'pl', { sensitivity: 'base' }));
    }
    case 'getTotalsHistory': {
      await ensureWarehouseInventoryStructure();
      const days = Math.max(1, Number(payload?.days ?? 30));
      const todayKey = getTodayKey();
      const fromKey = addDays(todayKey, -Math.max(0, days - 1));
      const [warehouses, locations] = await Promise.all([
        fetchWarehouses(),
        fetchLocations()
      ]);
      const activeLocations = getActiveCompanyLocations(warehouses, locations);
      const activeLocationIds = new Set(activeLocations.map((loc) => loc.id));
      const baselineKey = addDays(fromKey, -1);
      const baselineEntries = await fetchLatestEntriesByLocation(
        activeLocations.map((loc) => loc.id),
        baselineKey
      );
      const rows = await fetchEntries(fromKey, todayKey);
      const rowsByDate = new Map<string, any[]>();
      rows.forEach((row) => {
        const locationId = String(row.location_id ?? '');
        if (!activeLocationIds.has(locationId)) return;
        const dateKey = String(row.date_key ?? '');
        if (!dateKey) return;
        const list = rowsByDate.get(dateKey) ?? [];
        list.push(row);
        rowsByDate.set(dateKey, list);
      });
      const dateKeys = buildDateKeys(fromKey, todayKey);
      const currentState = new Map<string, number>();
      let runningTotal = 0;

      activeLocations.forEach((loc) => {
        const locEntries = baselineEntries[loc.id] ?? {};
        Object.entries(locEntries).forEach(([materialId, entry]) => {
          const key = `${loc.id}::${materialId}`;
          const qty = toNumber(entry?.qty);
          currentState.set(key, qty);
          runningTotal += qty;
        });
      });

      const result: InventoryTotalPoint[] = dateKeys.map((key) => {
        const dayRows = rowsByDate.get(key) ?? [];
        dayRows.forEach((row) => {
          const locationId = String(row.location_id ?? '');
          const materialId = String(row.material_id ?? '');
          if (!locationId || !materialId) return;
          const stateKey = `${locationId}::${materialId}`;
          const prev = currentState.get(stateKey) ?? 0;
          const next = toNumber(row.qty);
          currentState.set(stateKey, next);
          runningTotal += next - prev;
        });
        return { date: key, total: runningTotal };
      });

      return result;
    }
    case 'getMonthlyDelta': {
      const todayKey = getTodayKey();
      const date = parseDateKey(todayKey);
      const monthStart = new Date(date.getFullYear(), date.getMonth(), 1);
      const fromKey = formatDate(monthStart);
      const [materials, warehouses, locations] = await Promise.all([
        fetchMaterials(),
        fetchWarehouses(),
        fetchLocations()
      ]);
      const activeLocations = getActiveStatsLocations(warehouses, locations);
      const baselineEntries = await fetchLatestEntriesByLocation(
        activeLocations.map((loc) => loc.id),
        addDays(fromKey, -1)
      );
      const rows = await fetchEntries(fromKey, todayKey);
      const entriesByDate = buildEntriesByDate(rows);
      const materialMap = new Map(materials.map((mat) => [mat.id, mat]));
      const transferRows = await fetchTransfers(fromKey, todayKey);
      const inventoryDeltasByDate = buildInventoryDeltasByDate(
        await fetchInventoryAdjustmentsForStats(fromKey, addDays(todayKey, 1))
      );
      const transferDeltasByDate = buildTransferDeltasByDate(transferRows);
      const externalTotalsByDate = buildExternalTotalsByDate(transferRows);
      const dateKeys = buildDateKeys(fromKey, todayKey);
      const addedTotals = new Map<string, number>();
      const removedTotals = new Map<string, number>();
      dateKeys.forEach((key) => {
        const diffs = collectConfirmedDiffs(
          key,
          entriesByDate,
          materialMap,
          activeLocations,
          transferDeltasByDate,
          inventoryDeltasByDate,
          baselineEntries
        );
        applyExternalTransferTotalsToDiffs(diffs, externalTotalsByDate[key], materialMap);
        diffs.addedTotals.forEach((value, label) => {
          addedTotals.set(label, (addedTotals.get(label) ?? 0) + value);
        });
        diffs.removedTotals.forEach((value, label) => {
          removedTotals.set(label, (removedTotals.get(label) ?? 0) + value);
        });
      });
      const added = [...addedTotals.values()].reduce((sum, value) => sum + value, 0);
      const removed = [...removedTotals.values()].reduce((sum, value) => sum + value, 0);
      return { added, removed } satisfies MonthlyDelta;
    }
    case 'getDashboardMonthStats': {
      await ensureWarehouseInventoryStructure();
      const todayKey = getTodayKey();
      const date = parseDateKey(todayKey);
      const defaultFrom = formatDate(new Date(date.getFullYear(), date.getMonth(), 1));
      const defaultTo = formatDate(new Date(date.getFullYear(), date.getMonth() + 1, 0));
      const rawFrom = String(payload?.from ?? defaultFrom);
      const rawTo = String(payload?.to ?? defaultTo);
      const range = rawFrom <= rawTo ? { from: rawFrom, to: rawTo } : { from: rawTo, to: rawFrom };
      const [materials, warehouses, locations] = await Promise.all([
        fetchMaterials(),
        fetchWarehouses(),
        fetchLocations()
      ]);
      const activeLocations = getActiveStatsLocations(warehouses, locations);
      const baselineEntries = await fetchLatestEntriesByLocation(
        activeLocations.map((loc) => loc.id),
        addDays(range.from, -1)
      );
      const rows = await fetchEntries(range.from, range.to);
      const entriesByDate = buildEntriesByDate(rows);
      const materialMap = new Map(materials.map((mat) => [mat.id, mat]));
      const transferRows = await fetchTransfers(range.from, range.to);
      const inventoryDeltasByDate = buildInventoryDeltasByDate(
        await fetchInventoryAdjustmentsForStats(range.from, addDays(range.to, 1))
      );
      const transferDeltasByDate = buildTransferDeltasByDate(transferRows);
      const externalTotalsByDate = buildExternalTotalsByDate(transferRows);
      const dateKeys = buildDateKeys(range.from, range.to);
      const daily = dateKeys.map((key) => {
        const diffs = collectConfirmedDiffs(
          key,
          entriesByDate,
          materialMap,
          activeLocations,
          transferDeltasByDate,
          inventoryDeltasByDate,
          baselineEntries
        );
        applyExternalTransferTotalsToDiffs(diffs, externalTotalsByDate[key], materialMap);
        const added = [...diffs.addedTotals.values()].reduce((sum, value) => sum + value, 0);
        const removed = [...diffs.removedTotals.values()].reduce((sum, value) => sum + value, 0);
        return { date: key, added, removed, net: added - removed };
      });
      const added = daily.reduce((sum, row) => sum + row.added, 0);
      const removed = daily.reduce((sum, row) => sum + row.removed, 0);
      return {
        from: range.from,
        to: range.to,
        added,
        removed,
        net: added - removed,
        daily
      } satisfies DashboardMonthStats;
    }
    case 'getMonthlyMaterialBreakdown': {
      const todayKey = getTodayKey();
      const date = parseDateKey(todayKey);
      const monthStart = new Date(date.getFullYear(), date.getMonth(), 1);
      const fromKey = formatDate(monthStart);
      const [materials, warehouses, locations] = await Promise.all([
        fetchMaterials(),
        fetchWarehouses(),
        fetchLocations()
      ]);
      const activeLocations = getActiveStatsLocations(warehouses, locations);
      const baselineEntries = await fetchLatestEntriesByLocation(
        activeLocations.map((loc) => loc.id),
        addDays(fromKey, -1)
      );
      const rows = await fetchEntries(fromKey, todayKey);
      const entriesByDate = buildEntriesByDate(rows);
      const materialMap = new Map(materials.map((mat) => [mat.id, mat]));
      const transferRows = await fetchTransfers(fromKey, todayKey);
      const inventoryDeltasByDate = buildInventoryDeltasByDate(
        await fetchInventoryAdjustmentsForStats(fromKey, addDays(todayKey, 1))
      );
      const transferDeltasByDate = buildTransferDeltasByDate(transferRows);
      const externalTotalsByDate = buildExternalTotalsByDate(transferRows);
      const dateKeys = buildDateKeys(fromKey, todayKey);
      const addedTotals = new Map<string, number>();
      const removedTotals = new Map<string, number>();
      dateKeys.forEach((key) => {
        const diffs = collectConfirmedDiffs(
          key,
          entriesByDate,
          materialMap,
          activeLocations,
          transferDeltasByDate,
          inventoryDeltasByDate,
          baselineEntries
        );
        applyExternalTransferTotalsToDiffs(diffs, externalTotalsByDate[key], materialMap);
        diffs.addedTotals.forEach((value, label) => {
          addedTotals.set(label, (addedTotals.get(label) ?? 0) + value);
        });
        diffs.removedTotals.forEach((value, label) => {
          removedTotals.set(label, (removedTotals.get(label) ?? 0) + value);
        });
      });
      const added = [...addedTotals.entries()]
        .map(([label, total]) => ({ label, total }))
        .filter((item) => item.total > 0)
        .sort((a, b) => b.total - a.total);
      const removed = [...removedTotals.entries()]
        .map(([label, total]) => ({ label, total }))
        .filter((item) => item.total > 0)
        .sort((a, b) => b.total - a.total);
      return { added, removed } satisfies MonthlyMaterialBreakdown;
    }
    case 'getDailyHistory': {
      const todayKey = getTodayKey();
      const fromKey = addDays(todayKey, -120);
      const [materials, warehouses, locations] = await Promise.all([
        fetchMaterials(),
        fetchWarehouses(),
        fetchLocations()
      ]);
      const activeLocations = getActiveStatsLocations(warehouses, locations);
      const { data: dateRows, error } = await supabaseAdmin
        .from('daily_entries')
        .select('date_key')
        .gte('date_key', fromKey)
        .lte('date_key', todayKey)
        .eq('confirmed', true);
      if (error) throw error;
      const dateKeys = Array.from(new Set((dateRows ?? []).map((row) => row.date_key))).sort(
        (a, b) => b.localeCompare(a)
      );
      if (dateKeys.length === 0) return [] satisfies DailyTotals[];
      const baselineEntries = await fetchLatestEntriesByLocation(
        activeLocations.map((loc) => loc.id),
        addDays(fromKey, -1)
      );
      const rows = await fetchEntries(fromKey, todayKey);
      const entriesByDate = buildEntriesByDate(rows);
      const materialMap = new Map(materials.map((mat) => [mat.id, mat]));
      const transferRows = await fetchTransfers(fromKey, todayKey);
      const inventoryDeltasByDate = buildInventoryDeltasByDate(
        await fetchInventoryAdjustmentsForStats(fromKey, addDays(todayKey, 1))
      );
      const transferDeltasByDate = buildTransferDeltasByDate(transferRows);
      const externalTotalsByDate = buildExternalTotalsByDate(transferRows);
      return dateKeys.map((key) => {
        const diffs = collectConfirmedDiffs(
          key,
          entriesByDate,
          materialMap,
          activeLocations,
          transferDeltasByDate,
          inventoryDeltasByDate,
          baselineEntries
        );
        applyExternalTransferTotalsToDiffs(diffs, externalTotalsByDate[key], materialMap);
        const added = [...diffs.addedTotals.values()].reduce((sum, value) => sum + value, 0);
        const removed = [...diffs.removedTotals.values()].reduce((sum, value) => sum + value, 0);
        return { date: key, added, removed, net: added - removed } satisfies DailyTotals;
      });
    }
    case 'getPeriodReport': {
      const rawFrom = String(payload?.from ?? '');
      const rawTo = String(payload?.to ?? '');
      if (!rawFrom || !rawTo) {
        return {
          from: rawFrom,
          to: rawTo,
          rows: [],
          totals: { added: 0, removed: 0, net: 0 }
        } satisfies PeriodReport;
      }
      const range = rawFrom <= rawTo ? { from: rawFrom, to: rawTo } : { from: rawTo, to: rawFrom };
      const [materials, warehouses, locations] = await Promise.all([
        fetchMaterials(),
        fetchWarehouses(),
        fetchLocations()
      ]);
      const activeLocations = getActiveStatsLocations(warehouses, locations);
      const baselineEntries = await fetchLatestEntriesByLocation(
        activeLocations.map((loc) => loc.id),
        addDays(range.from, -1)
      );
      const rows = await fetchEntries(range.from, range.to);
      const entriesByDate = buildEntriesByDate(rows);
      const materialMap = new Map(materials.map((mat) => [mat.id, mat]));
      const transferRows = await fetchTransfers(range.from, range.to);
      const inventoryDeltasByDate = buildInventoryDeltasByDate(
        await fetchInventoryAdjustmentsForStats(range.from, addDays(range.to, 1))
      );
      const transferDeltasByDate = buildTransferDeltasByDate(transferRows);
      const externalTotalsByDate = buildExternalTotalsByDate(transferRows);
      const transferExternalOutCommentsByDate = buildExternalOutCommentsByDate(transferRows);
      const dateKeys = buildDateKeys(range.from, range.to);
      const addedTotals = new Map<string, number>();
      const removedTotals = new Map<string, number>();
      const addedComments = new Map<string, string[]>();
      const removedComments = new Map<string, string[]>();
      dateKeys.forEach((key) => {
        const diffs = collectConfirmedDiffs(
          key,
          entriesByDate,
          materialMap,
          activeLocations,
          transferDeltasByDate,
          inventoryDeltasByDate,
          baselineEntries
        );
        applyExternalTransferTotalsToDiffs(diffs, externalTotalsByDate[key], materialMap);
        diffs.addedTotals.forEach((value, label) => {
          addedTotals.set(label, (addedTotals.get(label) ?? 0) + value);
        });
        diffs.removedTotals.forEach((value, label) => {
          removedTotals.set(label, (removedTotals.get(label) ?? 0) + value);
        });
        diffs.addedComments.forEach((list, label) => {
          const existing = addedComments.get(label) ?? [];
          list.forEach((comment) => {
            if (!existing.includes(comment)) existing.push(comment);
          });
          addedComments.set(label, existing);
        });
        diffs.removedComments.forEach((list, label) => {
          const existing = removedComments.get(label) ?? [];
          list.forEach((comment) => {
            if (!existing.includes(comment)) existing.push(comment);
          });
          removedComments.set(label, existing);
        });
        const transferCommentsForDay = transferExternalOutCommentsByDate[key] ?? {};
        Object.entries(transferCommentsForDay).forEach(([materialId, comments]) => {
          const label = materialMap.get(materialId)?.name ?? 'Nieznany';
          const existing = removedComments.get(label) ?? [];
          comments.forEach((comment) => {
            if (!existing.includes(comment)) existing.push(comment);
          });
          removedComments.set(label, existing);
        });
      });
      const labels = new Set<string>([
        ...addedTotals.keys(),
        ...removedTotals.keys(),
        ...addedComments.keys(),
        ...removedComments.keys()
      ]);
      const reportRows: MaterialReportRow[] = [...labels]
        .map((label) => {
          const added = addedTotals.get(label) ?? 0;
          const removed = removedTotals.get(label) ?? 0;
          return {
            label,
            added,
            removed,
            net: added - removed,
            addedComments: addedComments.get(label) ?? [],
            removedComments: removedComments.get(label) ?? []
          };
        })
        .filter((row) => row.added > 0 || row.removed > 0 || row.addedComments?.length || row.removedComments?.length)
        .sort((a, b) => b.added + b.removed - (a.added + a.removed));
      const totals = {
        added: [...addedTotals.values()].reduce((sum, value) => sum + value, 0),
        removed: [...removedTotals.values()].reduce((sum, value) => sum + value, 0),
        net:
          [...addedTotals.values()].reduce((sum, value) => sum + value, 0) -
          [...removedTotals.values()].reduce((sum, value) => sum + value, 0)
      };
      return { from: range.from, to: range.to, rows: reportRows, totals } satisfies PeriodReport;
    }
    case 'getYearlyReport': {
      const rawFrom = String(payload?.from ?? '');
      const rawTo = String(payload?.to ?? '');
      if (!rawFrom || !rawTo) {
        return { year: 0, rows: [], totals: { added: 0, removed: 0, net: 0 } } satisfies YearlyReport;
      }
      const range = rawFrom <= rawTo ? { from: rawFrom, to: rawTo } : { from: rawTo, to: rawFrom };
      const [materials, warehouses, locations] = await Promise.all([
        fetchMaterials(),
        fetchWarehouses(),
        fetchLocations()
      ]);
      const activeLocations = getActiveStatsLocations(warehouses, locations);
      const baselineEntries = await fetchLatestEntriesByLocation(
        activeLocations.map((loc) => loc.id),
        addDays(range.from, -1)
      );
      const rows = await fetchEntries(range.from, range.to);
      const entriesByDate = buildEntriesByDate(rows);
      const materialMap = new Map(materials.map((mat) => [mat.id, mat]));
      const transferRows = await fetchTransfers(range.from, range.to);
      const inventoryDeltasByDate = buildInventoryDeltasByDate(
        await fetchInventoryAdjustmentsForStats(range.from, addDays(range.to, 1))
      );
      const transferDeltasByDate = buildTransferDeltasByDate(transferRows);
      const externalTotalsByDate = buildExternalTotalsByDate(transferRows);
      const dateKeys = buildDateKeys(range.from, range.to);
      const byMonth = new Map<string, { added: number; removed: number }>();
      dateKeys.forEach((key) => {
        const diffs = collectConfirmedDiffs(
          key,
          entriesByDate,
          materialMap,
          activeLocations,
          transferDeltasByDate,
          inventoryDeltasByDate,
          baselineEntries
        );
        applyExternalTransferTotalsToDiffs(diffs, externalTotalsByDate[key], materialMap);
        const month = key.slice(0, 7);
        const current = byMonth.get(month) ?? { added: 0, removed: 0 };
        const added = [...diffs.addedTotals.values()].reduce((sum, value) => sum + value, 0);
        const removed = [...diffs.removedTotals.values()].reduce((sum, value) => sum + value, 0);
        current.added += added;
        current.removed += removed;
        byMonth.set(month, current);
      });
      const rowsOut: YearlyReportRow[] = [...byMonth.entries()]
        .map(([month, totals]) => ({
          month: month.slice(5),
          added: totals.added,
          removed: totals.removed,
          net: totals.added - totals.removed
        }))
        .sort((a, b) => a.month.localeCompare(b.month));
      const totals = rowsOut.reduce(
        (acc, row) => ({
          added: acc.added + row.added,
          removed: acc.removed + row.removed,
          net: acc.net + row.net
        }),
        { added: 0, removed: 0, net: 0 }
      );
      const year = Number(range.from.slice(0, 4));
      return { year, rows: rowsOut, totals } satisfies YearlyReport;
    }
    case 'getCurrentMaterialTotals': {
      await ensureWarehouseInventoryStructure();
      const scope =
        payload?.scope === 'all' ? 'all' : payload?.scope === 'company' ? 'company' : 'stats';
      const [materials, warehouses, locations] = await Promise.all([
        fetchMaterials(),
        fetchWarehouses(),
        fetchLocations()
      ]);
      const todayKey = getTodayKey();
      const sourceLocations =
        scope === 'stats'
          ? getActiveStatsLocations(warehouses, locations)
          : scope === 'company'
            ? getActiveCompanyLocations(warehouses, locations)
            : locations.filter((loc) => loc.isActive);
      const latestEntriesByLocation = await fetchLatestEntriesByLocation(
        sourceLocations.map((loc) => loc.id),
        todayKey
      );
      const materialNameById = new Map(materials.map((mat) => [mat.id, mat.name]));
      const totals = new Map<string, number>();
      sourceLocations.forEach((loc) => {
        const source = latestEntriesByLocation[loc.id] ?? {};
        Object.entries(source).forEach(([materialId, entry]) => {
          totals.set(materialId, (totals.get(materialId) ?? 0) + (entry?.qty ?? 0));
        });
      });
      materials
        .filter((mat) => mat.isActive)
        .forEach((mat) => {
          if (!totals.has(mat.id)) {
            totals.set(mat.id, 0);
          }
        });
      return [...totals.entries()]
        .map(([materialId, total]) => ({
          materialId,
          label: materialNameById.get(materialId) ?? 'Nieznany',
          total
        }))
        .sort((a, b) => b.total - a.total) satisfies MaterialTotal[];
    }
    case 'getMaterialLocations': {
      await ensureWarehouseInventoryStructure();
      const [materials, locations, warehouses] = await Promise.all([
        fetchMaterials(),
        fetchLocations(),
        fetchWarehouses()
      ]);
      const todayKey = getTodayKey();
      const activeLocations = getActiveCompanyLocations(warehouses, locations);
      const latestEntriesByLocation = await fetchLatestEntriesByLocation(
        activeLocations.map((loc) => loc.id),
        todayKey
      );
      const materialsById = new Map(materials.map((mat) => [mat.id, mat]));
      const warehouseById = new Map(warehouses.map((warehouse) => [warehouse.id, warehouse.name]));
      const result: MaterialLocationsMap = {};
      materials.forEach((mat) => {
        result[mat.id] = [];
      });
      activeLocations.forEach((loc) => {
        const source = latestEntriesByLocation[loc.id] ?? {};
        Object.entries(source).forEach(([materialId, entry]) => {
          const qty = entry?.qty ?? 0;
          if (qty <= 0) return;
          const material = materialsById.get(materialId);
          if (!material) return;
          const warehouseName = warehouseById.get(loc.warehouseId) ?? 'Nieznany magazyn';
          if (!result[materialId]) {
            result[materialId] = [];
          }
          result[materialId].push({
            locationId: loc.warehouseId,
            locationName: warehouseName,
            warehouseName,
            qty
          });
        });
      });
      Object.values(result).forEach((list) => {
        list.sort((a, b) => {
          const warehouseCompare = a.warehouseName.localeCompare(b.warehouseName, 'pl', {
            sensitivity: 'base'
          });
          if (warehouseCompare !== 0) return warehouseCompare;
          return a.locationId.localeCompare(b.locationId);
        });
      });
      return result;
    }
    case 'getTopCatalogTotal': {
      const [materials, warehouses, locations] = await Promise.all([
        fetchMaterials(),
        fetchWarehouses(),
        fetchLocations()
      ]);
      const todayKey = getTodayKey();
      const activeLocations = getActiveCompanyLocations(warehouses, locations);
      const latestEntriesByLocation = await fetchLatestEntriesByLocation(
        activeLocations.map((loc) => loc.id),
        todayKey
      );
      const materialsById = new Map(materials.map((mat) => [mat.id, mat]));
      const totals = new Map<string, number>();
      activeLocations.forEach((loc) => {
        const source = latestEntriesByLocation[loc.id] ?? {};
        Object.entries(source).forEach(([materialId, entry]) => {
          const material = materialsById.get(materialId);
          const catalog = material?.code ?? 'Brak kartoteki';
          totals.set(catalog, (totals.get(catalog) ?? 0) + (entry?.qty ?? 0));
        });
      });
      let top: CatalogTotal = { catalog: 'Brak danych', total: 0 };
      totals.forEach((total, catalog) => {
        if (total > top.total) {
          top = { catalog, total };
        }
      });
      return top;
    }
    case 'addCatalog': {
      const name = String(payload?.name ?? '').trim();
      if (!name) throw new Error('NAME_REQUIRED');
      const { data: existing, error } = await supabaseAdmin
        .from('material_catalogs')
        .select('id')
        .ilike('name', name);
      if (error) throw error;
      if (existing && existing.length > 0) throw new Error('DUPLICATE');
      const catalog: MaterialCatalog = {
        id: `cat-${Date.now()}`,
        name,
        isActive: true
      };
      const { error: insertError } = await supabaseAdmin
        .from('material_catalogs')
        .insert({ id: catalog.id, name: catalog.name, is_active: true });
      if (insertError) throw insertError;
      return catalog;
    }
    case 'addMaterialCatalogBulk': {
      const items: Array<{ name?: string }> = Array.isArray(payload?.items) ? payload.items : [];
      if (items.length === 0) throw new Error('EMPTY');

      const normalized: Array<{ name: string }> = [];
      const seen = new Set<string>();
      items.forEach((item: { name?: string }) => {
        const name = String(item?.name ?? '').trim();
        if (!name) return;
        const key = name.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        normalized.push({ name });
      });

      if (normalized.length === 0) throw new Error('EMPTY');

      const { data: existingRows, error: existingError } = await supabaseAdmin
        .from('material_catalogs')
        .select('name');
      if (existingError) throw existingError;
      const existingSet = new Set(
        (existingRows ?? []).map((row: any) => String(row.name ?? '').trim().toLowerCase())
      );
      const toInsert = normalized.filter(
        (item: { name: string }) => !existingSet.has(item.name.toLowerCase())
      );
      if (toInsert.length === 0) {
        return { total: normalized.length, inserted: 0, skipped: normalized.length };
      }

      let inserted = 0;
      const chunkSize = 500;
      for (let i = 0; i < toInsert.length; i += chunkSize) {
        const chunk = toInsert.slice(i, i + chunkSize).map((item: { name: string }) => ({
          id: `cat-${randomUUID()}`,
          name: item.name,
          is_active: true
        }));
        const { error: insertError } = await supabaseAdmin
          .from('material_catalogs')
          .insert(chunk);
        if (insertError) throw insertError;
        inserted += chunk.length;
      }

      return {
        total: normalized.length,
        inserted,
        skipped: normalized.length - inserted
      };
    }
    case 'addMaterial': {
      const name = String(payload?.name ?? '').trim();
      if (!name) throw new Error('INVALID_NAME');
      let catalogId = payload?.catalogId ? String(payload.catalogId).trim() : '';
      let catalogName = '';
      if (catalogId) {
        const { data: catalogRow, error } = await supabaseAdmin
          .from('material_catalogs')
          .select('*')
          .eq('id', catalogId)
          .maybeSingle();
        if (error) throw error;
        if (!catalogRow || !catalogRow.is_active) throw new Error('CATALOG_REQUIRED');
        catalogName = String(catalogRow.name ?? '').trim();
      } else {
        const rawCatalogName = String(payload?.catalogName ?? payload?.code ?? '').trim();
        if (rawCatalogName) {
          const { data: existingCatalog, error } = await supabaseAdmin
            .from('material_catalogs')
            .select('*')
            .ilike('name', rawCatalogName)
            .maybeSingle();
          if (error) throw error;
          if (existingCatalog) {
            catalogId = existingCatalog.id;
            catalogName = String(existingCatalog.name ?? '').trim();
          } else {
            const newCatalogId = `cat-${Date.now()}`;
            const { error: insertCatalogError } = await supabaseAdmin
              .from('material_catalogs')
              .insert({ id: newCatalogId, name: rawCatalogName, is_active: true });
            if (insertCatalogError) throw insertCatalogError;
            catalogId = newCatalogId;
            catalogName = rawCatalogName;
          }
        }
      }

      let duplicateQuery = supabaseAdmin
        .from('materials')
        .select('id')
        .ilike('name', name);
      duplicateQuery = catalogId
        ? duplicateQuery.eq('catalog_id', catalogId)
        : duplicateQuery.is('catalog_id', null);
      const { data: existingMaterial, error: existingError } = await duplicateQuery;
      if (existingError) throw existingError;
      if (existingMaterial && existingMaterial.length > 0) throw new Error('DUPLICATE');

      const material: Material = {
        id: `mat-${Date.now()}`,
        code: catalogName || 'Brak kartoteki',
        name,
        catalogId: catalogId || null,
        catalogName: catalogName || null,
        isActive: true
      };
      const { error: insertError } = await supabaseAdmin.from('materials').insert({
        id: material.id,
        code: catalogName,
        name: material.name,
        catalog_id: catalogId || null,
        is_active: true
      });
      if (insertError) throw insertError;
      return material;
    }
    case 'addMaterialBulk': {
      const items: Array<{ name?: string; catalogName?: string; code?: string }> =
        Array.isArray(payload?.items) ? payload.items : [];
      if (items.length === 0) throw new Error('EMPTY');

      const normalized: Array<{ name: string; catalogName: string }> = [];
      const seen = new Set<string>();
      items.forEach((item: { name?: string; catalogName?: string; code?: string }) => {
        const name = String(item?.name ?? '').trim();
        if (!name) return;
        const catalogName = String(item?.catalogName ?? item?.code ?? '').trim();
        const key = `${name.toLowerCase()}|${catalogName.toLowerCase()}`;
        if (seen.has(key)) return;
        seen.add(key);
        normalized.push({ name, catalogName });
      });

      if (normalized.length === 0) throw new Error('EMPTY');

      const { data: catalogsRows, error: catalogsError } = await supabaseAdmin
        .from('material_catalogs')
        .select('id, name, is_active');
      if (catalogsError) throw catalogsError;
      const catalogMap = new Map<
        string,
        { id: string; name: string; isActive: boolean }
      >(
        (catalogsRows ?? []).map((row: any) => [
          String(row.name ?? '').trim().toLowerCase(),
          { id: row.id, name: row.name, isActive: row.is_active ?? true }
        ])
      );

      const catalogNames = Array.from(
        new Set(
          normalized
            .map((item: { catalogName: string }) => item.catalogName)
            .filter((name) => name)
            .map((name) => name.trim())
        )
      );

      const missingCatalogs = catalogNames.filter(
        (name: string) => !catalogMap.has(name.toLowerCase())
      );
      if (missingCatalogs.length > 0) {
        const now = new Date().toISOString();
        const inserts = missingCatalogs.map((name) => ({
          id: `cat-${randomUUID()}`,
          name,
          is_active: true,
          created_at: now
        }));
        const { error: insertCatalogError } = await supabaseAdmin
          .from('material_catalogs')
          .insert(inserts);
        if (insertCatalogError) throw insertCatalogError;
        inserts.forEach((row) => {
          catalogMap.set(row.name.toLowerCase(), {
            id: row.id,
            name: row.name,
            isActive: true
          });
        });
      }

      const inactiveCatalogs = catalogNames
        .map((name: string) => catalogMap.get(name.toLowerCase()))
        .filter((row): row is { id: string; name: string; isActive: boolean } =>
          Boolean(row && !row.isActive)
        );
      if (inactiveCatalogs.length > 0) {
        const ids = inactiveCatalogs.map((row) => row.id);
        await supabaseAdmin.from('material_catalogs').update({ is_active: true }).in('id', ids);
        inactiveCatalogs.forEach((row) => {
          catalogMap.set(row.name.toLowerCase(), { ...row, isActive: true });
        });
      }

      const { data: existingMaterials, error: existingError } = await supabaseAdmin
        .from('materials')
        .select('id, name, catalog_id');
      if (existingError) throw existingError;
      const existingSet = new Set(
        (existingMaterials ?? []).map((row: any) => {
          const name = String(row.name ?? '').trim().toLowerCase();
          const catalogId = String(row.catalog_id ?? '');
          return `${name}|${catalogId}`;
        })
      );

      const toInsert = normalized
        .map((item) => {
          const catalogEntry = item.catalogName
            ? catalogMap.get(item.catalogName.toLowerCase()) ?? null
            : null;
          const catalogId = catalogEntry?.id ?? null;
          const code = catalogEntry?.name ?? item.catalogName ?? '';
          const key = `${item.name.toLowerCase()}|${catalogId ?? ''}`;
          if (existingSet.has(key)) return null;
          existingSet.add(key);
          return {
            id: `mat-${randomUUID()}`,
            name: item.name,
            code,
            catalog_id: catalogId,
            is_active: true
          };
        })
        .filter(Boolean) as Array<{
        id: string;
        name: string;
        code: string;
        catalog_id: string | null;
        is_active: boolean;
      }>;

      if (toInsert.length === 0) {
        return { total: normalized.length, inserted: 0, skipped: normalized.length };
      }

      let inserted = 0;
      const chunkSize = 500;
      for (let i = 0; i < toInsert.length; i += chunkSize) {
        const chunk = toInsert.slice(i, i + chunkSize);
        const { error: insertError } = await supabaseAdmin.from('materials').insert(chunk);
        if (insertError) throw insertError;
        inserted += chunk.length;
      }

      return {
        total: normalized.length,
        inserted,
        skipped: normalized.length - inserted
      };
    }
    case 'removeMaterial': {
      const materialId = String(payload?.materialId ?? payload?.id ?? '');
      if (!materialId) throw new Error('NOT_FOUND');
      const { data, error } = await supabaseAdmin
        .from('materials')
        .update({ is_active: false })
        .eq('id', materialId)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return;
    }
    case 'updateMaterialCatalog': {
      const materialId = String(payload?.materialId ?? '').trim();
      if (!materialId) throw new Error('NOT_FOUND');
      const catalogId = payload?.catalogId ? String(payload.catalogId).trim() : '';
      let catalogName = '';
      if (catalogId) {
        const { data: catalogRow, error } = await supabaseAdmin
          .from('material_catalogs')
          .select('*')
          .eq('id', catalogId)
          .maybeSingle();
        if (error) throw error;
        if (!catalogRow || !catalogRow.is_active) throw new Error('CATALOG_REQUIRED');
        catalogName = String(catalogRow.name ?? '').trim();
      }
      const { data, error } = await supabaseAdmin
        .from('materials')
        .update({ catalog_id: catalogId || null, code: catalogName })
        .eq('id', materialId)
        .select('*, material_catalogs(name)')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapMaterial(data);
    }
    case 'updateMaterial': {
      const materialId = String(payload?.materialId ?? payload?.id ?? '').trim();
      if (!materialId) throw new Error('NOT_FOUND');

      const { data: current, error: currentError } = await supabaseAdmin
        .from('materials')
        .select('id, name, catalog_id')
        .eq('id', materialId)
        .maybeSingle();
      if (currentError) throw currentError;
      if (!current) throw new Error('NOT_FOUND');

      const updates: Record<string, unknown> = {};
      let nextName = String(current.name ?? '').trim();

      if (typeof payload?.name === 'string') {
        const trimmedName = payload.name.trim();
        if (!trimmedName) throw new Error('INVALID_NAME');
        nextName = trimmedName;
        updates.name = trimmedName;
      }

      let catalogIdProvided = false;
      let nextCatalogId: string | null = current.catalog_id ?? null;
      let catalogName = '';
      if (Object.prototype.hasOwnProperty.call(payload ?? {}, 'catalogId')) {
        catalogIdProvided = true;
        const rawCatalogId = payload?.catalogId ? String(payload.catalogId).trim() : '';
        if (rawCatalogId) {
          const { data: catalogRow, error: catalogError } = await supabaseAdmin
            .from('material_catalogs')
            .select('*')
            .eq('id', rawCatalogId)
            .maybeSingle();
          if (catalogError) throw catalogError;
          if (!catalogRow || !catalogRow.is_active) throw new Error('CATALOG_REQUIRED');
          nextCatalogId = catalogRow.id;
          catalogName = String(catalogRow.name ?? '').trim();
        } else {
          nextCatalogId = null;
          catalogName = '';
        }
        updates.catalog_id = nextCatalogId;
        updates.code = catalogName;
      }

      if (catalogIdProvided || typeof payload?.name === 'string') {
        let duplicateQuery = supabaseAdmin
          .from('materials')
          .select('id')
          .ilike('name', nextName)
          .neq('id', materialId);
        duplicateQuery = nextCatalogId
          ? duplicateQuery.eq('catalog_id', nextCatalogId)
          : duplicateQuery.is('catalog_id', null);
        const { data: existing, error: existingError } = await duplicateQuery;
        if (existingError) throw existingError;
        if (existing && existing.length > 0) throw new Error('DUPLICATE');
      }

      if (Object.keys(updates).length === 0) {
        const { data, error } = await supabaseAdmin
          .from('materials')
          .select('*, material_catalogs(name)')
          .eq('id', materialId)
          .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('NOT_FOUND');
        return mapMaterial(data);
      }

      const { data, error } = await supabaseAdmin
        .from('materials')
        .update(updates)
        .eq('id', materialId)
        .select('*, material_catalogs(name)')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapMaterial(data);
    }
    case 'removeCatalog': {
      const catalogId = String(payload?.catalogId ?? '').trim();
      if (!catalogId) throw new Error('NOT_FOUND');
      const force = payload?.force === true;
      const { data: assigned, error: assignedError } = await supabaseAdmin
        .from('materials')
        .select('id')
        .eq('catalog_id', catalogId)
        .eq('is_active', true)
        .limit(1);
      if (assignedError) throw assignedError;
      if (assigned && assigned.length > 0) {
        if (!force) throw new Error('IN_USE');
        const { error: deactivateError } = await supabaseAdmin
          .from('materials')
          .update({ is_active: false })
          .eq('catalog_id', catalogId);
        if (deactivateError) throw deactivateError;
      }
      const { data, error } = await supabaseAdmin
        .from('material_catalogs')
        .update({ is_active: false })
        .eq('id', catalogId)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapMaterialCatalog(data);
    }
    case 'addWarehouse': {
      const name = String(payload?.name ?? '').trim();
      if (!name) throw new Error('INVALID_NAME');
      const scope = normalizeWarehouseAdminScope(payload?.scope);
      const warehouses = await fetchWarehouses();
      const scopeWarehouses = warehouses.filter((item) => isWarehouseInScope(item, scope));
      const exists = scopeWarehouses.some(
        (item) => item.isActive && item.name.toLowerCase() === name.toLowerCase()
      );
      if (exists) throw new Error('DUPLICATE');
      const nextOrder =
        typeof payload?.orderNo === 'number' && !Number.isNaN(payload.orderNo)
          ? payload.orderNo
          : Math.max(0, ...scopeWarehouses.map((item) => item.orderNo)) + 1;
      const isErpScope = scope === 'ERP';
      const warehouse: Warehouse = {
        id: `${isErpScope ? ERP_WAREHOUSE_ID_PREFIX : 'wh-'}${Date.now()}-${randomUUID().slice(0, 8)}`,
        name,
        orderNo: nextOrder,
        includeInSpis: isErpScope ? false : payload?.includeInSpis ?? true,
        includeInStats: isErpScope ? false : payload?.includeInStats ?? true,
        isActive: true
      };
      const { error } = await supabaseAdmin.from('warehouses').insert({
        id: warehouse.id,
        name: warehouse.name,
        order_no: warehouse.orderNo,
        include_in_spis: warehouse.includeInSpis,
        include_in_stats: warehouse.includeInStats,
        is_active: true
      });
      if (error) throw error;
      return warehouse;
    }
    case 'updateWarehouse': {
      const id = String(payload?.id ?? '').trim();
      if (!id) throw new Error('NOT_FOUND');
      const scope = normalizeWarehouseAdminScope(payload?.scope);
      const { data: existing, error: existingError } = await supabaseAdmin
        .from('warehouses')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing) throw new Error('NOT_FOUND');
      const existingWarehouse = mapWarehouse(existing);
      if (!isWarehouseInScope(existingWarehouse, scope)) {
        throw new Error('FORBIDDEN');
      }
      const isErpScope = scope === 'ERP';
      const updates: Record<string, unknown> = {};
      if (typeof payload?.name === 'string') {
        const trimmed = payload.name.trim();
        if (!trimmed) throw new Error('INVALID_NAME');
        updates.name = trimmed;
      }
      if (typeof payload?.orderNo === 'number' && !Number.isNaN(payload.orderNo)) {
        updates.order_no = payload.orderNo;
      }
      if (!isErpScope && typeof payload?.includeInSpis === 'boolean') {
        updates.include_in_spis = payload.includeInSpis;
      }
      if (!isErpScope && typeof payload?.includeInStats === 'boolean') {
        updates.include_in_stats = payload.includeInStats;
      }
      if (isErpScope) {
        updates.include_in_spis = false;
        updates.include_in_stats = false;
      }
      if (Object.keys(updates).length === 0) {
        return existingWarehouse;
      }
      const { data, error } = await supabaseAdmin
        .from('warehouses')
        .update(updates)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapWarehouse(data);
    }
    case 'removeWarehouse': {
      const id = String(payload?.id ?? '').trim();
      if (!id) throw new Error('NOT_FOUND');
      const scope = normalizeWarehouseAdminScope(payload?.scope);
      const { data: existing, error: existingError } = await supabaseAdmin
        .from('warehouses')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing) throw new Error('NOT_FOUND');
      const existingWarehouse = mapWarehouse(existing);
      if (!isWarehouseInScope(existingWarehouse, scope)) {
        throw new Error('FORBIDDEN');
      }
      const { data, error } = await supabaseAdmin
        .from('warehouses')
        .update({ is_active: false })
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      await supabaseAdmin.from('locations').update({ is_active: false }).eq('warehouse_id', id);
      return mapWarehouse(data);
    }
    case 'addLocation': {
      const scope = normalizeWarehouseAdminScope(payload?.scope);
      if (scope === 'PRZEMIALY') throw new Error('WAREHOUSE_ONLY_INVENTORY');
      const warehouseId = String(payload?.warehouseId ?? '');
      const type = payload?.type === 'pole' ? 'pole' : 'wtr';
      const name = String(payload?.name ?? '');
      if (!warehouseId) throw new Error('WAREHOUSE_MISSING');
      const warehouses = await fetchWarehouses();
      const warehouse = warehouses.find(
        (item) => item.id === warehouseId && item.isActive && isWarehouseInScope(item, scope)
      );
      if (!warehouse) throw new Error('WAREHOUSE_MISSING');
      const normalizedName = normalizeLocationName(name, type);
      if (!normalizedName) throw new Error('INVALID_NAME');
      const locations = await fetchLocations();
      const exists = locations.some(
        (item) =>
          item.isActive &&
          item.warehouseId === warehouseId &&
          item.name.toLowerCase() === normalizedName.toLowerCase()
      );
      if (exists) throw new Error('DUPLICATE');
      const nextOrder =
        typeof payload?.orderNo === 'number' && !Number.isNaN(payload.orderNo)
          ? payload.orderNo
          : Math.max(
              0,
              ...locations
                .filter((item) => item.warehouseId === warehouseId)
                .map((item) => item.orderNo)
            ) + 1;
      const location: Location = {
        id: `${scope === 'ERP' ? ERP_LOCATION_ID_PREFIX : 'loc-'}${Date.now()}-${randomUUID().slice(0, 8)}`,
        warehouseId,
        name: normalizedName,
        orderNo: nextOrder,
        type,
        isActive: true
      };
      const { error } = await supabaseAdmin.from('locations').insert({
        id: location.id,
        warehouse_id: warehouseId,
        name: location.name,
        order_no: location.orderNo,
        type: location.type,
        is_active: true
      });
      if (error) throw error;
      return location;
    }
    case 'updateLocation': {
      const id = String(payload?.id ?? '').trim();
      if (!id) throw new Error('NOT_FOUND');
      const scope = normalizeWarehouseAdminScope(payload?.scope);
      if (scope === 'PRZEMIALY') throw new Error('WAREHOUSE_ONLY_INVENTORY');
      const { data: existing, error: existingError } = await supabaseAdmin
        .from('locations')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing) throw new Error('NOT_FOUND');
      const existingLocation = mapLocation(existing);
      if (!isLocationInScope(existingLocation, scope)) {
        throw new Error('FORBIDDEN');
      }
      const updates: Record<string, unknown> = {};
      if (typeof payload?.name === 'string') {
        const normalizedName = normalizeLocationName(payload.name, existing.type);
        if (!normalizedName) throw new Error('INVALID_NAME');
        updates.name = normalizedName;
      }
      if (typeof payload?.orderNo === 'number' && !Number.isNaN(payload.orderNo)) {
        updates.order_no = payload.orderNo;
      }
      if (Object.keys(updates).length === 0) {
        return existingLocation;
      }
      const { data, error } = await supabaseAdmin
        .from('locations')
        .update(updates)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapLocation(data);
    }
    case 'removeLocation': {
      const id = String(payload?.id ?? '').trim();
      if (!id) throw new Error('NOT_FOUND');
      const scope = normalizeWarehouseAdminScope(payload?.scope);
      if (scope === 'PRZEMIALY') throw new Error('WAREHOUSE_ONLY_INVENTORY');
      const { data: existing, error: existingError } = await supabaseAdmin
        .from('locations')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing) throw new Error('NOT_FOUND');
      const existingLocation = mapLocation(existing);
      if (!isLocationInScope(existingLocation, scope)) {
        throw new Error('FORBIDDEN');
      }
      const { data, error } = await supabaseAdmin
        .from('locations')
        .update({ is_active: false })
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapLocation(data);
    }
    case 'getAudit': {
      const { data, error } = await supabaseAdmin
        .from('audit_logs')
        .select('*')
        .order('at', { ascending: false });
      if (error) throw error;
      const mapped = (data ?? []).map(mapAuditEvent);
      return enrichAuditEventsForDisplay(mapped);
    }
    case 'getLocations': {
      await ensureWarehouseInventoryStructure();
      const warehouses = await fetchWarehouses();
      return warehouses
        .filter((warehouse) => warehouse.isActive && isWarehouseInScope(warehouse, 'PRZEMIALY'))
        .sort((a, b) => a.orderNo - b.orderNo)
        .map((warehouse) => ({
          id: warehouse.id,
          warehouseId: warehouse.id,
          warehouseName: warehouse.name,
          name: warehouse.name,
          orderNo: warehouse.orderNo,
          type: 'pole' as const
        })) satisfies LocationOption[];
    }
    case 'getLocationsAdmin': {
      const scope = normalizeWarehouseAdminScope(payload?.scope);
      if (scope === 'PRZEMIALY') {
        const warehouses = await fetchWarehouses();
        return warehouses
          .filter((warehouse) => warehouse.isActive && isWarehouseInScope(warehouse, 'PRZEMIALY'))
          .sort((a, b) => a.orderNo - b.orderNo)
          .map((warehouse) => ({
            id: warehouse.id,
            warehouseId: warehouse.id,
            name: warehouse.name,
            orderNo: warehouse.orderNo,
            type: 'pole' as const,
            isActive: warehouse.isActive
          })) satisfies Location[];
      }
      const [warehouses, locations] = await Promise.all([fetchWarehouses(), fetchLocations()]);
      const scopedWarehouses = warehouses.filter((warehouse) => isWarehouseInScope(warehouse, scope));
      const warehouseOrderMap = new Map(scopedWarehouses.map((warehouse) => [warehouse.id, warehouse.orderNo]));
      return [...locations]
        .filter(
          (location) =>
            isLocationInScope(location, scope) && warehouseOrderMap.has(location.warehouseId)
        )
        .sort((a, b) => {
        const warehouseOrder =
          (warehouseOrderMap.get(a.warehouseId) ?? 0) -
          (warehouseOrderMap.get(b.warehouseId) ?? 0);
        if (warehouseOrder !== 0) return warehouseOrder;
        return a.orderNo - b.orderNo;
      });
    }
    case 'getWarehouseTransferDocuments': {
      return fetchWarehouseTransferDocumentSummaries();
    }
    case 'getWarehouseTransferDocument': {
      const documentId = String(payload?.documentId ?? '').trim();
      if (!documentId) throw new Error('NOT_FOUND');
      return fetchWarehouseTransferDocumentDetails(documentId);
    }
    case 'getErpTargetLocations': {
      try {
        return await fetchErpTargetLocations();
      } catch (error) {
        const code = errorCodeFromError(error);
        if (code === 'MIGRATION_REQUIRED_ERP_TARGET_LOCATIONS') {
          // Backward compatibility: allow UI fallback while migration is pending.
          return [] as ErpTargetLocation[];
        }
        throw error;
      }
    }
    case 'addErpTargetLocation': {
      const normalizedName = String(payload?.name ?? '')
        .trim()
        .replace(/\s+/g, ' ')
        .toUpperCase();
      if (!normalizedName) throw new Error('INVALID_NAME');

      const nowIso = new Date().toISOString();
      const { data: existingRows, error: existingError } = await supabaseAdmin
        .from('erp_target_locations')
        .select('*')
        .order('order_no', { ascending: true })
        .order('name', { ascending: true });
      if (existingError) {
        if (isMissingErpTargetLocationsTableError(existingError)) {
          throw new Error('MIGRATION_REQUIRED_ERP_TARGET_LOCATIONS');
        }
        throw existingError;
      }

      const existing = (existingRows ?? []).map(mapErpTargetLocation);
      const duplicateActive = existing.find(
        (item) => item.isActive && item.name.toLowerCase() === normalizedName.toLowerCase()
      );
      if (duplicateActive) throw new Error('DUPLICATE');

      const duplicateInactive = existing.find(
        (item) => !item.isActive && item.name.toLowerCase() === normalizedName.toLowerCase()
      );

      const requestedOrderNo =
        typeof payload?.orderNo === 'number' && !Number.isNaN(payload.orderNo)
          ? Math.max(0, Math.round(payload.orderNo))
          : null;
      const nextOrderNo =
        requestedOrderNo ??
        Math.max(0, ...existing.filter((item) => item.isActive).map((item) => item.orderNo)) + 1;

      if (duplicateInactive) {
        const { data, error } = await supabaseAdmin
          .from('erp_target_locations')
          .update({
            name: normalizedName,
            order_no: nextOrderNo,
            is_active: true,
            updated_at: nowIso
          })
          .eq('id', duplicateInactive.id)
          .select('*')
          .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error('NOT_FOUND');
        const mapped = mapErpTargetLocation(data);
        if (payload && typeof payload === 'object') {
          payload.location = mapped.name;
        }
        return mapped;
      }

      const { data, error } = await supabaseAdmin
        .from('erp_target_locations')
        .insert({
          id: randomUUID(),
          name: normalizedName,
          order_no: nextOrderNo,
          is_active: true,
          created_at: nowIso,
          updated_at: nowIso
        })
        .select('*')
        .maybeSingle();
      if (error) {
        if (isMissingErpTargetLocationsTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_ERP_TARGET_LOCATIONS');
        }
        throw error;
      }
      if (!data) throw new Error('NOT_FOUND');
      const mapped = mapErpTargetLocation(data);
      if (payload && typeof payload === 'object') {
        payload.location = mapped.name;
      }
      return mapped;
    }
    case 'updateErpTargetLocation': {
      const id = String(payload?.id ?? '').trim();
      if (!id) throw new Error('NOT_FOUND');

      const { data: existingRow, error: existingError } = await supabaseAdmin
        .from('erp_target_locations')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (existingError) {
        if (isMissingErpTargetLocationsTableError(existingError)) {
          throw new Error('MIGRATION_REQUIRED_ERP_TARGET_LOCATIONS');
        }
        throw existingError;
      }
      if (!existingRow) throw new Error('NOT_FOUND');
      const existing = mapErpTargetLocation(existingRow);

      const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (typeof payload?.name === 'string') {
        const normalizedName = payload.name.trim().replace(/\s+/g, ' ').toUpperCase();
        if (!normalizedName) throw new Error('INVALID_NAME');

        const { data: duplicatesRaw, error: duplicatesError } = await supabaseAdmin
          .from('erp_target_locations')
          .select('id, name, is_active')
          .neq('id', id);
        if (duplicatesError) throw duplicatesError;
        const duplicate = (duplicatesRaw ?? []).find((row) => {
          const rowName = String((row as { name?: unknown }).name ?? '')
            .trim()
            .toLowerCase();
          const isActive = Boolean((row as { is_active?: unknown }).is_active);
          return isActive && rowName === normalizedName.toLowerCase();
        });
        if (duplicate) throw new Error('DUPLICATE');

        updates.name = normalizedName;
      }
      if (typeof payload?.orderNo === 'number' && !Number.isNaN(payload.orderNo)) {
        updates.order_no = Math.max(0, Math.round(payload.orderNo));
      }

      if (Object.keys(updates).length === 1 && existing.isActive) {
        if (payload && typeof payload === 'object') {
          payload.location = existing.name;
        }
        return existing;
      }

      const { data, error } = await supabaseAdmin
        .from('erp_target_locations')
        .update(updates)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      const mapped = mapErpTargetLocation(data);
      if (payload && typeof payload === 'object') {
        payload.location = mapped.name;
      }
      return mapped;
    }
    case 'removeErpTargetLocation': {
      const id = String(payload?.id ?? '').trim();
      if (!id) throw new Error('NOT_FOUND');

      const { data, error } = await supabaseAdmin
        .from('erp_target_locations')
        .update({
          is_active: false,
          updated_at: new Date().toISOString()
        })
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) {
        if (isMissingErpTargetLocationsTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_ERP_TARGET_LOCATIONS');
        }
        throw error;
      }
      if (!data) throw new Error('NOT_FOUND');
      const mapped = mapErpTargetLocation(data);
      if (payload && typeof payload === 'object') {
        payload.location = mapped.name;
      }
      return mapped;
    }
    case 'createWarehouseTransferDocument': {
      const documentNumber = String(payload?.documentNumber ?? '').trim();
      if (!documentNumber) throw new Error('DOCUMENT_NUMBER_REQUIRED');
      const documentNote = String(payload?.note ?? '').trim();
      if (!documentNote) throw new Error('NOTE_REQUIRED');
      const rawItems: Array<{
        lineNo?: number;
        priority?: WarehouseTransferItemPriority;
        indexCode?: string;
        indexCode2?: string;
        name?: string;
        batch?: string;
        location?: string;
        unit?: string;
        plannedQty?: number;
        note?: string;
      }> = Array.isArray(payload?.items) ? payload.items : [];
      if (rawItems.length === 0) throw new Error('ITEMS_REQUIRED');

      const normalizedItems = rawItems.map((item, index) => {
        const lineNoCandidate = toNumber(item?.lineNo ?? index + 1);
        const lineNo =
          Number.isFinite(lineNoCandidate) && lineNoCandidate > 0
            ? Math.round(lineNoCandidate)
            : index + 1;
        const indexCode = String(item?.indexCode ?? '').trim();
        const name = String(item?.name ?? '').trim();
        const plannedQty = toNumber(item?.plannedQty);
        if (!indexCode || !name) throw new Error('INVALID_ITEM');
        if (!Number.isFinite(plannedQty) || plannedQty <= 0) throw new Error('INVALID_QTY');
        return {
          id: randomUUID(),
          document_id: '',
          line_no: lineNo,
          priority: normalizeWarehouseTransferItemPriority(item?.priority),
          index_code: indexCode,
          index_code2: item?.indexCode2 ? String(item.indexCode2).trim() || null : null,
          name,
          batch: item?.batch ? String(item.batch).trim() || null : null,
          location: item?.location ? String(item.location).trim() || null : null,
          unit: item?.unit ? String(item.unit).trim() || 'kg' : 'kg',
          planned_qty: plannedQty,
          note: item?.note ? String(item.note).trim() || null : null,
          created_at: new Date().toISOString()
        };
      });

      const nowIso = new Date().toISOString();
      const documentId = randomUUID();
      const documentPayload = {
        id: documentId,
        created_at: nowIso,
        created_by_id: currentUser.id ?? null,
        created_by_name: getActorName(currentUser),
        document_number: documentNumber,
        source_warehouse: payload?.sourceWarehouse
          ? String(payload.sourceWarehouse).trim() || null
          : null,
        target_warehouse: payload?.targetWarehouse
          ? String(payload.targetWarehouse).trim() || null
          : null,
        note: documentNote,
        status: 'OPEN',
        closed_at: null,
        closed_by_name: null
      };

      const { error: insertDocumentError } = await supabaseAdmin
        .from('warehouse_transfer_documents')
        .insert(documentPayload);
      if (insertDocumentError) throw insertDocumentError;

      const itemsPayload = normalizedItems.map((item) => ({
        ...item,
        document_id: documentId
      }));
      const { error: insertItemsError } = await supabaseAdmin
        .from('warehouse_transfer_document_items')
        .insert(itemsPayload);
      if (insertItemsError) {
        await supabaseAdmin.from('warehouse_transfer_documents').delete().eq('id', documentId);
        const insertErrorCode = String(insertItemsError.code ?? '');
        const insertErrorMessage = String(insertItemsError.message ?? '').toLowerCase();
        if (
          insertErrorCode === '42703' ||
          insertErrorCode === 'PGRST204' ||
          (insertErrorMessage.includes('priority') && insertErrorMessage.includes('column'))
        ) {
          throw new Error('MIGRATION_REQUIRED_PRIORITY');
        }
        throw insertItemsError;
      }

      const createdDocument = await fetchWarehouseTransferDocumentDetails(documentId);
      await sendWarehouseTransferDocumentCreatedPush({
        documentId: createdDocument.document.id,
        documentNumber: createdDocument.document.documentNumber,
        sourceWarehouse: createdDocument.document.sourceWarehouse,
        targetWarehouse: createdDocument.document.targetWarehouse,
        note: createdDocument.document.note,
        actorUserId: currentUser.id ?? null
      });
      return createdDocument;
    }
    case 'markWarehouseTransferDocumentIssued': {
      const documentId = String(payload?.documentId ?? '').trim();
      if (!documentId) throw new Error('NOT_FOUND');

      const { data: existing, error: existingError } = await supabaseAdmin
        .from('warehouse_transfer_documents')
        .select('*')
        .eq('id', documentId)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status === 'ISSUED') {
        return mapWarehouseTransferDocument(existing);
      }
      if (existing.status === 'CLOSED') {
        throw new Error('DOCUMENT_CLOSED');
      }
      if (payload && typeof payload === 'object') {
        payload.documentNumber = String(existing.document_number ?? '').trim() || undefined;
      }

      const { data: itemRows, error: itemsError } = await supabaseAdmin
        .from('warehouse_transfer_document_items')
        .select('id')
        .eq('document_id', documentId);
      if (itemsError) throw itemsError;
      const items = (itemRows ?? []) as Array<{ id: string }>;
      if (items.length === 0) throw new Error('ITEMS_REQUIRED');

      const issues = await fetchWarehouseTransferIssuesByItemIds(items.map((item) => item.id));
      const issuedByItem = new Map<string, number>();
      issues.forEach((issue) => {
        issuedByItem.set(issue.itemId, (issuedByItem.get(issue.itemId) ?? 0) + issue.qty);
      });

      const hasZeroIssuedItem = items.some((item) => {
        const issuedQty = issuedByItem.get(item.id) ?? 0;
        return issuedQty <= 0.000001;
      });
      if (hasZeroIssuedItem) {
        throw new Error('DOCUMENT_HAS_ZERO_ISSUE');
      }

      const { data, error } = await supabaseAdmin
        .from('warehouse_transfer_documents')
        .update({
          status: 'ISSUED',
          closed_at: null,
          closed_by_name: null
        })
        .eq('id', documentId)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      const issuedDocument = mapWarehouseTransferDocument(data);
      await sendWarehouseTransferDocumentIssuedPush({
        documentId: issuedDocument.id,
        documentNumber: issuedDocument.documentNumber,
        sourceWarehouse: issuedDocument.sourceWarehouse,
        targetWarehouse: issuedDocument.targetWarehouse,
        note: issuedDocument.note,
        actorUserId: currentUser.id ?? null
      });
      return issuedDocument;
    }
    case 'requestWarehouseTransferPackage': {
      const documentId = String(payload?.documentId ?? '').trim();
      if (!documentId) throw new Error('NOT_FOUND');

      const { data: existing, error: existingError } = await supabaseAdmin
        .from('warehouse_transfer_documents')
        .select('*')
        .eq('id', documentId)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing) throw new Error('NOT_FOUND');

      const existingDocument = mapWarehouseTransferDocument(existing);
      if (existingDocument.status === 'CLOSED') throw new Error('DOCUMENT_CLOSED');
      if (!isPaczkaWarehouseTransferDocument(existingDocument)) {
        throw new Error('NOT_PACZKA_DOCUMENT');
      }
      if (hasPaczkaRequestNoteTag(existingDocument.note)) {
        throw new Error('PACKAGE_ALREADY_REQUESTED');
      }
      if (payload && typeof payload === 'object') {
        payload.documentNumber = existingDocument.documentNumber || undefined;
      }

      const requestedAtIso = new Date().toISOString();
      const requestedByName =
        sanitizePaczkaRequestActorName(getActorName(currentUser)) || 'nieznany';
      const updatedNote = appendPaczkaRequestNoteTag(
        existingDocument.note,
        buildPaczkaRequestNoteTag(requestedAtIso, requestedByName)
      );

      const { data, error } = await supabaseAdmin
        .from('warehouse_transfer_documents')
        .update({ note: updatedNote })
        .eq('id', documentId)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');

      const updatedDocument = mapWarehouseTransferDocument(data);
      await sendWarehouseTransferPackageRequestedPush({
        documentId: updatedDocument.id,
        documentNumber: updatedDocument.documentNumber,
        sourceWarehouse: updatedDocument.sourceWarehouse,
        targetWarehouse: updatedDocument.targetWarehouse,
        note: updatedDocument.note,
        actorUserId: currentUser.id ?? null
      });
      return updatedDocument;
    }
    case 'addWarehouseTransferItemIssue': {
      const documentId = String(payload?.documentId ?? '').trim();
      const itemId = String(payload?.itemId ?? '').trim();
      const qty = toNumber(payload?.qty);
      if (!documentId || !itemId) throw new Error('NOT_FOUND');
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('INVALID_QTY');

      const { data: documentRow, error: documentError } = await supabaseAdmin
        .from('warehouse_transfer_documents')
        .select('id, status, document_number')
        .eq('id', documentId)
        .maybeSingle();
      if (documentError) throw documentError;
      if (!documentRow) throw new Error('NOT_FOUND');
      if (documentRow.status === 'CLOSED') throw new Error('DOCUMENT_CLOSED');
      if (payload && typeof payload === 'object') {
        payload.documentNumber = String(documentRow.document_number ?? '').trim() || undefined;
      }

      const { data: itemRow, error: itemError } = await supabaseAdmin
        .from('warehouse_transfer_document_items')
        .select('id, document_id, index_code')
        .eq('id', itemId)
        .maybeSingle();
      if (itemError) throw itemError;
      if (!itemRow || itemRow.document_id !== documentId) throw new Error('NOT_FOUND');
      if (payload && typeof payload === 'object') {
        payload.indexCode = String(itemRow.index_code ?? '').trim() || undefined;
      }

      const { data, error } = await supabaseAdmin
        .from('warehouse_transfer_item_issues')
        .insert({
          id: randomUUID(),
          item_id: itemId,
          created_at: new Date().toISOString(),
          issuer_id: currentUser.id ?? null,
          issuer_name: getActorName(currentUser),
          qty,
          note: payload?.note ? String(payload.note).trim() || null : null
        })
        .select('*')
        .maybeSingle();
      if (error) {
        if (error.code === '42P01') throw new Error('MIGRATION_REQUIRED');
        throw error;
      }
      if (!data) throw new Error('NOT_FOUND');
      return mapWarehouseTransferItemIssue(data);
    }
    case 'updateWarehouseTransferItemIssue': {
      const documentId = String(payload?.documentId ?? '').trim();
      const itemId = String(payload?.itemId ?? '').trim();
      const issueId = String(payload?.issueId ?? '').trim();
      const qty = toNumber(payload?.qty);
      if (!documentId || !itemId || !issueId) throw new Error('NOT_FOUND');
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('INVALID_QTY');

      const { data: documentRow, error: documentError } = await supabaseAdmin
        .from('warehouse_transfer_documents')
        .select('id, status, document_number')
        .eq('id', documentId)
        .maybeSingle();
      if (documentError) throw documentError;
      if (!documentRow) throw new Error('NOT_FOUND');
      if (documentRow.status === 'CLOSED') throw new Error('DOCUMENT_CLOSED');
      if (payload && typeof payload === 'object') {
        payload.documentNumber = String(documentRow.document_number ?? '').trim() || undefined;
      }

      const { data: itemRow, error: itemError } = await supabaseAdmin
        .from('warehouse_transfer_document_items')
        .select('id, document_id, index_code')
        .eq('id', itemId)
        .maybeSingle();
      if (itemError) throw itemError;
      if (!itemRow || itemRow.document_id !== documentId) throw new Error('NOT_FOUND');
      if (payload && typeof payload === 'object') {
        payload.indexCode = String(itemRow.index_code ?? '').trim() || undefined;
      }

      const { data: issueRow, error: issueError } = await supabaseAdmin
        .from('warehouse_transfer_item_issues')
        .select('*')
        .eq('id', issueId)
        .maybeSingle();
      if (issueError) {
        if (issueError.code === '42P01') throw new Error('MIGRATION_REQUIRED');
        throw issueError;
      }
      if (!issueRow || issueRow.item_id !== itemId) throw new Error('NOT_FOUND');
      if (payload && typeof payload === 'object') {
        payload.prevQty = toNumber(issueRow.qty);
      }

      const { data: issueRows, error: issueRowsError } = await supabaseAdmin
        .from('warehouse_transfer_item_issues')
        .select('id, qty')
        .eq('item_id', itemId);
      if (issueRowsError) {
        if (issueRowsError.code === '42P01') throw new Error('MIGRATION_REQUIRED');
        throw issueRowsError;
      }

      const { data: receiptRows, error: receiptRowsError } = await supabaseAdmin
        .from('warehouse_transfer_item_receipts')
        .select('qty')
        .eq('item_id', itemId);
      if (receiptRowsError) throw receiptRowsError;

      const issuedExcludingEdited = (issueRows ?? []).reduce((sum, row) => {
        if (String(row?.id ?? '') === issueId) return sum;
        return sum + toNumber(row?.qty);
      }, 0);
      const receivedQty = (receiptRows ?? []).reduce(
        (sum, row) => sum + toNumber(row?.qty),
        0
      );
      const nextIssuedQty = issuedExcludingEdited + qty;
      if (nextIssuedQty + 0.000001 < receivedQty) {
        throw new Error('ISSUE_BELOW_RECEIVED');
      }

      const { data, error } = await supabaseAdmin
        .from('warehouse_transfer_item_issues')
        .update({
          qty,
          note: payload?.note !== undefined ? String(payload.note).trim() || null : issueRow.note
        })
        .eq('id', issueId)
        .select('*')
        .maybeSingle();
      if (error) {
        if (error.code === '42P01') throw new Error('MIGRATION_REQUIRED');
        throw error;
      }
      if (!data) throw new Error('NOT_FOUND');
      return mapWarehouseTransferItemIssue(data);
    }
    case 'removeWarehouseTransferItemIssue': {
      const documentId = String(payload?.documentId ?? '').trim();
      const itemId = String(payload?.itemId ?? '').trim();
      const issueId = String(payload?.issueId ?? '').trim();
      if (!documentId || !itemId || !issueId) throw new Error('NOT_FOUND');

      const { data: documentRow, error: documentError } = await supabaseAdmin
        .from('warehouse_transfer_documents')
        .select('id, status, document_number')
        .eq('id', documentId)
        .maybeSingle();
      if (documentError) throw documentError;
      if (!documentRow) throw new Error('NOT_FOUND');
      if (documentRow.status === 'CLOSED') throw new Error('DOCUMENT_CLOSED');
      if (payload && typeof payload === 'object') {
        payload.documentNumber = String(documentRow.document_number ?? '').trim() || undefined;
      }

      const { data: itemRow, error: itemError } = await supabaseAdmin
        .from('warehouse_transfer_document_items')
        .select('id, document_id, index_code')
        .eq('id', itemId)
        .maybeSingle();
      if (itemError) throw itemError;
      if (!itemRow || itemRow.document_id !== documentId) throw new Error('NOT_FOUND');
      if (payload && typeof payload === 'object') {
        payload.indexCode = String(itemRow.index_code ?? '').trim() || undefined;
      }

      const { data: issueRow, error: issueError } = await supabaseAdmin
        .from('warehouse_transfer_item_issues')
        .select('*')
        .eq('id', issueId)
        .maybeSingle();
      if (issueError) {
        if (issueError.code === '42P01') throw new Error('MIGRATION_REQUIRED');
        throw issueError;
      }
      if (!issueRow || issueRow.item_id !== itemId) throw new Error('NOT_FOUND');

      const { data: issueRows, error: issueRowsError } = await supabaseAdmin
        .from('warehouse_transfer_item_issues')
        .select('id, qty')
        .eq('item_id', itemId);
      if (issueRowsError) {
        if (issueRowsError.code === '42P01') throw new Error('MIGRATION_REQUIRED');
        throw issueRowsError;
      }

      const { data: receiptRows, error: receiptRowsError } = await supabaseAdmin
        .from('warehouse_transfer_item_receipts')
        .select('qty')
        .eq('item_id', itemId);
      if (receiptRowsError) throw receiptRowsError;

      const issuedExcludingRemoved = (issueRows ?? []).reduce((sum, row) => {
        if (String(row?.id ?? '') === issueId) return sum;
        return sum + toNumber(row?.qty);
      }, 0);
      const receivedQty = (receiptRows ?? []).reduce(
        (sum, row) => sum + toNumber(row?.qty),
        0
      );
      if (issuedExcludingRemoved + 0.000001 < receivedQty) {
        throw new Error('ISSUE_BELOW_RECEIVED');
      }

      const { data, error } = await supabaseAdmin
        .from('warehouse_transfer_item_issues')
        .delete()
        .eq('id', issueId)
        .select('*')
        .maybeSingle();
      if (error) {
        if (error.code === '42P01') throw new Error('MIGRATION_REQUIRED');
        throw error;
      }
      if (!data) throw new Error('NOT_FOUND');
      return mapWarehouseTransferItemIssue(data);
    }
    case 'addWarehouseTransferItemReceipt': {
      const documentId = String(payload?.documentId ?? '').trim();
      const itemId = String(payload?.itemId ?? '').trim();
      const qty = toNumber(payload?.qty);
      if (!documentId || !itemId) throw new Error('NOT_FOUND');
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('INVALID_QTY');

      const { data: documentRow, error: documentError } = await supabaseAdmin
        .from('warehouse_transfer_documents')
        .select('id, status, document_number')
        .eq('id', documentId)
        .maybeSingle();
      if (documentError) throw documentError;
      if (!documentRow) throw new Error('NOT_FOUND');
      if (documentRow.status === 'CLOSED') throw new Error('DOCUMENT_CLOSED');
      if (payload && typeof payload === 'object') {
        payload.documentNumber = String(documentRow.document_number ?? '').trim() || undefined;
      }

      const { data: itemRow, error: itemError } = await supabaseAdmin
        .from('warehouse_transfer_document_items')
        .select('id, document_id, index_code')
        .eq('id', itemId)
        .maybeSingle();
      if (itemError) throw itemError;
      if (!itemRow || itemRow.document_id !== documentId) throw new Error('NOT_FOUND');
      if (payload && typeof payload === 'object') {
        payload.indexCode = String(itemRow.index_code ?? '').trim() || undefined;
      }

      const { data: issueRows, error: issueRowsError } = await supabaseAdmin
        .from('warehouse_transfer_item_issues')
        .select('qty')
        .eq('item_id', itemId);
      if (issueRowsError) {
        if (issueRowsError.code === '42P01') throw new Error('MIGRATION_REQUIRED');
        throw issueRowsError;
      }

      const { data: receiptRows, error: receiptRowsError } = await supabaseAdmin
        .from('warehouse_transfer_item_receipts')
        .select('qty')
        .eq('item_id', itemId);
      if (receiptRowsError) throw receiptRowsError;

      const issuedQty = (issueRows ?? []).reduce((sum, row) => sum + toNumber(row?.qty), 0);
      if (issuedQty <= 0.000001) throw new Error('ITEM_NOT_ISSUED');

      const receivedQty = (receiptRows ?? []).reduce((sum, row) => sum + toNumber(row?.qty), 0);
      if (receivedQty + qty > issuedQty + 0.000001) {
        throw new Error('RECEIPT_ABOVE_ISSUED');
      }

      const { data, error } = await supabaseAdmin
        .from('warehouse_transfer_item_receipts')
        .insert({
          id: randomUUID(),
          item_id: itemId,
          created_at: new Date().toISOString(),
          receiver_id: currentUser.id ?? null,
          receiver_name: getActorName(currentUser),
          qty,
          note: payload?.note ? String(payload.note).trim() || null : null
        })
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapWarehouseTransferItemReceipt(data);
    }
    case 'updateWarehouseTransferItemReceipt': {
      const documentId = String(payload?.documentId ?? '').trim();
      const itemId = String(payload?.itemId ?? '').trim();
      const receiptId = String(payload?.receiptId ?? '').trim();
      const qty = toNumber(payload?.qty);
      if (!documentId || !itemId || !receiptId) throw new Error('NOT_FOUND');
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('INVALID_QTY');

      const { data: documentRow, error: documentError } = await supabaseAdmin
        .from('warehouse_transfer_documents')
        .select('id, status, document_number')
        .eq('id', documentId)
        .maybeSingle();
      if (documentError) throw documentError;
      if (!documentRow) throw new Error('NOT_FOUND');
      if (documentRow.status === 'CLOSED') throw new Error('DOCUMENT_CLOSED');
      if (payload && typeof payload === 'object') {
        payload.documentNumber = String(documentRow.document_number ?? '').trim() || undefined;
      }

      const { data: itemRow, error: itemError } = await supabaseAdmin
        .from('warehouse_transfer_document_items')
        .select('id, document_id, index_code')
        .eq('id', itemId)
        .maybeSingle();
      if (itemError) throw itemError;
      if (!itemRow || itemRow.document_id !== documentId) throw new Error('NOT_FOUND');
      if (payload && typeof payload === 'object') {
        payload.indexCode = String(itemRow.index_code ?? '').trim() || undefined;
      }

      const { data: receiptRow, error: receiptError } = await supabaseAdmin
        .from('warehouse_transfer_item_receipts')
        .select('*')
        .eq('id', receiptId)
        .maybeSingle();
      if (receiptError) throw receiptError;
      if (!receiptRow || receiptRow.item_id !== itemId) throw new Error('NOT_FOUND');
      if (payload && typeof payload === 'object') {
        payload.prevQty = toNumber(receiptRow.qty);
      }

      const actorName = getActorName(currentUser);
      const isAdmin = isWarehouseAdmin(currentUser, 'PRZESUNIECIA_ERP');
      const isOwnerById =
        Boolean(currentUser.id) &&
        Boolean(receiptRow.receiver_id) &&
        String(receiptRow.receiver_id) === String(currentUser.id);
      const isOwnerByName =
        !receiptRow.receiver_id &&
        Boolean(receiptRow.receiver_name) &&
        String(receiptRow.receiver_name) === actorName;
      if (!isAdmin && !isOwnerById && !isOwnerByName) {
        throw new Error('FORBIDDEN');
      }

      const { data: issueRows, error: issueRowsError } = await supabaseAdmin
        .from('warehouse_transfer_item_issues')
        .select('qty')
        .eq('item_id', itemId);
      if (issueRowsError) {
        if (issueRowsError.code === '42P01') throw new Error('MIGRATION_REQUIRED');
        throw issueRowsError;
      }

      const { data: receiptRows, error: receiptRowsError } = await supabaseAdmin
        .from('warehouse_transfer_item_receipts')
        .select('id, qty')
        .eq('item_id', itemId);
      if (receiptRowsError) throw receiptRowsError;

      const issuedQty = (issueRows ?? []).reduce((sum, row) => sum + toNumber(row?.qty), 0);
      if (issuedQty <= 0.000001) throw new Error('ITEM_NOT_ISSUED');

      const receivedExcludingEdited = (receiptRows ?? []).reduce((sum, row) => {
        if (String(row?.id ?? '') === receiptId) return sum;
        return sum + toNumber(row?.qty);
      }, 0);
      if (receivedExcludingEdited + qty > issuedQty + 0.000001) {
        throw new Error('RECEIPT_ABOVE_ISSUED');
      }

      const { data, error } = await supabaseAdmin
        .from('warehouse_transfer_item_receipts')
        .update({
          qty,
          note:
            payload?.note !== undefined
              ? String(payload.note).trim() || null
              : receiptRow.note
        })
        .eq('id', receiptId)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapWarehouseTransferItemReceipt(data);
    }
    case 'removeWarehouseTransferItemReceipt': {
      const documentId = String(payload?.documentId ?? '').trim();
      const itemId = String(payload?.itemId ?? '').trim();
      const receiptId = String(payload?.receiptId ?? '').trim();
      if (!documentId || !itemId || !receiptId) throw new Error('NOT_FOUND');

      const { data: documentRow, error: documentError } = await supabaseAdmin
        .from('warehouse_transfer_documents')
        .select('id, status, document_number')
        .eq('id', documentId)
        .maybeSingle();
      if (documentError) throw documentError;
      if (!documentRow) throw new Error('NOT_FOUND');
      if (documentRow.status === 'CLOSED') throw new Error('DOCUMENT_CLOSED');
      if (payload && typeof payload === 'object') {
        payload.documentNumber = String(documentRow.document_number ?? '').trim() || undefined;
      }

      const { data: itemRow, error: itemError } = await supabaseAdmin
        .from('warehouse_transfer_document_items')
        .select('id, document_id, index_code')
        .eq('id', itemId)
        .maybeSingle();
      if (itemError) throw itemError;
      if (!itemRow || itemRow.document_id !== documentId) throw new Error('NOT_FOUND');
      if (payload && typeof payload === 'object') {
        payload.indexCode = String(itemRow.index_code ?? '').trim() || undefined;
      }

      const { data: receiptRow, error: receiptError } = await supabaseAdmin
        .from('warehouse_transfer_item_receipts')
        .select('*')
        .eq('id', receiptId)
        .maybeSingle();
      if (receiptError) throw receiptError;
      if (!receiptRow || receiptRow.item_id !== itemId) throw new Error('NOT_FOUND');

      const actorName = getActorName(currentUser);
      const isAdmin = isWarehouseAdmin(currentUser, 'PRZESUNIECIA_ERP');
      const isOwnerById =
        Boolean(currentUser.id) &&
        Boolean(receiptRow.receiver_id) &&
        String(receiptRow.receiver_id) === String(currentUser.id);
      const isOwnerByName =
        !receiptRow.receiver_id &&
        Boolean(receiptRow.receiver_name) &&
        String(receiptRow.receiver_name) === actorName;
      if (!isAdmin && !isOwnerById && !isOwnerByName) {
        throw new Error('FORBIDDEN');
      }

      const { data, error } = await supabaseAdmin
        .from('warehouse_transfer_item_receipts')
        .delete()
        .eq('id', receiptId)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapWarehouseTransferItemReceipt(data);
    }
    case 'closeWarehouseTransferDocument': {
      const documentId = String(payload?.documentId ?? '').trim();
      if (!documentId) throw new Error('NOT_FOUND');
      const { data: existing, error: existingError } = await supabaseAdmin
        .from('warehouse_transfer_documents')
        .select('*')
        .eq('id', documentId)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing) throw new Error('NOT_FOUND');
      if (existing.status === 'CLOSED') {
        return mapWarehouseTransferDocument(existing);
      }
      if (existing.status !== 'ISSUED') {
        throw new Error('DOCUMENT_NOT_ISSUED');
      }
      if (payload && typeof payload === 'object') {
        payload.documentNumber = String(existing.document_number ?? '').trim() || undefined;
      }

      const updates: Record<string, unknown> = {
        status: 'CLOSED',
        closed_at: new Date().toISOString(),
        closed_by_name: getActorName(currentUser)
      };
      if (payload?.note !== undefined) {
        updates.note = payload.note ? String(payload.note).trim() || null : null;
      }

      const { data, error } = await supabaseAdmin
        .from('warehouse_transfer_documents')
        .update(updates)
        .eq('id', documentId)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapWarehouseTransferDocument(data);
    }
    case 'removeWarehouseTransferDocument': {
      const documentId = String(payload?.documentId ?? '').trim();
      if (!documentId) throw new Error('NOT_FOUND');

      const { data: existing, error: existingError } = await supabaseAdmin
        .from('warehouse_transfer_documents')
        .select('id, document_number')
        .eq('id', documentId)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing) throw new Error('NOT_FOUND');
      if (payload && typeof payload === 'object') {
        payload.documentNumber = String(existing.document_number ?? '').trim() || undefined;
      }

      const { data: itemRows, error: itemsError } = await supabaseAdmin
        .from('warehouse_transfer_document_items')
        .select('id')
        .eq('document_id', documentId);
      if (itemsError) throw itemsError;

      const itemIds = (itemRows ?? []).map((row) => String(row.id));
      const chunkSize = 500;
      for (let i = 0; i < itemIds.length; i += chunkSize) {
        const chunk = itemIds.slice(i, i + chunkSize);
        const { error: issuesError } = await supabaseAdmin
          .from('warehouse_transfer_item_issues')
          .delete()
          .in('item_id', chunk);
        if (issuesError && issuesError.code !== '42P01') throw issuesError;
        const { error: receiptsError } = await supabaseAdmin
          .from('warehouse_transfer_item_receipts')
          .delete()
          .in('item_id', chunk);
        if (receiptsError) throw receiptsError;
      }

      const { error: deleteItemsError } = await supabaseAdmin
        .from('warehouse_transfer_document_items')
        .delete()
        .eq('document_id', documentId);
      if (deleteItemsError) throw deleteItemsError;

      const { error: deleteDocumentError } = await supabaseAdmin
        .from('warehouse_transfer_documents')
        .delete()
        .eq('id', documentId);
      if (deleteDocumentError) throw deleteDocumentError;

      return;
    }
    case 'getTransfers': {
      const dateKey = payload?.dateKey ? String(payload.dateKey) : null;
      let query = supabaseAdmin.from('transfers').select('*');
      if (dateKey) {
        const start = `${dateKey}T00:00:00.000Z`;
        const end = `${addDays(dateKey, 1)}T00:00:00.000Z`;
        query = query.gte('at', start).lt('at', end);
      }
      const { data, error } = await query.order('at', { ascending: false });
      if (error) throw error;
      const locations = await fetchLocations();
      return (data ?? []).map((row) => mapTransferForWarehouses(row, locations));
    }
    case 'cancelTransfer': {
      const id = String(payload?.id ?? '').trim();
      if (!id) throw new Error('TRANSFER_NOT_FOUND');
      const { data, error } = await supabaseAdmin.rpc('cancel_regrind_transfer', {
        p_transfer_id: id,
        p_cancelled_by: getActorName(currentUser)
      });
      if (error?.code === 'PGRST202') throw new Error('MIGRATION_REQUIRED_TRANSFER_CANCELLATION');
      if (error?.code === 'P0001') throw new Error(error.message);
      if (error) throw error;
      const locations = await fetchLocations();
      return mapTransferForWarehouses(data, locations);
    }
    case 'addTransfer': {
      const kind = String(payload?.kind ?? '') as TransferKind;
      const materialId = String(payload?.materialId ?? '');
      const qty = toNumber(payload?.qty);
      const fromLocationId = payload?.fromLocationId
        ? await resolveInventoryLocationId(String(payload.fromLocationId))
        : undefined;
      const toLocationId = payload?.toLocationId
        ? await resolveInventoryLocationId(String(payload.toLocationId))
        : undefined;
      if (!materialId) throw new Error('MATERIAL_MISSING');
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('INVALID_QTY');
      if (!['INTERNAL', 'EXTERNAL_IN', 'EXTERNAL_OUT'].includes(kind)) throw new Error('INVALID_TRANSFER_KIND');
      const materials = await fetchMaterials();
      const material = materials.find((mat) => mat.id === materialId);
      if (!material) throw new Error('MATERIAL_MISSING');
      if (kind === 'INTERNAL') {
        if (!fromLocationId || !toLocationId) throw new Error('MISSING_LOCATIONS');
        if (fromLocationId === toLocationId) throw new Error('SAME_LOCATION');
      }
      if (kind === 'EXTERNAL_IN' && !toLocationId) throw new Error('MISSING_LOCATION');
      if (kind === 'EXTERNAL_OUT' && !fromLocationId) throw new Error('MISSING_LOCATION');
      const { data: atomicTransfer, error: atomicError } = await supabaseAdmin.rpc('create_regrind_transfer', {
        p_kind: kind,
        p_material_id: materialId,
        p_qty: qty,
        p_from_location_id: fromLocationId ?? null,
        p_to_location_id: toLocationId ?? null,
        p_partner: payload?.partner ? String(payload.partner).trim() : null,
        p_note: payload?.note ? String(payload.note).trim() : null
      });
      if (!atomicError) return mapTransferForWarehouses(atomicTransfer, await fetchLocations());
      if (atomicError.code === 'P0001') throw new Error(atomicError.message);
      if (atomicError.code !== 'PGRST202') throw atomicError;
      // Keep the existing creation path available before the migration is installed.
      if ((kind === 'INTERNAL' || kind === 'EXTERNAL_OUT') && fromLocationId) {
        const todayKey = getTodayKey();
        const yesterdayKey = addDays(todayKey, -1);
        const [todayResult, latestPreviousEntries] = await Promise.all([
          supabaseAdmin
          .from('daily_entries')
          .select('qty')
          .eq('date_key', todayKey)
          .eq('location_id', fromLocationId)
          .eq('material_id', materialId)
            .maybeSingle(),
          fetchLatestEntriesByLocation([fromLocationId], yesterdayKey)
        ]);
        const { data: todayEntry, error: todayError } = todayResult;
        if (todayError) throw todayError;
        const availableQty = todayEntry
          ? toNumber(todayEntry.qty)
          : latestPreviousEntries[fromLocationId]?.[materialId]?.qty ?? 0;
        if (qty > availableQty) throw new Error('INSUFFICIENT_STOCK');
      }
      const transfer = {
        id: randomUUID(),
        at: new Date().toISOString(),
        kind,
        material_id: materialId,
        qty,
        from_location_id: fromLocationId ?? null,
        to_location_id: toLocationId ?? null,
        partner: payload?.partner ? String(payload.partner).trim() || null : null,
        note: payload?.note ? String(payload.note).trim() || null : null
      };
      const { data, error } = await supabaseAdmin
        .from('transfers')
        .insert(transfer)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      const dateKey = getTodayKey();
      if (fromLocationId) {
        await upsertTransferEntry(dateKey, fromLocationId, materialId, -qty);
      }
      if (toLocationId) {
        await upsertTransferEntry(dateKey, toLocationId, materialId, qty);
      }
      const locations = await fetchLocations();
      return mapTransferForWarehouses(data, locations);
    }
    case 'getInventoryAdjustments': {
      const { data, error } = await supabaseAdmin
        .from('inventory_adjustments')
        .select('*')
        .order('at', { ascending: false });
      if (error) throw error;
      return (data ?? []).map(mapInventoryAdjustment);
    }
    case 'applyInventoryAdjustment': {
      const locationId = await resolveInventoryLocationId(String(payload?.locationId ?? payload?.warehouseId ?? ''));
      const materialId = String(payload?.materialId ?? '');
      const qty = toNumber(payload?.qty);
      if (!locationId) throw new Error('LOCATION_MISSING');
      if (!materialId) throw new Error('MATERIAL_MISSING');
      if (qty < 0) throw new Error('INVALID_QTY');
      const [locations, materials] = await Promise.all([fetchLocations(), fetchMaterials()]);
      const location = locations.find((loc) => loc.id === locationId && loc.isActive);
      if (!location) throw new Error('LOCATION_MISSING');
      const material = materials.find((mat) => mat.id === materialId);
      if (!material) throw new Error('MATERIAL_MISSING');
      const todayKey = getTodayKey();
      const yesterdayKey = addDays(todayKey, -1);
      const previousEntries = await fetchLatestEntriesByLocation([locationId], yesterdayKey);
      const prevQty = toNumber(previousEntries[locationId]?.[materialId]?.qty);
      const { error: upsertError } = await supabaseAdmin
        .from('daily_entries')
        .upsert(
          {
            date_key: yesterdayKey,
            location_id: locationId,
            material_id: materialId,
            qty,
            confirmed: true,
            comment: null,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'date_key,location_id,material_id' }
        );
      if (upsertError) throw upsertError;
      const { data: todayEntries, error: todayError } = await supabaseAdmin
        .from('daily_entries')
        .select('material_id')
        .eq('date_key', todayKey)
        .eq('location_id', locationId);
      if (todayError) throw todayError;
      if (todayEntries && todayEntries.length > 0) {
        const trimmedNote = payload?.note ? String(payload.note).trim() : '';
        const { error: todayUpsertError } = await supabaseAdmin
          .from('daily_entries')
          .upsert(
            {
              date_key: todayKey,
              location_id: locationId,
              material_id: materialId,
              qty,
              confirmed: true,
              comment: trimmedNote ? trimmedNote : null,
              updated_at: new Date().toISOString()
            },
            { onConflict: 'date_key,location_id,material_id' }
          );
        if (todayUpsertError) throw todayUpsertError;
        await supabaseAdmin
          .from('daily_location_status')
          .delete()
          .eq('date_key', todayKey)
          .eq('location_id', locationId);
      }
      const adjustment = {
        id: randomUUID(),
        at: new Date().toISOString(),
        location_id: locationId,
        material_id: materialId,
        prev_qty: prevQty,
        next_qty: qty,
        note: payload?.note ? String(payload.note).trim() || null : null
      };
      const { data, error } = await supabaseAdmin
        .from('inventory_adjustments')
        .insert(adjustment)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      return mapInventoryAdjustment(data);
    }
    case 'getMixedMaterials': {
      const { data, error } = await supabaseAdmin.from('mixed_materials').select('*');
      if (error) throw error;
      const list = (data ?? []).map(mapMixedMaterial);
      return list.sort((a, b) => {
        const nameCompare = a.name.localeCompare(b.name, 'pl', { sensitivity: 'base' });
        if (nameCompare !== 0) return nameCompare;
        return a.locationId.localeCompare(b.locationId);
      });
    }
    case 'addMixedMaterial': {
      const name = String(payload?.name ?? '').trim();
      const qty = toNumber(payload?.qty);
      const locationId = await resolveInventoryLocationId(String(payload?.locationId ?? payload?.warehouseId ?? ''));
      if (!name) throw new Error('NAME_REQUIRED');
      if (!locationId) throw new Error('LOCATION_REQUIRED');
      if (!qty || qty <= 0) throw new Error('INVALID_QTY');
      const locations = await fetchLocations();
      if (!locations.some((loc) => loc.id === locationId)) throw new Error('LOCATION_UNKNOWN');
      const { data, error } = await supabaseAdmin
        .from('mixed_materials')
        .select('*')
        .eq('location_id', locationId);
      if (error) throw error;
      const existing = (data ?? [])
        .map(mapMixedMaterial)
        .find((item) => normalizeMixedName(item.name) === normalizeMixedName(name));
      if (existing) {
        const nextQty = existing.qty + qty;
        const { data: updated, error: updateError } = await supabaseAdmin
          .from('mixed_materials')
          .update({ qty: nextQty })
          .eq('id', existing.id)
          .select('*')
          .maybeSingle();
        if (updateError) throw updateError;
        return mapMixedMaterial(updated);
      }
      const { data: inserted, error: insertError } = await supabaseAdmin
        .from('mixed_materials')
        .insert({
          id: randomUUID(),
          name,
          qty,
          location_id: locationId
        })
        .select('*')
        .maybeSingle();
      if (insertError) throw insertError;
      return mapMixedMaterial(inserted);
    }
    case 'removeMixedMaterial': {
      const name = String(payload?.name ?? '').trim();
      const qty = toNumber(payload?.qty);
      const locationId = await resolveInventoryLocationId(String(payload?.locationId ?? payload?.warehouseId ?? ''));
      if (!name) throw new Error('NAME_REQUIRED');
      if (!locationId) throw new Error('LOCATION_REQUIRED');
      if (!qty || qty <= 0) throw new Error('INVALID_QTY');
      const locations = await fetchLocations();
      if (!locations.some((loc) => loc.id === locationId)) throw new Error('LOCATION_UNKNOWN');
      const { data, error } = await supabaseAdmin
        .from('mixed_materials')
        .select('*')
        .eq('location_id', locationId);
      if (error) throw error;
      const existing = (data ?? [])
        .map(mapMixedMaterial)
        .find((item) => normalizeMixedName(item.name) === normalizeMixedName(name));
      if (!existing) throw new Error('NOT_FOUND');
      if (qty > existing.qty) throw new Error('INSUFFICIENT_QTY');
      const nextQty = Math.max(0, existing.qty - qty);
      if (nextQty === 0) {
        const { error: deleteError } = await supabaseAdmin
          .from('mixed_materials')
          .delete()
          .eq('id', existing.id);
        if (deleteError) throw deleteError;
        return existing;
      }
      const { data: updated, error: updateError } = await supabaseAdmin
        .from('mixed_materials')
        .update({ qty: nextQty })
        .eq('id', existing.id)
        .select('*')
        .maybeSingle();
      if (updateError) throw updateError;
      return mapMixedMaterial(updated);
    }
    case 'deleteMixedMaterial': {
      const id = String(payload?.id ?? '');
      if (!id) throw new Error('NOT_FOUND');
      const { error } = await supabaseAdmin.from('mixed_materials').delete().eq('id', id);
      if (error) throw error;
      return;
    }
    case 'transferMixedMaterial': {
      const name = String(payload?.name ?? '').trim();
      const fromLocationId = await resolveInventoryLocationId(String(payload?.fromLocationId ?? payload?.fromWarehouseId ?? ''));
      const toLocationId = await resolveInventoryLocationId(String(payload?.toLocationId ?? payload?.toWarehouseId ?? ''));
      const qty = toNumber(payload?.qty);
      if (!name) throw new Error('NAME_REQUIRED');
      if (!fromLocationId) throw new Error('FROM_REQUIRED');
      if (!toLocationId) throw new Error('TO_REQUIRED');
      if (!qty || qty <= 0) throw new Error('INVALID_QTY');
      if (fromLocationId === toLocationId) throw new Error('SAME_LOCATION');
      const locations = await fetchLocations();
      if (
        !locations.some((loc) => loc.id === fromLocationId) ||
        !locations.some((loc) => loc.id === toLocationId)
      ) {
        throw new Error('LOCATION_UNKNOWN');
      }
      const { data, error } = await supabaseAdmin
        .from('mixed_materials')
        .select('*')
        .in('location_id', [fromLocationId, toLocationId]);
      if (error) throw error;
      const entries = (data ?? []).map(mapMixedMaterial);
      const fromEntry = entries.find(
        (entry) => entry.locationId === fromLocationId && normalizeMixedName(entry.name) === normalizeMixedName(name)
      );
      if (!fromEntry) throw new Error('NOT_FOUND');
      if (qty > fromEntry.qty) throw new Error('INSUFFICIENT_QTY');
      const nextFromQty = Math.max(0, fromEntry.qty - qty);
      if (nextFromQty === 0) {
        await supabaseAdmin.from('mixed_materials').delete().eq('id', fromEntry.id);
      } else {
        await supabaseAdmin.from('mixed_materials').update({ qty: nextFromQty }).eq('id', fromEntry.id);
      }
      let toEntry = entries.find(
        (entry) => entry.locationId === toLocationId && normalizeMixedName(entry.name) === normalizeMixedName(name)
      );
      if (toEntry) {
        const nextToQty = toEntry.qty + qty;
        const { data: updated, error: updateError } = await supabaseAdmin
          .from('mixed_materials')
          .update({ qty: nextToQty })
          .eq('id', toEntry.id)
          .select('*')
          .maybeSingle();
        if (updateError) throw updateError;
        toEntry = mapMixedMaterial(updated);
      } else {
        const { data: inserted, error: insertError } = await supabaseAdmin
          .from('mixed_materials')
          .insert({
            id: randomUUID(),
            name,
            qty,
            location_id: toLocationId
          })
          .select('*')
          .maybeSingle();
        if (insertError) throw insertError;
        toEntry = mapMixedMaterial(inserted);
      }
      return { from: { ...fromEntry, qty: nextFromQty }, to: toEntry };
    }
    case 'getDryers': {
      const { data, error } = await supabaseAdmin.from('dryers').select('*');
      if (error) throw error;
      const list = (data ?? []).map(mapDryer);
      list.sort((a, b) => {
        const order = a.orderNo - b.orderNo;
        if (order !== 0) return order;
        return a.name.localeCompare(b.name, 'pl', { sensitivity: 'base' });
      });
      return list;
    }
    case 'addDryer': {
      const name = String(payload?.name ?? '').trim();
      if (!name) throw new Error('NAME_REQUIRED');
      const { data, error } = await supabaseAdmin.from('dryers').select('*');
      if (error) throw error;
      const dryers = (data ?? []).map(mapDryer);
      const duplicate = dryers.some(
        (dryer) => dryer.isActive && dryer.name.toLowerCase() === name.toLowerCase()
      );
      if (duplicate) throw new Error('DUPLICATE');
      const nextOrder =
        typeof payload?.orderNo === 'number' && !Number.isNaN(payload.orderNo)
          ? payload.orderNo
          : Math.max(0, ...dryers.map((dryer) => dryer.orderNo)) + 1;
      const { data: inserted, error: insertError } = await supabaseAdmin
        .from('dryers')
        .insert({
          id: randomUUID(),
          name,
          order_no: nextOrder,
          is_active: payload?.isActive ?? true,
          material_id: null
        })
        .select('*')
        .maybeSingle();
      if (insertError) throw insertError;
      return mapDryer(inserted);
    }
    case 'updateDryer': {
      const id = String(payload?.id ?? '');
      if (!id) throw new Error('NOT_FOUND');
      const { data: existing, error: existingError } = await supabaseAdmin
        .from('dryers')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing) throw new Error('NOT_FOUND');
      const updates: Record<string, unknown> = {};
      if (typeof payload?.name === 'string') {
        const nextName = payload.name.trim();
        if (!nextName) throw new Error('NAME_REQUIRED');
        const { data: allDryers, error } = await supabaseAdmin.from('dryers').select('*');
        if (error) throw error;
        const duplicate = (allDryers ?? []).some(
          (item) =>
            item.id !== id &&
            item.is_active &&
            String(item.name).toLowerCase() === nextName.toLowerCase()
        );
        if (duplicate) throw new Error('DUPLICATE');
        updates.name = nextName;
      }
      if (typeof payload?.orderNo === 'number' && !Number.isNaN(payload.orderNo)) {
        updates.order_no = payload.orderNo;
      }
      if (typeof payload?.isActive === 'boolean') {
        updates.is_active = payload.isActive;
      }
      if (payload?.materialId !== undefined) {
        if (!payload.materialId) {
          updates.material_id = null;
        } else {
          const materialId = String(payload.materialId);
          const [materials, originals] = await Promise.all([
            fetchMaterials(),
            loadOriginalCatalog()
          ]);
          const isMaterial = materials.some((mat) => mat.id === materialId && mat.isActive);
          const isOriginal = originals.some((item) => item.id === materialId);
          if (!isMaterial && !isOriginal) {
            throw new Error('MATERIAL_MISSING');
          }
          updates.material_id = materialId;
        }
      }
      const { data, error } = await supabaseAdmin
        .from('dryers')
        .update(updates)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapDryer(data);
    }
    case 'removeDryer': {
      const id = String(payload?.id ?? '');
      if (!id) throw new Error('NOT_FOUND');
      const { data, error } = await supabaseAdmin
        .from('dryers')
        .delete()
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapDryer(data);
    }
    case 'setDryerMaterial': {
      const id = String(payload?.id ?? '').trim();
      if (!id) throw new Error('NOT_FOUND');
      const materialId =
        payload?.materialId === null ? null : String(payload?.materialId ?? '').trim() || null;
      const { data, error } = await supabaseAdmin
        .from('dryers')
        .update({ material_id: materialId })
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapDryer(data);
    }
    case 'getSpareParts': {
      const { data, error } = await supabaseAdmin.from('spare_parts').select('*');
      if (error) throw error;
      return (data ?? []).map(mapSparePart).sort((a, b) =>
        a.name.localeCompare(b.name, 'pl', { sensitivity: 'base' })
      );
    }
    case 'getSparePartHistory': {
      const { data, error } = await supabaseAdmin
        .from('spare_part_history')
        .select('*')
        .order('at', { ascending: false });
      if (error) throw error;
      return (data ?? []).map(mapSparePartHistory);
    }
    case 'getOriginalInventoryReportOptions': {
      const cutoff = new Date();
      cutoff.setMonth(cutoff.getMonth() - 2);
      const options = new Map<string, { name: string; unit: string }>();
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await supabaseAdmin.from('original_inventory_entries')
          .select('name,unit').gte('at', cutoff.toISOString())
          .order('at', { ascending: false }).order('id').range(offset, offset + 999);
        if (error) throw error;
        for (const row of data ?? []) {
          const key = JSON.stringify([row.name, row.unit]);
          if (!options.has(key)) options.set(key, row);
        }
        if ((data?.length ?? 0) < 1000) break;
      }
      return withCurrentInventoryNames([...options.values()]);
    }
    case 'getOriginalInventoryReportHistory': {
      const scope = payload as ReportHistoryScope;
      const isPair = (x: unknown) => Array.isArray(x) && x.length === 2 && x.every(v => typeof v === 'string');
      if (!scope || typeof scope.timeZone !== 'string' || typeof scope.dateKey !== 'string'
        || !Array.isArray(scope.keys) || !scope.keys.every(x => typeof x === 'string')
        || !Array.isArray(scope.siloNames) || !scope.siloNames.every(isPair)
        || !Array.isArray(scope.siloEntryIds) || !scope.siloEntryIds.every(isPair)
        || (payload?.limit !== 4 && payload?.limit !== 60)) throw new Error('INVALID_REPORT_SCOPE');
      const cutoff = new Date();
      cutoff.setMonth(cutoff.getMonth() - 2);
      const resolveName = payload.limit === 60 ? buildOriginalInventoryNameResolver(await loadOriginalCatalog()) : null;
      return readInventoryComparisons(scope, payload.limit, cutoff.toISOString(),
        async (from, until, offset, size) => {
          const { data, error } = await supabaseAdmin.from('original_inventory_entries')
            .select('at,id,source_id,name,unit,qty').gte('at', from).lt('at', until)
            .order('at', { ascending: false }).order('id').range(offset, offset + size - 1);
          if (error) throw error;
          return resolveName ? data ?? [] : withCurrentInventoryNames(data ?? []);
        },
        async (from, until) => {
          const { data, error } = await supabaseAdmin.from('original_inventory_entries')
            .select('at').gte('at', from).lt('at', until).order('at', { ascending: false }).limit(1);
          if (error) throw error;
          return data?.[0]?.at ?? null;
        },
        name => normalizeOriginalInventorySearchText(normalizeOriginalInventoryName(name)), resolveName ?? (row => row.name));
    }
    case 'getOriginalInventory': {
      const retentionCutoff = new Date();
      retentionCutoff.setMonth(retentionCutoff.getMonth() - 2);
      const retentionCutoffIso = retentionCutoff.toISOString();
      scheduleOriginalInventoryPurge(retentionCutoffIso);

      const requestedDateKey = /^\d{4}-\d{2}-\d{2}$/.test(String(payload?.dateKey ?? ''))
        ? String(payload.dateKey)
        : '';
      const calendar = inventoryCalendar(payload?.timeZone ?? 'Europe/Warsaw');
      if (payload?.dateKey && !requestedDateKey) throw new Error('INVALID_INVENTORY_DATE');
      const start = requestedDateKey ? calendar.start(requestedDateKey) : retentionCutoffIso;
      const queryFromIso = payload?.retainedOnly && start < retentionCutoffIso ? retentionCutoffIso : start;
      const queryToIso = requestedDateKey ? calendar.start(calendar.shift(requestedDateKey, 1)) : '';
      if (queryToIso && queryFromIso >= queryToIso) return [];

      const fetchPage = async (pageIndex: number, includeCount = false) => {
        const from = pageIndex * ORIGINAL_INVENTORY_ENTRY_PAGE_SIZE;
        const to = from + ORIGINAL_INVENTORY_ENTRY_PAGE_SIZE - 1;
        let query = includeCount
          ? supabaseAdmin.from('original_inventory_entries').select('*', { count: 'exact' })
          : supabaseAdmin.from('original_inventory_entries').select('*');
        query = query.gte('at', queryFromIso);
        if (queryToIso) query = query.lt('at', queryToIso);
        const { data, error, count } = await query
          .order('at', { ascending: false }).order('id')
          .range(from, to);
        if (error) throw error;
        return { page: data ?? [], count };
      };

      const rows: any[] = [];
      const firstResult = await fetchPage(0, true);
      rows.push(...firstResult.page);
      if (firstResult.count === null) {
        for (let pageIndex = 1; rows.length === pageIndex * ORIGINAL_INVENTORY_ENTRY_PAGE_SIZE; pageIndex += 1) {
          const result = await fetchPage(pageIndex);
          rows.push(...result.page);
        }
      } else {
        const pageCount = Math.ceil(firstResult.count / ORIGINAL_INVENTORY_ENTRY_PAGE_SIZE);
        for (let firstPage = 1; firstPage < pageCount; firstPage += ORIGINAL_LARGE_READ_PAGE_CONCURRENCY) {
          const pages = await Promise.all(Array.from(
            { length: Math.min(ORIGINAL_LARGE_READ_PAGE_CONCURRENCY, pageCount - firstPage) },
            (_, offset) => fetchPage(firstPage + offset)
          ));
          pages.forEach(({ page }) => rows.push(...page));
        }
      }

      const owner = await inventoryOwner();
      return withCurrentInventoryNames(rows.map(row => ({ ...mapOriginalInventoryEntry(row), canModify: owner.owns(row) })));
    }
    case 'getOriginalInventoryCatalog': {
      acknowledgeOriginalCatalogRefresh(payload?.catalogRefreshToken);
      const catalog = await loadOriginalCatalog();
      return [...catalog].sort((a, b) => a.name.localeCompare(b.name, 'pl', { sensitivity: 'base' }));
    }
    case 'searchOriginalInventoryCatalog': {
      acknowledgeOriginalCatalogRefresh(payload?.catalogRefreshToken);
      return searchOriginalCatalogForSpis(payload?.query, payload?.limit, payload?.onlyIndex2, payload?.inventoriedNames, payload?.allowMissingIndex2);
    }
    case 'resolveOriginalInventoryCatalogMaterial': {
      acknowledgeOriginalCatalogRefresh(payload?.catalogRefreshToken);
      const name = String(payload?.name ?? '').trim();
      const unit = String(payload?.unit ?? '').trim();
      if (!name || !unit) return null;
      const indexCode = String(payload?.indexCode ?? '').trim();
      const material = { name, unit, indexCode };
      return findOriginalInventoryCatalogMaterial(await inventoryLookup([material]), material);
    }
    case 'getOriginalInventorySilosConfig': {
      const { data, error } = await supabaseAdmin
        .from('original_inventory_silos')
        .select('*')
        .order('order_no', { ascending: true })
        .order('name', { ascending: true });
      if (error) {
        if (isMissingOriginalInventorySilosTableError(error)) return [];
        throw error;
      }
      if (!data?.length) return [];
      const silos = data.map(mapOriginalInventorySiloConfig);
      const resolveName = buildOriginalInventoryNameResolver(await inventoryLookup(silos.map(item => ({ name: item.materialName }))));
      return silos.map((item) => ({
        ...item, materialName: resolveName({ name: item.materialName, unit: 'kg' })
      }));
    }
    case 'upsertOriginalInventorySiloConfig': {
      const id = String(payload?.id ?? '').trim() || randomUUID();
      const name = String(payload?.name ?? '').trim();
      const chamber = String(payload?.chamber ?? '').trim();
      const materialName = String(payload?.materialName ?? '').trim();
      const warehouseId = String(payload?.warehouseId ?? '').trim() || null;
      const percentKg = toNumber(payload?.percentKg);
      const hopperKg = Math.max(0, toNumber(payload?.hopperKg ?? 0));
      const orderNo = Number(payload?.orderNo ?? 0);
      const isActive = payload?.isActive === undefined ? true : Boolean(payload.isActive);
      if (!name || !chamber) throw new Error('NAME_REQUIRED');
      if (!materialName) throw new Error('MATERIAL_REQUIRED');
      if (!Number.isFinite(percentKg) || percentKg <= 0) throw new Error('CONVERTER_REQUIRED');
      const buildRow = (rowWarehouseId: string | null) => ({
        id,
        name,
        chamber,
        material_name: materialName,
        warehouse_id: rowWarehouseId,
        percent_kg: percentKg,
        hopper_kg: hopperKg,
        is_active: isActive,
        order_no: Number.isFinite(orderNo) ? orderNo : 0,
        updated_at: new Date().toISOString()
      });
      let { data, error } = await supabaseAdmin
        .from('original_inventory_silos')
        .upsert(buildRow(warehouseId), { onConflict: 'id' })
        .select('*')
        .maybeSingle();
      if (error && isWarehouseIdNotNullError(error)) {
        const fallbackWarehouseId = await getOriginalInventoryFallbackWarehouseId();
        if (!fallbackWarehouseId) throw error;
        const retry = await supabaseAdmin
          .from('original_inventory_silos')
          .upsert(buildRow(fallbackWarehouseId), { onConflict: 'id' })
          .select('*')
          .maybeSingle();
        data = retry.data;
        error = retry.error;
      }
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      const { error: sourceEntriesSyncError } = await supabaseAdmin
        .from('original_inventory_entries')
        .update({ name: materialName })
        .eq('source_type', 'SILO')
        .like('source_id', `silo:${id}:%`);
      if (sourceEntriesSyncError) throw sourceEntriesSyncError;

      const { data: siloEntries, error: siloEntriesError } = await supabaseAdmin
        .from('original_inventory_silo_entries')
        .select('generated_entry_id')
        .eq('config_id', id)
        .not('generated_entry_id', 'is', null);
      if (siloEntriesError) throw siloEntriesError;
      const generatedEntryIds = (siloEntries ?? [])
        .map((entry) => String(entry.generated_entry_id ?? '').trim())
        .filter(Boolean);
      if (generatedEntryIds.length > 0) {
        const { error: linkedEntriesSyncError } = await supabaseAdmin
          .from('original_inventory_entries')
          .update({ name: materialName })
          .in('id', generatedEntryIds);
        if (linkedEntriesSyncError) throw linkedEntriesSyncError;
      }
      return mapOriginalInventorySiloConfig(data);
    }
    case 'removeOriginalInventorySiloConfig': {
      const id = String(payload?.id ?? '').trim();
      if (!id) throw new Error('NOT_FOUND');
      const { error } = await supabaseAdmin
        .from('original_inventory_silos')
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq('id', id);
      if (error) throw error;
      return;
    }
    case 'getOriginalInventorySiloEntries': {
      const dateKey = String(payload?.dateKey ?? getTodayKey()).trim();
      const { data, error } = await supabaseAdmin
        .from('original_inventory_silo_entries')
        .select('*')
        .eq('date_key', dateKey);
      if (error) {
        if (isMissingOriginalInventorySilosTableError(error)) return [];
        throw error;
      }
      const owner = await inventoryOwner();
      return (data ?? []).map(row => ({ ...mapOriginalInventorySiloEntry(row), canModify: owner.owns(row) }));
    }
    case 'getOriginalInventoryGrindTasks': {
      const { data, error } = await supabaseAdmin
        .from('original_inventory_grind_tasks')
        .select('*')
        .order('status', { ascending: false })
        .order('created_at', { ascending: false });
      if (error) {
        if (isMissingOriginalInventoryGrindTasksTableError(error)) return [];
        throw error;
      }
      if (!data?.length) return [];
      const tasks = data.map(mapOriginalInventoryGrindTask);
      const resolveName = buildOriginalInventoryNameResolver(await inventoryLookup(tasks.flatMap(item =>
        item.targetMaterialName ? [{ name: item.materialName }, { name: item.targetMaterialName }] : [{ name: item.materialName }])));
      return tasks.map((item) => ({
        ...item, materialName: resolveName({ name: item.materialName, unit: item.unit }),
        targetMaterialName: item.targetMaterialName ? resolveName({ name: item.targetMaterialName, unit: 'kg' }) : item.targetMaterialName
      }));
    }
    case 'addOriginalInventoryGrindTask': {
      const materialName = String(payload?.materialName ?? '').trim();
      const targetMaterialName = String(payload?.targetMaterialName ?? '').trim() || null;
      const unit = String(payload?.unit ?? '').trim() || 'kg';
      const qty = toNumber(payload?.qty);
      const sourceReportDate = String(payload?.sourceReportDate ?? '').trim() || null;
      if (!materialName) throw new Error('MATERIAL_REQUIRED');
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('QTY_REQUIRED');
      if (/^szt\.?$/i.test(unit) && !Number.isSafeInteger(qty)) throw new Error('QTY_INTEGER_REQUIRED');
      const parts = splitGrindingQuantity(qty, unit);
      const createdAt = new Date().toISOString();
      const { data, error } = await supabaseAdmin
        .from('original_inventory_grind_tasks')
        .insert(parts.map((partQty) => ({
          id: randomUUID(),
          material_name: materialName,
          target_material_name: targetMaterialName,
          qty: partQty,
          unit,
          source_report_date: sourceReportDate,
          status: 'PENDING',
          created_by: getActorName(currentUser),
          created_at: createdAt
        })))
        .select('*');
      if (error) {
        if (isMissingOriginalInventoryGrindTasksTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_ORIGINAL_INVENTORY_GRIND_TASKS');
        }
        throw error;
      }
      if (!data || data.length !== parts.length) throw new Error('NOT_FOUND');
      return data.map(mapOriginalInventoryGrindTask);
    }
    case 'removeOriginalInventoryGrindTask': {
      const id = String(payload?.id ?? '').trim();
      if (!id) throw new Error('NOT_FOUND');
      const { data, error } = await supabaseAdmin
        .from('original_inventory_grind_tasks')
        .delete()
        .eq('id', id)
        .eq('status', 'PENDING')
        .select('id')
        .maybeSingle();
      if (error) {
        if (isMissingOriginalInventoryGrindTasksTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_ORIGINAL_INVENTORY_GRIND_TASKS');
        }
        throw error;
      }
      if (!data) throw new Error('NOT_FOUND');
      return String(data.id);
    }
    case 'removeOriginalInventoryGrindTasks': {
      const ids = Array.isArray(payload?.ids)
        ? [...new Set(payload.ids.map((id: unknown) => String(id ?? '').trim()).filter(Boolean))]
        : [];
      if (ids.length === 0) throw new Error('NOT_FOUND');
      const { data, error } = await supabaseAdmin
        .from('original_inventory_grind_tasks')
        .delete()
        .in('id', ids)
        .eq('status', 'PENDING')
        .select('id');
      if (error) {
        if (isMissingOriginalInventoryGrindTasksTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_ORIGINAL_INVENTORY_GRIND_TASKS');
        }
        throw error;
      }
      if ((data ?? []).length !== ids.length) throw new Error('NOT_FOUND');
      return (data ?? []).map((task) => String(task.id));
    }
    case 'updateOriginalInventoryGrindTaskTargets': {
      const ids = Array.isArray(payload?.ids)
        ? [...new Set(payload.ids.map((id: unknown) => String(id ?? '').trim()).filter(Boolean))]
        : [];
      const targetMaterialName = String(payload?.targetMaterialName ?? '').trim();
      if (!ids.length) throw new Error('NOT_FOUND');
      if (!targetMaterialName) throw new Error('TARGET_REQUIRED');
      if (targetMaterialName.length > 240) throw new Error('TARGET_TOO_LONG');
      const { data, error } = await supabaseAdmin
        .from('original_inventory_grind_tasks')
        .update({ target_material_name: targetMaterialName })
        .in('id', ids)
        .eq('status', 'PENDING')
        .select('*');
      if (error) {
        if (isMissingOriginalInventoryGrindTasksTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_ORIGINAL_INVENTORY_GRIND_TASKS');
        }
        throw error;
      }
      if ((data ?? []).length !== ids.length) throw new Error('NOT_FOUND');
      return (data ?? []).map(mapOriginalInventoryGrindTask);
    }
    case 'completeOriginalInventoryGrindTask': {
      const id = String(payload?.id ?? '').trim();
      if (!id) throw new Error('NOT_FOUND');
      const { data, error } = await supabaseAdmin
        .from('original_inventory_grind_tasks')
        .update({
          status: 'DONE',
          completed_by: getActorName(currentUser),
          completed_at: new Date().toISOString()
        })
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) {
        if (isMissingOriginalInventoryGrindTasksTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_ORIGINAL_INVENTORY_GRIND_TASKS');
        }
        throw error;
      }
      if (!data) throw new Error('NOT_FOUND');
      return mapOriginalInventoryGrindTask(data);
    }
    case 'completeOriginalInventoryGrindTasks': {
      const ids = Array.isArray(payload?.ids)
        ? payload.ids.map((id: unknown) => String(id ?? '').trim()).filter(Boolean)
        : [];
      if (ids.length === 0) throw new Error('NOT_FOUND');
      const completedAt = new Date().toISOString();
      const { data, error } = await supabaseAdmin
        .from('original_inventory_grind_tasks')
        .update({
          status: 'DONE',
          completed_by: getActorName(currentUser),
          completed_at: completedAt
        })
        .in('id', ids)
        .select('*');
      if (error) {
        if (isMissingOriginalInventoryGrindTasksTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_ORIGINAL_INVENTORY_GRIND_TASKS');
        }
        throw error;
      }
      return (data ?? []).map(mapOriginalInventoryGrindTask);
    }
    case 'reopenOriginalInventoryGrindTasks': {
      const ids = Array.isArray(payload?.ids)
        ? payload.ids.map((id: unknown) => String(id ?? '').trim()).filter(Boolean)
        : [];
      if (ids.length === 0) throw new Error('NOT_FOUND');
      const { data, error } = await supabaseAdmin
        .from('original_inventory_grind_tasks')
        .update({
          status: 'PENDING',
          completed_by: null,
          completed_at: null
        })
        .in('id', ids)
        .select('*');
      if (error) {
        if (isMissingOriginalInventoryGrindTasksTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_ORIGINAL_INVENTORY_GRIND_TASKS');
        }
        throw error;
      }
      return (data ?? []).map(mapOriginalInventoryGrindTask);
    }
    case 'getPaintTapeTechnologyUsages': {
      const { data, error } = await supabaseAdmin
        .from('paint_tape_technology_usages')
        .select('*')
        .order('index_code', { ascending: true });
      if (error) {
        if (isMissingPaintTapeTechnologyUsageTableError(error)) return [];
        throw error;
      }
      return (data ?? []).map(mapPaintTapeTechnologyUsage);
    }
    case 'upsertPaintTapeTechnologyUsages': {
      const rawEntries = Array.isArray(payload?.entries) ? payload.entries : [];
      const entriesByIndex = new Map<string, {
        index_code: string;
        item_name: string | null;
        usage_per_piece: number;
        unit: string;
        updated_at: string;
        updated_by: string;
      }>();

      rawEntries.forEach((rawEntry: any) => {
        const indexCode = String(rawEntry?.indexCode ?? '').trim();
        const usagePerPiece = Number(rawEntry?.usagePerPiece);
        if (!indexCode || !Number.isFinite(usagePerPiece) || usagePerPiece < 0) return;
        entriesByIndex.set(indexCode.toLowerCase(), {
          index_code: indexCode.toUpperCase(),
          item_name: String(rawEntry?.itemName ?? '').trim() || null,
          usage_per_piece: usagePerPiece,
          unit: String(rawEntry?.unit ?? '').trim() || 'kg',
          updated_at: new Date().toISOString(),
          updated_by: getActorName(currentUser)
        });
      });

      const entries = [...entriesByIndex.values()];
      if (entries.length === 0) throw new Error('TECHNOLOGY_USAGE_REQUIRED');
      const { error } = await supabaseAdmin
        .from('paint_tape_technology_usages')
        .upsert(entries, { onConflict: 'index_code' });
      if (error) {
        if (isMissingPaintTapeTechnologyUsageTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_PAINT_TAPE_TECHNOLOGY_USAGES');
        }
        throw error;
      }
      return { imported: entries.length };
    }
    case 'getPaintTapeInventoryComments':
      return fetchPaintTapeInventoryComments(supabaseAdmin, String(payload?.sessionId ?? ''));
    case 'savePaintTapeInventoryComment':
      return savePaintTapeInventoryComment(supabaseAdmin, payload, getActorName(currentUser));
    case 'getPaintTapeInventory': {
      const dateKey = String(payload?.dateKey ?? '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) throw new Error('DATE_REQUIRED');
      await ensurePaintTapeInventorySeeded();

      const [catalogResult, sessionsResult, sessionResult] = await Promise.all([
        supabaseAdmin
          .from('paint_tape_inventory_catalog')
          .select('*')
          .eq('is_active', true)
          .order('sort_order', { ascending: true })
          .order('name', { ascending: true }),
        supabaseAdmin
          .from('paint_tape_inventory_sessions')
          .select('id,inventory_date,status,expected_count,checked_count,created_at,created_by,completed_at,completed_by')
          .order('inventory_date', { ascending: false })
          .limit(120),
        supabaseAdmin
          .from('paint_tape_inventory_sessions')
          .select('*')
          .eq('inventory_date', dateKey)
          .maybeSingle()
      ]);

      const firstError = catalogResult.error ?? sessionsResult.error ?? sessionResult.error;
      if (firstError) {
        if (isMissingPaintTapeInventoryTableError(firstError)) {
          throw new Error('MIGRATION_REQUIRED_PAINT_TAPE_INVENTORY');
        }
        throw firstError;
      }

      let sessionRow = sessionResult.data;
      if (sessionRow?.status === 'CLOSED' && !sessionRow.erp_comparison) {
        try {
          sessionRow = await archivePaintTapeInventorySession(
            supabaseAdmin, dateKey, null, paintTapeArchiveMappers, false
          );
        } catch (error) {
          if (!(error instanceof Error && error.message === 'MIGRATION_REQUIRED_PAINT_TAPE_INVENTORY_ARCHIVE')) {
            throw error;
          }
        }
      }
      const entryRows: any[] = [];
      if (sessionRow?.id) {
        for (let from = 0; ; from += 1000) {
          const { data, error } = await supabaseAdmin
            .from('paint_tape_inventory_entries')
            .select('*')
            .eq('session_id', sessionRow.id)
            .order('checked_at', { ascending: true })
            .order('id', { ascending: true })
            .range(from, from + 999);
          if (error) {
            if (isMissingPaintTapeInventoryTableError(error)) {
              throw new Error('MIGRATION_REQUIRED_PAINT_TAPE_INVENTORY');
            }
            throw error;
          }
          entryRows.push(...(data ?? []));
          if (!data || data.length < 1000) break;
        }
      }

      const comparison = sessionRow?.erp_comparison as PaintTapeInventoryComparison | null;
      scheduleOriginalErpHistoryPurge();
      return {
        catalog: sessionRow?.status === 'CLOSED' && comparison
          ? comparison.rows.map((row) => row.item)
          : (catalogResult.data ?? []).map(mapPaintTapeInventoryCatalogItem),
        sessions: (sessionsResult.data ?? []).map(mapPaintTapeInventorySession),
        session: sessionRow ? mapPaintTapeInventorySession(sessionRow) : null,
        entries: entryRows.map(mapPaintTapeInventoryEntry),
        comparison: comparison ?? null
      };
    }
    case 'savePaintTapeInventoryEntry': {
      const dateKey = String(payload?.dateKey ?? '').trim();
      const catalogItemId = String(payload?.catalogItemId ?? '').trim();
      const qty = Number(payload?.qty);
      const location = String(payload?.location ?? '').trim();
      const note = String(payload?.note ?? '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) throw new Error('DATE_REQUIRED');
      if (!catalogItemId) throw new Error('NOT_FOUND');
      if (!Number.isFinite(qty) || qty < 0) throw new Error('QTY_REQUIRED');
      if (location.length > 300) throw new Error('LOCATION_TOO_LONG');
      if (note.length > 1000) throw new Error('NOTE_TOO_LONG');
      await ensurePaintTapeInventorySeeded();

      const { data: catalogItem, error: catalogError } = await supabaseAdmin
        .from('paint_tape_inventory_catalog')
        .select('id')
        .eq('id', catalogItemId)
        .eq('is_active', true)
        .maybeSingle();
      if (catalogError) throw catalogError;
      if (!catalogItem) throw new Error('NOT_FOUND');

      const { count: catalogCount, error: countError } = await supabaseAdmin
        .from('paint_tape_inventory_catalog')
        .select('*', { count: 'exact', head: true })
        .eq('is_active', true);
      if (countError) throw countError;

      const { data: initialSessionRow, error: sessionError } = await supabaseAdmin
        .from('paint_tape_inventory_sessions')
        .select('*')
        .eq('inventory_date', dateKey)
        .maybeSingle();
      if (sessionError) throw sessionError;
      let sessionRow = initialSessionRow;
      if (!sessionRow) {
        const created = await supabaseAdmin
          .from('paint_tape_inventory_sessions')
          .insert({
            inventory_date: dateKey,
            expected_count: catalogCount ?? 0,
            checked_count: 0,
            created_by: getActorName(currentUser)
          })
          .select('*')
          .maybeSingle();
        if (created.error) {
          if (String((created.error as any).code ?? '') === '23505') {
            const retry = await supabaseAdmin
              .from('paint_tape_inventory_sessions')
              .select('*')
              .eq('inventory_date', dateKey)
              .maybeSingle();
            if (retry.error) throw retry.error;
            sessionRow = retry.data;
          } else {
            throw created.error;
          }
        } else {
          sessionRow = created.data;
        }
      }
      if (!sessionRow) throw new Error('NOT_FOUND');
      if (sessionRow.status === 'CLOSED') throw new Error('INVENTORY_SESSION_CLOSED');

      const now = new Date().toISOString();
      const { data: entryRow, error: entryError } = await supabaseAdmin
        .from('paint_tape_inventory_entries')
        .insert({
          session_id: sessionRow.id,
          catalog_item_id: catalogItemId,
          qty,
          location: location || null,
          note: note || null,
          checked_at: now,
          checked_by: getActorName(currentUser)
        })
        .select('*')
        .maybeSingle();
      if (entryError) throw entryError;
      if (!entryRow) throw new Error('NOT_FOUND');

      const updatedSession = await refreshPaintTapeInventorySessionCount(
        String(sessionRow.id),
        catalogCount ?? sessionRow.expected_count ?? 0
      );
      return {
        entry: mapPaintTapeInventoryEntry(entryRow),
        session: mapPaintTapeInventorySession(updatedSession)
      };
    }
    case 'removePaintTapeInventoryEntry': {
      const entryId = String(payload?.entryId ?? '').trim();
      if (!entryId) throw new Error('NOT_FOUND');
      const { data: entryRow, error: entryError } = await supabaseAdmin
        .from('paint_tape_inventory_entries')
        .select('id, session_id')
        .eq('id', entryId)
        .maybeSingle();
      if (entryError) throw entryError;
      if (!entryRow) throw new Error('NOT_FOUND');

      const { data: sessionRow, error: sessionError } = await supabaseAdmin
        .from('paint_tape_inventory_sessions')
        .select('*')
        .eq('id', entryRow.session_id)
        .maybeSingle();
      if (sessionError) throw sessionError;
      if (!sessionRow) throw new Error('NOT_FOUND');
      if (sessionRow.status === 'CLOSED') throw new Error('INVENTORY_SESSION_CLOSED');

      const { error: deleteError } = await supabaseAdmin
        .from('paint_tape_inventory_entries')
        .delete()
        .eq('id', entryId);
      if (deleteError) throw deleteError;
      const updatedSession = await refreshPaintTapeInventorySessionCount(String(sessionRow.id));
      return { session: mapPaintTapeInventorySession(updatedSession) };
    }
    case 'updatePaintTapeInventoryEntry': {
      const entryId = String(payload?.entryId ?? '').trim();
      const qty = Number(payload?.qty);
      if (!entryId) throw new Error('NOT_FOUND');
      if (!Number.isFinite(qty) || qty < 0) throw new Error('QTY_REQUIRED');

      const { data: entryRow, error: entryError } = await supabaseAdmin
        .from('paint_tape_inventory_entries')
        .select('id, session_id')
        .eq('id', entryId)
        .maybeSingle();
      if (entryError) throw entryError;
      if (!entryRow) throw new Error('NOT_FOUND');

      const { data: sessionRow, error: sessionError } = await supabaseAdmin
        .from('paint_tape_inventory_sessions')
        .select('status')
        .eq('id', entryRow.session_id)
        .maybeSingle();
      if (sessionError) throw sessionError;
      if (!sessionRow) throw new Error('NOT_FOUND');
      if (sessionRow.status === 'CLOSED') throw new Error('INVENTORY_SESSION_CLOSED');

      const { data: updatedEntry, error: updateError } = await supabaseAdmin
        .from('paint_tape_inventory_entries')
        .update({ qty })
        .eq('id', entryId)
        .select('*')
        .maybeSingle();
      if (updateError) throw updateError;
      if (!updatedEntry) throw new Error('NOT_FOUND');
      return mapPaintTapeInventoryEntry(updatedEntry);
    }
    case 'addPaintTapeInventoryCatalogItem': {
      const itemIndex = String(payload?.itemIndex ?? '').trim();
      const itemCode = String(payload?.itemCode ?? '').trim();
      const name = String(payload?.name ?? '').trim();
      const category = normalizePaintTapeInventoryCategory(payload?.category);
      const unit = String(payload?.unit ?? '').trim() || 'szt.';
      if (!itemIndex || !name) throw new Error('ITEM_REQUIRED');
      if (itemIndex.length > 120 || itemCode.length > 120 || name.length > 500 || unit.length > 30) {
        throw new Error('VALUE_TOO_LONG');
      }
      await ensurePaintTapeInventorySeeded();

      const { data: lastRow, error: lastError } = await supabaseAdmin
        .from('paint_tape_inventory_catalog')
        .select('sort_order')
        .order('sort_order', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (lastError) throw lastError;
      const { data, error } = await supabaseAdmin
        .from('paint_tape_inventory_catalog')
        .insert({
          item_index: itemIndex,
          item_code: itemCode || null,
          name,
          category,
          unit,
          sort_order: toNumber(lastRow?.sort_order) + 1,
          created_by: getActorName(currentUser)
        })
        .select('*')
        .maybeSingle();
      if (error) {
        if (String((error as any).code ?? '') === '23505') throw new Error('ITEM_INDEX_EXISTS');
        throw error;
      }
      if (!data) throw new Error('NOT_FOUND');
      return mapPaintTapeInventoryCatalogItem(data);
    }
    case 'getPaintTapeInventoryCatalogAdmin': {
      await ensurePaintTapeInventorySeeded();
      const { data, error } = await supabaseAdmin
        .from('paint_tape_inventory_catalog')
        .select('*')
        .order('is_active', { ascending: false })
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true });
      if (error) {
        if (isMissingPaintTapeInventoryTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_PAINT_TAPE_INVENTORY');
        }
        throw error;
      }
      return (data ?? []).map(mapPaintTapeInventoryCatalogItem);
    }
    case 'getPaintTapeInventorySessionsAdmin': {
      const { data, error } = await supabaseAdmin
        .from('paint_tape_inventory_sessions')
        .select('id,inventory_date,status,expected_count,checked_count,created_at,created_by,completed_at,completed_by')
        .order('inventory_date', { ascending: false })
        .limit(365);
      if (error) {
        if (isMissingPaintTapeInventoryTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_PAINT_TAPE_INVENTORY');
        }
        throw error;
      }
      return (data ?? []).map(mapPaintTapeInventorySession);
    }
    case 'setPaintTapeInventoryCatalogItemActive': {
      const id = String(payload?.id ?? '').trim();
      const isActive = payload?.isActive;
      if (!id) throw new Error('NOT_FOUND');
      if (typeof isActive !== 'boolean') throw new Error('ACTIVE_STATUS_REQUIRED');
      const { data, error } = await supabaseAdmin
        .from('paint_tape_inventory_catalog')
        .update({ is_active: isActive })
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) {
        if (isMissingPaintTapeInventoryTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_PAINT_TAPE_INVENTORY');
        }
        throw error;
      }
      if (!data) throw new Error('NOT_FOUND');
      return mapPaintTapeInventoryCatalogItem(data);
    }
    case 'removePaintTapeInventorySession': {
      const sessionId = String(payload?.sessionId ?? '').trim();
      if (!sessionId) throw new Error('NOT_FOUND');
      const { data: sessionRow, error: sessionError } = await supabaseAdmin
        .from('paint_tape_inventory_sessions')
        .select('id, inventory_date')
        .eq('id', sessionId)
        .maybeSingle();
      if (sessionError) throw sessionError;
      if (!sessionRow) throw new Error('NOT_FOUND');

      const { error: deleteError } = await supabaseAdmin
        .from('paint_tape_inventory_sessions')
        .delete()
        .eq('id', sessionId);
      if (deleteError) throw deleteError;
      return {
        id: String(sessionRow.id),
        inventoryDate: String(sessionRow.inventory_date)
      };
    }
    case 'closePaintTapeInventorySession':
    case 'reopenPaintTapeInventorySession': {
      const dateKey = String(payload?.dateKey ?? '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) throw new Error('DATE_REQUIRED');
      const closing = action === 'closePaintTapeInventorySession';
      if (closing) {
        try {
          const data = await archivePaintTapeInventorySession(
            supabaseAdmin, dateKey, getActorName(currentUser), paintTapeArchiveMappers, true
          );
          scheduleOriginalErpHistoryPurge();
          return mapPaintTapeInventorySession(data);
        } catch (error) {
          if (!(error instanceof Error && error.message === 'MIGRATION_REQUIRED_PAINT_TAPE_INVENTORY_ARCHIVE')) throw error;
          // Keep existing counting available until migration; retention cannot run yet.
          const pending = await supabaseAdmin.from('paint_tape_inventory_sessions')
            .update({ status: 'CLOSED', completed_at: new Date().toISOString(), completed_by: getActorName(currentUser) })
            .eq('inventory_date', dateKey).eq('status', 'OPEN').select('*').maybeSingle();
          if (pending.error) throw pending.error;
          if (!pending.data) throw new Error('NOT_FOUND');
          return { ...mapPaintTapeInventorySession(pending.data), archivePending: true };
        }
      }
      const updates = { status: 'OPEN', completed_at: null, completed_by: null };
      const { data, error } = await supabaseAdmin
        .from('paint_tape_inventory_sessions')
        .update(updates)
        .eq('inventory_date', dateKey)
        .select('*')
        .maybeSingle();
      if (error) {
        if (isMissingPaintTapeInventoryTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_PAINT_TAPE_INVENTORY');
        }
        throw error;
      }
      if (!data) throw new Error('NOT_FOUND');
      return mapPaintTapeInventorySession(data);
    }
    case 'getPaintTapeSettlements': {
      const { data, error } = await supabaseAdmin
        .from('paint_tape_settlements')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) {
        if (isMissingPaintTapeSettlementsTableError(error)) return [];
        throw error;
      }
      const rows = data ?? [];
      const issueMap = await getPaintTapeSettlementIssueMap(rows.map((row: any) => String(row.id)));
      return rows.map((row: any) => mapPaintTapeSettlement(row, issueMap.get(String(row.id)) ?? []));
    }
    case 'getProductionDetailSuggestions': {
      const suggestions = new Map<string, string>();
      const readOptionalDetailRows = async <T,>(query: PromiseLike<{ data: T[] | null; error: unknown }>) => {
        const { data, error } = await query;
        if (!error) return data ?? [];
        if (isMissingOptionalDetailSourceTableError(error)) return [];
        throw error;
      };

      const settlementDetails = await readOptionalDetailRows<any>(supabaseAdmin
        .from('paint_tape_settlements')
        .select('detail_name')
        .order('detail_name', { ascending: true }));
      settlementDetails.forEach((row: any) =>
        addProductionDetailSuggestion(suggestions, row.detail_name)
      );

      const reportItems = await readOptionalDetailRows<any>(supabaseAdmin
        .from('raport_zmianowy_items')
        .select('index_code, description')
        .order('description', { ascending: true }));
      reportItems.forEach((row: any) => {
        addProductionDetailSuggestion(suggestions, row.description, row.index_code);
      });

      const transferItems = await readOptionalDetailRows<any>(supabaseAdmin
        .from('warehouse_transfer_document_items')
        .select('index_code, index_code2, name')
        .order('name', { ascending: true }));
      transferItems.forEach((row: any) => {
        addProductionDetailSuggestion(suggestions, row.name, row.index_code);
      });

      const originalCatalogRows = await readOptionalDetailRows<any>(supabaseAdmin
        .from('original_inventory_catalog')
        .select('name, index_code')
        .order('name', { ascending: true }));
      originalCatalogRows.forEach((row: any) => {
        addProductionDetailSuggestion(suggestions, row.name, row.index_code);
      });

      const originalSnapshotRows = await readOptionalDetailRows<any>(supabaseAdmin
        .from('original_inventory_erp_snapshots')
        .select('name, index_code')
        .order('name', { ascending: true }));
      originalSnapshotRows.forEach((row: any) => {
        addProductionDetailSuggestion(suggestions, row.name, row.index_code);
      });

      const materialRows = await readOptionalDetailRows<any>(supabaseAdmin
        .from('materials')
        .select('code, name, material_catalogs(name)')
        .order('name', { ascending: true }));
      materialRows.forEach((row: any) => {
        addProductionDetailSuggestion(suggestions, row.name, row.code);
        addProductionDetailSuggestion(suggestions, row.material_catalogs?.name, row.code);
      });

      return [...suggestions.values()].sort((a, b) =>
        compareProductionDetailSuggestions(a, b)
      );
    }
    case 'createPaintTapeSettlement': {
      const orderNumber = String(payload?.orderNumber ?? '').trim();
      const detailName = String(payload?.detailName ?? '').trim();
      const itemName = String(payload?.itemName ?? '').trim();
      const itemIndexCode = String(payload?.itemIndexCode ?? '').trim() || null;
      const unit = String(payload?.unit ?? '').trim() || 'kg';
      const startQty = toNumber(payload?.startQty);
      const warehouseIssuedQty = Math.max(0, toNumber(payload?.warehouseIssuedQty ?? 0));
      if (!detailName) throw new Error('DETAIL_REQUIRED');
      if (!itemName) throw new Error('ITEM_REQUIRED');
      if (!Number.isFinite(startQty) || startQty < 0) throw new Error('QTY_REQUIRED');
      const now = new Date().toISOString();
      const createdAtRaw = payload?.createdAt ? String(payload.createdAt) : now;
      const createdAtDate = new Date(createdAtRaw);
      if (Number.isNaN(createdAtDate.getTime())) throw new Error('DATE_REQUIRED');
      const createdAt = createdAtDate.toISOString();
      const { data, error } = await supabaseAdmin
        .from('paint_tape_settlements')
        .insert({
          id: randomUUID(),
          created_at: createdAt,
          updated_at: now,
          created_by: getActorName(currentUser),
          order_number: orderNumber || null,
          detail_name: detailName,
          item_name: itemName,
          item_index_code: itemIndexCode,
          unit,
          start_qty: startQty,
          warehouse_issued_qty: warehouseIssuedQty,
          end_qty: null,
          produced_qty: null,
          status: 'OPEN'
        })
        .select('*')
        .maybeSingle();
      if (error) {
        if (isMissingPaintTapeSettlementsTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_PAINT_TAPE_SETTLEMENTS');
        }
        throw error;
      }
      if (!data) throw new Error('NOT_FOUND');
      const issueRows: any[] = [];
      if (warehouseIssuedQty > 0) {
        const { data: issueData, error: issueError } = await supabaseAdmin
          .from('paint_tape_settlement_issues')
          .insert({
            id: randomUUID(),
            settlement_id: data.id,
            qty: warehouseIssuedQty,
            created_at: now,
            created_by: getActorName(currentUser)
          })
          .select('*')
          .maybeSingle();
        if (issueError) {
          if (isMissingPaintTapeSettlementsTableError(issueError)) {
            throw new Error('MIGRATION_REQUIRED_PAINT_TAPE_SETTLEMENTS');
          }
          throw issueError;
        }
        if (issueData) issueRows.push(issueData);
      }
      return mapPaintTapeSettlement(data, issueRows);
    }
    case 'addPaintTapeSettlementIssue': {
      const settlementId = String(payload?.settlementId ?? '').trim();
      const qty = toNumber(payload?.qty);
      if (!settlementId) throw new Error('NOT_FOUND');
      if (!Number.isFinite(qty) || qty === 0) throw new Error('QTY_REQUIRED');

      const { data: existing, error: existingError } = await supabaseAdmin
        .from('paint_tape_settlements')
        .select('*')
        .eq('id', settlementId)
        .maybeSingle();
      if (existingError) {
        if (isMissingPaintTapeSettlementsTableError(existingError)) {
          throw new Error('MIGRATION_REQUIRED_PAINT_TAPE_SETTLEMENTS');
        }
        throw existingError;
      }
      if (!existing) throw new Error('NOT_FOUND');
      if (normalizePaintTapeStatus(existing.status, existing.end_qty, existing.produced_qty) === 'DONE') {
        throw new Error('SETTLEMENT_DONE_LOCKED');
      }

      const issueMap = await getPaintTapeSettlementIssueMap([settlementId]);
      const existingIssues = issueMap.get(settlementId) ?? [];
      const currentIssuedQty =
        existingIssues.length > 0
          ? existingIssues.reduce((sum, row) => sum + toNumber(row.qty), 0)
          : toNumber(existing.warehouse_issued_qty);
      const nextIssuedQty = currentIssuedQty + qty;
      if (nextIssuedQty < 0) throw new Error('QTY_REQUIRED');

      const now = new Date().toISOString();
      const { data: issueData, error: issueError } = await supabaseAdmin
        .from('paint_tape_settlement_issues')
        .insert({
          id: randomUUID(),
          settlement_id: settlementId,
          qty,
          created_at: now,
          created_by: getActorName(currentUser)
        })
        .select('*')
        .maybeSingle();
      if (issueError) {
        if (isMissingPaintTapeSettlementsTableError(issueError)) {
          throw new Error('MIGRATION_REQUIRED_PAINT_TAPE_SETTLEMENTS');
        }
        throw issueError;
      }

      const nextStatus = calculatePaintTapeStatus(existing.end_qty, existing.produced_qty);
      const { data, error } = await supabaseAdmin
        .from('paint_tape_settlements')
        .update({
          warehouse_issued_qty: nextIssuedQty,
          updated_at: now,
          status: nextStatus
        })
        .eq('id', settlementId)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapPaintTapeSettlement(data, [...existingIssues, issueData].filter(Boolean));
    }
    case 'updatePaintTapeSettlement': {
      const id = String(payload?.id ?? '').trim();
      if (!id) throw new Error('NOT_FOUND');

      const { data: existing, error: existingError } = await supabaseAdmin
        .from('paint_tape_settlements')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (existingError) {
        if (isMissingPaintTapeSettlementsTableError(existingError)) {
          throw new Error('MIGRATION_REQUIRED_PAINT_TAPE_SETTLEMENTS');
        }
        throw existingError;
      }
      if (!existing) throw new Error('NOT_FOUND');

      const currentStatus = normalizePaintTapeStatus(existing.status, existing.end_qty, existing.produced_qty);
      const isDoneReopen =
        currentStatus === 'DONE' &&
        payload?.reopen === true &&
        Object.keys(payload ?? {}).every((key) => key === 'id' || key === 'reopen');
      const isAccountingUpdate =
        currentStatus === 'DONE' &&
        typeof payload?.accounted === 'boolean' &&
        Object.keys(payload ?? {}).every((key) => key === 'id' || key === 'accounted');
      const isOrderNoteUpdate =
        currentStatus === 'DONE' &&
        payload?.orderNote !== undefined &&
        Object.keys(payload ?? {}).every((key) => key === 'id' || key === 'orderNote');
      const isUsageCheckNoteUpdate =
        currentStatus === 'DONE' &&
        payload?.usageCheckNote !== undefined &&
        Object.keys(payload ?? {}).every((key) => key === 'id' || key === 'usageCheckNote');
      const isMoveToOpen =
        currentStatus !== 'DONE' &&
        payload?.moveToOpen === true &&
        Object.keys(payload ?? {}).every((key) => key === 'id' || key === 'moveToOpen' || key === 'producedQty');
      if (
        currentStatus === 'DONE' &&
        !isDoneReopen &&
        !isAccountingUpdate &&
        !isOrderNoteUpdate &&
        !isUsageCheckNoteUpdate
      ) {
        throw new Error('SETTLEMENT_DONE_LOCKED');
      }

      const updates: Record<string, unknown> = {
        updated_at: new Date().toISOString()
      };
      if (payload?.orderNumber !== undefined) {
        const orderNumber = String(payload.orderNumber ?? '').trim();
        if (!orderNumber) throw new Error('ORDER_REQUIRED');
        updates.order_number = orderNumber;
      }
      if (payload?.detailName !== undefined) {
        const detailName = String(payload.detailName ?? '').trim();
        if (!detailName) throw new Error('DETAIL_REQUIRED');
        updates.detail_name = detailName;
      }
      if (payload?.itemName !== undefined) {
        const itemName = String(payload.itemName ?? '').trim();
        if (!itemName) throw new Error('ITEM_REQUIRED');
        updates.item_name = itemName;
      }
      if (payload?.itemIndexCode !== undefined) {
        updates.item_index_code = String(payload.itemIndexCode ?? '').trim() || null;
      }
      if (payload?.unit !== undefined) {
        updates.unit = String(payload.unit ?? '').trim() || 'kg';
      }
      if (payload?.startQty !== undefined) {
        const startQty = toNumber(payload.startQty);
        if (!Number.isFinite(startQty) || startQty < 0) throw new Error('QTY_REQUIRED');
        updates.start_qty = startQty;
      }
      if (payload?.warehouseIssuedQty !== undefined) {
        const warehouseIssuedQty = toNumber(payload.warehouseIssuedQty);
        if (!Number.isFinite(warehouseIssuedQty) || warehouseIssuedQty < 0) {
          throw new Error('QTY_REQUIRED');
        }
        updates.warehouse_issued_qty = warehouseIssuedQty;
      }
      if (payload?.endQty !== undefined) {
        if (payload.endQty === null || payload.endQty === '') {
          updates.end_qty = null;
        } else {
          const endQty = toNumber(payload.endQty);
          if (!Number.isFinite(endQty) || endQty < 0) throw new Error('QTY_REQUIRED');
          updates.end_qty = endQty;
        }
      }
      if (payload?.completeProduction === true) {
        const completedEndQty =
          updates.end_qty !== undefined ? (updates.end_qty as number | null) : existing.end_qty;
        if (completedEndQty === null || completedEndQty === undefined) throw new Error('QTY_REQUIRED');
        const completedAtRaw = payload?.productionCompletedAt
          ? String(payload.productionCompletedAt)
          : new Date().toISOString();
        const completedAtDate = new Date(completedAtRaw);
        if (Number.isNaN(completedAtDate.getTime())) throw new Error('DATE_REQUIRED');
        updates.production_completed_at = completedAtDate.toISOString();
      }
      if (payload?.producedQty !== undefined) {
        if (payload.producedQty === null || payload.producedQty === '') {
          updates.produced_qty = null;
        } else {
          const producedQty = toNumber(payload.producedQty);
          if (!Number.isFinite(producedQty) || producedQty < 0) throw new Error('QTY_REQUIRED');
          updates.produced_qty = producedQty;
        }
      }
      if (payload?.orderNote !== undefined) {
        const orderNote = String(payload.orderNote ?? '').trim();
        if (orderNote.length > 3000) throw new Error('ORDER_NOTE_TOO_LONG');
        updates.order_note = orderNote || null;
      }
      if (payload?.usageCheckNote !== undefined) {
        const usageCheckNote = String(payload.usageCheckNote ?? '').trim();
        if (usageCheckNote.length > 1000) throw new Error('USAGE_CHECK_NOTE_TOO_LONG');
        updates.usage_check_note = usageCheckNote || null;
      }
      if (payload?.accounted !== undefined) {
        if (currentStatus !== 'DONE') throw new Error('SETTLEMENT_NOT_DONE');
        if (payload.accounted === true) {
          updates.accounted_at = new Date().toISOString();
          updates.accounted_by = getActorName(currentUser);
        } else {
          updates.accounted_at = null;
          updates.accounted_by = null;
        }
      }
      if (isDoneReopen) {
        if ('accounted_at' in existing) updates.accounted_at = null;
        if ('accounted_by' in existing) updates.accounted_by = null;
      }
      if (isMoveToOpen) {
        updates.production_completed_at = null;
      }

      const nextEndQty =
        updates.end_qty !== undefined ? (updates.end_qty as number | null) : existing.end_qty;
      const nextProducedQty =
        updates.produced_qty !== undefined
          ? (updates.produced_qty as number | null)
          : existing.produced_qty;
      updates.status = isDoneReopen
        ? 'DETAILS_REQUIRED'
        : isMoveToOpen
          ? 'OPEN'
          : calculatePaintTapeStatus(nextEndQty, nextProducedQty);

      const { data, error } = await supabaseAdmin
        .from('paint_tape_settlements')
        .update(updates)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) {
        if (isMissingPaintTapeSettlementAccountingColumnsError(error)) {
          throw new Error('MIGRATION_REQUIRED_PAINT_TAPE_SETTLEMENT_ACCOUNTING');
        }
        throw error;
      }
      if (!data) throw new Error('NOT_FOUND');
      const issueMap = await getPaintTapeSettlementIssueMap([id]);
      return mapPaintTapeSettlement(data, issueMap.get(id) ?? []);
    }
    case 'removePaintTapeSettlement': {
      const id = String(payload?.id ?? '').trim();
      if (!id) throw new Error('NOT_FOUND');
      const { data: existing, error: existingError } = await supabaseAdmin
        .from('paint_tape_settlements')
        .select('end_qty, produced_qty, status')
        .eq('id', id)
        .maybeSingle();
      if (existingError) {
        if (isMissingPaintTapeSettlementsTableError(existingError)) {
          throw new Error('MIGRATION_REQUIRED_PAINT_TAPE_SETTLEMENTS');
        }
        throw existingError;
      }
      if (!existing) throw new Error('NOT_FOUND');
      if (normalizePaintTapeStatus(existing.status, existing.end_qty, existing.produced_qty) === 'DONE') {
        throw new Error('SETTLEMENT_DONE_LOCKED');
      }
      const { error } = await supabaseAdmin
        .from('paint_tape_settlements')
        .delete()
        .eq('id', id);
      if (error) {
        if (isMissingPaintTapeSettlementsTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_PAINT_TAPE_SETTLEMENTS');
        }
        throw error;
      }
      return;
    }
    case 'getOriginalInventoryCatalogFromErp': {
      const rows = await loadOriginalCatalogFromErpProxy();
      if (!rows.length) return [];
      const { state } = await readRegisterAtVersion(await readOriginalCatalogVersion());
      return applyOriginalInventoryCatalogRegister(rows, state);
    }
    case 'getOriginalInventoryCatalogRestrictions': {
      const version = await readOriginalCatalogVersion();
      if (version !== null && originalRestrictionsCache?.version === version) return originalRestrictionsCache.value;
      const restrict = (active: string[], blocked: string[], ids: string[]): InventoryRestrictions => {
        const names = new Set(active.map(normalizeOriginalInventoryNameKey));
        return { blockedNames: [...new Set(blocked)].filter(name => !names.has(normalizeOriginalInventoryNameKey(name))), blockedCatalogIds: ids };
      };
      let value: InventoryRestrictions | null = null;
      if (version !== null && originalRegisterRead?.version !== version) {
        const { data, error } = await supabaseAdmin.rpc('get_original_inventory_restriction_names');
        if (!error && Array.isArray(data?.active) && Array.isArray(data?.blocked) && Array.isArray(data?.ids)) {
          value = restrict(data.active, data.blocked, data.ids);
        }
      }
      if (!value) {
        const { state } = await readRegisterAtVersion(version);
        value = restrict((state?.items ?? []).map(item => item.name), (state?.blocked ?? []).map(item => item.name),
          [...state?.blockedCatalogIds ?? [], ...state?.ambiguousCatalogIds ?? []]);
      }
      if (version !== null) originalRestrictionsCache = { version, value };
      return value;
    }
    case 'getOriginalInventoryErpSnapshot': {
      const snapshotDate = String(payload?.snapshotDate ?? '').trim();
      if (!snapshotDate) throw new Error('DATE_REQUIRED');
      const snapshot = await fetchOriginalInventoryErpSnapshot(snapshotDate);
      scheduleOriginalErpHistoryPurge();
      return withCurrentInventoryNames(snapshot);
    }
    case 'getOriginalInventoryErpSnapshotsByDates': {
      const snapshotDates = Array.isArray(payload?.snapshotDates) ? payload.snapshotDates : [];
      return withCurrentInventoryNames(await fetchOriginalInventoryErpSnapshotsByDates(snapshotDates));
    }
    case 'getOriginalInventoryPalletSets': {
      const { data, error } = await supabaseAdmin.from('material_planning_state')
        .select('pallet_sets:state->palletSets').eq('id', 'main').maybeSingle();
      if (error) throw error;
      const sets = normalizePalletSets(data?.pallet_sets);
      return sets.length ? refreshPalletSetCatalogNames(sets, await inventoryLookup([], sets.flatMap(set => set.components.map(c => c.catalogId)))) : sets;
    }
    case 'addOriginalInventoryPalletSet': {
      const owner = await inventoryOwner();
      return (await addPalletInventory(supabaseAdmin, payload ?? {}, owner)).map(row => ({ ...mapOriginalInventoryEntry(row), canModify: owner.owns(row) }));
    }
    case 'updateOriginalInventoryPalletSet': {
      const owner = await inventoryOwner();
      return (await updatePalletInventory(supabaseAdmin, payload ?? {}, owner)).map(row => ({ ...mapOriginalInventoryEntry(row), canModify: owner.owns(row) }));
    }
    case 'removeOriginalInventoryPalletSet':
      return removePalletInventory(supabaseAdmin, String(payload?.batchId ?? ''), await inventoryOwner());
    case 'addOriginalInventory': {
      if (String(payload?.sourceType ?? '').toUpperCase() === PALLET_SET_SOURCE_TYPE) throw new Error('PALLET_GROUP_REQUIRED');
      const warehouseId = String(payload?.warehouseId ?? '').trim();
      const name = String(payload?.name ?? '').trim();
      const unit = String(payload?.unit ?? '').trim() || 'kg';
      const qty = toNumber(payload?.qty);
      if (!warehouseId) throw new Error('WAREHOUSE_REQUIRED');
      if (!name) throw new Error('NAME_REQUIRED');
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('QTY_REQUIRED');
      await assertOriginalInventoryCatalogAllowed(supabaseAdmin, { name, unit, indexCode: payload?.indexCode, indexCode2: payload?.indexCode2 });
      const now = new Date();
      let at = now.toISOString();
      if (typeof payload?.at === 'string') {
        const parsed = new Date(payload.at);
        if (!Number.isNaN(parsed.getTime())) {
          at = parsed.toISOString();
        }
      } else if (typeof payload?.dateKey === 'string') {
        const dateKey = payload.dateKey.trim();
        const match = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (match) {
          const year = Number(match[1]);
          const month = Number(match[2]);
          const day = Number(match[3]);
          const local = new Date(
            year,
            month - 1,
            day,
            now.getHours(),
            now.getMinutes(),
            now.getSeconds(),
            now.getMilliseconds()
          );
          if (!Number.isNaN(local.getTime())) {
            at = local.toISOString();
          }
        }
      }
      const owner = await inventoryOwner();
      owner.assert({ user_name: owner.actor });
      const { data, error } = await supabaseAdmin
        .from('original_inventory_entries')
        .insert({
          id: randomUUID(),
          at,
          warehouse_id: warehouseId,
          name,
          qty,
          unit,
          location: payload?.location ? String(payload.location).trim() || null : null,
          note: payload?.note ? String(payload.note).trim() || null : null,
          source_type: payload?.sourceType ? String(payload.sourceType).trim() || null : null,
          source_id: payload?.sourceId ? String(payload.sourceId).trim() || null : null,
          user_name: owner.actor
        })
        .select('*')
        .maybeSingle();
      if (error) throw error;
      return { ...mapOriginalInventoryEntry(data), canModify: owner.owns(data) };
    }
    case 'saveOriginalInventorySiloEntry': {
      const configId = String(payload?.configId ?? '').trim();
      const dateKey = String(payload?.dateKey ?? getTodayKey()).trim();
      const percent = toNumber(payload?.percent);
      const hopperPresent = Boolean(payload?.hopperPresent);
      if (!configId) throw new Error('NOT_FOUND');
      if (!dateKey) throw new Error('DATE_REQUIRED');
      if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new Error('PERCENT_REQUIRED');
      const { data: configRow, error: configError } = await supabaseAdmin
        .from('original_inventory_silos')
        .select('*')
        .eq('id', configId)
        .maybeSingle();
      if (configError) throw configError;
      if (!configRow) throw new Error('NOT_FOUND');
      const config = mapOriginalInventorySiloConfig(configRow);
      const calculatedQty = Math.round((percent * config.percentKg + (hopperPresent ? config.hopperKg : 0)) * 1000) / 1000;
      const sourceId = `silo:${configId}:${dateKey}`;
      const owner = await inventoryOwner();
      const previousSilo = await supabaseAdmin.from('original_inventory_silo_entries').select('*')
        .eq('config_id', configId).eq('date_key', dateKey).maybeSingle();
      if (previousSilo.error) throw previousSilo.error;
      if (previousSilo.data) owner.assert(previousSilo.data);
      let generatedEntryId: string | null = null;
      const { data: existingEntry, error: existingError } = await supabaseAdmin
        .from('original_inventory_entries')
        .select('id,user_name')
        .eq('source_type', 'SILO')
        .eq('source_id', sourceId)
        .maybeSingle();
      if (existingError) throw existingError;
      if (existingEntry) owner.assert(existingEntry);
      // INSERT claims the chamber for this counter, including a zero reading.
      // Concurrent first saves must never overwrite another person's author.
      let siloRow = previousSilo.data;
      if (!siloRow) {
        const author = existingEntry?.user_name ?? owner.actor;
        owner.assert({ user_name: author });
        const claim = await supabaseAdmin.from('original_inventory_silo_entries').insert({
          id: randomUUID(), config_id: configId, date_key: dateKey, percent: 0,
          hopper_present: false, calculated_qty: 0, generated_entry_id: existingEntry?.id ?? null,
          user_name: author, updated_at: new Date().toISOString()
        }).select('*').maybeSingle();
        if (claim.error?.code === '23505') throw new Error(INVENTORY_OWNER_ERROR);
        if (claim.error) throw claim.error;
        if (!claim.data) throw new Error('NOT_FOUND');
        siloRow = claim.data;
      }
      if (calculatedQty > 0) {
        const [year, month, day] = dateKey.split('-').map(Number);
        const now = new Date();
        const at =
          year && month && day
            ? new Date(year, month - 1, day, now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds()).toISOString()
            : now.toISOString();
        const originalInventoryPayload = {
          id: existingEntry?.id ?? randomUUID(),
          at,
          warehouse_id: config.warehouseId ?? null,
          name: config.materialName,
          qty: calculatedQty,
          unit: 'kg',
          location: `${config.name} - ${config.chamber}`,
          note: `Silos: ${percent}% | lejek: ${hopperPresent ? 'tak' : 'nie'}`,
          source_type: 'SILO',
          source_id: sourceId,
          user_name: existingEntry?.user_name ?? siloRow.user_name
        };
        const writeGeneratedEntry = (row: typeof originalInventoryPayload) => {
          const query = supabaseAdmin.from('original_inventory_entries');
          return (existingEntry ? query.update(row).eq('id', existingEntry.id).eq('user_name', existingEntry.user_name)
            : query.insert(row)).select('id').maybeSingle();
        };
        let { data: generated, error: generatedError } = await writeGeneratedEntry(originalInventoryPayload);
        if (generatedError && isWarehouseIdNotNullError(generatedError)) {
          const fallbackWarehouseId = await getOriginalInventoryFallbackWarehouseId();
          if (!fallbackWarehouseId) throw generatedError;
          const retry = await writeGeneratedEntry({ ...originalInventoryPayload, warehouse_id: fallbackWarehouseId });
          generated = retry.data;
          generatedError = retry.error;
        }
        if (generatedError) throw generatedError;
        if (!generated) throw new Error('ENTRY_MISSING');
        generatedEntryId = generated?.id ?? originalInventoryPayload.id;
      } else if (existingEntry?.id) {
        const { error: deleteError } = await supabaseAdmin
          .from('original_inventory_entries')
          .delete()
          .eq('id', existingEntry.id).eq('user_name', existingEntry.user_name);
        if (deleteError) throw deleteError;
      }
      const { data, error } = await supabaseAdmin
        .from('original_inventory_silo_entries')
        .update(
          {
            percent,
            hopper_present: hopperPresent,
            calculated_qty: calculatedQty,
            generated_entry_id: generatedEntryId,
            updated_at: new Date().toISOString()
          }
        )
        .eq('id', siloRow.id).eq('user_name', siloRow.user_name)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return { ...mapOriginalInventorySiloEntry(data), canModify: owner.owns(data) };
    }
    case 'saveOriginalInventoryFixedDeviceEntry': {
      const deviceId = String(payload?.deviceId ?? '').trim();
      const dateKey = String(payload?.dateKey ?? '').trim();
      const rawQty = payload?.qty;
      const requestedQty = Number(rawQty);
      if (!deviceId) throw new Error('NOT_FOUND');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) throw new Error('DATE_REQUIRED');
      if (rawQty === undefined || rawQty === null || rawQty === '' || !Number.isFinite(requestedQty) || requestedQty < 0) {
        throw new Error('QTY_REQUIRED');
      }

      const { data: planningRow, error: planningError } = await supabaseAdmin
        .from('material_planning_state')
        .select('state')
        .eq('id', 'main')
        .maybeSingle();
      if (planningError) throw planningError;
      const planningState = planningRow?.state && typeof planningRow.state === 'object'
        ? planningRow.state as { fixedDevices?: unknown }
        : null;
      const device = normalizeFixedInventoryDevices(planningState?.fixedDevices)
        .find((item) => item.id === deviceId && item.active);
      if (!device || !isFixedInventoryDeviceReady(device)) throw new Error('NOT_FOUND');

      const qty = Math.round(requestedQty * 1000) / 1000;
      if (qty > device.fullQty + 0.000001) throw new Error('QTY_EXCEEDS_CAPACITY');

      const { data: warehouseRows, error: warehouseError } = await supabaseAdmin
        .from('warehouses')
        .select('id, name')
        .eq('is_active', true);
      if (warehouseError) throw warehouseError;
      const warehouse = (warehouseRows ?? []).find((row) =>
        planningAreaIdForWarehouse(row.id, row.name) === device.areaId
      );
      if (!warehouse?.id) throw new Error('WAREHOUSE_REQUIRED');

      const sourceId = fixedInventoryDeviceSourceId(device.id, dateKey);
      const owner = await inventoryOwner();
      const { data: existingEntry, error: existingError } = await supabaseAdmin
        .from('original_inventory_entries')
        .select('id,user_name')
        .eq('source_type', FIXED_INVENTORY_DEVICE_SOURCE_TYPE)
        .eq('source_id', sourceId)
        .maybeSingle();
      if (existingError) throw existingError;
      if (existingEntry) owner.assert(existingEntry);
      else owner.assert({ user_name: owner.actor });

      const [year, month, day] = dateKey.split('-').map(Number);
      const now = new Date();
      const at = new Date(
        year,
        month - 1,
        day,
        now.getHours(),
        now.getMinutes(),
        now.getSeconds(),
        now.getMilliseconds()
      ).toISOString();
      const stateLabel = qty <= 0.000001
        ? 'Pusty'
        : Math.abs(qty - device.fullQty) <= 0.000001
          ? 'Pełny'
          : 'Ilość ręczna';
      const location = [device.name, device.location].filter(Boolean).join(' · ');
      const row = {
        id: existingEntry?.id ?? randomUUID(),
        at,
        warehouse_id: String(warehouse.id),
        name: device.materialName,
        qty,
        unit: device.unit || 'kg',
        location,
        note: `${stateLabel}; pojemność: ${device.fullQty} ${device.unit || 'kg'}`,
        source_type: FIXED_INVENTORY_DEVICE_SOURCE_TYPE,
        source_id: sourceId,
        user_name: existingEntry?.user_name ?? owner.actor
      };
      const query = supabaseAdmin.from('original_inventory_entries');
      const { data, error } = await (existingEntry
        ? query.update(row).eq('id', existingEntry.id).eq('user_name', existingEntry.user_name)
        : query.insert(row)).select('*').maybeSingle();
      if (error?.code === '23505') throw new Error(INVENTORY_OWNER_ERROR);
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return { ...mapOriginalInventoryEntry(data), canModify: owner.owns(data) };
    }
    case 'addOriginalInventoryCatalog': {
      const name = String(payload?.name ?? '').trim();
      const unit = String(payload?.unit ?? '').trim() || 'kg';
      const indexCode = String(payload?.indexCode ?? '').trim() || null;
      const indexCode2 = String(payload?.indexCode2 ?? '').trim() || null;
      const warehouseCode =
        String(payload?.warehouseCode ?? '').trim().toUpperCase() || extractOriginalInventoryWarehouseCode(indexCode);
      if (!name) throw new Error('NAME_REQUIRED');
      if (!indexCode) throw new Error('INDEX_REQUIRED');
      assertOriginalInventoryImportIndices([{ indexCode, indexCode2 }]);
      await assertOriginalInventoryCatalogAllowed(supabaseAdmin, { name, unit, indexCode, indexCode2 });
      const { data: existing, error } = await supabaseAdmin
        .from('original_inventory_catalog')
        .select('id, name, index_code');
      if (error) throw error;
      if (
        (existing ?? []).some(
          (row: any) =>
            normalizeOriginalInventoryCatalogIdentityKey(row.name ?? '', row.index_code ?? '') ===
            normalizeOriginalInventoryCatalogIdentityKey(name, indexCode)
        )
      ) {
        throw new Error('DUPLICATE');
      }
      const { data, error: insertError } = await supabaseAdmin
        .from('original_inventory_catalog')
        .insert({
          id: randomUUID(),
          name,
          unit,
          index_code: indexCode,
          ...(indexCode2 ? { index_code2: indexCode2 } : {}),
          warehouse_code: warehouseCode,
          created_at: new Date().toISOString()
        })
        .select('*')
        .maybeSingle();
      if (insertError) throw insertError;
      invalidateOriginalCatalogCache();
      await refreshOriginalInventorySearchProjection(supabaseAdmin);
      return mapOriginalInventoryCatalogEntry(data);
    }
    case 'addOriginalInventoryCatalogBulk': {
      const items: Array<{
        name?: string;
        unit?: string;
        indexCode?: string | null;
        indexCode2?: string | null;
        warehouseCode?: string | null;
      }> =
        Array.isArray(payload?.items) ? payload.items : [];
      if (items.length === 0) throw new Error('EMPTY');
      assertOriginalInventoryImportIndices(items);

      const normalized: Array<{
        name: string;
        unit: string;
        indexCode: string | null;
        indexCode2?: string | null;
        warehouseCode: string | null;
      }> = [];
      const seen = new Set<string>();
      items.forEach((item) => {
        const name = String(item?.name ?? '').trim();
        if (!name) return;
        const indexCode = String(item?.indexCode ?? '').trim() || null;
        const indexCode2 = String(item?.indexCode2 ?? '').trim() || null;
        if (!indexCode) return;
        const key = `${normalizeOriginalInventoryCatalogIdentityKey(name, indexCode)}|${indexCode2 ?? ''}`;
        if (seen.has(key)) return;
        seen.add(key);
        const unit = String(item?.unit ?? '').trim() || 'kg';
        normalized.push({
          name,
          unit,
          indexCode,
          ...(indexCode2 ? { indexCode2 } : {}),
          warehouseCode:
            String(item?.warehouseCode ?? '').trim().toUpperCase() || extractOriginalInventoryWarehouseCode(indexCode)
        });
      });

      if (normalized.length === 0) throw new Error('EMPTY');

      const catalogSync = await syncOriginalInventoryCatalogFromSnapshot(supabaseAdmin, normalized);
      invalidateOriginalCatalogCache();
      return {
        total: normalized.length,
        inserted: catalogSync.added,
        updated: catalogSync.updated,
        skipped: normalized.length - catalogSync.added - catalogSync.updated,
        catalogSync,
        catalogRefreshToken: randomUUID()
      };
    }
    case 'updateOriginalInventory': {
      const id = String(payload?.id ?? '');
      const warehouseId = String(payload?.warehouseId ?? '').trim();
      const qty = toNumber(payload?.qty);
      if (!id) throw new Error('ENTRY_MISSING');
      const existing = await supabaseAdmin.from('original_inventory_entries').select('source_type,user_name').eq('id', id).maybeSingle();
      if (existing.error) throw existing.error;
      if (!existing.data) throw new Error('ENTRY_MISSING');
      const owner = await inventoryOwner();
      owner.assert(existing.data);
      if (existing.data?.source_type === PALLET_SET_SOURCE_TYPE) throw new Error('PALLET_GROUP_REQUIRED');
      if (!warehouseId) throw new Error('WAREHOUSE_REQUIRED');
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('QTY_REQUIRED');
      const { data, error } = await supabaseAdmin
        .from('original_inventory_entries')
        .update({ warehouse_id: warehouseId, qty })
        .eq('id', id)
        .eq('user_name', existing.data.user_name)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('ENTRY_MISSING');
      return { ...mapOriginalInventoryEntry(data), canModify: owner.owns(data) };
    }
    case 'removeOriginalInventory': {
      const id = String(payload?.entryId ?? payload ?? '');
      if (!id) throw new Error('ENTRY_MISSING');
      const existing = await supabaseAdmin.from('original_inventory_entries').select('source_type,user_name').eq('id', id).maybeSingle();
      if (existing.error) throw existing.error;
      if (!existing.data) throw new Error('ENTRY_MISSING');
      (await inventoryOwner()).assert(existing.data);
      if (existing.data?.source_type === PALLET_SET_SOURCE_TYPE) throw new Error('PALLET_GROUP_REQUIRED');
      const { error, data } = await supabaseAdmin
        .from('original_inventory_entries')
        .delete()
        .eq('id', id)
        .eq('user_name', existing.data.user_name)
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('ENTRY_MISSING');
      return;
    }
    case 'removeOriginalInventoryCatalog': {
      const id = String(payload?.catalogId ?? payload ?? '');
      if (!id) throw new Error('ENTRY_MISSING');
      const { error, data } = await supabaseAdmin
        .from('original_inventory_catalog')
        .delete()
        .eq('id', id)
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('ENTRY_MISSING');
      invalidateOriginalCatalogCache();
      await refreshOriginalInventorySearchProjection(supabaseAdmin);
      return;
    }
    case 'removeOriginalInventoryErpSnapshot': {
      const snapshotDate = String(payload?.snapshotDate ?? '').trim();
      if (!snapshotDate) throw new Error('DATE_REQUIRED');
      const sessionResult = await supabaseAdmin.from('paint_tape_inventory_sessions')
        .select('status').eq('inventory_date', snapshotDate).maybeSingle();
      if (sessionResult.error && !isMissingPaintTapeInventoryTableError(sessionResult.error)) throw sessionResult.error;
      if (sessionResult.data?.status === 'CLOSED') {
        await archivePaintTapeInventorySession(supabaseAdmin, snapshotDate, null, paintTapeArchiveMappers, false);
      }
      const { error } = await supabaseAdmin
        .from('original_inventory_erp_snapshots')
        .delete()
        .eq('snapshot_date', snapshotDate);
      if (error) {
        if (isMissingOriginalInventoryErpSnapshotsTableError(error)) {
          throw new Error('MIGRATION_REQUIRED_ORIGINAL_INVENTORY_ERP_SNAPSHOTS');
        }
        throw error;
      }
      return;
    }
    case 'addSparePart': {
      const code = String(payload?.code ?? '').trim();
      const name = String(payload?.name ?? '').trim();
      const unit = String(payload?.unit ?? '').trim();
      if (!code || !name || !unit) throw new Error('INVALID_PART');
      const { data, error } = await supabaseAdmin.from('spare_parts').select('*');
      if (error) throw error;
      const list = (data ?? []).map(mapSparePart);
      const duplicate = list.some(
        (part) =>
          part.code.toLowerCase() === code.toLowerCase() ||
          part.name.toLowerCase() === name.toLowerCase()
      );
      if (duplicate) throw new Error('DUPLICATE');
      const { data: inserted, error: insertError } = await supabaseAdmin
        .from('spare_parts')
        .insert({
          id: randomUUID(),
          code,
          name,
          unit,
          qty: Math.max(0, toNumber(payload?.qty ?? 0)),
          location: payload?.location ? String(payload.location).trim() || null : null
        })
        .select('*')
        .maybeSingle();
      if (insertError) throw insertError;
      return mapSparePart(inserted);
    }
    case 'updateSparePart': {
      const id = String(payload?.id ?? '');
      if (!id) throw new Error('PART_MISSING');
      const { data, error } = await supabaseAdmin.from('spare_parts').select('*');
      if (error) throw error;
      const list = (data ?? []).map(mapSparePart);
      const part = list.find((item) => item.id === id);
      if (!part) throw new Error('PART_MISSING');
      const updates: Record<string, unknown> = {};
      if (typeof payload?.code === 'string') {
        const code = payload.code.trim();
        if (!code) throw new Error('INVALID_PART');
        const duplicate = list.some(
          (item) => item.id !== id && item.code.toLowerCase() === code.toLowerCase()
        );
        if (duplicate) throw new Error('DUPLICATE');
        updates.code = code;
      }
      if (typeof payload?.name === 'string') {
        const name = payload.name.trim();
        if (!name) throw new Error('INVALID_PART');
        const duplicate = list.some(
          (item) => item.id !== id && item.name.toLowerCase() === name.toLowerCase()
        );
        if (duplicate) throw new Error('DUPLICATE');
        updates.name = name;
      }
      if (typeof payload?.unit === 'string') {
        const unit = payload.unit.trim();
        if (!unit) throw new Error('INVALID_PART');
        updates.unit = unit;
      }
      if (payload?.location !== undefined) {
        updates.location = payload.location ? String(payload.location).trim() || null : null;
      }
      const { data: updated, error: updateError } = await supabaseAdmin
        .from('spare_parts')
        .update(updates)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (updateError) throw updateError;
      return mapSparePart(updated);
    }
    case 'removeSparePart': {
      const id = String(payload?.id ?? '');
      if (!id) throw new Error('PART_MISSING');
      const { data, error } = await supabaseAdmin
        .from('spare_parts')
        .delete()
        .eq('id', id)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('PART_MISSING');
      return mapSparePart(data);
    }
    case 'setSparePartQty': {
      const partId = String(payload?.partId ?? '');
      const qty = toNumber(payload?.qty);
      if (!partId) throw new Error('PART_MISSING');
      if (qty < 0) throw new Error('INVALID_QTY');
      const { data, error } = await supabaseAdmin
        .from('spare_parts')
        .select('*')
        .eq('id', partId)
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('PART_MISSING');
      const part = mapSparePart(data);
      const diff = qty - part.qty;
      const { data: updated, error: updateError } = await supabaseAdmin
        .from('spare_parts')
        .update({ qty })
        .eq('id', partId)
        .select('*')
        .maybeSingle();
      if (updateError) throw updateError;
      if (diff !== 0) {
        await supabaseAdmin.from('spare_part_history').insert({
          id: randomUUID(),
          at: new Date().toISOString(),
          user_name: getActorName(currentUser),
          part_id: partId,
          part_name: part.name,
          qty: Math.abs(diff),
          kind: diff >= 0 ? 'IN' : 'OUT',
          note: payload?.note ? String(payload.note).trim() || 'Korekta stanu' : 'Korekta stanu'
        });
      }
      return mapSparePart(updated);
    }
    case 'adjustSparePart': {
      const partId = String(payload?.partId ?? '');
      const qty = toNumber(payload?.qty);
      const kind = payload?.kind === 'OUT' ? 'OUT' : 'IN';
      if (!partId) throw new Error('PART_MISSING');
      if (!qty || qty <= 0) throw new Error('INVALID_QTY');
      const { data, error } = await supabaseAdmin
        .from('spare_parts')
        .select('*')
        .eq('id', partId)
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('PART_MISSING');
      const part = mapSparePart(data);
      if (kind === 'OUT' && qty > part.qty) throw new Error('INSUFFICIENT_STOCK');
      const nextQty = kind === 'OUT' ? part.qty - qty : part.qty + qty;
      const { data: updated, error: updateError } = await supabaseAdmin
        .from('spare_parts')
        .update({ qty: Math.max(0, nextQty) })
        .eq('id', partId)
        .select('*')
        .maybeSingle();
      if (updateError) throw updateError;
      await supabaseAdmin.from('spare_part_history').insert({
        id: randomUUID(),
        at: new Date().toISOString(),
        user_name: getActorName(currentUser),
        part_id: partId,
        part_name: part.name,
        qty,
        kind,
        note: payload?.note ? String(payload.note).trim() || null : null
      });
      return mapSparePart(updated);
    }
    case 'getRaportZmianowySessions': {
      const dateKey = payload?.dateKey ? String(payload.dateKey).trim() : '';
      let query = supabaseAdmin.from('raport_zmianowy_sessions').select('*');
      if (dateKey) {
        query = query.eq('session_date', dateKey);
      }
      query = query.order('created_at', { ascending: false });
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []).map(mapRaportZmianowySession);
    }
    case 'getRaportZmianowySession': {
      const sessionId = String(payload?.sessionId ?? '').trim();
      if (!sessionId) throw new Error('NOT_FOUND');
      const { data: sessionRow, error: sessionError } = await supabaseAdmin
        .from('raport_zmianowy_sessions')
        .select('*')
        .eq('id', sessionId)
        .maybeSingle();
      if (sessionError) throw sessionError;
      if (!sessionRow) throw new Error('NOT_FOUND');
      const { data: itemRows, error: itemsError } = await supabaseAdmin
        .from('raport_zmianowy_items')
        .select('*')
        .eq('session_id', sessionId)
        .order('created_at', { ascending: true });
      if (itemsError) throw itemsError;
      const items = (itemRows ?? []).map(mapRaportZmianowyItem);
      const itemIds = items.map((item) => item.id);
      let entries: RaportZmianowyEntry[] = [];
      if (itemIds.length > 0) {
        const { data: entryRows, error: entriesError } = await supabaseAdmin
          .from('raport_zmianowy_entries')
          .select('*')
          .in('item_id', itemIds)
          .order('created_at', { ascending: true });
        if (entriesError) throw entriesError;
        entries = (entryRows ?? []).map(mapRaportZmianowyEntry);
      }
      const result: RaportZmianowySessionData = {
        session: mapRaportZmianowySession(sessionRow),
        items,
        entries
      };
      return result;
    }
    case 'getRaportZmianowyEntries': {
      const fromRaw = payload?.from ? String(payload.from).trim() : '';
      const toRaw = payload?.to ? String(payload.to).trim() : '';
      const indexCode = payload?.indexCode ? String(payload.indexCode).trim() : '';
      const station = payload?.station ? String(payload.station).trim() : '';
      let query = supabaseAdmin
        .from('raport_zmianowy_entries')
        .select(
          'id, item_id, note, created_at, author_id, author_name, edited_at, edited_by_id, edited_by_name, raport_zmianowy_items(id, index_code, station, description, session_id, raport_zmianowy_sessions(id, session_date))'
        )
        .order('created_at', { ascending: true });
      if (fromRaw) {
        const from = new Date(fromRaw);
        if (!Number.isNaN(from.getTime())) {
          query = query.gte('created_at', from.toISOString());
        }
      }
      if (toRaw) {
        const to = new Date(toRaw);
        if (!Number.isNaN(to.getTime())) {
          query = query.lte('created_at', to.toISOString());
        }
      }
      if (indexCode) {
        query = query.ilike('raport_zmianowy_items.index_code', `%${indexCode}%`);
      }
      if (station) {
        query = query.ilike('raport_zmianowy_items.station', `%${station}%`);
      }
      const { data, error } = await query;
      if (error) throw error;
      const mapped = (data ?? []).map((row: any) => {
        const entry = mapRaportZmianowyEntry(row);
        const item = row.raport_zmianowy_items;
        const session = item?.raport_zmianowy_sessions;
        return {
          ...entry,
          indexCode: item?.index_code ?? '',
          station: item?.station ?? null,
          description: item?.description ?? null,
          sessionId: item?.session_id ?? '',
          sessionDate: session?.session_date ?? formatDate(new Date(entry.createdAt))
        } satisfies RaportZmianowyEntryLog;
      });
      return mapped;
    }
    case 'createRaportZmianowySession': {
      const planSheet = String(payload?.planSheet ?? '').trim();
      const createdBy = getActorName(currentUser);
      const fileName = payload?.fileName ? String(payload.fileName).trim() : null;
      const dateKeyRaw = typeof payload?.dateKey === 'string' ? payload.dateKey.trim() : '';
      const dateKeyMatch = dateKeyRaw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const sessionDate = dateKeyMatch ? dateKeyRaw : formatDate(new Date());
      const items: Array<{ indexCode?: string; description?: string; station?: string }> =
        Array.isArray(payload?.items) ? payload.items : [];
      if (!planSheet) throw new Error('SHEET_REQUIRED');
      const normalizedItems = items
        .map((item) => ({
          indexCode: String(item?.indexCode ?? '').trim(),
          description: item?.description ? String(item.description).trim() : null,
          station: item?.station ? String(item.station).trim() : null
        }))
        .filter((item: { indexCode: string }) => item.indexCode);
      const now = new Date().toISOString();
      const sessionId = randomUUID();
      const sessionPayload = {
        id: sessionId,
        created_at: now,
        created_by: createdBy,
        session_date: sessionDate,
        plan_sheet: planSheet,
        file_name: fileName
      };
      let { data: sessionRow, error: sessionError } = await supabaseAdmin
        .from('raport_zmianowy_sessions')
        .insert(sessionPayload)
        .select('*')
        .maybeSingle();
      if (sessionError) {
        const message = String(sessionError.message ?? '');
        if (message.toLowerCase().includes('session_date')) {
          const fallbackPayload = { ...sessionPayload };
          delete (fallbackPayload as Record<string, unknown>).session_date;
          const fallback = await supabaseAdmin
            .from('raport_zmianowy_sessions')
            .insert(fallbackPayload)
            .select('*')
            .maybeSingle();
          sessionRow = fallback.data ?? null;
          sessionError = fallback.error ?? null;
        }
      }
      if (sessionError) throw sessionError;
      if (!sessionRow) throw new Error('NOT_FOUND');
      let createdItems: RaportZmianowyItem[] = [];
      if (normalizedItems.length > 0) {
        const itemsToInsert = normalizedItems.map((item) => ({
          id: randomUUID(),
          session_id: sessionId,
          index_code: item.indexCode,
          description: item.description,
          station: item.station,
          created_at: now
        }));
        const { data: itemRows, error: itemsError } = await supabaseAdmin
          .from('raport_zmianowy_items')
          .insert(itemsToInsert)
          .select('*');
        if (itemsError) throw itemsError;
        createdItems = (itemRows ?? []).map(mapRaportZmianowyItem);
      }
      const result: RaportZmianowySessionData = {
        session: mapRaportZmianowySession(sessionRow),
        items: createdItems,
        entries: []
      };
      return result;
    }
    case 'removeRaportZmianowySession': {
      const sessionId = String(payload?.sessionId ?? '').trim();
      if (!sessionId) throw new Error('NOT_FOUND');
      const { data, error } = await supabaseAdmin
        .from('raport_zmianowy_sessions')
        .delete()
        .eq('id', sessionId)
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return;
    }
    case 'addRaportZmianowyItem': {
      const sessionId = String(payload?.sessionId ?? '').trim();
      const indexCode = String(payload?.indexCode ?? '').trim();
      if (!sessionId) throw new Error('NOT_FOUND');
      if (!indexCode) throw new Error('INDEX_REQUIRED');
      const description = payload?.description ? String(payload.description).trim() : null;
      const station = payload?.station ? String(payload.station).trim() : null;
      const { data, error } = await supabaseAdmin
        .from('raport_zmianowy_items')
        .insert({
          id: randomUUID(),
          session_id: sessionId,
          index_code: indexCode,
          description,
          station,
          created_at: new Date().toISOString()
        })
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapRaportZmianowyItem(data);
    }
    case 'updateRaportZmianowyItem': {
      const itemId = String(payload?.itemId ?? '').trim();
      if (!itemId) throw new Error('NOT_FOUND');
      const updates: Record<string, unknown> = {};
      if (payload?.station !== undefined) {
        const station = payload.station ? String(payload.station).trim() : '';
        updates.station = station || null;
      }
      if (payload?.description !== undefined) {
        const description = payload.description ? String(payload.description).trim() : '';
        updates.description = description || null;
      }
      if (payload?.indexCode !== undefined) {
        const indexCode = String(payload.indexCode ?? '').trim();
        if (!indexCode) throw new Error('INDEX_REQUIRED');
        updates.index_code = indexCode;
      }
      if (Object.keys(updates).length === 0) throw new Error('EMPTY');
      const { data, error } = await supabaseAdmin
        .from('raport_zmianowy_items')
        .update(updates)
        .eq('id', itemId)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapRaportZmianowyItem(data);
    }
    case 'addRaportZmianowyEntry': {
      const itemId = String(payload?.itemId ?? '').trim();
      const note = payload?.note ? String(payload.note).trim() : '';
      const authorName = getActorName(currentUser);
      const authorId = currentUser.id;
      if (!itemId) throw new Error('NOT_FOUND');
      if (!note) throw new Error('NOTE_REQUIRED');
      const now = new Date().toISOString();
      const { data, error } = await supabaseAdmin
        .from('raport_zmianowy_entries')
        .insert({
          id: randomUUID(),
          item_id: itemId,
          note,
          created_at: now,
          author_id: authorId,
          author_name: authorName,
          edited_at: null,
          edited_by_id: null,
          edited_by_name: null
        })
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapRaportZmianowyEntry(data);
    }
    case 'updateRaportZmianowyEntry': {
      const entryId = String(payload?.entryId ?? '').trim();
      const note = payload?.note ? String(payload.note).trim() : '';
      if (!entryId) throw new Error('NOT_FOUND');
      if (!note) throw new Error('NOTE_REQUIRED');
      const updates: Record<string, unknown> = {
        note,
        edited_at: new Date().toISOString(),
        edited_by_id: currentUser.id,
        edited_by_name: getActorName(currentUser)
      };
      const { data, error } = await supabaseAdmin
        .from('raport_zmianowy_entries')
        .update(updates)
        .eq('id', entryId)
        .select('*')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return mapRaportZmianowyEntry(data);
    }
    case 'removeRaportZmianowyEntry': {
      const entryId = String(payload?.entryId ?? '').trim();
      if (!entryId) throw new Error('NOT_FOUND');
      const { data, error } = await supabaseAdmin
        .from('raport_zmianowy_entries')
        .delete()
        .eq('id', entryId)
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('NOT_FOUND');
      return;
    }
    case 'getWarehouses': {
      await ensureWarehouseInventoryStructure();
      const warehouses = await fetchWarehouses();
      return warehouses
        .filter(
          (item) =>
            isWarehouseInScope(item, 'PRZEMIALY') && item.isActive && item.includeInSpis
        )
        .sort((a, b) => a.orderNo - b.orderNo);
    }
    case 'getWarehousesAdmin': {
      const scope = normalizeWarehouseAdminScope(payload?.scope);
      const warehouses = await fetchWarehouses();
      return [...warehouses]
        .filter((warehouse) => isWarehouseInScope(warehouse, scope))
        .sort((a, b) => a.orderNo - b.orderNo);
    }
    case 'getWarehouse': {
      const id = String(payload?.id ?? '');
      if (!id) return null;
      const { data, error } = await supabaseAdmin
        .from('warehouses')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (error) throw error;
      return data ? mapWarehouse(data) : null;
    }
    case 'getLocation': {
      const id = String(payload?.id ?? '');
      if (!id) return null;
      const { data, error } = await supabaseAdmin
        .from('locations')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (error) throw error;
      return data ? mapLocation(data) : null;
    }
    case 'getMaterials': {
      return fetchMaterials();
    }
    default:
      throw new Error('UNKNOWN_ACTION');
  }
};

export async function POST(request: NextRequest) {
  return withTrafficSource(request, handlePOST);
}

async function handlePOST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (!auth.user) {
      const response = NextResponse.json({ code: auth.code }, { status: 401 });
      if (auth.code === 'SESSION_EXPIRED') {
        clearSessionCookie(response);
      }
      return response;
    }

    const body = (await request.json().catch(() => ({}))) as { action?: string; payload?: any };
    const action = body.action ?? '';
    if (!action) {
      return NextResponse.json({ code: 'UNKNOWN_ACTION' }, { status: 400 });
    }
    ensureActionAccess(action, auth.user, body.payload);
    return await withActualTrafficAction(action, async () => {
      const data = await handleAction(action, body.payload, auth.user);
      await writeAuditLog(action, body.payload, data, auth.user);
      return NextResponse.json(data ?? null);
    });
  } catch (error) {
    const code = errorCodeFromError(error);
    const status = statusCodeFromError(code);
    return NextResponse.json({ code }, { status });
  }
}

