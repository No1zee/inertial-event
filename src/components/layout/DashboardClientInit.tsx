'use client';

import { useEffect } from 'react';
import { useLocalDataStore } from '@/lib/stores/localDataStore';
import { initializeTheme, useThemeStore, Theme } from '@/lib/stores/themeStore';

export function DashboardClientInit() {
  const migrate = useLocalDataStore((state) => state.migrateLegacyData);

  useEffect(() => {
    const storedTheme = useLocalDataStore.getState().globalPreferences.theme;
    if (storedTheme) {
      useThemeStore.getState().setTheme(storedTheme as Theme);
    } else {
      initializeTheme();
    }

    migrate();
  }, [migrate]);

  return null;
}
