import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { userApi } from '@/services/endpoints';
import type { Preferences, Theme } from '@/types';
import { ME_KEY, useAuth } from './AuthContext';

interface ThemeState {
  theme: Theme;
  resolved: 'light' | 'dark';
  setTheme: (t: Theme) => void;
}

const ThemeContext = createContext<ThemeState | null>(null);

const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)').matches;
const readLocal = (): Theme => {
  const t = localStorage.getItem('theme');
  return t === 'LIGHT' || t === 'DARK' || t === 'SYSTEM' ? t : 'SYSTEM';
};

/** Theme is stored in the database (UserPreferences) and mirrored to localStorage to avoid a flash on load. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const { user, preferences } = useAuth();
  const qc = useQueryClient();
  const [theme, setThemeState] = useState<Theme>(readLocal);
  const [sysDark, setSysDark] = useState(systemDark);

  // Adopt the theme saved in the database once the user is known.
  useEffect(() => {
    if (preferences?.theme) setThemeState(preferences.theme);
  }, [preferences?.theme]);

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setSysDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolved: 'light' | 'dark' = theme === 'SYSTEM' ? (sysDark ? 'dark' : 'light') : theme === 'DARK' ? 'dark' : 'light';

  useEffect(() => {
    document.documentElement.classList.toggle('dark', resolved === 'dark');
    localStorage.setItem('theme', theme);
  }, [resolved, theme]);

  const setTheme = useCallback(
    (t: Theme) => {
      setThemeState(t);
      if (!user) return;
      userApi
        .updatePreferences({ theme: t })
        .then(({ preferences: p }) =>
          qc.setQueryData(ME_KEY, (old: { preferences: Preferences } | null) => (old ? { ...old, preferences: p } : old)),
        )
        .catch(() => toast.error('Could not save your theme preference.'));
    },
    [user, qc],
  );

  return <ThemeContext.Provider value={{ theme, resolved, setTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
