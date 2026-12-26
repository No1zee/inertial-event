'use client';

import React, { useEffect } from 'react';
import { useLayoutState, useLayoutActions } from '@/lib/stores/uiStore';

interface CinematicRevealProps {
  children: React.ReactNode;
}

export const CinematicReveal: React.FC<CinematicRevealProps> = ({ children }) => {
  const { hasInitialized } = useLayoutState();
  const { setHasInitialized } = useLayoutActions();

  useEffect(() => {
    if (!hasInitialized) {
      setHasInitialized(true);
    }
  }, [hasInitialized, setHasInitialized]);

  return <div className="w-full min-h-screen">{children}</div>;
};
