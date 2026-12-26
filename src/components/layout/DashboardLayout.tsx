'use client';

import React from 'react';

interface DashboardLayoutProps {
  children: React.ReactNode;
}

export function DashboardLayout({ children }: DashboardLayoutProps) {
  return <div className="flex flex-col min-h-screen overflow-x-hidden">{children}</div>;
}
