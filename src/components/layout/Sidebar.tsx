'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  LayoutGrid,
  ClipboardList,
  ClipboardCheck,
  ListTodo,
  FileText,
  Layers,
  UsersRound,
  Shield,
  ArrowLeftRight,
  Shuffle,
  Wind,
  LogOut,
  History,
  Droplets,
  Settings2,
  Factory,
  FileCheck2,
  RotateCcw,
  Moon,
  Sun
} from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { withProductionPlanDate } from '@/lib/utils/productionPlanDate';
import { useUiStore } from '@/lib/store/ui';
import {
  canSeeTab,
  canViewProductionPreparationMaterials,
  getAccessibleWarehouses,
  getRoleLabel,
  getWarehouseLabel,
  isWarehouseAdmin
} from '@/lib/auth/access';
import type { WarehouseKey, WarehouseTab } from '@/lib/api/types';
import type { ProductionTeam } from '@/lib/utils/productionTeamComments';
import { logoutUser } from '@/lib/api';

type NavItem = {
  label: string;
  href: string;
  icon: typeof LayoutGrid;
  tab?: WarehouseTab;
  requiresAdmin?: boolean;
  requiresMaterialAccess?: boolean;
  preparationTeams?: ProductionTeam[];
};

const navItemsPrzemialy: NavItem[] = [
  { label: 'Pulpit', href: '/dashboard', icon: LayoutGrid, tab: 'dashboard' },
  { label: 'Spis przemiałów', href: '/spis', icon: ClipboardList, tab: 'spis' },
  {
    label: 'Przesunięcia przemiałowe',
    href: '/przesuniecia',
    icon: ArrowLeftRight,
    tab: 'przesuniecia'
  },
  { label: 'Raporty', href: '/raporty', icon: FileText, tab: 'raporty' },
  { label: 'Stany magazynowe', href: '/kartoteka', icon: Layers, tab: 'kartoteka' },
  { label: 'Suszarki', href: '/suszarki', icon: Wind, tab: 'suszarki' },
  { label: 'Wymieszane tworzywa', href: '/wymieszane', icon: Shuffle, tab: 'wymieszane' },
  {
    label: 'Zarządzanie Modułem',
    href: '/przemialy/zarzadzanie',
    icon: Shield,
    requiresAdmin: true
  }
];

const navItemsCzesci: NavItem[] = [
  { label: 'Start', href: '/czesci', icon: LayoutGrid },
  { label: 'Stany magazynowe', href: '/czesci/stany', icon: Layers, tab: 'stany' },
  { label: 'Historia', href: '/czesci/historia', icon: History, tab: 'historia' },
  { label: 'Zarządzanie modułem', href: '/czesci/zarzadzanie', icon: Shield, requiresAdmin: true }
];

const navItemsRaport: NavItem[] = [
  { label: 'Raport zmianowy', href: '/raport-zmianowy', icon: FileText, tab: 'raport-zmianowy' }
];

const navItemsRaportBrakowosci: NavItem[] = [
  { label: 'Raport brakowości', href: '/raport-brakowosci', icon: FileText, tab: 'raport-brakowosci' }
];

const navItemsBilans: NavItem[] = [
  { label: 'Bilans przezbrojeń', href: '/bilans-przezbrojen', icon: UsersRound, tab: 'bilans-przezbrojen' }
];

const navItemsFarbyTasmy: NavItem[] = [
  {
    label: 'Rozliczanie farb i rozcieńczalników',
    href: '/rozliczanie-farb-rozcienczalnikow',
    icon: Droplets,
    tab: 'rozliczanie-farb-tasm'
  },
  {
    label: 'Spis farb i taśm',
    href: '/spis-farb-tasm',
    icon: ClipboardCheck,
    tab: 'rozliczanie-farb-tasm'
  },
  {
    label: 'Zarządzanie spisem',
    href: '/spis-farb-tasm/zarzadzanie',
    icon: Settings2,
    requiresAdmin: true
  }
];

const navItemsZapotrzebowanieHali: NavItem[] = [
  { label: 'Zapotrzebowanie hali', href: '/zapotrzebowanie-hali', icon: ClipboardList, tab: 'zapotrzebowanie-hali' }
];

const navItemsPrzygotowanieProdukcji: NavItem[] = [
  { label: 'Plan zmian', href: '/przygotowanie-produkcji', icon: ClipboardList, preparationTeams: ['mechanics'] },
  { label: 'Moje zadania', href: '/przygotowanie-produkcji?view=personal', icon: ListTodo },
  { label: 'Plan pracy — technologia', href: '/przygotowanie-produkcji?view=work-plan-technology', icon: ClipboardCheck, preparationTeams: ['mechanics', 'process', 'graphics'] },
  { label: 'Plan pracy — przygotowanie produkcji', href: '/przygotowanie-produkcji?view=work-plan-preparation', icon: ClipboardCheck, preparationTeams: ['distribution', 'technician', 'additional'] },
  { label: 'Rozpiska materiałowa', href: '/przygotowanie-produkcji?view=material', icon: Layers, requiresMaterialAccess: true },
  { label: 'Historia planów', href: '/przygotowanie-produkcji?view=history', icon: History, requiresAdmin: true },
  { label: 'Raport prac', href: '/przygotowanie-produkcji?view=report', icon: FileText, requiresAdmin: true },
  { label: 'Zarządzanie', href: '/przygotowanie-produkcji?view=management', icon: Settings2, requiresAdmin: true }
];

const navItemsPlanowanieZapotrzebowania: NavItem[] = [
  { label: 'Plan produkcyjny', href: '/planowanie-zapotrzebowania', icon: ClipboardList, tab: 'planowanie-zapotrzebowania' },
  { label: 'Biblioteka technologii', href: '/planowanie-zapotrzebowania?view=technologie', icon: Factory, tab: 'planowanie-zapotrzebowania' },
  { label: 'Spis rzeczywisty', href: '/planowanie-zapotrzebowania?view=spis', icon: ClipboardCheck, tab: 'planowanie-zapotrzebowania' },
  { label: 'Dokument do wypisania', href: '/planowanie-zapotrzebowania?view=dokument', icon: FileCheck2, tab: 'planowanie-zapotrzebowania' },
  { label: 'Zwroty', href: '/planowanie-zapotrzebowania?view=zwroty', icon: RotateCcw, tab: 'planowanie-zapotrzebowania' },
  { label: 'Ustawienia', href: '/planowanie-zapotrzebowania?view=ustawienia', icon: Settings2, tab: 'planowanie-zapotrzebowania' }
];

export const Sidebar = () => {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { sidebarCollapsed, setSidebarCollapsed, user, logout, activeWarehouse, clearActiveWarehouse, theme, toggleTheme } = useUiStore();
  const isAdminRoute = pathname.startsWith('/admin');
  const warehouse = isAdminRoute ? null : activeWarehouse as WarehouseKey | null;
  const warehouseAdmin = warehouse ? isWarehouseAdmin(user, warehouse) : false;
  const preparationTeamIds = user?.access?.warehouses?.PRZYGOTOWANIE_PRODUKCJI?.preparationTeams ?? [];
  const roleLabel = getRoleLabel(user, warehouse);
  const displayName = user?.name ?? 'Gość';
  const items =
    warehouse === 'CZESCI'
      ? navItemsCzesci
      : warehouse === 'RAPORT_ZMIANOWY'
        ? navItemsRaport
        : warehouse === 'RAPORT_BRAKOWOSCI'
          ? navItemsRaportBrakowosci
          : warehouse === 'BILANS_PRZEZBROJEN'
            ? navItemsBilans
            : warehouse === 'PRZYGOTOWANIE_PRODUKCJI'
              ? navItemsPrzygotowanieProdukcji
            : warehouse === 'ZAPOTRZEBOWANIE_HALI'
              ? navItemsZapotrzebowanieHali
            : warehouse === 'PLANOWANIE_ZAPOTRZEBOWANIA'
              ? navItemsPlanowanieZapotrzebowania
            : warehouse === 'FARBY_TASMY'
              ? navItemsFarbyTasmy
              : navItemsPrzemialy;
  const visibleItems = items.filter((item) => {
    if (!warehouse) return false;
    if (item.requiresAdmin && !warehouseAdmin) {
      return false;
    }
    if (item.requiresMaterialAccess && !canViewProductionPreparationMaterials(user)) {
      return false;
    }
    if (warehouse === 'PRZYGOTOWANIE_PRODUKCJI' && item.preparationTeams && !warehouseAdmin) {
      return item.preparationTeams.some((team) => preparationTeamIds.includes(team));
    }
    if (!item.tab) return true;
    return canSeeTab(user, warehouse, item.tab);
  });
  const canSwitchModule = getAccessibleWarehouses(user).length > 1;
  const warehouseLabel = getWarehouseLabel(warehouse);
  const isActivePath = (href: string) => {
    if (href.startsWith('/planowanie-zapotrzebowania')) {
      const [, query = ''] = href.split('?');
      const requestedView = new URLSearchParams(query).get('view');
      return pathname === '/planowanie-zapotrzebowania' && searchParams.get('view') === requestedView;
    }
    if (href === '/przygotowanie-produkcji') {
      return pathname === href && (!searchParams.get('view') || searchParams.get('view') === 'plan');
    }
    if (href === '/przygotowanie-produkcji?view=personal') {
      return pathname === '/przygotowanie-produkcji' && searchParams.get('view') === 'personal';
    }
    if (href === '/przygotowanie-produkcji?view=material') {
      return pathname === '/przygotowanie-produkcji' && searchParams.get('view') === 'material';
    }
    if (href === '/przygotowanie-produkcji?view=work-plan-technology') {
      const view = searchParams.get('view');
      return pathname === '/przygotowanie-produkcji' && (view === 'work-plan-technology' || view === 'work-plan');
    }
    if (href === '/przygotowanie-produkcji?view=work-plan-preparation') {
      return pathname === '/przygotowanie-produkcji' && searchParams.get('view') === 'work-plan-preparation';
    }
    if (href === '/przygotowanie-produkcji?view=history') {
      return pathname === '/przygotowanie-produkcji' && searchParams.get('view') === 'history';
    }
    if (href === '/przygotowanie-produkcji?view=report') {
      return pathname === '/przygotowanie-produkcji' && searchParams.get('view') === 'report';
    }
    if (href === '/przygotowanie-produkcji?view=management') {
      return pathname === '/przygotowanie-produkcji' && searchParams.get('view') === 'management';
    }
    if (href === '/czesci') return pathname === '/czesci';
    if (href === '/spis') return pathname === '/spis' || pathname.startsWith('/spis/');
    if (href === '/spis-oryginalow') {
      return pathname === '/spis-oryginalow' || pathname.startsWith('/spis-oryginalow/');
    }
    if (href === '/rozliczanie-farb-rozcienczalnikow') {
      return pathname === '/rozliczanie-farb-rozcienczalnikow' || pathname.startsWith('/rozliczanie-farb-rozcienczalnikow/');
    }
    if (href === '/spis-farb-tasm') {
      return pathname === '/spis-farb-tasm';
    }
    if (href === '/spis-farb-tasm/zarzadzanie') {
      return pathname === '/spis-farb-tasm/zarzadzanie';
    }
    if (href === '/przesuniecia') {
      return pathname === '/przesuniecia' || pathname.startsWith('/przesuniecia/');
    }
    return pathname.startsWith(href);
  };
  const panelLabel = isAdminRoute
    ? 'PANEL ADMINISTRATORA'
    : warehouse === 'CZESCI'
      ? 'PANEL MAGAZYNU CZĘŚCI ZAMIENNYCH'
      : warehouse === 'PRZEMIALY'
        ? 'PANEL MAGAZYNU PRZEMIAŁÓW'
        : warehouse === 'FARBY_TASMY'
          ? 'PANEL ROZLICZANIA FARB I ROZCIEŃCZALNIKÓW'
          : warehouse === 'RAPORT_ZMIANOWY'
            ? 'PANEL RAPORTU ZMIANOWEGO'
            : warehouse === 'RAPORT_BRAKOWOSCI'
              ? 'PANEL RAPORTU BRAKOWOŚCI'
              : warehouse === 'BILANS_PRZEZBROJEN'
                ? 'PANEL BILANSU PRZEZBROJEŃ'
                : warehouse === 'PRZYGOTOWANIE_PRODUKCJI'
                  ? 'PANEL PRZYGOTOWANIA PRODUKCJI'
                : warehouse === 'ZAPOTRZEBOWANIE_HALI'
                  ? 'ROZDZIELCA ZMIANOWY'
                : warehouse === 'PLANOWANIE_ZAPOTRZEBOWANIA'
                  ? 'PANEL PLANOWANIA ZAPOTRZEBOWANIA'
                : warehouse === 'PRZESUNIECIA_ERP'
                  ? 'PANEL PRZESUNIĘĆ ERP'
                  : 'PANEL MODUŁU';
  const headerLabel = isAdminRoute ? 'MODUŁY' : warehouseLabel;
  const showHeaderLabel =
    isAdminRoute ||
    (warehouse !== 'CZESCI' && warehouse !== 'PRZEMIALY' && warehouse !== 'FARBY_TASMY');
  const closeOnMobile = () => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(max-width: 767px)').matches) {
      setSidebarCollapsed(true);
    }
  };
  const handleLogout = async () => {
    try {
      await logoutUser();
    } catch {
      // ignore logout transport errors and clear local state anyway
    } finally {
      logout();
    }
  };

  return (
    <aside
      className={cn(
        'fixed left-0 top-0 z-40 hidden h-screen w-64 border-r border-border bg-surface transition-transform duration-200 md:block md:translate-x-0',
        sidebarCollapsed ? 'md:w-20 -translate-x-full md:translate-x-0' : 'translate-x-0'
      )}
    >
      <div className="flex h-full flex-col px-4 py-6">
        <div className="mb-8 flex w-full flex-col items-center justify-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-brand" />
          {!sidebarCollapsed && (
            <div className="text-center">
              {showHeaderLabel && (
                <p className="text-sm font-semibold" style={{ color: 'var(--brand)' }}>
                  {headerLabel}
                </p>
              )}
              <p
                className="text-base font-bold text-center"
                style={{ color: 'var(--brand)' }}
              >
                {panelLabel}
              </p>
            </div>
          )}
        </div>

        <nav className="flex flex-1 flex-col gap-2">
          {visibleItems.map((item) => {
            const active = isActivePath(item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={withProductionPlanDate(item.href, searchParams.get('date'))}
                onClick={closeOnMobile}
                className={cn(
                  'flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold transition hover:bg-[var(--sidebar-item-hover)] hover:text-brandHover',
                  active && 'bg-[var(--sidebar-item-active)]'
                )}
              >
                <span
                  className={cn(
                    'h-8 w-[2px] rounded-full bg-transparent',
                    active && 'bg-brand'
                  )}
                />
                <Icon className="h-4 w-4" style={{ color: active ? 'var(--sidebar-active-text, var(--brand))' : 'var(--sidebar-item-color)' }} />
                {!sidebarCollapsed && (
                  <span style={{ color: active ? 'var(--sidebar-active-text, var(--brand))' : 'var(--sidebar-item-color)' }}>{item.label}</span>
                )}
              </Link>
            );
          })}
          {canSwitchModule && (
            <Link
              href="/magazyny"
              onClick={() => {
                clearActiveWarehouse();
                closeOnMobile();
              }}
              className="flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold transition hover:bg-[var(--sidebar-item-hover)] hover:text-brandHover"
            >
              <span className="h-8 w-[2px] rounded-full bg-transparent" />
              <ArrowLeftRight className="h-4 w-4" style={{ color: 'var(--sidebar-item-color)' }} />
              {!sidebarCollapsed && <span style={{ color: 'var(--sidebar-item-color)' }}>Zmień moduł</span>}
            </Link>
          )}
          <button
            type="button"
            onClick={toggleTheme}
            className="flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold transition hover:bg-[var(--sidebar-item-hover)]"
            aria-label={theme === 'dark' ? 'Włącz motyw pośredni' : 'Włącz ciemny motyw'}
            title={theme === 'dark' ? 'Motyw pośredni' : 'Ciemny motyw'}
            aria-pressed={theme === 'light'}
          >
            <span className="h-8 w-[2px] rounded-full bg-transparent" />
            {theme === 'dark' ? (
              <Sun className="h-4 w-4" style={{ color: 'var(--sidebar-item-color)' }} />
            ) : (
              <Moon className="h-4 w-4" style={{ color: 'var(--sidebar-item-color)' }} />
            )}
            {!sidebarCollapsed && (
              <span style={{ color: 'var(--sidebar-item-color)' }}>
                {theme === 'dark' ? 'Motyw pośredni' : 'Ciemny motyw'}
              </span>
            )}
          </button>
        </nav>

        <div
          className={cn(
            'sidebar-profile-card overflow-hidden rounded-2xl border border-[var(--sidebar-profile-border)] bg-[var(--sidebar-profile-bg)] shadow-[var(--sidebar-profile-shadow)]',
            sidebarCollapsed ? 'p-2' : 'p-3'
          )}
          style={{
            backgroundImage:
              "var(--sidebar-profile-overlay), url('/profil-panel-bg.png')",
            backgroundPosition: 'left center',
            backgroundSize: 'cover'
          }}
        >
          <div className={cn('flex items-center', sidebarCollapsed ? 'justify-center' : 'gap-3')}>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--sidebar-avatar-border)] bg-[image:var(--sidebar-avatar-bg)] text-sm font-black uppercase text-[var(--brand)] shadow-[inset_0_1px_0_rgba(255,255,255,0.10)]">
              {displayName.slice(0, 1) || '?'}
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-[var(--brand)]">{displayName}</p>
                <p className="mt-0.5 truncate text-[11px] font-medium text-dim">{roleLabel}</p>
              </div>
            )}
          </div>
          {!sidebarCollapsed && user && (
            <button
              type="button"
              onClick={handleLogout}
              className="mt-3 flex h-9 w-full items-center justify-center rounded-xl border border-[var(--sidebar-action-border)] bg-[var(--sidebar-action-bg)] text-xs font-semibold text-dim transition hover:border-[rgba(255,122,0,0.28)] hover:bg-[rgba(255,122,0,0.08)] hover:text-title"
            >
              <LogOut className="mr-2 h-3.5 w-3.5" />
              Wyloguj
            </button>
          )}
        </div>
      </div>
    </aside>
  );
};
