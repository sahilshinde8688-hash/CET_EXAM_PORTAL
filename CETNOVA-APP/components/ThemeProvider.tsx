import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';

import { palettes } from '@/constants/theme';
import type { PropsWithChildren } from 'react';
import type { AppPalette, ColorPreference } from '@/constants/theme';

type AppThemeContextValue = {
  colors: AppPalette;
  colorScheme: 'light' | 'dark';
  preference: ColorPreference;
  setPreference: (preference: ColorPreference) => void;
};

const AppThemeContext = createContext<AppThemeContextValue | null>(null);

export function ThemeProvider({ children }: PropsWithChildren) {
  const systemColorScheme = useColorScheme();
  const [preference, setPreference] = useState<ColorPreference>('system');
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const colorScheme = preference === 'system'
    ? isMounted && systemColorScheme === 'dark' ? 'dark' : 'light'
    : preference;
  const value = useMemo(() => ({
    colors: palettes[colorScheme],
    colorScheme,
    preference,
    setPreference,
  }), [colorScheme, preference]);

  return <AppThemeContext.Provider value={value}>{children}</AppThemeContext.Provider>;
}

export function useAppTheme(): AppThemeContextValue {
  const context = useContext(AppThemeContext);
  if (!context) {
    throw new Error('useAppTheme must be used inside ThemeProvider.');
  }
  return context;
}
