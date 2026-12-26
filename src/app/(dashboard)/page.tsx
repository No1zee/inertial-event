'use client';

import { useState, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useInView } from 'react-intersection-observer';
import { useRouter } from 'next/navigation';
import { Play, Sparkles, History } from 'lucide-react';
import { CinemaMarquee } from '@/components/content/CinemaMarquee';
import { AtmosphericRail } from '@/components/content/AtmosphericRail';
import { AtmosphericAsyncRail } from '@/components/content/AtmosphericAsyncRail';
import { StudioRail } from '@/components/home/StudioRail';
import { OptimizedImage } from '@/components/ui/OptimizedImage';
import { contentApi } from '@/lib/api/content';
import { useContinueWatching } from '@/lib/stores/localDataStore';
import { useUIStore } from '@/lib/stores/uiStore';
import { useRecommendations } from '@/hooks/useRecommendations';
import { useHydrated } from '@/lib/hooks/useHydrated';
import { Content } from '@/lib/types/content';
import { cn } from '@/lib/utils';

type FilterId =
  | 'all'
  | 'movies'
  | 'series'
  | 'action'
  | 'scifi'
  | 'thrillers'
  | 'comedy'
  | 'anime'
  | 'hidden_gems';

interface FilterOption {
  id: FilterId;
  label: string;
}

const FILTER_OPTIONS: FilterOption[] = [
  { id: 'all', label: 'All' },
  { id: 'movies', label: 'Movies' },
  { id: 'series', label: 'Series' },
  { id: 'action', label: 'Action' },
  { id: 'scifi', label: 'Sci-Fi' },
  { id: 'thrillers', label: 'Thrillers' },
  { id: 'comedy', label: 'Comedy' },
  { id: 'anime', label: 'Anime' },
  { id: 'hidden_gems', label: 'Hidden Gems' },
];

interface RailConfig {
  id: string;
  title: string;
  fetcher: () => Promise<Content[]>;
  aspectRatio: 'poster' | '16:9' | '21:9' | 'landscape' | 'ultrawide';
  providerId?: string;
  playTrailerOnClick?: boolean;
  categories: FilterId[];
}

const RAIL_CONFIGS: RailConfig[] = [
  {
    id: 'trending_now',
    title: 'Trending Now',
    fetcher: () => contentApi.getTrending(1),
    aspectRatio: '16:9',
    categories: ['all'],
  },
  {
    id: 'fresh_movies',
    title: 'New & Buzzing Movies',
    fetcher: () => contentApi.getFresh('movie', 1),
    aspectRatio: 'poster',
    categories: ['all', 'movies'],
  },
  {
    id: 'popular_series',
    title: 'Binge-Worthy Series',
    fetcher: () => contentApi.getPopularTV(1),
    aspectRatio: '16:9',
    categories: ['all', 'series'],
  },
  {
    id: 'top_movies',
    title: 'Top-Rated Masterpieces',
    fetcher: () => contentApi.getBangers('movie', 1),
    aspectRatio: 'poster',
    categories: ['all', 'movies'],
  },
  {
    id: 'action_hits',
    title: 'High-Octane Action',
    fetcher: () => contentApi.getByGenre(28, 'movie', 1),
    aspectRatio: 'poster',
    categories: ['all', 'movies', 'action'],
  },
  {
    id: 'scifi_hits',
    title: 'Mind-Bending Sci-Fi',
    fetcher: () => contentApi.getByGenre(878, 'movie', 1),
    aspectRatio: 'poster',
    categories: ['all', 'movies', 'scifi'],
  },
  {
    id: 'thriller_hits',
    title: 'Edge-of-Your-Seat Thrillers',
    fetcher: () => contentApi.getByGenre(53, 'movie', 1),
    aspectRatio: 'poster',
    categories: ['all', 'movies', 'thrillers'],
  },
  {
    id: 'acclaimed_series',
    title: 'Critically Acclaimed Series',
    fetcher: () => contentApi.getBangers('tv', 1),
    aspectRatio: 'poster',
    categories: ['all', 'series'],
  },
  {
    id: 'hidden_gems',
    title: 'Hidden Gems',
    fetcher: () => contentApi.getUnderrated('movie', 1),
    aspectRatio: 'poster',
    categories: ['all', 'movies', 'hidden_gems'],
  },
  {
    id: 'coming_soon',
    title: 'Coming Soon — Trailers',
    fetcher: () => contentApi.getUpcoming(1),
    aspectRatio: '16:9',
    playTrailerOnClick: true,
    categories: ['all', 'movies'],
  },
  {
    id: 'anime_spotlight',
    title: 'Anime Spotlight',
    fetcher: () => contentApi.getAnime(1),
    aspectRatio: 'poster',
    categories: ['all', 'anime', 'series'],
  },
  {
    id: 'korean_dramas',
    title: 'Korean Dramas',
    fetcher: () => contentApi.getKoreanDramas(),
    aspectRatio: 'poster',
    categories: ['all', 'series'],
  },
  {
    id: 'comedy_hits',
    title: 'Feel-Good Comedies',
    fetcher: () => contentApi.getByGenre(35, 'movie', 1),
    aspectRatio: 'poster',
    categories: ['all', 'movies', 'comedy'],
  },
  {
    id: 'african_cinema',
    title: 'African Cinema',
    fetcher: () => contentApi.getAfricanMovies(),
    aspectRatio: 'poster',
    categories: ['all', 'movies'],
  },
  {
    id: 'hbo_prestige',
    title: 'HBO & Prestige TV',
    fetcher: () => contentApi.discover({ with_networks: '49', page: 1 }, 'tv'),
    aspectRatio: 'poster',
    providerId: 'hbo',
    categories: ['all', 'series'],
  },
  {
    id: 'a24_gallery',
    title: 'A24 & Indie Favorites',
    fetcher: () => contentApi.discover({ with_companies: '41077', page: 1 }, 'movie'),
    aspectRatio: 'poster',
    categories: ['all', 'movies', 'hidden_gems'],
  },
];

export default function DashboardPage() {
  const hydrated = useHydrated();
  const router = useRouter();
  const continueWatching = useContinueWatching();
  const openContentModal = useUIStore((state) => state.openContentModal);
  const { pickedForYou, becauseYouWatched, heroItems, subtitle } = useRecommendations();

  const [activeFilter, setActiveFilter] = useState<FilterId>('all');
  const [visibleCount, setVisibleCount] = useState(5);

  const filteredRails = useMemo(
    () => RAIL_CONFIGS.filter((rail) => rail.categories.includes(activeFilter)),
    [activeFilter]
  );

  // Reset visible count whenever filter changes
  useEffect(() => {
    setVisibleCount(5);
  }, [activeFilter]);

  const { ref: sentinelRef, inView: isSentinelInView } = useInView({
    rootMargin: '500px 0px',
    threshold: 0.1,
  });

  useEffect(() => {
    if (!isSentinelInView || visibleCount >= filteredRails.length) return;
    const timer = setTimeout(() => {
      setVisibleCount((prev) => Math.min(prev + 3, filteredRails.length));
    }, 150);
    return () => clearTimeout(timer);
  }, [isSentinelInView, visibleCount, filteredRails.length]);

  const { data: trending } = useQuery<Content[]>({
    queryKey: ['trending', 'home-baseline'],
    queryFn: () => contentApi.getTrending(1),
    enabled: hydrated,
    staleTime: 1000 * 60 * 60, // 1 hour
    refetchOnWindowFocus: false,
  });

  const resolvedHeroItems = heroItems.length > 0 ? heroItems : trending || [];

  const handleSurpriseMe = () => {
    const sarPool = pickedForYou.slice(0, 10);
    const pool =
      sarPool.length > 0
        ? sarPool
        : (trending || []).filter((item) => (item.rating || 0) >= 6.8).length > 0
          ? (trending || []).filter((item) => (item.rating || 0) >= 6.8)
          : trending || [];

    if (pool.length === 0) return;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    if (pick) {
      openContentModal(pick);
    }
  };

  if (!hydrated) {
    return <div className="min-h-screen bg-transparent" />;
  }

  const displayedRails = filteredRails.slice(0, visibleCount);
  const firstBatch = displayedRails.slice(0, 3);
  const remainingBatch = displayedRails.slice(3);

  const sarRailOffset =
    activeFilter === 'all'
      ? (pickedForYou.length > 0 ? 1 : 0) + (becauseYouWatched ? 1 : 0)
      : 0;

  return (
    <div className="min-h-screen bg-transparent">
      {/* 1. Minimalist Swiss Editorial Hero */}
      <CinemaMarquee items={resolvedHeroItems} />

      {/* 2. Tight Swiss Hairline Filter Bar */}
      <section className="px-4 sm:px-6 lg:px-10 mt-3 mb-4 py-2.5 border-y border-border swiss-hairline">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div
            className="flex items-center gap-1 overflow-x-auto scrollbar-hide"
            role="tablist"
            aria-label="Filter movies and series"
          >
            {FILTER_OPTIONS.map((option) => {
              const isSelected = activeFilter === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setActiveFilter(option.id)}
                  className={cn(
                    'px-3 py-1.5 rounded-sm text-xs font-medium whitespace-nowrap transition-colors',
                    isSelected
                      ? 'bg-foreground text-background font-semibold'
                      : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleSurpriseMe}
            disabled={pickedForYou.length === 0 && (!trending || trending.length === 0)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm bg-card hover:border-foreground/50 disabled:opacity-40 border border-border text-xs font-semibold text-foreground transition-colors shrink-0"
          >
            <Sparkles size={13} className="text-primary" />
            <span>Surprise Me</span>
          </button>
        </div>
      </section>

      {/* 3. Compact Continue Watching Strip */}
      {activeFilter === 'all' && continueWatching.length > 0 && (
        <section className="px-4 sm:px-6 lg:px-10 mb-4">
          <div className="flex items-center gap-2 mb-2.5">
            <History size={14} className="text-primary" />
            <h2 className="text-base sm:text-lg font-bold tracking-[-0.02em] text-foreground">
              Continue Watching
            </h2>
          </div>
          <div className="flex gap-3 overflow-x-auto scrollbar-hide pb-1">
            {continueWatching.slice(0, 10).map((item) => {
              const progressPct = Math.max(0, Math.min(100, item.progress || 0));
              const watchUrl = `/watch?id=${item.contentId}&type=${item.type}${item.season ? `&season=${item.season}` : ''}${item.episode ? `&episode=${item.episode}` : ''}`;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => router.push(watchUrl)}
                  className="group relative w-[236px] sm:w-[264px] shrink-0 text-left rounded-sm overflow-hidden bg-card border border-border swiss-hairline hover:border-foreground/50 transition-colors"
                >
                  <div className="relative aspect-video w-full overflow-hidden bg-black">
                    <OptimizedImage
                      src={item.backdrop || item.poster || item.backdrop_path || item.poster_path || ''}
                      alt={item.title}
                      fill
                      className="object-cover group-hover:scale-[1.03] transition-transform duration-300"
                      sizes="264px"
                    />
                    <div className="absolute inset-0 bg-linear-to-t from-black/85 via-black/15 to-transparent" />
                    <div className="card-play-reveal absolute bottom-2 right-2">
                      <span className="w-8 h-8 rounded-sm bg-white text-black flex items-center justify-center shadow-md">
                        <Play size={14} className="fill-black ml-0.5" />
                      </span>
                    </div>
                  </div>
                  <div className="h-[2px] w-full bg-muted">
                    <div
                      className="h-full bg-primary transition-[width]"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <div className="px-2.5 py-2 flex items-baseline justify-between gap-2">
                    <p className="text-[13px] font-semibold text-foreground truncate">
                      {item.title}
                    </p>
                    {(item.season || item.episode) && (
                      <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                        S{item.season ?? 1}E{item.episode ?? 1}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* 4. SAR Personalized Rails + Curated Discovery Rails */}
      <div className="space-y-4 pb-8">
        {activeFilter === 'all' && pickedForYou.length > 0 && (
          <AtmosphericRail
            title="Picked For You"
            subtitle={subtitle}
            indexLabel="01"
            items={pickedForYou}
            aspectRatio="poster"
            deferred={false}
          />
        )}

        {activeFilter === 'all' && becauseYouWatched && (
          <AtmosphericRail
            title={`Because you watched ${becauseYouWatched.seedTitle}`}
            indexLabel={String(pickedForYou.length > 0 ? 2 : 1).padStart(2, '0')}
            items={becauseYouWatched.items}
            aspectRatio="16:9"
            deferred={false}
          />
        )}

        {firstBatch.map((config, idx) => (
          <AtmosphericAsyncRail
            key={config.id}
            config={config}
            indexLabel={String(sarRailOffset + idx + 1).padStart(2, '0')}
            deferred={idx >= 2}
          />
        ))}

        {activeFilter === 'all' && <StudioRail />}

        {remainingBatch.map((config, idx) => (
          <AtmosphericAsyncRail
            key={config.id}
            config={config}
            indexLabel={String(sarRailOffset + firstBatch.length + idx + 1).padStart(2, '0')}
            deferred={true}
          />
        ))}
      </div>

      {/* 5. Progressive Load Sentinel */}
      {visibleCount < filteredRails.length && (
        <div ref={sentinelRef} className="h-20 w-full flex items-center justify-center">
          <div className="w-5 h-5 border-2 border-muted border-t-primary rounded-full animate-spin" />
        </div>
      )}
    </div>
  );
}
