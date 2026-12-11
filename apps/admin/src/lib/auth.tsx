import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { apiRequest, clearAuthToken, setAuthToken } from './api';
import {
  clearSession,
  defaultHomePathForRole,
  loadSession,
  saveSession,
  type StaffSession,
  type StaffSessionUser,
} from './auth-storage';

interface LoginResponse {
  token: string;
  user: StaffSessionUser;
}

interface AuthContextValue {
  user: StaffSessionUser | null;
  token: string | null;
  ready: boolean;
  login: (username: string, password: string) => Promise<string>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readInitialSession(): StaffSession | null {
  const session = loadSession();
  if (session) {
    setAuthToken(session.token);
  }
  return session;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<StaffSession | null>(() => readInitialSession());
  const [ready] = useState(true);

  const login = useCallback(async (username: string, password: string) => {
    const data = await apiRequest<LoginResponse>('/api/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    const next: StaffSession = { token: data.token, user: data.user };
    setAuthToken(next.token);
    saveSession(next);
    setSession(next);
    return defaultHomePathForRole(next.user.role);
  }, []);

  const logout = useCallback(() => {
    clearAuthToken();
    clearSession();
    setSession(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user: session?.user ?? null,
      token: session?.token ?? null,
      ready,
      login,
      logout,
    }),
    [session, ready, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
