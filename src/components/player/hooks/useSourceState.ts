import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useLocalDataStore } from '@/lib/stores/localDataStore';
import { useUserPreferencesStore, useActiveSource, usePlayerPreferences } from '@/lib/stores/preferencesStore';
import { usePlayerActions, usePlayerStore } from '@/lib/stores/playerStore';
import { streamingOptimizer } from '@/services/streamingOptimizer';
import { SOURCES, buildEmbedUrl, type StreamingSource } from '@/lib/config/sources';
import { readDebridConfig, type TorrentItem } from '@/hooks/useTorrentSources';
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

function isHevcOrDvOnly(torrent: TorrentItem): boolean {
  const combined = `${torrent.codec || ''} ${torrent.title || ''}`.toLowerCase();
  const hasDv = /\b(dv|dovi|dolby\s*vision)\b/.test(combined);
  const hasHevc = /\b(hevc|x265|h\.?265)\b/.test(combined);
  const hasH264 = /\b(x264|h\.?264|avc)\b/.test(combined);
  return hasDv || (hasHevc && !hasH264);
}

export function pickBestAutoTorrent(
  torrents: TorrentItem[],
  preferredQuality: string
): TorrentItem | null {
  if (!torrents || torrents.length === 0) return null;

  const seeded = torrents.filter((t) => (t.seeders || 0) > 0);
  const pool = seeded.length > 0 ? seeded : torrents;

  const qualityOrder =
    preferredQuality === '4k'
      ? ['4K', '1080p', '720p', '480p', 'SD']
      : preferredQuality === '720p'
        ? ['720p', '1080p', '480p', 'SD', '4K']
        : ['1080p', '720p', '4K', '480p', 'SD'];

  const rankQuality = (quality: string) => {
    const idx = qualityOrder.indexOf(quality);
    return idx === -1 ? qualityOrder.length : idx;
  };

  // Track which quality tiers have at least one widely-compatible stream with >= 10 seeders
  const compatibleTierAvailable = new Set<string>();
  for (const item of pool) {
    if (!isHevcOrDvOnly(item) && (item.seeders || 0) >= 10) {
      compatibleTierAvailable.add(item.quality);
    }
  }

  const ranked = [...pool].sort((a, b) => {
    const qDiff = rankQuality(a.quality) - rankQuality(b.quality);
    if (qDiff !== 0) return qDiff;

    if (compatibleTierAvailable.has(a.quality)) {
      const aPenalty = isHevcOrDvOnly(a) ? 1 : 0;
      const bPenalty = isHevcOrDvOnly(b) ? 1 : 0;
      if (aPenalty !== bPenalty) return aPenalty - bPenalty;
    }

    return (b.seeders || 0) - (a.seeders || 0);
  });

  return ranked[0] || null;
}

function isNativeSourceItem(source: SourceItem): boolean {
  return (
    ['hls', 'mp4', 'torrent', 'magnet', 'yts', 'webtorrent'].includes(source.type) ||
    source.url.startsWith('magnet:')
  );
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

  const preferredStartSourceId =
    playerPrefs.sourceSelectionMode === 'manual' ? activeSource.id : SOURCES[0].id;

  const [sessionSourceId, setSessionSourceId] = useState<string>(preferredStartSourceId);
  const [failoverAttempt, setFailoverAttempt] = useState<number>(0);
  const failoverAttemptRef = useRef<number>(0);

  const [isAutoResolvingDirect, setIsAutoResolvingDirect] = useState<boolean>(() => {
    if (typeof window === 'undefined' || initialSource) return false;
    if (!playerPrefs.preferTorrents) return false;
    const debrid = readDebridConfig();
    return !window.electron && debrid.provider !== 'none' && Boolean(debrid.token);
  });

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

  const effectiveSource: StreamingSource = useMemo(
    () => SOURCES.find((s) => s.id === sessionSourceId) || SOURCES[0],
    [sessionSourceId]
  );

  // Reset identity-linked state when content changes
  useEffect(() => {
    setSessionSourceId(preferredStartSourceId);
    failoverAttemptRef.current = 0;
    setFailoverAttempt(0);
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
  }, [tmdbId, season, episode, type, initialSource, preferredStartSourceId]);

  // Keep session source synced when mode or saved manual server changes from Settings
  useEffect(() => {
    setSessionSourceId(preferredStartSourceId);
    failoverAttemptRef.current = 0;
    setFailoverAttempt(0);
    setSelectedEmbedUrl(null);
  }, [playerPrefs.sourceSelectionMode, activeSource.id, preferredStartSourceId]);

  // Optional non-blocking MAL ID lookup for anime on VidLink
  useEffect(() => {
    if (type !== 'anime' || !content?.title || effectiveSource.id !== 'vidlink') {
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
  }, [type, content?.title, episode, effectiveSource.id, playerPrefs.audioLanguage]);

  // Immediate t=0ms embed URL for the active verified server
  const memoizedUrl = useMemo(() => {
    return buildEmbedUrl(effectiveSource.id, {
      tmdbId,
      type,
      season,
      episode,
      animeEndpoint,
      theme,
      startAt,
    });
  }, [effectiveSource.id, animeEndpoint, episode, season, tmdbId, type, theme, startAt]);

  // Always expose all live-verified embed servers immediately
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

  // Automatic zero-click Debrid resolution (Web only, when Debrid is connected in Settings)
  useEffect(() => {
    const isElectron = typeof window !== 'undefined' && Boolean(window.electron);
    if (isElectron || initialSource || !playerPrefs.preferTorrents) {
      setIsAutoResolvingDirect(false);
      return;
    }

    const debrid = readDebridConfig();
    if (debrid.provider === 'none' || !debrid.token) {
      setIsAutoResolvingDirect(false);
      return;
    }

    const cleanId = String(tmdbId).replace(/^(tmdb_|tv_|movie_|series_)/, '');
    if (!/^\d+$/.test(cleanId)) {
      setIsAutoResolvingDirect(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    const autoResolveDebrid = async () => {
      setIsAutoResolvingDirect(true);
      try {
        const params = new URLSearchParams({
          id: cleanId,
          type,
          season: String(season),
          episode: String(episode),
        });

        const lookupTimeout = AbortSignal.timeout(4000);
        const lookupSignal =
          typeof AbortSignal.any === 'function'
            ? AbortSignal.any([controller.signal, lookupTimeout])
            : controller.signal;

        const lookupRes = await fetch(`/api/torrents?${params.toString()}`, {
          signal: lookupSignal,
        });
        if (!lookupRes.ok || cancelled) return;

        const lookupData = (await lookupRes.json().catch(() => null)) as {
          sources?: TorrentItem[];
        } | null;
        const best = pickBestAutoTorrent(lookupData?.sources || [], playerPrefs.defaultQuality);
        if (!best || cancelled) return;

        const resolveTimeout = AbortSignal.timeout(4500);
        const resolveSignal =
          typeof AbortSignal.any === 'function'
            ? AbortSignal.any([controller.signal, resolveTimeout])
            : controller.signal;

        const resolveRes = await fetch('/api/torrents/resolve', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-debrid-token': debrid.token,
          },
          body: JSON.stringify({
            infoHash: best.infoHash,
            magnet: best.magnet,
            provider: debrid.provider,
            fileIdx: best.fileIdx,
          }),
          signal: resolveSignal,
        });
        if (!resolveRes.ok || cancelled) return;

        const data = (await resolveRes.json().catch(() => null)) as {
          status?: string;
          url?: string;
        } | null;

        if (!cancelled && data?.status === 'ready' && typeof data.url === 'string') {
          const providerLabel = debrid.provider === 'torbox' ? 'TorBox' : 'Real-Debrid';
          const directItem: SourceItem = {
            url: data.url,
            type: 'mp4',
            quality: best.quality,
            provider: `${providerLabel} · ${best.quality}`,
          };
          setActiveSourceUrl(directItem.url);
          setSelectedEmbedUrl(null);
          setDirectResult({
            sources: [directItem],
            subtitles: [],
            provider: directItem.provider,
          });
          usePlayerStore.getState().updateMediaSource(directItem.url);
          setHasFailedNative(false);
        }
      } catch {
        // Silent fallback to instant embed server
      } finally {
        if (!cancelled) {
          setIsAutoResolvingDirect(false);
        }
      }
    };

    void autoResolveDebrid();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [tmdbId, type, season, episode, initialSource, playerPrefs.preferTorrents, playerPrefs.defaultQuality]);

  // Media store sync + silent background native source discovery (Electron only)
  useEffect(() => {
    let isCancelled = false;

    const applyNativeCandidates = (sources: SourceItem[], baseResult?: Partial<DirectSource>) => {
      const nativeSources = sources.filter(isNativeSourceItem);
      if (nativeSources.length === 0) return false;
      setHasFailedNative(false);
      setDirectResult({
        sources: nativeSources,
        subtitles: baseResult?.subtitles || [],
        provider: baseResult?.provider || nativeSources[0].provider,
      });
      setActiveSourceUrl(nativeSources[0].url);
      setSelectedEmbedUrl(null);
      usePlayerStore.getState().updateMediaSource(nativeSources[0].url);
      return true;
    };

    const tryElectronTorrentFallback = async () => {
      if (!playerPrefs.preferTorrents) return;
      const cleanId = String(tmdbId).replace(/^(tmdb_|tv_|movie_|series_)/, '');
      if (!/^\d+$/.test(cleanId)) return;
      try {
        const params = new URLSearchParams({
          id: cleanId,
          type,
          season: String(season),
          episode: String(episode),
        });
        const res = await fetch(`/api/torrents?${params.toString()}`, {
          signal: AbortSignal.timeout(4000),
        });
        if (!res.ok || isCancelled) return;
        const data = (await res.json().catch(() => null)) as { sources?: TorrentItem[] } | null;
        const best = pickBestAutoTorrent(data?.sources || [], playerPrefs.defaultQuality);
        if (!best || isCancelled) return;

        const torrentItem: SourceItem = {
          url: best.magnet,
          type: 'magnet',
          quality: best.quality,
          provider: `${best.provider} P2P`,
        };
        setBackendSources([torrentItem]);
        applyNativeCandidates([torrentItem], { provider: torrentItem.provider });
      } catch {
        // Embed server continues playing seamlessly
      }
    };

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
      // (unless Debrid auto-resolution handled direct HTTPS streaming above).
      const isElectron = typeof window !== 'undefined' && Boolean(window.electron);
      if (!isElectron || initialSource) {
        return;
      }

      const key = streamingOptimizer.getPreloadKey(tmdbId, type, Number(season), Number(episode));
      const cached = streamingOptimizer.getPreloaded(key);

      if (cached && cached.sources.length > 0) {
        if (isCancelled) return;
        setBackendSources(cached.sources as SourceItem[]);
        const foundNative = applyNativeCandidates(cached.sources as SourceItem[], cached as DirectSource);
        if (!foundNative) {
          await tryElectronTorrentFallback();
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

        if (isCancelled) return;

        if (!result || result.sources.length === 0) {
          await tryElectronTorrentFallback();
          return;
        }

        const prioritizedSources = [...result.sources];
        if (globalPrefs.av1MasterStream) {
          prioritizedSources.sort((a, b) => {
            const aScore = a.url.toLowerCase().includes('av1') || a.url.toLowerCase().includes('10bit') ? 1 : 0;
            const bScore = b.url.toLowerCase().includes('av1') || b.url.toLowerCase().includes('10bit') ? 1 : 0;
            return bScore - aScore;
          });
        }

        setBackendSources(prioritizedSources as SourceItem[]);
        const foundNative = applyNativeCandidates(prioritizedSources as SourceItem[], result as DirectSource);
        if (!foundNative) {
          await tryElectronTorrentFallback();
        }
      } catch {
        if (!isCancelled) {
          await tryElectronTorrentFallback();
        }
      }
    };

    void syncMediaState();

    return () => {
      isCancelled = true;
    };
  }, [
    tmdbId,
    season,
    episode,
    type,
    initialSource,
    playerPrefs.audioLanguage,
    playerPrefs.preferTorrents,
    playerPrefs.defaultQuality,
    loadMedia,
    resetPlayer,
    globalPrefs.av1MasterStream,
  ]);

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
      const isNative = isNativeSourceItem(source);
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

  const advanceSessionSource = useCallback(() => {
    setSelectedEmbedUrl(null);
    setDirectResult(null);
    setActiveSourceUrl('');
    setHasFailedNative(false);
    setSessionSourceId((currentId) => {
      const currentIdx = SOURCES.findIndex((s) => s.id === currentId);
      const nextIdx = (currentIdx + 1) % SOURCES.length;
      return SOURCES[nextIdx].id;
    });
  }, []);

  const triggerAutoFailover = useCallback(() => {
    if (!playerPrefs.autoFailover) return false;
    const isElectron = typeof window !== 'undefined' && Boolean(window.electron);
    const maxAttempts = isElectron ? 3 : 2;
    if (failoverAttemptRef.current >= maxAttempts) {
      return false;
    }
    failoverAttemptRef.current += 1;
    setFailoverAttempt(failoverAttemptRef.current);
    advanceSessionSource();
    return true;
  }, [playerPrefs.autoFailover, advanceSessionSource]);

  const handleNativeError = useCallback(
    (error: unknown) => {
      console.warn('[NovaStream] Native source error:', error);

      const currentIdx = allSources.findIndex((s) => s.url === activeSourceUrl);
      const nextSource = currentIdx >= 0 ? allSources[currentIdx + 1] : undefined;

      if (nextSource && isNativeSourceItem(nextSource)) {
        handleSourceSelect(nextSource);
        return false;
      }

      // Fall back cleanly to effective embed source with auto-failover intact
      setDirectResult(null);
      setActiveSourceUrl('');
      setSelectedEmbedUrl(null);
      setHasFailedNative(true);
      return true;
    },
    [allSources, activeSourceUrl, handleSourceSelect]
  );

  // Session-scoped source events (never mutate persistent preferred server in Settings)
  useEffect(() => {
    const handleDirectPlay = (event: Event) => {
      const customEvent = event as CustomEvent<SourceItem>;
      if (customEvent?.detail?.url) {
        failoverAttemptRef.current = 0;
        setFailoverAttempt(0);
        handleSourceSelect(customEvent.detail);
      }
    };

    const handleSelectSource = (event: Event) => {
      const customEvent = event as CustomEvent<{ sourceId?: string }>;
      const sourceId = customEvent?.detail?.sourceId;
      if (!sourceId || !SOURCES.some((s) => s.id === sourceId)) return;
      failoverAttemptRef.current = 0;
      setFailoverAttempt(0);
      setDirectResult(null);
      setActiveSourceUrl('');
      setSelectedEmbedUrl(null);
      setHasFailedNative(false);
      setSessionSourceId(sourceId);
    };

    const handleNextSource = () => {
      failoverAttemptRef.current = 0;
      setFailoverAttempt(0);
      advanceSessionSource();
    };

    window.addEventListener('AG_PLAY_DIRECT_SOURCE', handleDirectPlay);
    window.addEventListener('AG_SELECT_SOURCE', handleSelectSource);
    window.addEventListener('AG_NEXT_SOURCE', handleNextSource);
    return () => {
      window.removeEventListener('AG_PLAY_DIRECT_SOURCE', handleDirectPlay);
      window.removeEventListener('AG_SELECT_SOURCE', handleSelectSource);
      window.removeEventListener('AG_NEXT_SOURCE', handleNextSource);
    };
  }, [handleSourceSelect, advanceSessionSource]);

  return {
    src,
    effectiveSource,
    isAutoResolvingDirect,
    failoverAttempt,
    triggerAutoFailover,
    isNativeSource,
    allSources,
    directResult,
    activeSourceUrl,
    isFetchingMalId: false,
    hasFailedNative,
    isSearchingSources: isAutoResolvingDirect,
    isYouTubeSource,
    handleSourceSelect,
    handleNativeError,
    cycleToNextSource,
  };
}
