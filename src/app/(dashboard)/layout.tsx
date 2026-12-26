import dynamic from 'next/dynamic';
import { Suspense } from 'react';
import { Navbar } from '@/components/layout/Navbar';
import { CinematicRail } from '@/components/layout/CinematicRail';
import { DashboardClientInit } from '@/components/layout/DashboardClientInit';
import { CinematicReveal } from '@/components/layout/CinematicReveal';
import { GlobalPlayerBar } from '@/components/player/GlobalPlayerBar';
import { DashboardLayout as BaseDashboardLayout } from '@/components/layout/DashboardLayout';

import { DashboardOverlays } from '@/components/layout/DashboardOverlays';

export default function DashboardLayout({ children, modal }: { children: React.ReactNode; modal: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-transparent text-foreground overflow-x-hidden selection:bg-primary/30">
      <DashboardClientInit />
      <DashboardOverlays />

      <CinematicRail />
      
      <CinematicReveal>
        <BaseDashboardLayout>
          <Navbar />
          <main className="flex-1 w-full pb-20 md:pb-12">
            <Suspense
              fallback={
                <div className="min-h-[60vh] flex items-center justify-center">
                  <div className="w-10 h-10 border-2 border-primary/20 border-t-primary rounded-full animate-spin" />
                </div>
              }
            >
              {children}
            </Suspense>
          </main>
        </BaseDashboardLayout>
        {modal}
      </CinematicReveal>

      <GlobalPlayerBar />
    </div>
  );
}
