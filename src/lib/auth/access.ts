import type {
  AppUser,
  PreparationMaterialAccess,
  WarehouseAccess,
  WarehouseKey,
  WarehouseRole,
  WarehouseTab,
  PaintTapePermissionKey,
  PaintTapePermissions
} from '@/lib/api/types';
import { PRODUCTION_TEAMS, type ProductionTeam } from '@/lib/utils/productionTeamComments';
import { isProductionCompletableTeam } from '@/lib/utils/productionWorkProgress';

export const PRODUCTION_PREPARATION_TEAM_KEYS = PRODUCTION_TEAMS;

export const PRODUCTION_PREPARATION_TEAM_LABELS: Record<ProductionTeam, string> = {
  mechanics: 'Mechanik',
  process: 'Inżynier procesu',
  distribution: 'Rozdzielca',
  graphics: 'Grafik',
  technician: 'Technik uruchomienia',
  additional: 'Informacja dodatkowa'
};

export const PRZEMIALY_TABS: WarehouseTab[] = [
  'dashboard',
  'spis',
  'spis-oryginalow',
  'przesuniecia',
  'raporty',
  'kartoteka',
  'wymieszane',
  'suszarki'
];

export const CZESCI_TABS: WarehouseTab[] = ['pobierz', 'uzupelnij', 'stany', 'historia'];
export const RAPORT_ZMIANOWY_TABS: WarehouseTab[] = ['raport-zmianowy'];
export const RAPORT_BRAKOWOSCI_TABS: WarehouseTab[] = ['raport-brakowosci'];
export const BILANS_PRZEZBROJEN_TABS: WarehouseTab[] = ['bilans-przezbrojen'];
export const PRZYGOTOWANIE_PRODUKCJI_TABS: WarehouseTab[] = ['przygotowanie-produkcji'];
export const ZAPOTRZEBOWANIE_HALI_TABS: WarehouseTab[] = ['zapotrzebowanie-hali'];
export const PLANOWANIE_ZAPOTRZEBOWANIA_TABS: WarehouseTab[] = ['planowanie-zapotrzebowania'];
export const FARBY_TASMY_TABS: WarehouseTab[] = ['rozliczanie-farb-tasm'];
export const PAINT_TAPE_PERMISSION_KEYS: PaintTapePermissionKey[] = [
  'create',
  'open',
  'details',
  'accounting',
  'accounted',
  'celebration',
  'inventoryComments'
];
export const DEFAULT_PAINT_TAPE_PERMISSIONS: PaintTapePermissions = {
  create: true,
  open: true,
  details: true,
  accounting: true,
  accounted: true,
  celebration: true,
  inventoryComments: false
};
export const ERP_TRANSFERS_TABS: WarehouseTab[] = [
  'erp-magazynier',
  'erp-rozdzielca',
  'erp-rozdzielca-zmianowy',
  'erp-wypisz-dokument',
  'erp-historia-dokumentow'
];

export const WAREHOUSE_TABS_BY_KEY: Record<WarehouseKey, WarehouseTab[]> = {
  PRZEMIALY: PRZEMIALY_TABS,
  FARBY_TASMY: FARBY_TASMY_TABS,
  CZESCI: CZESCI_TABS,
  RAPORT_ZMIANOWY: RAPORT_ZMIANOWY_TABS,
  RAPORT_BRAKOWOSCI: RAPORT_BRAKOWOSCI_TABS,
  BILANS_PRZEZBROJEN: BILANS_PRZEZBROJEN_TABS,
  PRZYGOTOWANIE_PRODUKCJI: PRZYGOTOWANIE_PRODUKCJI_TABS,
  ZAPOTRZEBOWANIE_HALI: ZAPOTRZEBOWANIE_HALI_TABS,
  PLANOWANIE_ZAPOTRZEBOWANIA: PLANOWANIE_ZAPOTRZEBOWANIA_TABS,
  PRZESUNIECIA_ERP: ERP_TRANSFERS_TABS
};

export const isHeadAdmin = (user: AppUser | null | undefined) =>
  Boolean(user?.role === 'HEAD_ADMIN');

export const isWarehouseAdmin = (
  user: AppUser | null | undefined,
  warehouse: WarehouseKey
) =>
  Boolean(
    isHeadAdmin(user) ||
      (warehouse === 'PRZYGOTOWANIE_PRODUKCJI' &&
        user?.access?.warehouses?.PRZYGOTOWANIE_PRODUKCJI?.admin) ||
      (user?.role === 'ADMIN' &&
        (user?.access?.warehouses?.[warehouse]?.admin ||
          (warehouse === 'FARBY_TASMY' && user?.access?.warehouses?.PRZEMIALY?.admin)))
  );

const hasLegacyPaintTapeAccess = (user: AppUser | null | undefined) => {
  if (!user) return false;
  if (isHeadAdmin(user)) return true;
  const warehouses = user.access?.warehouses ?? {};
  if (warehouses.FARBY_TASMY) return true;
  if (user.role === 'ADMIN' && warehouses.PRZEMIALY?.admin) return true;
  return Boolean(warehouses.PRZEMIALY?.tabs?.includes('spis-oryginalow'));
};

const hasLegacyDefectReportAccess = (user: AppUser | null | undefined) => {
  if (!user) return false;
  if (isHeadAdmin(user)) return true;
  const warehouses = user.access?.warehouses ?? {};
  if (warehouses.RAPORT_BRAKOWOSCI) return true;
  if (user.role === 'ADMIN' && warehouses.PRZEMIALY?.admin) return true;
  return Boolean(warehouses.PRZEMIALY?.tabs?.includes('raporty'));
};

const allWarehouseKeys: WarehouseKey[] = [
  'PRZEMIALY',
  'FARBY_TASMY',
  'CZESCI',
  'RAPORT_ZMIANOWY',
  'RAPORT_BRAKOWOSCI',
  'BILANS_PRZEZBROJEN',
  'PRZYGOTOWANIE_PRODUKCJI',
  'ZAPOTRZEBOWANIE_HALI',
  'PLANOWANIE_ZAPOTRZEBOWANIA',
  'PRZESUNIECIA_ERP'
];

export const getAdminWarehouses = (
  user: AppUser | null | undefined
): WarehouseKey[] => {
  if (!user) return [];
  if (isHeadAdmin(user)) return allWarehouseKeys;
  return Object.entries(user.access?.warehouses ?? {})
    .filter(([key, value]) => Boolean(
      value?.admin && (user.role === 'ADMIN' || key === 'PRZYGOTOWANIE_PRODUKCJI')
    ))
    .map(([key]) => key as WarehouseKey);
};

export const hasAnyAdminAccess = (user: AppUser | null | undefined) => {
  if (!user) return false;
  if (isHeadAdmin(user)) return true;
  return Object.entries(user.access?.warehouses ?? {}).some(([key, entry]) => Boolean(
    entry?.admin && (user.role === 'ADMIN' || key === 'PRZYGOTOWANIE_PRODUKCJI')
  ));
};

export const getRoleLabel = (user: AppUser | null | undefined, warehouse: WarehouseKey | null) => {
  if (!user) return 'Gość';
  if (isHeadAdmin(user)) return 'Head admin';
  if (warehouse && isWarehouseAdmin(user, warehouse)) return 'Administrator';
  return 'Użytkownik';
};

export const getAccessibleWarehouses = (user: AppUser | null | undefined): WarehouseKey[] => {
  if (!user) return [];
  if (isHeadAdmin(user)) return allWarehouseKeys;
  const keys = new Set(Object.keys(user.access?.warehouses ?? {}) as WarehouseKey[]);
  if (hasLegacyPaintTapeAccess(user)) keys.add('FARBY_TASMY');
  if (hasLegacyDefectReportAccess(user)) keys.add('RAPORT_BRAKOWOSCI');
  return [...keys];
};

export const canAccessWarehouse = (
  user: AppUser | null | undefined,
  warehouse: WarehouseKey
) => {
  if (!user) return false;
  if (isHeadAdmin(user)) return true;
  if (warehouse === 'FARBY_TASMY') return hasLegacyPaintTapeAccess(user);
  if (warehouse === 'RAPORT_BRAKOWOSCI') return hasLegacyDefectReportAccess(user);
  return Boolean(user.access?.warehouses?.[warehouse]);
};

export const canSeeTab = (
  user: AppUser | null | undefined,
  warehouse: WarehouseKey,
  tab: WarehouseTab
) => {
  if (!user) return false;
  if (!WAREHOUSE_TABS_BY_KEY[warehouse].includes(tab)) return false;
  if (isHeadAdmin(user) || isWarehouseAdmin(user, warehouse)) return true;
  if (warehouse === 'FARBY_TASMY') {
    if (tab !== 'rozliczanie-farb-tasm') return false;
    return hasLegacyPaintTapeAccess(user);
  }
  if (warehouse === 'RAPORT_BRAKOWOSCI') {
    if (tab !== 'raport-brakowosci') return false;
    return hasLegacyDefectReportAccess(user);
  }
  if (warehouse === 'CZESCI' && tab === 'historia') return false;
  return Boolean(user.access?.warehouses?.[warehouse]?.tabs?.includes(tab));
};

export const isReadOnly = (
  user: AppUser | null | undefined,
  warehouse: WarehouseKey
) => {
  if (!user) return true;
  if (isHeadAdmin(user) || isWarehouseAdmin(user, warehouse)) return false;
  if (warehouse === 'FARBY_TASMY') {
    return (
      user.access?.warehouses?.FARBY_TASMY?.readOnly ??
      user.access?.warehouses?.PRZEMIALY?.readOnly ??
      true
    );
  }
  return user.access?.warehouses?.[warehouse]?.readOnly ?? true;
};

export const canManageProductionPreparation = (
  user: AppUser | null | undefined
) => isWarehouseAdmin(user, 'PRZYGOTOWANIE_PRODUKCJI');

export const normalizeProductionPreparationMaterialAccess = (
  value: unknown
): PreparationMaterialAccess =>
  value === 'read' || value === 'edit' ? value : 'none';

export const getProductionPreparationMaterialAccess = (
  user: AppUser | null | undefined
): PreparationMaterialAccess => {
  if (!user || !canSeeTab(user, 'PRZYGOTOWANIE_PRODUKCJI', 'przygotowanie-produkcji')) {
    return 'none';
  }
  if (canManageProductionPreparation(user)) return 'edit';
  return normalizeProductionPreparationMaterialAccess(
    user.access?.warehouses?.PRZYGOTOWANIE_PRODUKCJI?.preparationMaterialAccess
  );
};

export const canViewProductionPreparationMaterials = (
  user: AppUser | null | undefined
) => getProductionPreparationMaterialAccess(user) !== 'none';

export const canEditProductionPreparationMaterials = (
  user: AppUser | null | undefined
) => getProductionPreparationMaterialAccess(user) === 'edit';

export const getProductionPreparationTeams = (
  user: AppUser | null | undefined
): ProductionTeam[] => {
  if (!user || !canSeeTab(user, 'PRZYGOTOWANIE_PRODUKCJI', 'przygotowanie-produkcji')) {
    return [];
  }
  if (canManageProductionPreparation(user)) return [...PRODUCTION_PREPARATION_TEAM_KEYS];
  const configuredTeams = user.access?.warehouses?.PRZYGOTOWANIE_PRODUKCJI?.preparationTeams;
  if (!Array.isArray(configuredTeams)) return [];
  const allowedTeams = new Set<ProductionTeam>(PRODUCTION_PREPARATION_TEAM_KEYS);
  return [...new Set(configuredTeams)].filter((team): team is ProductionTeam => allowedTeams.has(team));
};

export const canCompleteProductionPreparationTeam = (
  user: AppUser | null | undefined,
  team: ProductionTeam
) => isProductionCompletableTeam(team) && getProductionPreparationTeams(user).includes(team);

export const getPaintTapePermissions = (
  user: AppUser | null | undefined
): PaintTapePermissions => {
  if (!user) {
    return {
      create: false,
      open: false,
      details: false,
      accounting: false,
      accounted: false,
      celebration: false,
      inventoryComments: false
    };
  }
  if (isHeadAdmin(user) || isWarehouseAdmin(user, 'FARBY_TASMY')) {
    return {
      ...DEFAULT_PAINT_TAPE_PERMISSIONS,
      inventoryComments: isHeadAdmin(user) || user.access?.paintTapePermissions?.inventoryComments === true
    };
  }
  if (!canSeeTab(user, 'FARBY_TASMY', 'rozliczanie-farb-tasm')) {
    return {
      create: false,
      open: false,
      details: false,
      accounting: false,
      accounted: false,
      celebration: false,
      inventoryComments: false
    };
  }
  const raw = user.access?.paintTapePermissions;
  if (!raw) return { ...DEFAULT_PAINT_TAPE_PERMISSIONS };
  return {
    create: raw.create !== false,
    open: raw.open !== false,
    details: raw.details !== false,
    accounting: raw.accounting !== false,
    accounted: raw.accounted ?? raw.accounting !== false,
    celebration: raw.celebration !== false,
    inventoryComments: raw.inventoryComments === true
  };
};

export const canUsePaintTapePermission = (
  user: AppUser | null | undefined,
  permission: PaintTapePermissionKey
) => {
  if (!user) return false;
  if (isReadOnly(user, 'FARBY_TASMY')) return false;
  return getPaintTapePermissions(user)[permission];
};

export const getRolePreset = (
  warehouse: WarehouseKey,
  role: WarehouseRole
): WarehouseAccess => {
  if (warehouse === 'CZESCI') {
    if (role === 'PODGLAD') {
      return { role, readOnly: true, tabs: ['stany'], admin: false };
    }
    return { role, readOnly: false, tabs: ['pobierz', 'uzupelnij', 'stany'], admin: false };
  }
  if (warehouse === 'RAPORT_ZMIANOWY') {
    if (role === 'PODGLAD') {
      return { role, readOnly: true, tabs: RAPORT_ZMIANOWY_TABS, admin: false };
    }
    return { role, readOnly: false, tabs: RAPORT_ZMIANOWY_TABS, admin: false };
  }
  if (warehouse === 'RAPORT_BRAKOWOSCI') {
    if (role === 'PODGLAD') {
      return { role, readOnly: true, tabs: RAPORT_BRAKOWOSCI_TABS, admin: false };
    }
    return { role, readOnly: false, tabs: RAPORT_BRAKOWOSCI_TABS, admin: false };
  }
  if (warehouse === 'BILANS_PRZEZBROJEN') {
    if (role === 'PODGLAD') {
      return { role, readOnly: true, tabs: BILANS_PRZEZBROJEN_TABS, admin: false };
    }
    return { role, readOnly: false, tabs: BILANS_PRZEZBROJEN_TABS, admin: false };
  }
  if (warehouse === 'PRZYGOTOWANIE_PRODUKCJI') {
    return {
      role,
      readOnly: true,
      tabs: PRZYGOTOWANIE_PRODUKCJI_TABS,
      admin: false,
      preparationTeams: [],
      preparationMaterialAccess: 'none'
    };
  }
  if (warehouse === 'ZAPOTRZEBOWANIE_HALI') {
    return { role, readOnly: true, tabs: [...ZAPOTRZEBOWANIE_HALI_TABS], admin: false };
  }
  if (warehouse === 'PLANOWANIE_ZAPOTRZEBOWANIA') {
    if (role === 'PODGLAD') {
      return { role, readOnly: true, tabs: PLANOWANIE_ZAPOTRZEBOWANIA_TABS, admin: false };
    }
    return { role, readOnly: false, tabs: PLANOWANIE_ZAPOTRZEBOWANIA_TABS, admin: false };
  }
  if (warehouse === 'FARBY_TASMY') {
    if (role === 'PODGLAD') {
      return { role, readOnly: true, tabs: FARBY_TASMY_TABS, admin: false };
    }
    return { role, readOnly: false, tabs: FARBY_TASMY_TABS, admin: false };
  }
  if (warehouse === 'PRZESUNIECIA_ERP') {
    if (role === 'PODGLAD') {
      return { role, readOnly: true, tabs: ERP_TRANSFERS_TABS, admin: false };
    }
    return { role, readOnly: false, tabs: ERP_TRANSFERS_TABS, admin: false };
  }

  if (role === 'ROZDZIELCA') {
    return { role, readOnly: false, tabs: PRZEMIALY_TABS, admin: false };
  }
  if (role === 'MECHANIK') {
    return {
      role,
      readOnly: true,
      tabs: ['dashboard', 'raporty', 'kartoteka', 'suszarki', 'spis-oryginalow'],
      admin: false
    };
  }
  return {
    role,
    readOnly: true,
    tabs: ['dashboard', 'raporty', 'kartoteka', 'wymieszane', 'suszarki', 'spis-oryginalow'],
    admin: false
  };
};

export const getWarehouseLabel = (warehouse: WarehouseKey | null) => {
  if (warehouse === 'CZESCI') return 'Magazyn części zamiennych';
  if (warehouse === 'PRZEMIALY')
    return 'Zarządzanie przemiałami i przygotowaniem produkcji';
  if (warehouse === 'FARBY_TASMY') return 'Rozliczanie farb i rozcieńczalników';
  if (warehouse === 'RAPORT_ZMIANOWY') return 'Raport zmianowy';
  if (warehouse === 'RAPORT_BRAKOWOSCI') return 'Raport brakowości';
  if (warehouse === 'BILANS_PRZEZBROJEN') return 'Bilans przezbrojeń';
  if (warehouse === 'PRZYGOTOWANIE_PRODUKCJI') return 'Przygotowanie produkcji';
  if (warehouse === 'ZAPOTRZEBOWANIE_HALI') return 'Zapotrzebowanie hali';
  if (warehouse === 'PLANOWANIE_ZAPOTRZEBOWANIA') return 'Planowanie zapotrzebowania';
  if (warehouse === 'PRZESUNIECIA_ERP') return 'Przesunięcia magazynowe ERP';
  return 'Magazyn';
};

