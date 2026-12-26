'use client';

import dynamic from 'next/dynamic';
import { Suspense } from 'react';

const SearchModal = dynamic(() =>
  import('@/components/layout/SearchModal').then(mod => mod.SearchModal), { ssr: false }
);
const CastCrewModal = dynamic(() =>
  import('@/components/content/CastCrewModal').then(mod => mod.CastCrewModal), { ssr: false }
);

export function DashboardOverlays() {
  return (
    <Suspense fallback={null}>
      <SearchModal />
      <CastCrewModal />
    </Suspense>
  );
}
