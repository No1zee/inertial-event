'use client';

import { useEffect } from 'react';
import { useLocalDataStore } from '@/lib/stores/localDataStore';
import { usePreferencesStore } from '@/lib/stores/preferencesStore';
import { initializeTheme, useThemeStore, Theme } from '@/lib/stores/themeStore';

export function DashboardClientInit() {
  const migrate = useLocalDataStore((state) => state.migrateLegacyData);

  useEffect(() => {
    const prefTheme = usePreferencesStore.getState().theme;
    const storedTheme = prefTheme || useLocalDataStore.getState().globalPreferences.theme;
    if (storedTheme) {
      useThemeStore.getState().setTheme(storedTheme as Theme);
    } else {
      initializeTheme();
    }

    migrate();
  }, [migrate]);

  return null;
}
