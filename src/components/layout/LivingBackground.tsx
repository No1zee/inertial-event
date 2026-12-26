'use client';

import React from 'react';

/**
 * Lightweight static ambient background.
 * Uses pure CSS gradients with zero mouse-tracking listeners,
 * zero animated blur filters, and zero runtime JS overhead.
 */
export const LivingBackground: React.FC = () => {
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 -z-50 pointer-events-none bg-background"
      style={{
        backgroundImage:
          'radial-gradient(ellipse 80% 50% at 50% -15%, hsl(var(--primary) / 0.10), transparent 70%)',
      }}
    />
  );
};
