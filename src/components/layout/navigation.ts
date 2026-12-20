import type { AppRole } from '../../types/enums';
import { BRAND } from '../../lib/brand';
import {
  BarChart3,
  Bike,
  ChefHat,
  Gift,
  Flame,
  Landmark,
  LayoutDashboard,
  PackageCheck,
  PackagePlus,
  QrCode,
  Receipt,
  ReceiptText,
  Settings,
  ShieldCheck,
  Users,
  Utensils,
} from 'lucide-react';

export type ActiveTab = 'waiter' | 'tables' | 'kds' | 'cashier' | 'delivery' | 'menu' | 'whatsapp' | 'products' | 'master' | 'finance' | 'fiscal' | 'loyalty' | 'reports' | 'stock' | 'audit' | 'team' | 'settings';

export const PAGE_TITLES: Record<ActiveTab, string> = {
  master: 'Visão geral',
  loyalty: 'Fidelidade',
  finance: 'Financeiro',
  fiscal: 'Notas fiscais',
  reports: 'Relatórios',
  waiter: 'Salão',
  tables: 'Salão',
  kds: 'Produção',
  cashier: 'Caixa',
  delivery: 'Delivery',
  menu: 'Cardápio digital',
  whatsapp: 'WhatsApp',
  products: 'Produtos',
  stock: 'Estoque',
  audit: 'Auditoria',
  team: 'Equipe',
  settings: 'Configurações',
};

export const NAVIGATION_GROUPS = [
  {
    label: 'Operação',
    items: [
      { id: 'master', icon: LayoutDashboard },
      { id: 'waiter', icon: Utensils },
      { id: 'delivery', icon: Bike },
      { id: 'kds', icon: BRAND.id === 'pontox' ? ChefHat : Flame },
      { id: 'cashier', icon: Receipt },
      { id: 'stock', icon: PackageCheck },
    ],
  },
  {
    label: 'Administração',
    items: [
      { id: 'finance', icon: Landmark },
      { id: 'fiscal', icon: ReceiptText },
      { id: 'loyalty', icon: Gift },
      { id: 'reports', icon: BarChart3 },
      { id: 'products', icon: PackagePlus },
      { id: 'menu', icon: QrCode },
      { id: 'team', icon: Users },
      { id: 'audit', icon: ShieldCheck },
      { id: 'settings', icon: Settings },
    ],
  },
] satisfies { label: string; items: { id: ActiveTab; icon: typeof LayoutDashboard }[] }[];

const ALL_TABS = Object.keys(PAGE_TITLES) as ActiveTab[];

/** Telas que cada papel pode acessar (a primeira é a tela inicial). */
export const ROLE_TABS: Record<AppRole, ActiveTab[]> = {
  MASTER: ['master', ...ALL_TABS.filter((t) => t !== 'master')],
  GERENTE: ['master', 'waiter', 'tables', 'delivery', 'kds', 'cashier', 'stock', 'finance', 'fiscal', 'loyalty', 'reports', 'products', 'menu', 'team', 'audit', 'settings', 'whatsapp'],
  CAIXA: ['cashier', 'waiter', 'tables', 'delivery', 'menu', 'loyalty'],
  CHURRASQUEIRA: ['kds', 'stock'],
  COZINHA: ['kds', 'stock'],
  BAR: ['kds', 'stock'],
  ENTREGADOR: ['delivery'],
  GARCOM: ['waiter', 'tables'],
};

export function tabsForRole(role: AppRole): ActiveTab[] {
  // Sanduba do Del: tem Notas fiscais e não mostra Auditoria (pedido do dono, 19/12; os registros continuam sendo gravados)
  // Fidelidade (20/12) também é só do Sanduba
  const hidden: ActiveTab[] = BRAND.id === 'pontox' ? ['audit'] : ['fiscal', 'loyalty'];
  return (ROLE_TABS[role] ?? []).filter((tab) => !hidden.includes(tab));
}
