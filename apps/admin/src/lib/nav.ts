import type { StaffRole } from '@xcoffee/shared';

export type AdminNavItem = {
  to: string;
  label: string;
  managerOnly?: boolean;
};

export const ADMIN_NAV: AdminNavItem[] = [
  { to: '/pos', label: '吧台接单' },
  { to: '/products', label: '商品管理', managerOnly: true },
  { to: '/options', label: '规格模板', managerOnly: true },
  { to: '/orders', label: '订单退款', managerOnly: true },
  { to: '/analytics', label: '经营看板', managerOnly: true },
  { to: '/settings', label: '门店设置', managerOnly: true },
];

export function navItemsForRole(role: StaffRole): AdminNavItem[] {
  return ADMIN_NAV.filter((item) => !item.managerOnly || role === 'MANAGER');
}

export function canAccessPath(role: StaffRole, pathname: string): boolean {
  const item = ADMIN_NAV.find((n) => n.to === pathname);
  if (!item) return role === 'MANAGER' || pathname === '/pos' || pathname === '/login';
  return !item.managerOnly || role === 'MANAGER';
}
