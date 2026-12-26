import { useState, useEffect, useCallback, useMemo } from 'react';
import { useLocalDataStore } from '@/lib/stores/localDataStore';
import { useUserPreferencesStore, useActiveSource, usePlayerPreferences } from '@/lib/stores/preferencesStore';
import { usePlayerActions, usePlayerStore } from '@/lib/stores/playerStore';
import { streamingOptimizer } from '@/services/streamingOptimizer';
import { SOURCES, buildEmbedUrl } from '@/lib/config/sources';
import { useThemeStore } from '@/lib/stores/themeStore';
import { Content } from '@/lib/types/content';

export interface SourceItem {
  url: string;
  type: string;
  quality?: string;
  provider?: string;
  size?: string;
  seeders?: string;
}

export interface DirectSource {
  sources: SourceItem[];
  provider?: string;
  subtitles?: {
    url: string;
    label?: string;
    lang: string;
  }[];
}

interface UseSourceStateProps {
  tmdbId: string;
  type: 'movie' | 'tv' | 'anime' | 'series';
  season?: string | number;
  episode?: string | number;
  content?: Content;
  nextSeasonNumber?: number;
  nextEpisodeNumber?: number;
  hasNext?: boolean;
  initialSource?: string | null;
  startAt?: number;
}

export function useSourceState({
  tmdbId,
  type,
  season = 1,
  episode = 1,
  content,
  nextSeasonNumber,
  nextEpisodeNumber,
  hasNext,
  initialSource,
  startAt = 0,
}: UseSourceStateProps) {
  const globalPrefs = useLocalDataStore((state) => state.globalPreferences);
  const activeSource = useActiveSource();
  const cycleToNextSource = useUserPreferencesStore((state) => state.cycleToNextSource);
  const playerPrefs = usePlayerPreferences();
  const theme = useThemeStore((state) => state.theme);
  const { resetPlayer, loadMedia } = usePlayerActions();

  const [animeEndpoint, setAnimeEndpoint] = useState<string | null>(null);
  const [backendSources, setBackendSources] = useState<SourceItem[]>([]);
  const [activeSourceUrl, setActiveSourceUrl] = useState<string>(initialSource || '');
  const [directResult, setDirectResult] = useState<DirectSource | null>(
    initialSource
      ? {
          sources: [{ url: initialSource, type: initialSource.startsWith('magnet:') ? 'magnet' : 'mp4' }],
          provider: 'Direct Source',
        }
      : null
  );
  const [selectedEmbedUrl, setSelectedEmbedUrl] = useState<string | null>(null);
  const [hasFailedNative, setHasFailedNative] = useState<boolean>(false);

  // Reset identity-linked state when content changes
  useEffect(() => {
    setSelectedEmbedUrl(null);
    setActiveSourceUrl(initialSource || '');
    if (initialSource) {
      setDirectResult({
        sources: [{ url: initialSource, type: initialSource.startsWith('magnet:') ? 'magnet' : 'mp4' }],
        provider: 'Direct Source',
      });
    } else {
      setDirectResult(null);
    }
    setBackendSources([]);
    setHasFailedNative(false);
    setAnimeEndpoint(null);
  }, [tmdbId, season, episode, type, initialSource]);

  // Clear explicit embed override whenever user switches server via activeSourceId
  useEffect(() => {
    setSelectedEmbedUrl(null);
  }, [activeSource.id]);

  // Optional non-blocking MAL ID lookup for anime on VidLink
  useEffect(() => {
    if (type !== 'anime' || !content?.title || activeSource.id !== 'vidlink') {
      return;
    }

    let cancelled = false;
    const cleanTitle = content.title.replace(/Season \d+/i, '').trim();

    fetch(`https://api.jikan.moe/v4/anime?q=${encodeURIComponent(cleanTitle)}&limit=1`)
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled && data?.data?.[0]?.mal_id) {
          setAnimeEndpoint(`/anime/${data.data[0].mal_id}/${episode}/${playerPrefs.audioLanguage}`);
        }
      })
      .catch(() => {
        // Fallback already handled via TMDB TV endpoint
      });

    return () => {
      cancelled = true;
    };
  }, [type, content?.title, episode, activeSource.id, playerPrefs.audioLanguage]);

  // Immediate t=0ms embed URL for the active verified server
  const memoizedUrl = useMemo(() => {
    return buildEmbedUrl(activeSource.id, {
      tmdbId,
      type,
      season,
      episode,
      animeEndpoint,
      theme,
      startAt,
    });
  }, [activeSource.id, animeEndpoint, episode, season, tmdbId, type, theme, startAt]);

  // Always expose all 6 live-verified embed servers immediately
  const fallbackEmbedSources = useMemo<SourceItem[]>(() => {
    return SOURCES.map((source) => ({
      url: buildEmbedUrl(source.id, {
        tmdbId,
        type,
        season,
        episode,
        animeEndpoint,
        theme,
        startAt,
      }),
      type: 'embed',
      quality: 'HD',
      provider: source.codename,
    }));
  }, [tmdbId, type, season, episode, animeEndpoint, theme, startAt]);

  const allSources = useMemo<SourceItem[]>(() => {
    if (backendSources.length === 0) return fallbackEmbedSources;
    const seen = new Set(backendSources.map((s) => s.url));
    return [...backendSources, ...fallbackEmbedSources.filter((s) => !seen.has(s.url))];
  }, [backendSources, fallbackEmbedSources]);

  const src = selectedEmbedUrl || activeSourceUrl || memoizedUrl;

  const isNativeSource = useMemo(() => {
    if (selectedEmbedUrl) return false;

    if (initialSource) {
      if (
        initialSource.startsWith('magnet:') ||
        initialSource.includes('.m3u8') ||
        initialSource.includes('.mp4')
      ) {
        return true;
      }
    }

    if (directResult?.sources?.[0]) {
      const firstType = directResult.sources[0].type;
      if (['hls', 'mp4', 'torrent', 'magnet'].includes(firstType)) return true;
      if (firstType === 'embed') return false;
    }

    const url = activeSourceUrl || directResult?.sources?.[0]?.url;
    if (!url) return false;

    const isMagnet = url.startsWith('magnet:');
    const isDirectStream = /\.(m3u8|mp4|mkv|webm|avi|mov|ts|m4s)(\?|$)/i.test(url);
    const isLocalStream = url.startsWith('http://localhost:') || url.startsWith('http://127.0.0.1:');

    return isMagnet || isDirectStream || isLocalStream;
  }, [selectedEmbedUrl, activeSourceUrl, directResult, initialSource]);

  const isYouTubeSource = useMemo(() => {
    const url = src?.toLowerCase() || '';
    return url.includes('youtube.com') || url.includes('youtu.be');
  }, [src]);

  // Media store sync + silent background native source discovery (Electron only)
  useEffect(() => {
    let isCancelled = false;

    const syncMediaState = async () => {
      setHasFailedNative(false);

      const state = usePlayerStore.getState();
      const isSameMedia =
        state.currentMedia?.id === tmdbId &&
        state.currentMedia?.season === Number(season) &&
        state.currentMedia?.episode === Number(episode);

      if (!isSameMedia) {
        resetPlayer();
        if (content) {
          loadMedia({
            id: tmdbId,
            type,
            title: content.title || 'Untitled',
            poster: content.poster || '',
            season: Number(season),
            episode: Number(episode),
            source: src,
          });
        }
      } else if (src && state.currentMedia?.source !== src) {
        usePlayerStore.getState().updateMediaSource(src);
      }

      // On standard web browsers, start embed playback immediately at t=0ms
      // instead of blocking or making dead localhost/backend source calls.
      const isElectron = typeof window !== 'undefined' && Boolean(window.electron);
      if (!isElectron || initialSource) {
        return;
      }

      const key = streamingOptimizer.getPreloadKey(tmdbId, type, Number(season), Number(episode));
      const cached = streamingOptimizer.getPreloaded(key);

      if (cached && cached.sources.length > 0) {
        if (isCancelled) return;
        setBackendSources(cached.sources as SourceItem[]);
        const nativeSources = cached.sources.filter(
          (s) =>
            ['hls', 'mp4', 'torrent', 'magnet', 'yts', 'webtorrent'].includes(s.type) ||
            s.url.startsWith('magnet:')
        );
        if (nativeSources.length > 0) {
          setDirectResult({ ...cached, sources: nativeSources } as DirectSource);
          setActiveSourceUrl(nativeSources[0].url);
        }
        return;
      }

      try {
        const result = await streamingOptimizer.preloadSources(
          String(tmdbId).replace('tmdb_', ''),
          type,
          Number(season),
          Number(episode),
          content?.title || '',
          playerPrefs.audioLanguage
        );

        if (isCancelled || !result || result.sources.length === 0) return;

        let prioritizedSources = [...result.sources];
        if (globalPrefs.av1MasterStream) {
          prioritizedSources.sort((a, b) => {
            const aScore = a.url.toLowerCase().includes('av1') || a.url.toLowerCase().includes('10bit') ? 1 : 0;
            const bScore = b.url.toLowerCase().includes('av1') || b.url.toLowerCase().includes('10bit') ? 1 : 0;
            return bScore - aScore;
          });
        }

        setBackendSources(prioritizedSources as SourceItem[]);

        const nativeSources = (prioritizedSources as SourceItem[]).filter(
          (s) =>
            ['hls', 'mp4', 'torrent', 'magnet', 'yts', 'webtorrent'].includes(s.type) ||
            s.url.startsWith('magnet:')
        );

        if (nativeSources.length > 0) {
          setHasFailedNative(false);
          setDirectResult({ ...result, sources: nativeSources } as DirectSource);
          setActiveSourceUrl(nativeSources[0].url);
        }
      } catch {
        // Embed server is already playing seamlessly
      }
    };

    syncMediaState();

    return () => {
      isCancelled = true;
    };
  }, [tmdbId, season, episode, type, initialSource, playerPrefs.audioLanguage, loadMedia, resetPlayer, globalPrefs.av1MasterStream]);

  // Preload next episode in Electron mode when >80% complete
  useEffect(() => {
    const isElectron = typeof window !== 'undefined' && Boolean(window.electron);
    if (!isElectron || type === 'movie' || !hasNext || nextSeasonNumber === undefined || nextEpisodeNumber === undefined) {
      return;
    }

    const interval = setInterval(() => {
      const { currentTime, duration } = usePlayerStore.getState();
      if (duration > 0 && currentTime / duration > 0.8) {
        streamingOptimizer.preloadSources(
          tmdbId,
          type,
          nextSeasonNumber,
          nextEpisodeNumber,
          content?.title || '',
          playerPrefs.audioLanguage
        );
        clearInterval(interval);
      }
    }, 10000);

    return () => clearInterval(interval);
  }, [type, hasNext, nextSeasonNumber, nextEpisodeNumber, tmdbId, content?.title, playerPrefs.audioLanguage]);

  const handleSourceSelect = useCallback(
    (source: SourceItem) => {
      const isNative =
        ['hls', 'mp4', 'torrent', 'magnet'].includes(source.type) || source.url.startsWith('magnet:');
      const { updateMediaSource } = usePlayerStore.getState();

      if (isNative) {
        setActiveSourceUrl(source.url);
        setSelectedEmbedUrl(null);
        setDirectResult({
          sources: [source],
          subtitles: directResult?.subtitles || [],
          provider: source.provider,
        });
        updateMediaSource(source.url);
        setHasFailedNative(false);
      } else {
        setActiveSourceUrl('');
        setSelectedEmbedUrl(source.url);
        setDirectResult(null);
        updateMediaSource(source.url);
      }
    },
    [directResult?.subtitles]
  );

  const handleNativeError = useCallback(
    (error: unknown) => {
      console.warn('[NovaStream] Native source error:', error);

      const currentIdx = allSources.findIndex((s) => s.url === activeSourceUrl);
      const nextSource = allSources[currentIdx + 1];

      if (nextSource) {
        handleSourceSelect(nextSource);
        return false;
      }

      if (!hasFailedNative) {
        setHasFailedNative(true);
        setDirectResult(null);
        setActiveSourceUrl('');
      }

      return true;
    },
    [allSources, activeSourceUrl, handleSourceSelect, hasFailedNative]
  );

  return {
    src,
    isNativeSource,
    allSources,
    directResult,
    activeSourceUrl,
    isFetchingMalId: false,
    hasFailedNative,
    isSearchingSources: false,
    isYouTubeSource,
    handleSourceSelect,
    handleNativeError,
    cycleToNextSource,
  };
}
