'use client';

import { useRouter } from 'next/navigation';
import { OptimizedImage } from '@/components/ui/OptimizedImage';
import { PROVIDERS } from '@/lib/constants/providers';

export function StudioRail() {
  const router = useRouter();

  return (
    <section className="px-4 sm:px-6 lg:px-10 space-y-3 py-2">
      <h2 className="text-lg sm:text-xl font-bold tracking-tight text-white">
        Browse by Studio
      </h2>
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
        {PROVIDERS.map((studio) => (
          <button
            key={studio.id}
            type="button"
            onClick={() => router.push(`/channel/${studio.id}`)}
            title={studio.name}
            aria-label={studio.name}
            className="relative aspect-16/7 rounded-2xl overflow-hidden cursor-pointer group outline-none border border-white/10 bg-zinc-900/70 hover:bg-zinc-900 hover:border-white/25 transition-colors focus-visible:ring-2 focus-visible:ring-primary"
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
