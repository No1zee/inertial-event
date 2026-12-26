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
        genres: item.genres || item.genre_names || [],
        rating: item.rating,
        year: Number(releaseYear) || undefined,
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
        'flex flex-col gap-2 cursor-pointer group shrink-0 outline-none rounded-sm',
        (aspectRatio === 'portrait' || aspectRatio === 'poster') && 'w-[146px] sm:w-[168px] md:w-[180px]',
        (aspectRatio === 'landscape' || aspectRatio === '16:9') && 'w-[250px] sm:w-[285px] md:w-[304px]',
        (aspectRatio === '21:9' || aspectRatio === 'ultrawide') && 'w-[290px] sm:w-[345px] md:w-[385px]',
        aspectRatio === 'square' && 'w-[156px] md:w-[190px]',
        aspectRatio === 'fill' && 'w-full h-full',
        className
      )}
    >
      {/* Sharp unobstructed artwork frame */}
      <div
        className={cn(
          'relative w-full rounded-sm overflow-hidden bg-card border border-border swiss-hairline group-hover:border-foreground/50 transition-colors',
          (aspectRatio === 'portrait' || aspectRatio === 'poster') && 'aspect-2/3',
          (aspectRatio === 'landscape' || aspectRatio === '16:9') && 'aspect-video',
          (aspectRatio === '21:9' || aspectRatio === 'ultrawide') && 'aspect-21/9',
          aspectRatio === 'square' && 'aspect-square',
          aspectRatio === 'fill' && 'flex-1 min-h-0'
        )}
      >
        <OptimizedImage
          src={sourceUrl}
          alt={item.title}
          fill
          priority={priority}
          className="object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          sizes={isLandscape ? '(max-width: 768px) 285px, 340px' : '(max-width: 768px) 168px, 190px'}
        />

        {/* Top quick tags: tabular rating left, square My List toggle right */}
        <div className="absolute top-2 inset-x-2 z-20 flex items-center justify-between gap-2">
          {rating ? (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] bg-black/80 text-[10px] font-semibold text-white tabular-nums">
              <Star size={9} className="text-yellow-400 fill-yellow-400" />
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
              'w-7 h-7 rounded-[2px] flex items-center justify-center border transition-colors',
              inLibrary
                ? 'bg-primary text-white border-primary'
                : 'bg-black/75 text-white border-white/20 hover:bg-black'
            )}
          >
            {inLibrary ? <Check size={13} strokeWidth={2.5} /> : <Plus size={13} />}
          </button>
        </div>

        {/* Crisp Play action revealed on hover, focus-within, and touch */}
        <button
          type="button"
          onClick={handlePlay}
          aria-label={`Play ${item.title}`}
          title={`Play ${item.title}`}
          data-testid="play-button"
          className="card-play-reveal absolute bottom-2 right-2 z-20 w-8 h-8 rounded-sm bg-white hover:bg-primary text-black hover:text-white flex items-center justify-center shadow-md transition-colors"
        >
          <Play size={14} className="fill-current ml-0.5" />
        </button>

        <CardProgressBar item={item} />
      </div>

      {/* Below-image Swiss catalog caption */}
      <div
        data-testid="content-overlay"
        className="flex items-start justify-between gap-2 px-0.5 min-w-0"
      >
        <div className="min-w-0 flex-1">
          <h3 className="text-[13px] font-semibold text-foreground leading-snug truncate">
            {item.title}
          </h3>
          <p className="text-[11px] text-muted-foreground tabular-nums truncate mt-0.5">
            {typeLabel}
            {releaseYear ? ` · ${releaseYear}` : ''}
          </p>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            handleOpenDetails();
          }}
          aria-label={`Details for ${item.title}`}
          title="More Info"
          className="w-7 h-7 rounded-sm border border-border bg-card hover:border-foreground/50 text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors shrink-0"
        >
          <Info size={13} />
        </button>
      </div>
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
      <div className="absolute bottom-0 left-0 right-0 h-[3px] bg-black/50 z-30">
        <div
          className="h-full bg-primary transition-[width] duration-300"
          style={{ width: `${Math.min(100, progress)}%` }}
        />
      </div>
      {resumeData && resumeData.currentTime > 30 && (
        <div className="absolute top-10 left-2 z-20 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] bg-black/80 text-[10px] font-medium text-white tabular-nums">
          <Clock size={9} className="text-primary" />
          <span>{formatTime(resumeData.currentTime)}</span>
        </div>
      )}
    </>
  );
}
