'use client';

import React, { useRef, useState, useEffect } from 'react';
import { ChevronRight, ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import { ContentCard } from './ContentCard';
import { cn } from '@/lib/utils';
import { Content } from '@/lib/types/content';
import { getProviderById, getProviderBySlug } from '@/lib/constants/providers';

interface AtmosphericRailProps {
  title: string;
  subtitle?: string;
  indexLabel?: string;
  deferred?: boolean;
  items?: Content[];
  aspectRatio?: 'portrait' | 'landscape' | 'ultrawide' | '21:9' | '16:9' | 'poster';
  className?: string;
  providerId?: string;
  railId?: string;
  playTrailerOnClick?: boolean;
}

export const AtmosphericRail = React.memo(function AtmosphericRail({
  title,
  subtitle,
  indexLabel,
  deferred = false,
  items,
  railId,
  aspectRatio = 'portrait',
  className,
  providerId,
  playTrailerOnClick = false,
}: AtmosphericRailProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const provider = providerId ? getProviderById(providerId) || getProviderBySlug(providerId) : null;

  const checkScroll = () => {
    if (!scrollContainerRef.current) return;
    requestAnimationFrame(() => {
      if (!scrollContainerRef.current) return;
      const { scrollLeft, scrollWidth, clientWidth } = scrollContainerRef.current;
      setCanScrollLeft(scrollLeft > 8);
      setCanScrollRight(scrollLeft < scrollWidth - clientWidth - 8);
    });
  };

  useEffect(() => {
    checkScroll();
    window.addEventListener('resize', checkScroll, { passive: true });
    return () => window.removeEventListener('resize', checkScroll);
  }, [items]);

  const scroll = (direction: 'left' | 'right') => {
    if (!scrollContainerRef.current) return;
    const container = scrollContainerRef.current;
    const scrollAmount = container.clientWidth * 0.8;
    container.scrollBy({
      left: direction === 'right' ? scrollAmount : -scrollAmount,
      behavior: 'smooth',
    });
  };

  const getCardWidth = () => {
    switch (aspectRatio) {
      case 'ultrawide':
      case '21:9':
        return 'w-[290px] sm:w-[345px] md:w-[385px]';
      case 'landscape':
      case '16:9':
        return 'w-[250px] sm:w-[285px] md:w-[304px]';
      default:
        return 'w-[146px] sm:w-[168px] md:w-[180px]';
    }
  };

  if (!items || items.length === 0) return null;

  return (
    <section
      className={cn(
        'relative group/rail space-y-2.5 pt-3 pb-1 border-t border-border swiss-hairline',
        deferred && 'rail-deferred',
        className
      )}
    >
      <div className="flex items-baseline justify-between gap-4 px-4 sm:px-6 lg:px-10">
        <div className="flex items-baseline gap-2.5 min-w-0">
          {indexLabel && (
            <span className="text-[11px] font-mono text-muted-foreground tabular-nums shrink-0">
              {indexLabel}
            </span>
          )}
          {provider && (
            <span
              className="w-1.5 h-3.5 rounded-[1px] shrink-0 self-center"
              style={{ backgroundColor: provider.color }}
            />
          )}
          <div className="flex items-baseline gap-2.5 min-w-0 flex-wrap">
            <h2 className="text-base sm:text-lg font-bold tracking-[-0.02em] text-foreground truncate">
              {title}
            </h2>
            {subtitle && (
              <span className="text-xs text-muted-foreground truncate hidden sm:inline">
                {subtitle}
              </span>
            )}
          </div>
        </div>

        {railId && (
          <Link
            href={`/browse/view-all?id=${railId}&title=${encodeURIComponent(title)}`}
            className="inline-flex items-center gap-0.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors shrink-0 whitespace-nowrap"
            aria-label={`View all ${title}`}
          >
            <span>All</span>
            <ChevronRight size={14} />
          </Link>
        )}
      </div>

      <div className="relative">
        <button
          type="button"
          onClick={() => scroll('left')}
          disabled={!canScrollLeft}
          aria-label={`Scroll ${title} left`}
          className={cn(
            'hidden sm:flex absolute left-3 top-[38%] -translate-y-1/2 z-20 h-9 w-9 rounded-sm bg-background/90 border border-border items-center justify-center text-foreground hover:border-foreground/50 transition-opacity shadow-sm',
            !canScrollLeft && 'opacity-0 pointer-events-none'
          )}
        >
          <ChevronLeft size={18} />
        </button>

        <button
          type="button"
          onClick={() => scroll('right')}
          disabled={!canScrollRight}
          aria-label={`Scroll ${title} right`}
          className={cn(
            'hidden sm:flex absolute right-3 top-[38%] -translate-y-1/2 z-20 h-9 w-9 rounded-sm bg-background/90 border border-border items-center justify-center text-foreground hover:border-foreground/50 transition-opacity shadow-sm',
            !canScrollRight && 'opacity-0 pointer-events-none'
          )}
        >
          <ChevronRight size={18} />
        </button>

        <div
          ref={scrollContainerRef}
          onScroll={checkScroll}
          className="flex gap-3 overflow-x-auto scrollbar-hide snap-x snap-mandatory px-4 sm:px-6 lg:px-10 pb-1"
        >
          {items.map((item) => (
            <div key={`${item.type}-${item.id}`} className={cn('snap-start shrink-0', getCardWidth())}>
              <ContentCard
                item={item}
                aspectRatio={aspectRatio}
                className="w-full"
                providerId={providerId}
                playTrailerOnClick={playTrailerOnClick}
              />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
});
