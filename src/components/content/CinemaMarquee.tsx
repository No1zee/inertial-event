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
      <div className="w-full px-4 sm:px-6 lg:px-10 pt-4">
        <div className="relative h-[58vh] min-h-[420px] max-h-[620px] w-full overflow-hidden rounded-3xl bg-zinc-900/80 animate-pulse">
          <div className="absolute bottom-10 left-6 sm:left-10 lg:left-14 space-y-4 max-w-xl">
            <div className="h-5 w-40 bg-zinc-800 rounded-full" />
            <div className="h-12 sm:h-14 w-[280px] sm:w-[460px] bg-zinc-800 rounded-xl" />
            <div className="h-4 w-[260px] sm:w-[420px] bg-zinc-800 rounded-lg" />
            <div className="flex gap-3 pt-2">
              <div className="h-11 w-36 bg-zinc-800 rounded-xl" />
              <div className="h-11 w-32 bg-zinc-800 rounded-xl" />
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
    ? currentItem.genres.slice(0, 3)
    : Array.isArray(currentItem.genre_names)
      ? currentItem.genre_names.slice(0, 3)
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

  return (
    <section
      className="relative w-full px-4 sm:px-6 lg:px-10 pt-4 select-none"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
    >
      <div className="relative h-[58vh] min-h-[420px] max-h-[620px] w-full overflow-hidden rounded-3xl border border-white/10 bg-[#050505] group">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={currentItem.id || safeIndex}
            initial={{ opacity: 0.25 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0.25 }}
            transition={{ duration: 0.45, ease: 'easeOut' }}
            className="absolute inset-0"
          >
            <OptimizedImage
              src={currentItem.backdrop || currentItem.poster || ''}
              alt={currentItem.title || ''}
              fallbackSrc="/images/hero_placeholder.jpg"
              className="w-full h-full object-cover object-center"
              priority
            />
            <div className="absolute inset-0 bg-linear-to-t from-black via-black/45 to-black/10" />
            <div className="absolute inset-0 bg-linear-to-r from-black/90 via-black/40 to-transparent" />
          </motion.div>
        </AnimatePresence>

        {/* Prev / Next Navigation Controls */}
        {displayItems.length > 1 && (
          <>
            <button
              type="button"
              onClick={handlePrev}
              aria-label="Previous featured title"
              className="hidden sm:flex absolute left-4 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/50 hover:bg-black/80 border border-white/15 text-white items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
            >
              <ChevronLeft size={20} />
            </button>
            <button
              type="button"
              onClick={handleNext}
              aria-label="Next featured title"
              className="hidden sm:flex absolute right-4 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/50 hover:bg-black/80 border border-white/15 text-white items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"
            >
              <ChevronRight size={20} />
            </button>
          </>
        )}

        {/* Content Overlay */}
        <div className="relative z-10 h-full flex flex-col justify-end p-6 sm:p-10 lg:p-14 max-w-3xl">
          <div className="flex flex-wrap items-center gap-2 mb-3">
            <span className="px-2.5 py-1 bg-primary text-black text-[11px] font-bold uppercase tracking-wider rounded-md">
              {typeLabel}
            </span>

            {currentItem.rating > 0 && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-black/60 border border-white/15 text-white text-xs font-semibold">
                <Star size={12} className="text-yellow-400 fill-yellow-400" />
                {currentItem.rating.toFixed(1)}
              </span>
            )}

            {releaseYear && (
              <span className="px-2.5 py-1 rounded-md bg-black/60 border border-white/15 text-zinc-200 text-xs font-medium">
                {releaseYear}
              </span>
            )}

            {genres.map((genre) => (
              <span
                key={genre}
                className="px-2.5 py-1 rounded-md bg-white/10 text-zinc-200 text-xs font-medium"
              >
                {genre}
              </span>
            ))}
          </div>

          <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black tracking-tight text-white leading-[1.05] mb-3 drop-shadow-sm">
            {currentItem.title}
          </h1>

          {(currentItem.description || currentItem.overview) && (
            <p className="text-zinc-200/90 text-sm sm:text-base line-clamp-2 max-w-2xl leading-relaxed mb-6">
              {currentItem.description || currentItem.overview}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={handlePlay}
              size="lg"
              aria-label={`Play ${currentItem.title}`}
              className="bg-white hover:bg-zinc-200 text-black font-bold h-11 px-6 rounded-xl flex items-center gap-2 transition-colors"
            >
              <Play size={18} className="fill-black text-black" />
              <span>Watch Now</span>
            </Button>

            <Button
              onClick={() => openContentModal(currentItem)}
              variant="outline"
              size="lg"
              aria-label={`More info about ${currentItem.title}`}
              className="bg-white/10 hover:bg-white/20 border-white/20 text-white font-semibold h-11 px-5 rounded-xl backdrop-blur-sm flex items-center gap-2 transition-colors"
            >
              <Info size={18} />
              <span>More Info</span>
            </Button>

            <Button
              onClick={handleToggleLibrary}
              variant="outline"
              size="lg"
              aria-label={inLibrary ? 'Remove from My List' : 'Add to My List'}
              className={cn(
                'h-11 px-5 rounded-xl border font-semibold backdrop-blur-sm flex items-center gap-2 transition-colors',
                inLibrary
                  ? 'bg-primary/20 border-primary/50 text-primary hover:bg-primary/30'
                  : 'bg-black/40 border-white/20 text-white hover:bg-white/15'
              )}
            >
              {inLibrary ? <Check size={18} /> : <Plus size={18} />}
              <span>{inLibrary ? 'In My List' : 'My List'}</span>
            </Button>
          </div>
        </div>

        {/* Slide Indicators */}
        {displayItems.length > 1 && (
          <div className="absolute bottom-6 right-6 sm:right-10 z-20 flex items-center gap-2">
            {displayItems.map((item, i) => (
              <button
                key={item.id || i}
                type="button"
                onClick={() => setIndex(i)}
                aria-label={`Show featured title ${i + 1}: ${item.title}`}
                className={cn(
                  'h-1.5 rounded-full transition-all duration-300',
                  i === safeIndex ? 'w-8 bg-primary' : 'w-2 bg-white/40 hover:bg-white/70'
                )}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
