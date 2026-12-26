'use client';

import { useState, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useInView } from 'react-intersection-observer';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Play, Sparkles, History, X } from 'lucide-react';
import { CinemaMarquee } from '@/components/content/CinemaMarquee';
import { AtmosphericAsyncRail } from '@/components/content/AtmosphericAsyncRail';
import { StudioRail } from '@/components/home/StudioRail';
import { OptimizedImage } from '@/components/ui/OptimizedImage';
import { contentApi } from '@/lib/api/content';
import { useActiveProfile, useContinueWatching } from '@/lib/stores/localDataStore';
import { usePreferencesActions, useUIPreferences } from '@/lib/stores/preferencesStore';
import { useUIStore } from '@/lib/stores/uiStore';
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
  const activeProfile = useActiveProfile();
  const continueWatching = useContinueWatching();
  const openContentModal = useUIStore((state) => state.openContentModal);
  const { hasCompletedOnboarding } = useUIPreferences();
  const { setHasCompletedOnboarding } = usePreferencesActions();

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
    queryKey: ['trending', activeProfile?.preferences],
    queryFn: async () => {
      const baseTrending = await contentApi.getTrending(1);
      if (
        activeProfile?.preferences?.genres?.length ||
        activeProfile?.preferences?.vibes?.length
      ) {
        return contentApi.getPersonalizedMix(baseTrending, activeProfile.preferences);
      }
      return baseTrending;
    },
    enabled: hydrated,
    staleTime: 1000 * 60 * 60, // 1 hour
    refetchOnWindowFocus: false,
  });

  const handleSurpriseMe = () => {
    if (!trending || trending.length === 0) return;
    const highRated = trending.filter((item) => (item.rating || 0) >= 6.8);
    const pool = highRated.length > 0 ? highRated : trending;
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

  return (
    <div className="min-h-screen bg-transparent">
      {/* 1. Compact Discovery Hero */}
      <CinemaMarquee items={trending} />

      {/* 2. Quick Filter Pills & Surprise Me */}
      <section className="px-4 sm:px-6 lg:px-10 mt-6 mb-6">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div
            className="flex items-center gap-2 overflow-x-auto scrollbar-hide pb-1"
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
                    'px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-colors border',
                    isSelected
                      ? 'bg-primary text-black border-primary font-semibold'
                      : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10 hover:text-white'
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
            disabled={!trending || trending.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-40 border border-white/15 text-sm font-semibold text-white transition-colors shrink-0"
          >
            <Sparkles size={15} className="text-primary" />
            <span>Surprise Me</span>
          </button>
        </div>

        {!hasCompletedOnboarding && (
          <div className="mt-4 flex items-center justify-between gap-4 px-4 py-2.5 rounded-2xl bg-white/5 border border-white/10">
            <div className="flex items-center gap-2.5 min-w-0">
              <Sparkles size={15} className="text-primary shrink-0" />
              <p className="text-sm text-zinc-200 truncate">
                Personalize your feed in 10 seconds with your favorite genres and mood.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Link
                href="/onboarding"
                className="px-3.5 py-1.5 rounded-full bg-primary text-black text-xs font-bold hover:opacity-90 transition-opacity whitespace-nowrap"
              >
                Personalize
              </Link>
              <button
                type="button"
                onClick={() => setHasCompletedOnboarding(true)}
                aria-label="Dismiss personalization prompt"
                className="p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X size={15} />
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 3. Compact Continue Watching Strip */}
      {activeFilter === 'all' && continueWatching.length > 0 && (
        <section className="px-4 sm:px-6 lg:px-10 mb-8">
          <div className="flex items-center gap-2 mb-3">
            <History size={16} className="text-primary" />
            <h2 className="text-lg font-bold tracking-tight text-white">Continue Watching</h2>
          </div>
          <div className="flex gap-4 overflow-x-auto scrollbar-hide pb-2">
            {continueWatching.slice(0, 10).map((item) => {
              const progressPct = Math.max(0, Math.min(100, item.progress || 0));
              const watchUrl = `/watch?id=${item.contentId}&type=${item.type}${item.season ? `&season=${item.season}` : ''}${item.episode ? `&episode=${item.episode}` : ''}`;

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => router.push(watchUrl)}
                  className="group relative w-[240px] sm:w-[270px] shrink-0 text-left rounded-2xl overflow-hidden bg-zinc-900 border border-white/10 hover:border-primary/50 transition-colors"
                >
                  <div className="relative aspect-video w-full overflow-hidden">
                    <OptimizedImage
                      src={item.backdrop || item.poster || item.backdrop_path || item.poster_path || ''}
                      alt={item.title}
                      fill
                      className="object-cover group-hover:scale-105 transition-transform duration-300"
                      sizes="270px"
                    />
                    <div className="absolute inset-0 bg-linear-to-t from-black/85 via-black/20 to-transparent" />
                    <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                      <span className="w-10 h-10 rounded-full bg-white text-black flex items-center justify-center shadow-lg">
                        <Play size={18} className="fill-black ml-0.5" />
                      </span>
                    </div>
                    <div className="absolute bottom-2 left-3 right-3">
                      <p className="text-sm font-semibold text-white truncate">{item.title}</p>
                      {(item.season || item.episode) && (
                        <p className="text-xs text-zinc-300">
                          S{item.season ?? 1} · E{item.episode ?? 1}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="h-1 w-full bg-white/10">
                    <div
                      className="h-full bg-primary transition-all"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* 4. Curated Discovery Rails */}
      <div className="space-y-10 pb-8">
        {firstBatch.map((config) => (
          <AtmosphericAsyncRail key={config.id} config={config} />
        ))}

        {activeFilter === 'all' && <StudioRail />}

        {remainingBatch.map((config) => (
          <AtmosphericAsyncRail key={config.id} config={config} />
        ))}
      </div>

      {/* 5. Progressive Load Sentinel */}
      {visibleCount < filteredRails.length && (
        <div ref={sentinelRef} className="h-24 w-full flex items-center justify-center">
          <div className="w-6 h-6 border-2 border-primary/20 border-t-primary rounded-full animate-spin" />
        </div>
      )}
    </div>
  );
}
