'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Content } from '@/lib/types/content';
import { AtmosphericRail } from './AtmosphericRail';
import { cn } from '@/lib/utils';
import { useHydrated } from '@/lib/hooks/useHydrated';

interface RailConfig {
  id: string;
  title: string;
  fetcher: () => Promise<Content[]>;
  aspectRatio?: 'poster' | '16:9' | '21:9' | 'landscape' | 'ultrawide';
  providerId?: string;
  playTrailerOnClick?: boolean;
}

interface AtmosphericAsyncRailProps {
  config: RailConfig;
  type?: string;
  salt?: number | string;
}

export function AtmosphericAsyncRail({
  config,
  type = 'global',
  salt,
}: AtmosphericAsyncRailProps) {
  const hydrated = useHydrated();
  const { data, isLoading, isError } = useQuery<Content[]>({
    queryKey: ['rail', type, config.id, salt],
    queryFn: () => config.fetcher(),
    staleTime: 60 * 60 * 1000, // 1 hour
    gcTime: 24 * 60 * 60 * 1000, // 24 hours
    refetchOnWindowFocus: false,
    retry: 2,
    retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 8000),
    placeholderData: (previousData) => previousData,
  });

  if (isLoading || !hydrated) {
    return (
      <div className="px-4 sm:px-6 lg:px-10 space-y-4 animate-pulse">
        <div className="h-5 w-48 bg-zinc-800/80 rounded-full" />
        <div className="flex gap-4 overflow-hidden">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div
              key={i}
              className={cn(
                'rounded-2xl bg-zinc-900/70 border border-white/5 shrink-0',
                config.aspectRatio === '21:9' || config.aspectRatio === 'ultrawide'
                  ? 'w-[300px] md:w-[380px] aspect-21/9'
                  : config.aspectRatio === '16:9' || config.aspectRatio === 'landscape'
                    ? 'w-[260px] md:w-[320px] aspect-video'
                    : 'w-[150px] md:w-[185px] aspect-2/3'
              )}
            />
          ))}
        </div>
      </div>
    );
  }

  if (isError || !data || data.length === 0) {
    return null;
  }

  return (
    <AtmosphericRail
      title={config.title}
      items={data}
      aspectRatio={config.aspectRatio}
      providerId={config.providerId}
      railId={config.id}
      playTrailerOnClick={config.playTrailerOnClick}
    />
  );
}
