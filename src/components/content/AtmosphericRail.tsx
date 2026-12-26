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
  items?: Content[];
  aspectRatio?: 'portrait' | 'landscape' | 'ultrawide' | '21:9' | '16:9' | 'poster';
  className?: string;
  providerId?: string;
  railId?: string;
  playTrailerOnClick?: boolean;
}

export const AtmosphericRail = React.memo(function AtmosphericRail({
  title,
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
        return 'w-[300px] sm:w-[360px] md:w-[400px]';
      case 'landscape':
      case '16:9':
        return 'w-[260px] sm:w-[300px] md:w-[320px]';
      default:
        return 'w-[150px] sm:w-[175px] md:w-[190px]';
    }
  };

  if (!items || items.length === 0) return null;

  return (
    <section className={cn('relative group/rail space-y-3 py-2', className)}>
      <div className="flex items-center justify-between px-4 sm:px-6 lg:px-10">
        <div className="flex items-center gap-2.5 min-w-0">
          {provider && (
            <span
              className="w-1 h-5 rounded-full shrink-0"
              style={{ backgroundColor: provider.color }}
            />
          )}
          <h2 className="text-lg sm:text-xl font-bold tracking-tight text-white truncate">
            {title}
          </h2>
        </div>

        {railId && (
          <Link
            href={`/browse/view-all?id=${railId}&title=${encodeURIComponent(title)}`}
            className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-400 hover:text-white transition-colors shrink-0 px-3 py-1.5 rounded-full hover:bg-white/5"
            aria-label={`View all ${title}`}
          >
            <span>See all</span>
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
            'hidden sm:flex absolute left-2 top-1/2 -translate-y-1/2 z-20 h-10 w-10 rounded-full bg-black/75 border border-white/15 items-center justify-center text-white hover:bg-black transition-opacity shadow-lg',
            !canScrollLeft && 'opacity-0 pointer-events-none'
          )}
        >
          <ChevronLeft size={20} />
        </button>

        <button
          type="button"
          onClick={() => scroll('right')}
          disabled={!canScrollRight}
          aria-label={`Scroll ${title} right`}
          className={cn(
            'hidden sm:flex absolute right-2 top-1/2 -translate-y-1/2 z-20 h-10 w-10 rounded-full bg-black/75 border border-white/15 items-center justify-center text-white hover:bg-black transition-opacity shadow-lg',
            !canScrollRight && 'opacity-0 pointer-events-none'
          )}
        >
          <ChevronRight size={20} />
        </button>

        <div
          ref={scrollContainerRef}
          onScroll={checkScroll}
          className="flex gap-4 overflow-x-auto scrollbar-hide snap-x snap-mandatory px-4 sm:px-6 lg:px-10 pb-2"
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
