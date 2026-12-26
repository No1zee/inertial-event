'use client';

import { useRouter } from 'next/navigation';
import { OptimizedImage } from '@/components/ui/OptimizedImage';
import { PROVIDERS } from '@/lib/constants/providers';

export function StudioRail() {
  const router = useRouter();

  return (
    <section className="px-4 sm:px-6 lg:px-10 space-y-2.5 pt-3 pb-1 border-t border-border swiss-hairline rail-deferred">
      <div className="flex items-baseline gap-2.5">
        <h2 className="text-base sm:text-lg font-bold tracking-[-0.02em] text-foreground">
          Studios
        </h2>
        <span className="text-xs text-muted-foreground hidden sm:inline">
          Browse by network &amp; catalog
        </span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5">
        {PROVIDERS.map((studio) => (
          <button
            key={studio.id}
            type="button"
            onClick={() => router.push(`/channel/${studio.id}`)}
            title={studio.name}
            aria-label={studio.name}
            className="relative aspect-16/7 rounded-sm overflow-hidden cursor-pointer group outline-none border border-border bg-card hover:border-foreground/50 transition-colors"
          >
            <div className="absolute inset-0 flex items-center justify-center p-5 sm:p-6">
              <div className="relative w-full h-full flex items-center justify-center">
                <OptimizedImage
                  src={studio.logo}
                  alt={studio.name}
                  fill
                  className="object-contain opacity-90 group-hover:opacity-100 group-hover:scale-105 transition-transform duration-200"
                  sizes="(max-width: 768px) 50vw, 18vw"
                />
              </div>
            </div>
            <div
              className="absolute bottom-0 left-0 right-0 h-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
              style={{ backgroundColor: studio.color }}
            />
          </button>
        ))}
      </div>
    </section>
  );
}
