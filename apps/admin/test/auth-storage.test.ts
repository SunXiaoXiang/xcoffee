import { afterEach, describe, expect, it } from 'vitest';
import type { StaffRole } from '@xcoffee/shared';
import {
  clearSession,
  defaultHomePathForRole,
  loadSession,
  saveSession,
  type StaffSessionUser,
} from '../src/lib/auth-storage';

const manager: StaffSessionUser = {
  id: 'staff_mgr',
  username: 'admin',
  displayName: '店长',
  role: 'MANAGER' satisfies StaffRole,
  storeId: 'store_default',
};

const barista: StaffSessionUser = {
  id: 'staff_barista',
  username: 'barista',
  displayName: '咖啡师',
  role: 'BARISTA',
  storeId: 'store_default',
};

describe('auth session storage', () => {
  afterEach(() => {
    clearSession();
  });

  it('round-trips token and user through localStorage', () => {
    saveSession({ token: 'abc', user: manager });
    expect(loadSession()).toEqual({ token: 'abc', user: manager });
  });

  it('clears corrupted session payloads', () => {
    localStorage.setItem('xcoffee.admin.session', '{not-json');
    expect(loadSession()).toBeNull();
    expect(localStorage.getItem('xcoffee.admin.session')).toBeNull();
  });

  it('routes barista and manager to /pos by default after login', () => {
    expect(defaultHomePathForRole(barista.role)).toBe('/pos');
    expect(defaultHomePathForRole(manager.role)).toBe('/pos');
  });
});
