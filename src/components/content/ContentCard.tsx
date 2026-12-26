'use client';

import { useRouter } from 'next/navigation';
import { memo, useRef, useState } from 'react';
import { Play, Plus, Check, Star, Clock, Info } from 'lucide-react';
import { Content } from '@/lib/types/content';
import { cn } from '@/lib/utils';
import { useQueryClient } from '@tanstack/react-query';
import { useUIStore } from '@/lib/stores/uiStore';
import { useHydrated } from '@/lib/hooks/useHydrated';
import { useLocalDataStore, useLibraryActions } from '@/lib/stores/localDataStore';
import { contentApi } from '@/lib/api/content';
import { OptimizedImage } from '@/components/ui/OptimizedImage';
import { getOptimizedImageUrl } from '@/lib/utils/image';

interface ContentCardProps {
  item: Content;
  aspectRatio?: 'portrait' | 'landscape' | 'square' | '21:9' | '16:9' | 'poster' | 'ultrawide' | 'fill';
  showDetails?: boolean;
  className?: string;
  priority?: boolean;
  providerId?: string;
  playTrailerOnClick?: boolean;
}

const ContentCard = memo(function ContentCard({
  item,
  aspectRatio = 'portrait',
  className,
  priority = false,
  providerId,
  playTrailerOnClick = false,
}: ContentCardProps) {
  const router = useRouter();
  const { addToLibrary, removeFromLibrary, isInLibrary } = useLibraryActions();
  const openContentModal = useUIStore((state) => state.openContentModal);
  const openTrailerModal = useUIStore((state) => state.openTrailerModal);
  const queryClient = useQueryClient();
  const isHydrated = useHydrated();
  const getResumeData = useLocalDataStore((state) => state.getResumeData);

  const [isNavigating, setIsNavigating] = useState(false);
  const prefetchTimeout = useRef<NodeJS.Timeout | null>(null);

  if (!item || !item.id) return null;

  const inLibrary = isHydrated ? isInLibrary(String(item.id)) : false;
  const contentType =
    item.type ||
    (item.media_type === 'tv' || item.media_type === 'anime'
      ? item.media_type
      : (item.seasonsList && item.seasonsList.length > 0) || item.seasons
        ? 'tv'
        : 'movie');

  const isLandscape =
    aspectRatio === 'landscape' ||
    aspectRatio === '16:9' ||
    aspectRatio === '21:9' ||
    aspectRatio === 'ultrawide';

  const primarySource = isLandscape
    ? item.backdrop || item.backdrop_path
    : item.poster || item.poster_path;

  const secondarySource = isLandscape
    ? item.poster || item.poster_path
    : item.backdrop || item.backdrop_path;

  const sourceUrl = getOptimizedImageUrl(primarySource || secondarySource, isLandscape ? 'w780' : 'w500');

  const releaseYear = item.year || item.releaseDate?.substring(0, 4) || null;
  const rating = item.rating && item.rating > 0 ? item.rating.toFixed(1) : null;
  const typeLabel =
    contentType === 'tv' || contentType === 'series'
      ? 'Series'
      : contentType === 'anime'
        ? 'Anime'
        : 'Movie';

  const toggleWatchlist = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (inLibrary) {
      removeFromLibrary(String(item.id));
    } else {
      addToLibrary({
        contentId: String(item.id),
        type: (contentType === 'series' ? 'tv' : contentType) as 'movie' | 'tv' | 'anime',
        title: item.title,
        poster: item.poster || item.poster_path || '',
        backdrop: item.backdrop || item.backdrop_path || '',
        favorite: false,
      });
    }
  };

  const handleOpenDetails = () => {
    if (playTrailerOnClick && item.trailer) {
      openTrailerModal(item.trailer, item.title);
      return;
    }
    openContentModal(item, providerId);
  };

  const handlePlay = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (isNavigating) return;
    setIsNavigating(true);

    const resumeData = getResumeData(String(item.id));
    const providerQuery = providerId ? `&provider=${providerId}` : '';

    if (resumeData) {
      const { season, episode, currentTime, completed } = resumeData;
      if (!completed) {
        router.push(
          `/watch?id=${item.id}&type=${contentType}${season ? `&season=${season}` : ''}${episode ? `&episode=${episode}` : ''}&progress=${currentTime}${providerQuery}`
        );
      } else {
        let nextS = season ?? 1;
        let nextE = (episode ?? 1) + 1;
        const currentSeasonMeta = item.seasonsList?.find((s) => s.season_number === nextS);
        if (currentSeasonMeta && nextE > currentSeasonMeta.episode_count) {
          const totalSeasons = item.seasons || item.seasonsList?.length || 0;
          if (nextS < totalSeasons) {
            nextS += 1;
            nextE = 1;
          }
        }
        router.push(
          `/watch?id=${item.id}&type=${contentType}&season=${nextS}&episode=${nextE}${providerQuery}`
        );
      }
    } else {
      router.push(`/watch?id=${item.id}&type=${contentType}${providerQuery}`);
    }
  };

  const handleCardClick = (e: React.MouseEvent) => {
    if (playTrailerOnClick && item.trailer) {
      openTrailerModal(item.trailer, item.title);
      return;
    }
    handlePlay(e);
  };

  const handleMouseEnter = () => {
    if (prefetchTimeout.current) clearTimeout(prefetchTimeout.current);
    prefetchTimeout.current = setTimeout(() => {
      if (!String(item.id).startsWith('mock-')) {
        queryClient.prefetchQuery({
          queryKey: ['content', 'details', item.id, contentType],
          queryFn: () => {
            const apiType = contentType === 'anime' ? 'tv' : contentType;
            return contentApi.getDetails(item.id, apiType as 'movie' | 'tv');
          },
        });
      }
      router.prefetch(`/watch?id=${item.id}&type=${contentType}`);
    }, 150);
  };

  const handleMouseLeave = () => {
    if (prefetchTimeout.current) clearTimeout(prefetchTimeout.current);
  };

  return (
    <div
      tabIndex={0}
      data-testid="content-card"
      aria-label={`Play ${item.title} (${typeLabel})`}
      role="button"
      onClick={handleCardClick}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          if (playTrailerOnClick && item.trailer) {
            openTrailerModal(item.trailer, item.title);
          } else {
            handlePlay();
          }
        }
      }}
      className={cn(
        'relative rounded-2xl overflow-hidden bg-zinc-900 cursor-pointer group shrink-0 border border-white/10 hover:border-white/30 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary',
        (aspectRatio === 'portrait' || aspectRatio === 'poster') && 'aspect-2/3 w-[150px] sm:w-[175px] md:w-[190px]',
        (aspectRatio === 'landscape' || aspectRatio === '16:9') && 'aspect-video w-[260px] sm:w-[300px] md:w-[320px]',
        (aspectRatio === '21:9' || aspectRatio === 'ultrawide') && 'aspect-21/9 w-[300px] sm:w-[360px] md:w-[400px]',
        aspectRatio === 'square' && 'aspect-square w-[160px] md:w-[200px]',
        aspectRatio === 'fill' && 'w-full h-full',
        className
      )}
    >
      <OptimizedImage
        src={sourceUrl}
        alt={item.title}
        fill
        priority={priority}
        className="object-cover transition-transform duration-300 group-hover:scale-105"
        sizes={isLandscape ? '(max-width: 768px) 300px, 360px' : '(max-width: 768px) 175px, 200px'}
      />

      {/* Clean readability gradient */}
      <div className="absolute inset-0 bg-linear-to-t from-black/90 via-black/20 to-transparent" />

      {/* Top quick actions: rating pill left, watchlist right */}
      <div className="absolute top-2.5 inset-x-2.5 z-20 flex items-center justify-between gap-2">
        {rating ? (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/70 border border-white/10 text-[11px] font-semibold text-white">
            <Star size={10} className="text-yellow-400 fill-yellow-400" />
            {rating}
          </span>
        ) : (
          <span />
        )}

        <button
          type="button"
          onClick={toggleWatchlist}
          aria-label={inLibrary ? `Remove ${item.title} from My List` : `Add ${item.title} to My List`}
          title={inLibrary ? 'Remove from My List' : 'Add to My List'}
          data-testid="watchlist-button"
          className={cn(
            'w-7 h-7 rounded-full flex items-center justify-center border transition-colors',
            inLibrary
              ? 'bg-primary text-black border-primary'
              : 'bg-black/65 text-white border-white/15 hover:bg-black/90'
          )}
        >
          {inLibrary ? <Check size={14} strokeWidth={2.5} /> : <Plus size={14} />}
        </button>
      </div>

      {/* Bottom metadata + 1-click Play & More Info */}
      <div
        data-testid="content-overlay"
        className="absolute inset-x-3 bottom-3 z-20 flex items-end justify-between gap-2"
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <h3 className="font-bold text-white text-sm leading-tight truncate">
            {item.title}
          </h3>
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-300 font-medium">
            <span>{typeLabel}</span>
            {releaseYear && (
              <>
                <span className="opacity-40">·</span>
                <span>{releaseYear}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleOpenDetails();
            }}
            aria-label={`Details for ${item.title}`}
            title="More Info"
            className="flex w-8 h-8 rounded-full bg-black/70 hover:bg-white/25 border border-white/15 text-white items-center justify-center transition-colors"
          >
            <Info size={14} />
          </button>

          <button
            type="button"
            onClick={handlePlay}
            aria-label={`Play ${item.title}`}
            title={`Play ${item.title}`}
            data-testid="play-button"
            className="w-9 h-9 rounded-full bg-white hover:bg-primary text-black flex items-center justify-center shadow-lg transition-transform active:scale-95"
          >
            <Play size={15} className="fill-black ml-0.5" />
          </button>
        </div>
      </div>

      <CardProgressBar item={item} />
    </div>
  );
});

export { ContentCard };
export default ContentCard;

function CardProgressBar({ item }: { item: Content }) {
  const isHydrated = useHydrated();
  const contentState = useLocalDataStore((state) => state.contentState[String(item.id)]);
  const getResumeData = useLocalDataStore((state) => state.getResumeData);

  if (!isHydrated || !contentState || contentState.isCompleted) return null;

  const resumeData = getResumeData(String(item.id));
  const progress = (contentState.lastWatchedTime / (contentState.lastWatchedDuration || 1)) * 100;
  if (progress <= 0 || progress >= 100) return null;

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${String(secs).padStart(2, '0')}`;
  };

  return (
    <>
      <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/15 z-30">
        <div
          className="h-full bg-primary transition-[width] duration-300"
          style={{ width: `${Math.min(100, progress)}%` }}
        />
      </div>
      {resumeData && resumeData.currentTime > 30 && (
        <div className="absolute top-11 left-2.5 z-20 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/75 border border-white/10 text-[10px] font-semibold text-white tabular-nums">
          <Clock size={10} className="text-primary" />
          <span>{formatTime(resumeData.currentTime)}</span>
          {resumeData.season && (
            <span className="text-zinc-300">
              · S{resumeData.season}E{resumeData.episode}
            </span>
          )}
        </div>
      )}
    </>
  );
}
