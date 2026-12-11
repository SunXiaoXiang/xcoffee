import type { StaffRole } from '@xcoffee/shared';

const SESSION_KEY = 'xcoffee.admin.session';
const TOKEN_KEY = 'xcoffee.admin.token';

export interface StaffSessionUser {
  id: string;
  username: string;
  displayName: string;
  role: StaffRole;
  storeId: string;
}

export interface StaffSession {
  token: string;
  user: StaffSessionUser;
}

function isStaffRole(value: unknown): value is StaffRole {
  return value === 'MANAGER' || value === 'BARISTA';
}

function isStaffSessionUser(value: unknown): value is StaffSessionUser {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    typeof v.username === 'string' &&
    typeof v.displayName === 'string' &&
    isStaffRole(v.role) &&
    typeof v.storeId === 'string'
  );
}

export function saveSession(session: StaffSession): void {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function loadSession(): StaffSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof (parsed as StaffSession).token !== 'string' ||
      !isStaffSessionUser((parsed as StaffSession).user)
    ) {
      clearSession();
      return null;
    }
    return parsed as StaffSession;
  } catch {
    clearSession();
    return null;
  }
}

export function clearSession(): void {
  localStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(TOKEN_KEY);
}

/** Phase 2 Task 12: both roles land on POS; manager sidebar arrives in later tasks. */
export function defaultHomePathForRole(_role: StaffRole): '/pos' {
  return '/pos';
}
