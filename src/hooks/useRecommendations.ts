'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { contentApi } from '@/lib/api/content';
import { useLocalDataStore, useActiveProfile } from '@/lib/stores/localDataStore';
import { usePreferencesStore } from '@/lib/stores/preferencesStore';
import { useHydrated } from '@/lib/hooks/useHydrated';
import type { Content } from '@/lib/types/content';
import {
  buildUserTasteProfile,
  rankCandidatesSAR,
  readGorseConfig,
  type CandidateWithProvenance,
  type ScoredRecommendation,
  type UserTasteProfile,
} from '@/lib/recommendations/sarEngine';

interface BecauseYouWatchedGroup {
  seedTitle: string;
  items: ScoredRecommendation[];
}

export interface UseRecommendationsResult {
  pickedForYou: ScoredRecommendation[];
  becauseYouWatched: BecauseYouWatchedGroup | null;
  heroItems: Content[];
  tasteProfile: UserTasteProfile;
  subtitle: string;
  isLoading: boolean;
}

export function useRecommendations(): UseRecommendationsResult {
  const hydrated = useHydrated();
  const watchHistory = useLocalDataStore((state) => state.watchHistory);
  const library = useLocalDataStore((state) => state.library);
  const activeProfile = useActiveProfile();
  const storeGenres = usePreferencesStore((state) => state.preferredGenres);
  const storeVibes = usePreferencesStore((state) => state.preferredVibes);

  const preferredGenres = useMemo(() => {
    const profileGenres = activeProfile?.preferences?.genres || [];
    return profileGenres.length > 0 ? profileGenres : storeGenres || [];
  }, [activeProfile?.preferences?.genres, storeGenres]);

  const preferredVibes = useMemo(() => {
    const profileVibes = activeProfile?.preferences?.vibes || [];
    return profileVibes.length > 0 ? profileVibes : storeVibes || [];
  }, [activeProfile?.preferences?.vibes, storeVibes]);

  const tasteProfile = useMemo(
    () =>
      buildUserTasteProfile({
        watchHistory,
        library,
        preferredGenres,
        preferredVibes,
      }),
    [watchHistory, library, preferredGenres, preferredVibes]
  );

  const querySignature = useMemo(() => {
    const seedSig = tasteProfile.topSeeds
      .slice(0, 3)
      .map((s) => `${s.type}:${s.contentId}`)
      .join(',');
    const genreSig = tasteProfile.topGenreLabels.join(',');
    const gorseUrl = typeof window !== 'undefined' ? readGorseConfig().url : '';
    return `${activeProfile?.id || 'primary'}|${seedSig}|${genreSig}|lib:${library.length}|hist:${watchHistory.length}|g:${gorseUrl}`;
  }, [
    activeProfile?.id,
    tasteProfile.topSeeds,
    tasteProfile.topGenreLabels,
    library.length,
    watchHistory.length,
  ]);

  const subtitle = useMemo(() => {
    if (tasteProfile.topGenreLabels.length >= 2) {
      return `Tuned for ${tasteProfile.topGenreLabels.slice(0, 2).join(' & ')}`;
    }
    if (tasteProfile.topGenreLabels.length === 1) {
      return `Tuned for ${tasteProfile.topGenreLabels[0]}`;
    }
    if (tasteProfile.topSeeds.length > 0) {
      return `Based on your recent activity`;
    }
    return 'Top-rated trending selections';
  }, [tasteProfile.topGenreLabels, tasteProfile.topSeeds.length]);

  const { data, isLoading } = useQuery<{
    pickedForYou: ScoredRecommendation[];
    becauseYouWatched: BecauseYouWatchedGroup | null;
    heroItems: Content[];
  }>({
    queryKey: ['sar-recommendations', querySignature],
    enabled: hydrated,
    staleTime: 1000 * 60 * 30,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const seeds = tasteProfile.topSeeds.slice(0, 3);
      const topGenres = tasteProfile.topGenreLabels.slice(0, 3);
      const gorseConfig = readGorseConfig();

      const seedPromises = seeds.map(async (seed) => {
        const items = await contentApi
          .getRecommendations(seed.contentId, seed.type)
          .catch(() => [] as Content[]);
        return { seed, items };
      });

      const genreMoviePromise =
        topGenres.length > 0
          ? contentApi.getDiscoverByGenres(topGenres, 'movie', 18).catch(() => [] as Content[])
          : Promise.resolve([] as Content[]);

      const genreTvPromise =
        topGenres.length > 0
          ? contentApi.getDiscoverByGenres(topGenres, 'tv', 12).catch(() => [] as Content[])
          : Promise.resolve([] as Content[]);

      const trendingPromise = contentApi.getTrending(1).catch(() => [] as Content[]);
      const bangersPromise = contentApi.getBangers('movie', 1).catch(() => [] as Content[]);

      const gorsePromise: Promise<Content[]> = gorseConfig.url
        ? fetch('/api/recommendations', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-gorse-url': gorseConfig.url,
              ...(gorseConfig.apiKey ? { 'x-gorse-api-key': gorseConfig.apiKey } : {}),
            },
            body: JSON.stringify({
              action: 'recommend',
              userId: activeProfile?.id || 'primary',
              n: 6,
            }),
            signal: AbortSignal.timeout(3000),
          })
            .then((res) => res.json())
            .then(async (payload: { items?: Array<{ id: string; type: 'movie' | 'tv' }> }) => {
              const ids = (payload?.items || []).slice(0, 6);
              if (ids.length === 0) return [];
              const hydratedDetails = await Promise.all(
                ids.map((entry) =>
                  contentApi.getDetails(entry.id, entry.type).catch(() => null)
                )
              );
              return hydratedDetails.filter((item): item is Content => Boolean(item));
            })
            .catch(() => [] as Content[])
        : Promise.resolve([] as Content[]);

      const [seedResults, genreMovies, genreTv, trending, bangers, gorseItems] =
        await Promise.all([
          Promise.all(seedPromises),
          genreMoviePromise,
          genreTvPromise,
          trendingPromise,
          bangersPromise,
          gorsePromise,
        ]);

      const candidates: CandidateWithProvenance[] = [];

      for (const { seed, items } of seedResults) {
        items.forEach((item, rank) => {
          candidates.push({ item, seed, rank });
        });
      }

      for (const item of gorseItems) {
        candidates.push({ item, fromGorse: true });
      }

      for (const item of genreMovies) {
        candidates.push({ item });
      }
      for (const item of genreTv) {
        candidates.push({ item });
      }
      for (const item of bangers) {
        candidates.push({ item });
      }
      for (const item of trending) {
        candidates.push({ item });
      }

      const pickedForYou = rankCandidatesSAR(candidates, tasteProfile, {
        limit: 24,
        diversityLambda: 0.18,
      });

      // Secondary row: collaborative neighbors for top watched/saved seed
      let becauseYouWatched: BecauseYouWatchedGroup | null = null;
      const topSeedResult = seedResults.find((r) => r.items.length >= 4);
      if (topSeedResult) {
        const seedRanked = rankCandidatesSAR(
          topSeedResult.items.map((item, rank) => ({
            item,
            seed: topSeedResult.seed,
            rank,
          })),
          tasteProfile,
          { limit: 16, diversityLambda: 0.12 }
        );
        if (seedRanked.length >= 4) {
          becauseYouWatched = {
            seedTitle: topSeedResult.seed.title,
            items: seedRanked,
          };
        }
      }

      // Hero: blend top SAR picks with backdrops and trending items
      const heroCandidates = [...pickedForYou, ...trending].filter(
        (item) => item && item.id && (item.backdrop || item.poster)
      );
      const seenHeroIds = new Set<string>();
      const heroItems: Content[] = [];
      for (const item of heroCandidates) {
        const key = String(item.id);
        if (seenHeroIds.has(key)) continue;
        seenHeroIds.add(key);
        heroItems.push(item);
        if (heroItems.length >= 6) break;
      }

      return {
        pickedForYou,
        becauseYouWatched,
        heroItems,
      };
    },
  });

  return {
    pickedForYou: data?.pickedForYou || [],
    becauseYouWatched: data?.becauseYouWatched || null,
    heroItems: data?.heroItems || [],
    tasteProfile,
    subtitle,
    isLoading: !hydrated || isLoading,
  };
}
