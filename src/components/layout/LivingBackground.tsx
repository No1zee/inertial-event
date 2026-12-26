'use client';

import React from 'react';

/**
 * Pure matte background matching the active Swiss theme surface.
 * Zero radial blur blobs, zero runtime JS overhead.
 */
export const LivingBackground: React.FC = () => {
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 -z-50 pointer-events-none bg-background"
    />
  );
};
