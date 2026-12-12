import { createContext, useCallback, useContext, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '@/services/api';
import { authApi } from '@/services/endpoints';
import type { Preferences, User } from '@/types';

interface AuthState {
  user: User | null;
  preferences: Preferences | null;
  loading: boolean;
  refresh: () => Promise<unknown>;
  logout: () => Promise<void>;
  setUser: (u: User) => void;
}

const AuthContext = createContext<AuthState | null>(null);
export const ME_KEY = ['auth', 'me'];

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        return await authApi.me();
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 5 * 60_000,
    retry: (count, e) => !(e instanceof ApiError && e.status < 500) && count < 2,
  });

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      qc.setQueryData(ME_KEY, null);
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
    }
  }, [qc]);

  const setUser = useCallback(
    (user: User) => qc.setQueryData(ME_KEY, (old: { user: User; preferences: Preferences } | null) => (old ? { ...old, user } : old)),
    [qc],
  );

  return (
    <AuthContext.Provider
      value={{
        user: me.data?.user ?? null,
        preferences: me.data?.preferences ?? null,
        loading: me.isLoading,
        refresh: () => qc.invalidateQueries({ queryKey: ME_KEY }),
        logout,
        setUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
