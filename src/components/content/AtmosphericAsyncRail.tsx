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
  indexLabel?: string;
  deferred?: boolean;
}

export function AtmosphericAsyncRail({
  config,
  type = 'global',
  salt,
  indexLabel,
  deferred = false,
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
      <div
        className={cn(
          'px-4 sm:px-6 lg:px-10 pt-3 pb-1 space-y-2.5 border-t border-border animate-pulse',
          deferred && 'rail-deferred'
        )}
      >
        <div className="h-4 w-44 bg-muted rounded-xs" />
        <div className="flex gap-3 overflow-hidden">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="space-y-2 shrink-0">
              <div
                className={cn(
                  'rounded-sm bg-card border border-border',
                  config.aspectRatio === '21:9' || config.aspectRatio === 'ultrawide'
                    ? 'w-[290px] sm:w-[345px] md:w-[385px] aspect-21/9'
                    : config.aspectRatio === '16:9' || config.aspectRatio === 'landscape'
                      ? 'w-[250px] sm:w-[285px] md:w-[304px] aspect-video'
                      : 'w-[146px] sm:w-[168px] md:w-[180px] aspect-2/3'
                )}
              />
              <div className="h-3 w-28 bg-muted rounded-xs" />
            </div>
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
      indexLabel={indexLabel}
      deferred={deferred}
    />
  );
}
