'use client';

import React, { useState, useEffect } from 'react';
import { Play, Info, Star, Plus, Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { Content } from '@/lib/types/content';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/lib/stores/uiStore';
import { useLocalDataStore, useLibraryActions } from '@/lib/stores/localDataStore';
import { useRouter } from 'next/navigation';
import { OptimizedImage } from '@/components/ui/OptimizedImage';
import { useHydrated } from '@/lib/hooks/useHydrated';

interface CinemaMarqueeProps {
  items?: Content[];
}

export function ParallaxBackground({ src }: { src: string }) {
  return (
    <motion.div
      className="absolute inset-0 will-change-transform"
      initial={{ scale: 1.05 }}
      animate={{ scale: 1.0 }}
      transition={{ duration: 10, ease: 'linear' }}
    >
      <OptimizedImage src={src} alt="" fill className="object-cover" priority sizes="100vw" />
    </motion.div>
  );
}

export function CinemaMarquee({ items = [] }: CinemaMarqueeProps) {
  const isHydrated = useHydrated();
  const [index, setIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const router = useRouter();
  const openContentModal = useUIStore((state) => state.openContentModal);
  const getResumeData = useLocalDataStore((state) => state.getResumeData);
  const { addToLibrary, removeFromLibrary, isInLibrary } = useLibraryActions();

  const displayItems = (items || [])
    .filter((item) => item && item.id && (item.backdrop || item.poster))
    .slice(0, 6);

  const safeIndex = displayItems.length > 0 ? index % displayItems.length : 0;
  const currentItem = displayItems.length > 0 ? displayItems[safeIndex] : null;

  useEffect(() => {
    if (displayItems.length <= 1 || isPaused) return;

    const timer = setInterval(() => {
      setIndex((prev) => (prev + 1) % displayItems.length);
    }, 9000);

    return () => clearInterval(timer);
  }, [displayItems.length, isPaused]);

  if (!isHydrated || !currentItem) {
    return (
      <div className="w-full px-4 sm:px-6 lg:px-10 pt-3">
        <div className="relative h-[50vh] min-h-[380px] max-h-[540px] w-full overflow-hidden rounded-sm border border-border bg-card animate-pulse">
          <div className="absolute bottom-8 left-6 sm:left-10 space-y-3 max-w-xl">
            <div className="h-3.5 w-48 bg-muted rounded-xs" />
            <div className="h-10 sm:h-12 w-[260px] sm:w-[440px] bg-muted rounded-xs" />
            <div className="h-4 w-[240px] sm:w-[380px] bg-muted rounded-xs" />
            <div className="flex gap-2.5 pt-2">
              <div className="h-10 w-32 bg-muted rounded-sm" />
              <div className="h-10 w-24 bg-muted rounded-sm" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  const contentType =
    currentItem.type ||
    (currentItem.media_type === 'tv' || currentItem.media_type === 'anime'
      ? currentItem.media_type
      : (currentItem.seasonsList && currentItem.seasonsList.length > 0) || currentItem.seasons
        ? 'tv'
        : 'movie');

  const releaseYear =
    currentItem.year ||
    (currentItem.releaseDate ? String(currentItem.releaseDate).slice(0, 4) : null);

  const genres = Array.isArray(currentItem.genres)
    ? currentItem.genres.slice(0, 2)
    : Array.isArray(currentItem.genre_names)
      ? currentItem.genre_names.slice(0, 2)
      : [];

  const inLibrary = isInLibrary(String(currentItem.id));

  const handlePlay = () => {
    const resumeData = getResumeData(String(currentItem.id));
    if (resumeData) {
      const { season, episode, currentTime, completed } = resumeData;
      if (!completed) {
        router.push(
          `/watch?id=${currentItem.id}&type=${contentType}${season ? `&season=${season}` : ''}${episode ? `&episode=${episode}` : ''}&progress=${currentTime}`
        );
      } else {
        router.push(
          `/watch?id=${currentItem.id}&type=${contentType}&season=${season ?? 1}&episode=${(episode ?? 1) + 1}`
        );
      }
    } else {
      router.push(`/watch?id=${currentItem.id}&type=${contentType}`);
    }
  };

  const handleToggleLibrary = () => {
    const id = String(currentItem.id);
    if (inLibrary) {
      removeFromLibrary(id);
    } else {
      addToLibrary({
        contentId: id,
        type: (contentType === 'series' ? 'tv' : contentType) as 'movie' | 'tv' | 'anime',
        title: currentItem.title,
        poster: currentItem.poster || currentItem.poster_path || '',
        backdrop: currentItem.backdrop || currentItem.backdrop_path || '',
        favorite: false,
        genres: currentItem.genres || currentItem.genre_names || [],
        rating: currentItem.rating,
        year: Number(releaseYear) || undefined,
      });
    }
  };

  const handlePrev = () => {
    setIndex((prev) => (prev - 1 + displayItems.length) % displayItems.length);
  };

  const handleNext = () => {
    setIndex((prev) => (prev + 1) % displayItems.length);
  };

  const typeLabel =
    contentType === 'tv' || contentType === 'series'
      ? 'SERIES'
      : contentType === 'anime'
        ? 'ANIME'
        : 'MOVIE';

  const indexStr = String(safeIndex + 1).padStart(2, '0');
  const totalStr = String(displayItems.length).padStart(2, '0');

  return (
    <section
      className="relative w-full px-4 sm:px-6 lg:px-10 pt-3 select-none"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
    >
      <div className="relative h-[50vh] min-h-[380px] max-h-[540px] w-full overflow-hidden rounded-sm border border-border swiss-hairline bg-black group">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={currentItem.id || safeIndex}
            initial={{ opacity: 0.3 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0.3 }}
            transition={{ duration: 0.35, ease: 'easeOut' }}
            className="absolute inset-0"
          >
            <OptimizedImage
              src={currentItem.backdrop || currentItem.poster || ''}
              alt={currentItem.title || ''}
              fallbackSrc="/images/hero_placeholder.jpg"
              className="w-full h-full object-cover object-center"
              priority
            />
            <div className="absolute inset-0 bg-linear-to-t from-black/95 via-black/45 to-black/15" />
            <div className="absolute inset-0 bg-linear-to-r from-black/90 via-black/45 to-transparent" />
          </motion.div>
        </AnimatePresence>

        {/* Top-left Swiss numeric slide index & metadata bar */}
        <div className="absolute top-5 left-6 sm:left-10 right-6 sm:right-10 z-20 flex items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-medium uppercase tracking-[0.08em] text-white/85 tabular-nums">
            <span className="font-mono text-white font-semibold">
              {indexStr} / {totalStr}
            </span>
            <span className="text-white/35" aria-hidden="true">/</span>
            <span>{typeLabel}</span>
            {releaseYear && (
              <>
                <span className="text-white/35" aria-hidden="true">/</span>
                <span>{releaseYear}</span>
              </>
            )}
            {currentItem.rating > 0 && (
              <>
                <span className="text-white/35" aria-hidden="true">/</span>
                <span className="inline-flex items-center gap-1 text-white">
                  <Star size={11} className="text-yellow-400 fill-yellow-400" />
                  {currentItem.rating.toFixed(1)}
                </span>
              </>
            )}
            {genres.length > 0 && (
              <>
                <span className="text-white/35 hidden sm:inline" aria-hidden="true">/</span>
                <span className="hidden sm:inline text-white/75">{genres.join(' · ')}</span>
              </>
            )}
          </div>

          {displayItems.length > 1 && (
            <div className="hidden sm:flex items-center gap-1">
              <button
                type="button"
                onClick={handlePrev}
                aria-label="Previous featured title"
                className="w-8 h-8 rounded-sm bg-black/55 hover:bg-black/85 border border-white/20 text-white flex items-center justify-center transition-colors"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                onClick={handleNext}
                aria-label="Next featured title"
                className="w-8 h-8 rounded-sm bg-black/55 hover:bg-black/85 border border-white/20 text-white flex items-center justify-center transition-colors"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}
        </div>

        {/* Content Overlay */}
        <div className="relative z-10 h-full flex flex-col justify-end p-6 sm:p-10 max-w-2xl">
          {currentItem.editorialReason && (
            <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-primary mb-2">
              {currentItem.editorialReason}
            </p>
          )}

          <h1 className="text-3xl sm:text-5xl font-bold tracking-[-0.03em] text-white leading-[1.02] mb-2.5">
            {currentItem.title}
          </h1>

          {(currentItem.description || currentItem.overview) && (
            <p className="text-white/80 text-sm sm:text-[15px] line-clamp-2 max-w-xl leading-relaxed mb-5">
              {currentItem.description || currentItem.overview}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              onClick={handlePlay}
              size="lg"
              aria-label={`Play ${currentItem.title}`}
              className="bg-white hover:bg-primary text-black hover:text-white font-semibold h-10 px-5 rounded-sm flex items-center gap-2 transition-colors"
            >
              <Play size={16} className="fill-current" />
              <span>Watch Now</span>
            </Button>

            <Button
              onClick={() => openContentModal(currentItem)}
              variant="outline"
              size="lg"
              aria-label={`More info about ${currentItem.title}`}
              className="bg-black/45 hover:bg-white/15 border-white/30 text-white font-medium h-10 px-4 rounded-sm flex items-center gap-2 transition-colors"
            >
              <Info size={16} />
              <span>Details</span>
            </Button>

            <Button
              onClick={handleToggleLibrary}
              variant="outline"
              size="lg"
              aria-label={inLibrary ? 'Remove from My List' : 'Add to My List'}
              className={cn(
                'h-10 px-4 rounded-sm border font-medium flex items-center gap-2 transition-colors',
                inLibrary
                  ? 'bg-primary border-primary text-white hover:opacity-90'
                  : 'bg-black/45 border-white/30 text-white hover:bg-white/15'
              )}
            >
              {inLibrary ? <Check size={16} /> : <Plus size={16} />}
              <span>{inLibrary ? 'In List' : 'My List'}</span>
            </Button>
          </div>
        </div>

        {/* Bottom-right minimalist rule slide indicators */}
        {displayItems.length > 1 && (
          <div className="absolute bottom-6 right-6 sm:right-10 z-20 flex items-center gap-1.5">
            {displayItems.map((item, i) => (
              <button
                key={item.id || i}
                type="button"
                onClick={() => setIndex(i)}
                aria-label={`Show featured title ${i + 1}: ${item.title}`}
                className={cn(
                  'h-0.5 transition-all duration-300',
                  i === safeIndex ? 'w-7 bg-primary' : 'w-3 bg-white/40 hover:bg-white/75'
                )}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
