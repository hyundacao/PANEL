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
  RegrindCatalogErpComparison,
  MaterialCatalogImportResult,
  MaterialImportResult,
  MaterialLocationsMap,
  MaterialTotal,
  MixedMaterial,
  MonthlyDelta,
  MonthlyMaterialBreakdown,
  OriginalInventoryCatalogEntry,
  OriginalInventoryCatalogImportResult,
  OriginalInventoryErpSnapshotEntry,
  OriginalInventoryErpSnapshotImportResult,
  OriginalInventoryEntry,
  OriginalInventoryGrindTask,
  OriginalInventorySiloConfig,
  OriginalInventorySiloEntry,
  PaintTapeInventoryCatalogItem,
  PaintTapeInventoryCategory,
  PaintTapeInventoryData,
  PaintTapeInventoryComment,
  SavePaintTapeInventoryComment,
  PaintTapeInventoryEntry,
  PaintTapeInventorySession,
  PaintTapeSettlement,
  PaintTapeTechnologyUsage,
  PermissionGroup,
  PeriodReport,
  ReportRow,
  Role,
  RaportZmianowyEntry,
  RaportZmianowyEntryLog,
  RaportZmianowyItem,
  RaportZmianowySession,
  RaportZmianowySessionData,
  SparePart,
  SparePartHistory,
  Transfer,
  TransferKind,
  WarehouseTransferDocument,
  WarehouseTransferDocumentDetails,
  WarehouseTransferDocumentSummary,
  WarehouseTransferItemIssue,
  WarehouseTransferItemPriority,
  WarehouseTransferItemReceipt,
  UserAccess,
  Warehouse,
  YearlyReport
} from './types';
import { trafficHeaders } from '../supabase/trafficWindow.mjs';
import { formatDate } from '../utils/format';
import { withOriginalInventorySearchTimeout } from '../utils/originalInventorySearchTimeout';

const apiRequest = async <T,>(path: string, options?: RequestInit): Promise<T> => {
  const response = await fetch(path, {
    ...options,
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers ?? {})
    }
  });
  if (!response.ok) {
    let code = 'UNKNOWN';
    try {
      const data = await response.json();
      if (data?.code) code = String(data.code);
    } catch {
      // ignore
    }
    if (
      typeof window !== 'undefined' &&
      (code === 'UNAUTHORIZED' || code === 'SESSION_EXPIRED')
    ) {
      window.dispatchEvent(new CustomEvent('apka:auth-expired'));
    }
    throw new Error(code);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return response.json() as Promise<T>;
};

const appRequest = async <T,>(
  action: string,
  payload?: unknown,
  signal?: AbortSignal
): Promise<T> =>
  apiRequest<T>('/api/app', {
    method: 'POST',
    cache: 'no-store',
    signal,
    headers: trafficHeaders(action),
    body: JSON.stringify({ action, payload })
  });

export type ErpPushStatus = {
  enabled: boolean;
  configured: boolean;
  publicKey: string | null;
};

export type ErpPushPreferences = {
  warehousemanSourceWarehouses?: string[] | null;
  dispatcherTargetLocations?: string[] | null;
};

export type WarehouseAdminScope = 'PRZEMIALY' | 'ERP';

export const getErpPushStatus = async (): Promise<ErpPushStatus> =>
  apiRequest('/api/push/status', { cache: 'no-store' });

export const subscribeErpPush = async (
  subscription: PushSubscriptionJSON,
  preferences?: ErpPushPreferences
): Promise<{ enabled: boolean }> =>
  apiRequest('/api/push/subscribe', {
    method: 'POST',
    body: JSON.stringify(preferences ? { subscription, preferences } : { subscription })
  });

export const unsubscribeErpPush = async (
  endpoint?: string
): Promise<{ enabled: boolean }> =>
  apiRequest('/api/push/unsubscribe', {
    method: 'POST',
    body: JSON.stringify(endpoint ? { endpoint } : {})
  });

export const getDashboard = async (date: string): Promise<DashboardSummary[]> =>
  appRequest('getDashboard', { date });

export const getLocationsOverview = async (
  warehouseId: string,
  date: string
): Promise<LocationOverview[]> => appRequest('getLocationsOverview', { warehouseId, date });

export const getLocationDetail = async (
  _warehouseId: string,
  locationId: string,
  date: string
): Promise<LocationDetailItem[]> => appRequest('getLocationDetail', { locationId, date });

export const upsertEntry = async (payload: {
  locationId: string;
  materialId: string;
  qty: number;
  comment?: string;
}) => appRequest('upsertEntry', payload);

export const addInventoryMeasure = async (payload: {
  locationId: string;
  materialId: string;
  qty: number;
  comment?: string;
}) => appRequest('addInventoryMeasure', payload);

export const updateInventoryMeasure = async (payload: {
  locationId: string;
  materialId: string;
  measurementId: string;
  qty: number;
  comment?: string;
}) => appRequest('updateInventoryMeasure', payload);

export const deleteInventoryMeasure = async (payload: {
  locationId: string;
  materialId: string;
  measurementId: string;
}) => appRequest('deleteInventoryMeasure', payload);

export const confirmNoChangeEntry = async (payload: {
  locationId: string;
  materialId: string;
}) => appRequest('confirmNoChangeEntry', payload);

export const confirmNoChangeLocation = async (locationId: string) =>
  appRequest('confirmNoChangeLocation', { locationId });

export const closeSpis = async () => appRequest('closeSpis');

export const getReports = async (): Promise<ReportRow[]> => appRequest('getReports');

export const getCatalog = async (): Promise<Material[]> => appRequest('getCatalog');

export const getRegrindCatalogErpComparison = async (): Promise<RegrindCatalogErpComparison> =>
  appRequest('getRegrindCatalogErpComparison');

export const getCatalogs = async (): Promise<MaterialCatalog[]> => appRequest('getCatalogs');

export const getTotalsHistory = async (days = 30): Promise<InventoryTotalPoint[]> =>
  appRequest('getTotalsHistory', { days });

export const getMonthlyDelta = async (): Promise<MonthlyDelta> =>
  appRequest('getMonthlyDelta');

export const getDashboardMonthStats = async (from: string, to: string): Promise<DashboardMonthStats> =>
  appRequest('getDashboardMonthStats', { from, to });

export const getMonthlyMaterialBreakdown = async (): Promise<MonthlyMaterialBreakdown> =>
  appRequest('getMonthlyMaterialBreakdown');

export const getDailyHistory = async (): Promise<DailyTotals[]> => appRequest('getDailyHistory');

export const getPeriodReport = async (from: string, to: string): Promise<PeriodReport> =>
  appRequest('getPeriodReport', { from, to });

export const getYearlyReport = async (from: string, to: string): Promise<YearlyReport> =>
  appRequest('getYearlyReport', { from, to });

export const getCurrentMaterialTotals = async (
  scope: 'stats' | 'all' | 'company' = 'stats'
): Promise<MaterialTotal[]> => appRequest('getCurrentMaterialTotals', { scope });

export const getMaterialLocations = async (): Promise<MaterialLocationsMap> =>
  appRequest('getMaterialLocations');

export const getTopCatalogTotal = async (): Promise<CatalogTotal> =>
  appRequest('getTopCatalogTotal');

export const addMaterial = async (payload: {
  name: string;
  catalogId?: string | null;
  catalogName?: string;
  code?: string;
}): Promise<Material> => appRequest('addMaterial', payload);

export const addMaterialBulk = async (payload: {
  items: Array<{ name: string; catalogName?: string }>;
}): Promise<MaterialImportResult> => appRequest('addMaterialBulk', payload);

export const addCatalog = async (payload: { name: string }): Promise<MaterialCatalog> =>
  appRequest('addCatalog', payload);

export const addMaterialCatalogBulk = async (payload: {
  items: Array<{ name: string }>;
}): Promise<MaterialCatalogImportResult> => appRequest('addMaterialCatalogBulk', payload);

export const removeMaterial = async (materialId: string): Promise<void> =>
  appRequest('removeMaterial', { materialId });

export const removeCatalog = async (
  payload: string | { catalogId: string; force?: boolean }
): Promise<void> => {
  if (typeof payload === 'string') {
    return appRequest('removeCatalog', { catalogId: payload });
  }
  return appRequest('removeCatalog', payload);
};

export const updateMaterialCatalog = async (payload: {
  materialId: string;
  catalogId: string | null;
}): Promise<Material> => appRequest('updateMaterialCatalog', payload);

export const updateMaterial = async (payload: {
  materialId: string;
  name?: string;
  catalogId?: string | null;
}): Promise<Material> => appRequest('updateMaterial', payload);

export const addWarehouse = async (payload: {
  name: string;
  orderNo?: number;
  includeInSpis?: boolean;
  includeInStats?: boolean;
  scope?: WarehouseAdminScope;
}): Promise<Warehouse> => appRequest('addWarehouse', payload);

export const updateWarehouse = async (payload: {
  id: string;
  name?: string;
  orderNo?: number;
  includeInSpis?: boolean;
  includeInStats?: boolean;
  scope?: WarehouseAdminScope;
}): Promise<Warehouse> => appRequest('updateWarehouse', payload);

export const removeWarehouse = async (
  id: string,
  scope?: WarehouseAdminScope
): Promise<Warehouse> =>
  appRequest('removeWarehouse', scope ? { id, scope } : { id });

export const addLocation = async (payload: {
  warehouseId: string;
  name: string;
  type: Location['type'];
  orderNo?: number;
  scope?: WarehouseAdminScope;
}): Promise<Location> => appRequest('addLocation', payload);

export const updateLocation = async (payload: {
  id: string;
  name?: string;
  orderNo?: number;
  scope?: WarehouseAdminScope;
}): Promise<Location> => appRequest('updateLocation', payload);

export const removeLocation = async (
  id: string,
  scope?: WarehouseAdminScope
): Promise<Location> =>
  appRequest('removeLocation', scope ? { id, scope } : { id });

export const getAudit = async (): Promise<AuditEvent[]> => appRequest('getAudit');

export const getLocations = async (): Promise<LocationOption[]> => appRequest('getLocations');

export const getLocationsAdmin = async (scope?: WarehouseAdminScope): Promise<Location[]> =>
  appRequest('getLocationsAdmin', scope ? { scope } : undefined);

export const getTransfers = async (dateKey?: string): Promise<Transfer[]> =>
  appRequest('getTransfers', { dateKey });

export const cancelTransfer = async (id: string): Promise<Transfer> =>
  appRequest('cancelTransfer', { id });

export const addTransfer = async (payload: {
  kind: TransferKind;
  materialId: string;
  qty: number;
  fromLocationId?: string;
  toLocationId?: string;
  partner?: string;
  note?: string;
}): Promise<Transfer> => appRequest('addTransfer', payload);

export const getWarehouseTransferDocuments = async (): Promise<WarehouseTransferDocumentSummary[]> =>
  appRequest('getWarehouseTransferDocuments');

export const getWarehouseTransferDocument = async (
  documentId: string
): Promise<WarehouseTransferDocumentDetails> =>
  appRequest('getWarehouseTransferDocument', { documentId });

export const getErpTargetLocations = async (): Promise<ErpTargetLocation[]> =>
  appRequest('getErpTargetLocations');

export const addErpTargetLocation = async (payload: {
  name: string;
  orderNo?: number;
}): Promise<ErpTargetLocation> => appRequest('addErpTargetLocation', payload);

export const updateErpTargetLocation = async (payload: {
  id: string;
  name?: string;
  orderNo?: number;
}): Promise<ErpTargetLocation> => appRequest('updateErpTargetLocation', payload);

export const removeErpTargetLocation = async (payload: {
  id: string;
}): Promise<ErpTargetLocation> => appRequest('removeErpTargetLocation', payload);

export const createWarehouseTransferDocument = async (payload: {
  documentNumber: string;
  sourceWarehouse?: string;
  targetWarehouse?: string;
  note?: string;
  items: Array<{
    lineNo?: number;
    priority?: WarehouseTransferItemPriority;
    indexCode: string;
    indexCode2?: string;
    name: string;
    batch?: string;
    location?: string;
    unit?: string;
    plannedQty: number;
    note?: string;
  }>;
}): Promise<WarehouseTransferDocumentDetails> =>
  appRequest('createWarehouseTransferDocument', payload);

export const addWarehouseTransferItemIssue = async (payload: {
  documentId: string;
  itemId: string;
  qty: number;
  note?: string;
}): Promise<WarehouseTransferItemIssue> =>
  appRequest('addWarehouseTransferItemIssue', payload);

export const updateWarehouseTransferItemIssue = async (payload: {
  documentId: string;
  itemId: string;
  issueId: string;
  qty: number;
  note?: string;
}): Promise<WarehouseTransferItemIssue> =>
  appRequest('updateWarehouseTransferItemIssue', payload);

export const removeWarehouseTransferItemIssue = async (payload: {
  documentId: string;
  itemId: string;
  issueId: string;
}): Promise<void> => appRequest('removeWarehouseTransferItemIssue', payload);

export const addWarehouseTransferItemReceipt = async (payload: {
  documentId: string;
  itemId: string;
  qty: number;
  note?: string;
}): Promise<WarehouseTransferItemReceipt> =>
  appRequest('addWarehouseTransferItemReceipt', payload);

export const updateWarehouseTransferItemReceipt = async (payload: {
  documentId: string;
  itemId: string;
  receiptId: string;
  qty: number;
  note?: string;
}): Promise<WarehouseTransferItemReceipt> =>
  appRequest('updateWarehouseTransferItemReceipt', payload);

export const removeWarehouseTransferItemReceipt = async (payload: {
  documentId: string;
  itemId: string;
  receiptId: string;
}): Promise<void> => appRequest('removeWarehouseTransferItemReceipt', payload);

export const closeWarehouseTransferDocument = async (payload: {
  documentId: string;
}): Promise<WarehouseTransferDocument> =>
  appRequest('closeWarehouseTransferDocument', payload);

export const markWarehouseTransferDocumentIssued = async (payload: {
  documentId: string;
}): Promise<WarehouseTransferDocument> =>
  appRequest('markWarehouseTransferDocumentIssued', payload);

export const requestWarehouseTransferPackage = async (payload: {
  documentId: string;
}): Promise<WarehouseTransferDocument> =>
  appRequest('requestWarehouseTransferPackage', payload);

export const removeWarehouseTransferDocument = async (payload: {
  documentId: string;
}): Promise<void> => appRequest('removeWarehouseTransferDocument', payload);

export const getInventoryAdjustments = async (): Promise<InventoryAdjustment[]> =>
  appRequest('getInventoryAdjustments');

export const applyInventoryAdjustment = async (payload: {
  locationId: string;
  materialId: string;
  qty: number;
  note?: string;
}): Promise<InventoryAdjustment> => appRequest('applyInventoryAdjustment', payload);

export const getMixedMaterials = async (): Promise<MixedMaterial[]> =>
  appRequest('getMixedMaterials');

export const addMixedMaterial = async (payload: {
  name: string;
  qty: number;
  locationId: string;
}): Promise<MixedMaterial> => appRequest('addMixedMaterial', payload);

export const removeMixedMaterial = async (payload: {
  name: string;
  qty: number;
  locationId: string;
}): Promise<MixedMaterial> => appRequest('removeMixedMaterial', payload);

export const deleteMixedMaterial = async (id: string): Promise<void> =>
  appRequest('deleteMixedMaterial', { id });

export const transferMixedMaterial = async (payload: {
  name: string;
  fromLocationId: string;
  toLocationId: string;
  qty: number;
}): Promise<{ from: MixedMaterial; to: MixedMaterial }> =>
  appRequest('transferMixedMaterial', payload);

export const getDryers = async (): Promise<Dryer[]> => appRequest('getDryers');

export const addDryer = async (payload: {
  name: string;
  orderNo?: number;
  isActive?: boolean;
}): Promise<Dryer> => appRequest('addDryer', payload);

export const updateDryer = async (payload: {
  id: string;
  name?: string;
  orderNo?: number;
  isActive?: boolean;
  materialId?: string | null;
}): Promise<Dryer> => appRequest('updateDryer', payload);

export const removeDryer = async (id: string): Promise<Dryer> =>
  appRequest('removeDryer', { id });

export const setDryerMaterial = async (payload: {
  id: string;
  materialId: string | null;
}): Promise<Dryer> => appRequest('setDryerMaterial', payload);

export const getUsers = async (): Promise<AppUser[]> =>
  apiRequest('/api/users', { cache: 'no-store' });

export const addUser = async (payload: {
  name: string;
  username: string;
  password: string;
  role: Role;
  access?: UserAccess;
  groupIds?: string[];
}): Promise<AppUser> =>
  apiRequest('/api/users', {
    method: 'POST',
    body: JSON.stringify(payload)
  });

export const updateUser = async (payload: {
  id: string;
  name?: string;
  username?: string;
  password?: string;
  role?: Role;
  access?: UserAccess;
  groupIds?: string[];
  isActive?: boolean;
}): Promise<AppUser> =>
  apiRequest(`/api/users/${payload.id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload)
  });

export const getPermissionGroups = async (): Promise<PermissionGroup[]> =>
  apiRequest('/api/permission-groups', { cache: 'no-store' });

export const addPermissionGroup = async (payload: {
  name: string;
  description?: string | null;
  access?: UserAccess;
  isActive?: boolean;
}): Promise<PermissionGroup> =>
  apiRequest('/api/permission-groups', {
    method: 'POST',
    body: JSON.stringify(payload)
  });

export const updatePermissionGroup = async (payload: {
  id: string;
  name?: string;
  description?: string | null;
  access?: UserAccess;
  isActive?: boolean;
}): Promise<PermissionGroup> =>
  apiRequest(`/api/permission-groups/${payload.id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload)
  });

export const removePermissionGroup = async (id: string): Promise<PermissionGroup> =>
  apiRequest(`/api/permission-groups/${id}`, {
    method: 'DELETE'
  });

export const removeUser = async (id: string): Promise<AppUser> =>
  apiRequest(`/api/users/${id}`, {
    method: 'DELETE'
  });

export const authenticateUser = async (payload: {
  username: string;
  password: string;
  rememberMe?: boolean;
}): Promise<AppUser> =>
  apiRequest('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload)
  });

export const changeOwnPassword = async (payload: {
  currentPassword: string;
  newPassword: string;
}): Promise<{ ok: boolean }> =>
  apiRequest('/api/auth/password', {
    method: 'POST',
    body: JSON.stringify(payload)
  });

export const logoutUser = async (): Promise<void> =>
  apiRequest('/api/auth/logout', {
    method: 'POST'
  });

export const getCurrentSessionUser = async (): Promise<AppUser> =>
  apiRequest('/api/auth/session', {
    cache: 'no-store'
  });

export const getSpareParts = async (): Promise<SparePart[]> => appRequest('getSpareParts');

export const getSparePartHistory = async (): Promise<SparePartHistory[]> =>
  appRequest('getSparePartHistory');

export const getOriginalInventoryPalletSets = async (): Promise<import('@/lib/planowanie-zapotrzebowania/palletSets').PalletSet[]> =>
  appRequest('getOriginalInventoryPalletSets', { catalogRefreshToken: originalInventoryCatalogRefreshToken });

export const addOriginalInventoryPalletSet = async (payload: {
  batchId: string; setId: string; fingerprint: string; count: number; dateKey: string; warehouseId: string;
}): Promise<OriginalInventoryEntry[]> => appRequest('addOriginalInventoryPalletSet', payload);

export const updateOriginalInventoryPalletSet = async (payload: {
  batchId: string; count: number; warehouseId: string;
}): Promise<OriginalInventoryEntry[]> => appRequest('updateOriginalInventoryPalletSet', payload);

export const removeOriginalInventoryPalletSet = async (batchId: string): Promise<void> =>
  appRequest('removeOriginalInventoryPalletSet', { batchId });

export const getOriginalInventory = async (dateKey?: string, retainedOnly = false): Promise<OriginalInventoryEntry[]> =>
  appRequest('getOriginalInventory', { dateKey, retainedOnly, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, catalogRefreshToken: originalInventoryCatalogRefreshToken });

export const getOriginalInventoryReportHistory = (
  scope: import('../utils/originalInventoryReadWindow').ReportHistoryScope, limit: 4 | 60, signal?: AbortSignal
): Promise<import('../utils/originalInventoryReadWindow').InventoryComparisons> =>
  appRequest('getOriginalInventoryReportHistory', { ...scope, limit }, signal);

export const getOriginalInventoryReportOptions = (signal?: AbortSignal): Promise<{ name: string; unit: string }[]> =>
  appRequest('getOriginalInventoryReportOptions', {}, signal);

let originalInventoryCatalogRefreshToken: string | undefined;

export const getOriginalInventoryCatalog = async (): Promise<OriginalInventoryCatalogEntry[]> =>
  appRequest('getOriginalInventoryCatalog', { catalogRefreshToken: originalInventoryCatalogRefreshToken });

export const getOriginalInventoryCatalogRestrictions = async (): Promise<{ blockedNames: string[]; blockedCatalogIds: string[] }> =>
  appRequest('getOriginalInventoryCatalogRestrictions', { catalogRefreshToken: originalInventoryCatalogRefreshToken });

const notifyOriginalCatalogChanged = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('apka:catalog-updated'));
};

export const searchOriginalInventoryCatalog = async (
  query: string,
  limit = 24,
  signal?: AbortSignal,
  onlyIndex2 = false,
  inventoriedNames: readonly string[] = [],
  allowMissingIndex2 = false
): Promise<OriginalInventoryCatalogEntry[]> =>
  withOriginalInventorySearchTimeout(requestSignal => appRequest<OriginalInventoryCatalogEntry[]>(
    'searchOriginalInventoryCatalog', { query, limit, ...(onlyIndex2 ? { onlyIndex2: true } : {}),
      ...(onlyIndex2 && allowMissingIndex2 ? { allowMissingIndex2: true } : {}),
      ...(inventoriedNames.length ? { inventoriedNames } : {}), catalogRefreshToken: originalInventoryCatalogRefreshToken }, requestSignal), signal);

export const resolveOriginalInventoryCatalogMaterial = async (
  name: string,
  unit: string,
  signal?: AbortSignal,
  indexCode?: string | null
): Promise<OriginalInventoryCatalogEntry | null> =>
  appRequest('resolveOriginalInventoryCatalogMaterial', { name, unit, indexCode, catalogRefreshToken: originalInventoryCatalogRefreshToken }, signal);

export const getOriginalInventorySilosConfig = async (): Promise<OriginalInventorySiloConfig[]> =>
  appRequest('getOriginalInventorySilosConfig', { catalogRefreshToken: originalInventoryCatalogRefreshToken });

export const upsertOriginalInventorySiloConfig = async (payload: {
  id?: string;
  name: string;
  chamber: string;
  materialName: string;
  warehouseId?: string | null;
  percentKg: number;
  hopperKg: number;
  isActive: boolean;
  orderNo: number;
}): Promise<OriginalInventorySiloConfig> => appRequest('upsertOriginalInventorySiloConfig', payload);

export const removeOriginalInventorySiloConfig = async (id: string): Promise<void> =>
  appRequest('removeOriginalInventorySiloConfig', { id });

export const getOriginalInventorySiloEntries = async (
  dateKey: string
): Promise<OriginalInventorySiloEntry[]> => appRequest('getOriginalInventorySiloEntries', { dateKey });

export const saveOriginalInventorySiloEntry = async (payload: {
  configId: string;
  dateKey: string;
  percent: number;
  hopperPresent: boolean;
}): Promise<OriginalInventorySiloEntry> => appRequest('saveOriginalInventorySiloEntry', payload);

export const saveOriginalInventoryFixedDeviceEntry = async (payload: {
  deviceId: string;
  dateKey: string;
  qty: number;
}): Promise<OriginalInventoryEntry> => appRequest('saveOriginalInventoryFixedDeviceEntry', payload);

export const getOriginalInventoryGrindTasks = async (): Promise<OriginalInventoryGrindTask[]> =>
  appRequest('getOriginalInventoryGrindTasks', { catalogRefreshToken: originalInventoryCatalogRefreshToken });

export const addOriginalInventoryGrindTask = async (payload: {
  materialName: string;
  targetMaterialName?: string;
  qty: number;
  unit?: string;
  sourceReportDate?: string;
}): Promise<OriginalInventoryGrindTask[]> => appRequest('addOriginalInventoryGrindTask', payload);

export const removeOriginalInventoryGrindTask = async (id: string): Promise<string> =>
  appRequest('removeOriginalInventoryGrindTask', { id });

export const removeOriginalInventoryGrindTasks = async (ids: string[]): Promise<string[]> =>
  appRequest('removeOriginalInventoryGrindTasks', { ids });

export const updateOriginalInventoryGrindTaskTargets = async (payload: {
  ids: string[];
  targetMaterialName: string;
}): Promise<OriginalInventoryGrindTask[]> => appRequest('updateOriginalInventoryGrindTaskTargets', payload);

export const completeOriginalInventoryGrindTask = async (
  id: string
): Promise<OriginalInventoryGrindTask> =>
  appRequest('completeOriginalInventoryGrindTask', { id });

export const completeOriginalInventoryGrindTasks = async (
  ids: string[]
): Promise<OriginalInventoryGrindTask[]> =>
  appRequest('completeOriginalInventoryGrindTasks', { ids });

export const reopenOriginalInventoryGrindTasks = async (
  ids: string[]
): Promise<OriginalInventoryGrindTask[]> =>
  appRequest('reopenOriginalInventoryGrindTasks', { ids });

export const getOriginalInventoryCatalogFromErp = async (): Promise<OriginalInventoryCatalogEntry[]> =>
  appRequest('getOriginalInventoryCatalogFromErp');

export const getOriginalInventoryErpSnapshot = async (
  snapshotDate: string
): Promise<OriginalInventoryErpSnapshotEntry[]> =>
  appRequest('getOriginalInventoryErpSnapshot', { snapshotDate, catalogRefreshToken: originalInventoryCatalogRefreshToken });

export const getOriginalInventoryErpSnapshotsByDates = async (
  snapshotDates: string[]
): Promise<OriginalInventoryErpSnapshotEntry[]> =>
  appRequest('getOriginalInventoryErpSnapshotsByDates', { snapshotDates, catalogRefreshToken: originalInventoryCatalogRefreshToken });

export const addOriginalInventory = async (payload: {
  warehouseId: string;
  name: string;
  qty: number;
  unit: string;
  indexCode?: string | null;
  indexCode2?: string | null;
  location?: string;
  note?: string;
  at?: string;
  dateKey?: string;
  user?: string;
}): Promise<OriginalInventoryEntry> => appRequest('addOriginalInventory', payload);

export const addOriginalInventoryCatalog = async (payload: {
  name: string;
  unit: string;
  indexCode?: string | null;
  indexCode2?: string | null;
  warehouseCode?: string | null;
}): Promise<OriginalInventoryCatalogEntry> =>
  appRequest('addOriginalInventoryCatalog', payload);

export const addOriginalInventoryCatalogBulk = async (payload: {
  items: Array<{
    name: string;
    unit?: string;
    indexCode?: string | null;
    indexCode2?: string | null;
    warehouseCode?: string | null;
  }>;
}): Promise<OriginalInventoryCatalogImportResult> => {
  const result = await appRequest<OriginalInventoryCatalogImportResult>('addOriginalInventoryCatalogBulk', payload);
  originalInventoryCatalogRefreshToken = result.catalogRefreshToken;
  notifyOriginalCatalogChanged();
  return result;
};

export const importOriginalInventoryCatalogFile = async (
  file: File
): Promise<OriginalInventoryCatalogImportResult> => {
  const formData = new FormData();
  formData.append('file', file);

  const response = await fetch('/api/original-inventory-catalog/import', {
    method: 'POST',
    credentials: 'same-origin',
    body: formData
  });

  if (!response.ok) {
    let code = 'UNKNOWN';
    try {
      const data = await response.json();
      if (data?.code) code = String(data.code);
    } catch {
      // ignore
    }
    if (
      typeof window !== 'undefined' &&
      (code === 'UNAUTHORIZED' || code === 'SESSION_EXPIRED')
    ) {
      window.dispatchEvent(new CustomEvent('apka:auth-expired'));
    }
    throw new Error(code);
  }

  const result = await response.json() as OriginalInventoryCatalogImportResult;
  originalInventoryCatalogRefreshToken = result.catalogRefreshToken;
  notifyOriginalCatalogChanged();
  return result;
};

export const importOriginalInventoryErpSnapshotFile = async (
  file: File,
  snapshotDate: string
): Promise<OriginalInventoryErpSnapshotImportResult> => {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('snapshotDate', snapshotDate);

  const response = await fetch('/api/original-inventory-erp-snapshot/import', {
    method: 'POST',
    credentials: 'same-origin',
    body: formData
  });

  if (!response.ok) {
    let code = 'UNKNOWN';
    try {
      const data = await response.json();
      if (data?.code) code = String(data.code);
    } catch {
      // ignore
    }
    if (
      typeof window !== 'undefined' &&
      (code === 'UNAUTHORIZED' || code === 'SESSION_EXPIRED')
    ) {
      window.dispatchEvent(new CustomEvent('apka:auth-expired'));
    }
    throw new Error(code);
  }

  const result = await response.json() as OriginalInventoryErpSnapshotImportResult;
  originalInventoryCatalogRefreshToken = result.catalogRefreshToken;
  notifyOriginalCatalogChanged();
  return result;
};

export const removeOriginalInventoryErpSnapshot = async (snapshotDate: string): Promise<void> =>
  appRequest('removeOriginalInventoryErpSnapshot', { snapshotDate });

export const updateOriginalInventory = async (payload: {
  id: string;
  qty: number;
  warehouseId: string;
}): Promise<OriginalInventoryEntry> => appRequest('updateOriginalInventory', payload);

export const removeOriginalInventory = async (entryId: string) =>
  appRequest('removeOriginalInventory', { entryId });

export const removeOriginalInventoryCatalog = async (catalogId: string) =>
  appRequest('removeOriginalInventoryCatalog', { catalogId });

export const getPaintTapeSettlements = async (): Promise<PaintTapeSettlement[]> =>
  appRequest('getPaintTapeSettlements');

export const getPaintTapeInventory = async (
  dateKey: string
): Promise<PaintTapeInventoryData> => appRequest('getPaintTapeInventory', { dateKey });

export const savePaintTapeInventoryEntry = async (payload: {
  dateKey: string;
  catalogItemId: string;
  qty: number;
  location?: string;
  note?: string;
}): Promise<{
  entry: PaintTapeInventoryEntry;
  session: PaintTapeInventorySession;
}> => appRequest('savePaintTapeInventoryEntry', payload);

export const removePaintTapeInventoryEntry = async (entryId: string): Promise<{
  session: PaintTapeInventorySession;
}> => appRequest('removePaintTapeInventoryEntry', { entryId });

export const updatePaintTapeInventoryEntry = async (payload: {
  entryId: string;
  qty: number;
}): Promise<PaintTapeInventoryEntry> =>
  appRequest('updatePaintTapeInventoryEntry', payload);

export const addPaintTapeInventoryCatalogItem = async (payload: {
  itemIndex: string;
  itemCode?: string;
  name: string;
  category: PaintTapeInventoryCategory;
  unit: string;
}): Promise<PaintTapeInventoryCatalogItem> =>
  appRequest('addPaintTapeInventoryCatalogItem', payload);

export const getPaintTapeInventoryCatalogAdmin = async (): Promise<
  PaintTapeInventoryCatalogItem[]
> => appRequest('getPaintTapeInventoryCatalogAdmin');

export const getPaintTapeInventorySessionsAdmin = async (): Promise<
  PaintTapeInventorySession[]
> => appRequest('getPaintTapeInventorySessionsAdmin');

export const setPaintTapeInventoryCatalogItemActive = async (payload: {
  id: string;
  isActive: boolean;
}): Promise<PaintTapeInventoryCatalogItem> =>
  appRequest('setPaintTapeInventoryCatalogItemActive', payload);

export const removePaintTapeInventorySession = async (
  sessionId: string
): Promise<{ id: string; inventoryDate: string }> =>
  appRequest('removePaintTapeInventorySession', { sessionId });

export const getPaintTapeInventoryComments = async (sessionId: string): Promise<PaintTapeInventoryComment[]> =>
  appRequest('getPaintTapeInventoryComments', { sessionId });

export const savePaintTapeInventoryComment = async (input: SavePaintTapeInventoryComment): Promise<PaintTapeInventoryComment> =>
  appRequest('savePaintTapeInventoryComment', input);

export const closePaintTapeInventorySession = async (
  dateKey: string
): Promise<PaintTapeInventorySession> =>
  appRequest('closePaintTapeInventorySession', { dateKey });

export const reopenPaintTapeInventorySession = async (
  dateKey: string
): Promise<PaintTapeInventorySession> =>
  appRequest('reopenPaintTapeInventorySession', { dateKey });

export const getPaintTapeTechnologyUsages = async (): Promise<PaintTapeTechnologyUsage[]> =>
  appRequest('getPaintTapeTechnologyUsages');

export const upsertPaintTapeTechnologyUsages = async (payload: {
  entries: Array<{
    indexCode: string;
    itemName?: string;
    usagePerPiece: number;
    unit?: string;
  }>;
}): Promise<{ imported: number }> => appRequest('upsertPaintTapeTechnologyUsages', payload);

export const getProductionDetailSuggestions = async (): Promise<string[]> =>
  appRequest('getProductionDetailSuggestions');

export const createPaintTapeSettlement = async (payload: {
  orderNumber?: string;
  detailName: string;
  itemName: string;
  itemIndexCode?: string | null;
  unit?: string;
  startQty: number;
  warehouseIssuedQty?: number;
  createdAt?: string;
}): Promise<PaintTapeSettlement> => appRequest('createPaintTapeSettlement', payload);

export const updatePaintTapeSettlement = async (payload: {
  id: string;
  orderNumber?: string;
  detailName?: string;
  itemName?: string;
  itemIndexCode?: string | null;
  unit?: string;
  startQty?: number;
  warehouseIssuedQty?: number;
  endQty?: number | null;
  producedQty?: number | null;
  orderNote?: string | null;
  usageCheckNote?: string | null;
  productionCompletedAt?: string | null;
  completeProduction?: boolean;
  reopen?: boolean;
  moveToOpen?: boolean;
  accounted?: boolean;
}): Promise<PaintTapeSettlement> => appRequest('updatePaintTapeSettlement', payload);

export const addPaintTapeSettlementIssue = async (payload: {
  settlementId: string;
  qty: number;
}): Promise<PaintTapeSettlement> => appRequest('addPaintTapeSettlementIssue', payload);

export const removePaintTapeSettlement = async (id: string): Promise<void> =>
  appRequest('removePaintTapeSettlement', { id });

export const addSparePart = async (payload: {
  code: string;
  name: string;
  unit: string;
  qty?: number;
  location?: string;
}): Promise<SparePart> => appRequest('addSparePart', payload);

export const updateSparePart = async (payload: {
  id: string;
  code?: string;
  name?: string;
  unit?: string;
  location?: string;
}): Promise<SparePart> => appRequest('updateSparePart', payload);

export const removeSparePart = async (id: string): Promise<SparePart> =>
  appRequest('removeSparePart', { id });

export const setSparePartQty = async (payload: {
  partId: string;
  qty: number;
  user?: string;
  note?: string;
}): Promise<SparePart> => appRequest('setSparePartQty', payload);

export const adjustSparePart = async (payload: {
  partId: string;
  qty: number;
  kind: 'IN' | 'OUT';
  user?: string;
  note?: string;
}): Promise<SparePart> => appRequest('adjustSparePart', payload);

export const getWarehouses = async (): Promise<Warehouse[]> => appRequest('getWarehouses');

export const getWarehousesAdmin = async (scope?: WarehouseAdminScope): Promise<Warehouse[]> =>
  appRequest('getWarehousesAdmin', scope ? { scope } : undefined);

export const getWarehouse = async (id: string): Promise<Warehouse | null> =>
  appRequest('getWarehouse', { id });

export const getLocation = async (id: string): Promise<Location | null> =>
  appRequest('getLocation', { id });

export const getMaterials = async (): Promise<Material[]> => appRequest('getMaterials');

export const getTodayKey = () => formatDate(new Date());

export const getRaportZmianowySessions = async (
  dateKey?: string
): Promise<RaportZmianowySession[]> =>
  appRequest('getRaportZmianowySessions', dateKey ? { dateKey } : undefined);

export const getRaportZmianowySession = async (
  sessionId: string
): Promise<RaportZmianowySessionData> =>
  appRequest('getRaportZmianowySession', { sessionId });

export const getRaportZmianowyEntries = async (payload: {
  from?: string;
  to?: string;
  indexCode?: string;
  station?: string;
}): Promise<RaportZmianowyEntryLog[]> => appRequest('getRaportZmianowyEntries', payload);

export const createRaportZmianowySession = async (payload: {
  dateKey?: string;
  planSheet: string;
  fileName?: string | null;
  createdBy?: string;
  items?: Array<{
    indexCode: string;
    description?: string | null;
    station?: string | null;
  }>;
}): Promise<RaportZmianowySessionData> =>
  appRequest('createRaportZmianowySession', payload);

export const removeRaportZmianowySession = async (sessionId: string): Promise<void> =>
  appRequest('removeRaportZmianowySession', { sessionId });

export const addRaportZmianowyItem = async (payload: {
  sessionId: string;
  indexCode: string;
  description?: string | null;
  station?: string | null;
}): Promise<RaportZmianowyItem> => appRequest('addRaportZmianowyItem', payload);

export const updateRaportZmianowyItem = async (payload: {
  itemId: string;
  indexCode?: string;
  station?: string | null;
  description?: string | null;
}): Promise<RaportZmianowyItem> => appRequest('updateRaportZmianowyItem', payload);

export const addRaportZmianowyEntry = async (payload: {
  itemId: string;
  note: string;
  authorId?: string | null;
  authorName?: string;
}): Promise<RaportZmianowyEntry> => appRequest('addRaportZmianowyEntry', payload);

export const updateRaportZmianowyEntry = async (payload: {
  entryId: string;
  note: string;
  editedById?: string | null;
  editedByName?: string | null;
}): Promise<RaportZmianowyEntry> => appRequest('updateRaportZmianowyEntry', payload);

export const removeRaportZmianowyEntry = async (entryId: string): Promise<void> =>
  appRequest('removeRaportZmianowyEntry', { entryId });
