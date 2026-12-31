import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { toast } from 'sonner';
import { useLocalDataStore } from '@/lib/stores/localDataStore';
import { useUserPreferencesStore, useActiveSource, usePlayerPreferences } from '@/lib/stores/preferencesStore';
import { usePlayerActions, usePlayerStore } from '@/lib/stores/playerStore';
import { streamingOptimizer } from '@/services/streamingOptimizer';
import { SOURCES, buildEmbedUrl, type StreamingSource } from '@/lib/config/sources';
import {
  readDebridConfig,
  fetchServerDebridCapability,
  getCachedServerDebrid,
  getDebridProviderMeta,
  fetchTorrentioDirect,
  mergeAndDedupeTorrents,
  type ActiveDebridProvider,
  type TorrentItem,
} from '@/hooks/useTorrentSources';
import { isBrowserWebTorrentSupported } from '@/lib/torrent/browserTorrentEngine';
import {
  buildBridgeStreamUrl,
  getEffectiveTorrentBridgeConfig,
  getEffectiveTorrentBridgeUrl,
} from '@/lib/torrent/bridgeConfig';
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

export function rankAutoTorrents(
  torrents: TorrentItem[],
  preferredQuality: string
): TorrentItem[] {
  if (!torrents || torrents.length === 0) return [];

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

  return [...pool].sort((a, b) => {
    const qDiff = rankQuality(a.quality) - rankQuality(b.quality);
    if (qDiff !== 0) return qDiff;

    if (compatibleTierAvailable.has(a.quality)) {
      const aPenalty = isHevcOrDvOnly(a) ? 1 : 0;
      const bPenalty = isHevcOrDvOnly(b) ? 1 : 0;
      if (aPenalty !== bPenalty) return aPenalty - bPenalty;
    }

    return (b.seeders || 0) - (a.seeders || 0);
  });
}

export function pickBestAutoTorrent(
  torrents: TorrentItem[],
  preferredQuality: string
): TorrentItem | null {
  return rankAutoTorrents(torrents, preferredQuality)[0] || null;
}

function parseSizeGb(rawSize?: string): number {
  if (!rawSize) return 0;
  const match = rawSize.match(/([\d.]+)\s*(tb|gb|mb)/i);
  if (!match) return 0;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return 0;
  const unit = match[2].toLowerCase();
  if (unit === 'tb') return value * 1024;
  if (unit === 'mb') return value / 1024;
  return value;
}

export function rankBrowserP2PTorrents(
  torrents: TorrentItem[],
  preferredQuality: string
): TorrentItem[] {
  if (!torrents || torrents.length === 0) return [];

  const withWebRtc = torrents.filter(
    (t) => (t.webrtcSeeders || 0) > 0 || (t.webrtcPeers || 0) > 0
  );
  if (withWebRtc.length === 0) return [];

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

  return [...withWebRtc].sort((a, b) => {
    // 1. Prefer complete WebRTC seeders over leecher-only swarms
    const aHasSeed = (a.webrtcSeeders || 0) > 0 ? 0 : 1;
    const bHasSeed = (b.webrtcSeeders || 0) > 0 ? 0 : 1;
    if (aHasSeed !== bHasSeed) return aHasSeed - bHasSeed;

    // 2. Strongly prefer browser-native H.264/MP4 over HEVC/DV
    const aHevc = isHevcOrDvOnly(a) ? 1 : 0;
    const bHevc = isHevcOrDvOnly(b) ? 1 : 0;
    if (aHevc !== bHevc) return aHevc - bHevc;

    // 3. Avoid huge >= 20 GB REMUX files within the same codec tier
    const aHuge = parseSizeGb(a.size) >= 20 ? 1 : 0;
    const bHuge = parseSizeGb(b.size) >= 20 ? 1 : 0;
    if (aHuge !== bHuge) return aHuge - bHuge;

    // 4. Preferred resolution
    const qDiff = rankQuality(a.quality) - rankQuality(b.quality);
    if (qDiff !== 0) return qDiff;

    // 5. Higher WebRTC seeder / peer counts
    const seedDiff = (b.webrtcSeeders || 0) - (a.webrtcSeeders || 0);
    if (seedDiff !== 0) return seedDiff;

    const peerDiff = (b.webrtcPeers || 0) - (a.webrtcPeers || 0);
    if (peerDiff !== 0) return peerDiff;

    return (b.seeders || 0) - (a.seeders || 0);
  });
}

function isNativeSourceItem(source: SourceItem): boolean {
  return (
    ['hls', 'mp4', 'torrent', 'magnet', 'yts', 'webtorrent'].includes(source.type) ||
    source.url.startsWith('magnet:')
  );
}

function makeTimeoutSignal(baseSignal: AbortSignal, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return typeof AbortSignal.any === 'function'
    ? AbortSignal.any([baseSignal, timeout])
    : timeout;
}

const MAX_AUTO_TORRENT_CANDIDATES = 5;
const MAX_NATIVE_FAILOVER_RETRIES = 4;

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
  const [forceEmbedForSession, setForceEmbedForSession] = useState<boolean>(false);
  const failoverAttemptRef = useRef<number>(0);
  const nativeFailoverCountRef = useRef<number>(0);
  const userOverrodeSourceRef = useRef<boolean>(false);
  const autoResolveAbortRef = useRef<AbortController | null>(null);
  const preferTorrentsRef = useRef<boolean>(playerPrefs.preferTorrents);
  preferTorrentsRef.current = playerPrefs.preferTorrents;

  const torrentsOnlyActive = playerPrefs.torrentsOnlyMode && !forceEmbedForSession;
  const torrentsOnlyActiveRef = useRef<boolean>(torrentsOnlyActive);
  torrentsOnlyActiveRef.current = torrentsOnlyActive;

  const shouldHoldForTorrentFirst = () => {
    if (typeof window === 'undefined' || initialSource) return false;
    if (playerPrefs.torrentsOnlyMode) return true;
    if (!preferTorrentsRef.current) return false;
    if (window.electron) return true;
    const debrid = readDebridConfig();
    if (debrid.provider !== 'none' && Boolean(debrid.token)) return true;
    if (getCachedServerDebrid()) return true;
    if (getEffectiveTorrentBridgeUrl()) return true;
    return isBrowserWebTorrentSupported();
  };

  const [isAutoResolvingDirect, setIsAutoResolvingDirect] = useState<boolean>(() => {
    if (typeof window === 'undefined' || initialSource) return false;
    if (playerPrefs.torrentsOnlyMode) return true;
    if (!playerPrefs.preferTorrents) return false;
    if (window.electron) return true;
    const debrid = readDebridConfig();
    if (debrid.provider !== 'none' && Boolean(debrid.token)) return true;
    if (getCachedServerDebrid()) return true;
    if (getEffectiveTorrentBridgeUrl()) return true;
    return isBrowserWebTorrentSupported();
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
  const [lastNativeError, setLastNativeError] = useState<string | null>(null);
  const [isAutoWebRtcAttempt, setIsAutoWebRtcAttempt] = useState<boolean>(false);
  const [torrentRetryNonce, setTorrentRetryNonce] = useState<number>(0);

  const effectiveSource: StreamingSource = useMemo(
    () => SOURCES.find((s) => s.id === sessionSourceId) || SOURCES[0],
    [sessionSourceId]
  );

  // Reset identity-linked state when content changes
  useEffect(() => {
    userOverrodeSourceRef.current = false;
    setForceEmbedForSession(false);
    setSessionSourceId(preferredStartSourceId);
    failoverAttemptRef.current = 0;
    nativeFailoverCountRef.current = 0;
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
    setLastNativeError(null);
    setIsAutoWebRtcAttempt(false);
    setAnimeEndpoint(null);
    setIsAutoResolvingDirect(shouldHoldForTorrentFirst());
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  // Immediate t=0ms embed URL for the active verified server (never depend on live currentTime!)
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
    if (selectedEmbedUrl || forceEmbedForSession) return false;

    if (initialSource) {
      if (
        initialSource.startsWith('magnet:') ||
        initialSource.includes('.m3u8') ||
        initialSource.includes('.mp4') ||
        /\/stream\?.*magnet=/i.test(initialSource)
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
    const isBridgeStream = /\/stream\?.*magnet=/i.test(url);
    const isLocalStream = url.startsWith('http://localhost:') || url.startsWith('http://127.0.0.1:');

    return isMagnet || isDirectStream || isBridgeStream || isLocalStream;
  }, [selectedEmbedUrl, forceEmbedForSession, activeSourceUrl, directResult, initialSource]);

  const isYouTubeSource = useMemo(() => {
    const url = src?.toLowerCase() || '';
    return url.includes('youtube.com') || url.includes('youtu.be');
  }, [src]);

  // Keep media store synchronized with active identity/source
  useEffect(() => {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tmdbId, season, episode, type, src, loadMedia, resetPlayer]);

  // Unified 4-tier waterfall: Debrid -> Torrent Bridge -> Browser WebRTC P2P -> Streaming Servers
  useEffect(() => {
    if (
      initialSource ||
      userOverrodeSourceRef.current ||
      forceEmbedForSession ||
      (!playerPrefs.preferTorrents && !playerPrefs.torrentsOnlyMode)
    ) {
      setIsAutoResolvingDirect(false);
      return;
    }

    const isElectron = typeof window !== 'undefined' && Boolean(window.electron);
    const cleanId = String(tmdbId).replace(/^(tmdb_|tv_|movie_|series_)/, '');
    const hasNumericId = /^\d+$/.test(cleanId);

    let cancelled = false;
    const controller = new AbortController();
    autoResolveAbortRef.current = controller;

    const applyNativeList = (nativeItems: SourceItem[], subtitles?: DirectSource['subtitles']) => {
      if (nativeItems.length === 0 || cancelled || userOverrodeSourceRef.current) return false;
      setBackendSources(nativeItems);
      setHasFailedNative(false);
      setDirectResult({
        sources: nativeItems,
        subtitles: subtitles || [],
        provider: nativeItems[0].provider,
      });
      setActiveSourceUrl(nativeItems[0].url);
      setSelectedEmbedUrl(null);
      usePlayerStore.getState().updateMediaSource(nativeItems[0].url);
      return true;
    };

    const lookupRankedTorrents = async (skipScrape: boolean): Promise<TorrentItem[]> => {
      if (!hasNumericId) return [];
      const params = new URLSearchParams({
        id: cleanId,
        type,
        season: String(season),
        episode: String(episode),
      });
      if (skipScrape) {
        params.set('skipScrape', '1');
      }
      const res = await fetch(`/api/torrents?${params.toString()}`, {
        signal: makeTimeoutSignal(controller.signal, 10000),
      });
      if (!res.ok || cancelled || userOverrodeSourceRef.current) return [];
      const data = (await res.json().catch(() => null)) as {
        imdbId?: string | null;
        sources?: TorrentItem[];
        activeProviders?: string[];
      } | null;

      let sources = Array.isArray(data?.sources) ? data.sources : [];
      const activeProviders = Array.isArray(data?.activeProviders) ? data.activeProviders : [];
      if (data?.imdbId && !activeProviders.includes('Torrentio') && !cancelled && !userOverrodeSourceRef.current) {
        const directTorrentio = await fetchTorrentioDirect(
          data.imdbId,
          type,
          Number(season),
          Number(episode)
        );
        if (directTorrentio.length > 0 && !cancelled && !userOverrodeSourceRef.current) {
          sources = mergeAndDedupeTorrents(sources, directTorrentio);
        }
      }

      return rankAutoTorrents(sources, playerPrefs.defaultQuality);
    };

    const runElectronTorrentFirst = async () => {
      setIsAutoResolvingDirect(true);
      try {
        const key = streamingOptimizer.getPreloadKey(tmdbId, type, Number(season), Number(episode));
        const cached = streamingOptimizer.getPreloaded(key);

        const optimizerPromise = (async (): Promise<DirectSource | null> => {
          if (cached && cached.sources.length > 0) {
            return cached as DirectSource;
          }
          try {
            let timer: ReturnType<typeof setTimeout> | null = null;
            const res = await Promise.race([
              streamingOptimizer.preloadSources(
                cleanId,
                type,
                Number(season),
                Number(episode),
                content?.title || '',
                playerPrefs.audioLanguage
              ),
              new Promise<null>((resolve) => {
                timer = setTimeout(() => resolve(null), 4000);
              }),
            ]);
            if (timer) clearTimeout(timer);
            return (res as DirectSource | null) || null;
          } catch {
            return null;
          }
        })();

        const [torrentsResult, optimizerResult] = await Promise.allSettled([
          lookupRankedTorrents(true),
          optimizerPromise,
        ]);

        if (cancelled || userOverrodeSourceRef.current) return;

        const rankedTorrents =
          torrentsResult.status === 'fulfilled'
            ? torrentsResult.value.slice(0, MAX_AUTO_TORRENT_CANDIDATES)
            : [];
        const torrentItems: SourceItem[] = rankedTorrents.map((t) => ({
          url: t.magnet,
          type: 'magnet',
          quality: t.quality,
          provider: `${t.provider} P2P · ${t.quality}`,
          size: t.size,
          seeders: String(t.seeders || 0),
        }));

        const optData = optimizerResult.status === 'fulfilled' ? optimizerResult.value : null;
        const optNative = (optData?.sources || []).filter(isNativeSourceItem);
        if (globalPrefs.av1MasterStream && optNative.length > 1) {
          optNative.sort((a, b) => {
            const aScore = a.url.toLowerCase().includes('av1') || a.url.toLowerCase().includes('10bit') ? 1 : 0;
            const bScore = b.url.toLowerCase().includes('av1') || b.url.toLowerCase().includes('10bit') ? 1 : 0;
            return bScore - aScore;
          });
        }

        const seenUrls = new Set(torrentItems.map((t) => t.url));
        const combinedNative = [
          ...torrentItems,
          ...optNative.filter((s) => !seenUrls.has(s.url)),
        ];

        applyNativeList(combinedNative, optData?.subtitles);
      } catch {
        // Silent fallback to verified embed servers
      } finally {
        if (!cancelled) {
          setIsAutoResolvingDirect(false);
        }
      }
    };

    const runWebTorrentFirst = async () => {
      if (userOverrodeSourceRef.current) {
        setIsAutoResolvingDirect(false);
        return;
      }

      if (!hasNumericId) {
        setIsAutoResolvingDirect(false);
        return;
      }

      const clientDebrid = readDebridConfig();
      const hasClientDebrid = clientDebrid.provider !== 'none' && Boolean(clientDebrid.token);

      let effectiveProvider: ActiveDebridProvider | null = hasClientDebrid
        ? (clientDebrid.provider as ActiveDebridProvider)
        : null;
      const clientToken = hasClientDebrid ? clientDebrid.token : '';

      if (!effectiveProvider) {
        effectiveProvider = await fetchServerDebridCapability();
        if (cancelled || userOverrodeSourceRef.current) return;
      }

      const bridgeConfig = getEffectiveTorrentBridgeConfig();
      const bridgeUrl = bridgeConfig.url;
      const canBrowserP2P = isBrowserWebTorrentSupported();

      if (!effectiveProvider && !bridgeUrl && !canBrowserP2P) {
        if (torrentsOnlyActiveRef.current) {
          setLastNativeError(
            'This browser does not support WebRTC P2P. Connect a Torrent Bridge or free Debrid key in Settings.'
          );
        }
        setIsAutoResolvingDirect(false);
        return;
      }

      setIsAutoResolvingDirect(true);
      try {
        // Probe Bridge health first so an offline Bridge never skips WebRTC scraping
        let bridgeReachable = false;
        if (bridgeUrl) {
          try {
            const healthUrl = bridgeConfig.token
              ? `${bridgeUrl}/health?token=${encodeURIComponent(bridgeConfig.token)}`
              : `${bridgeUrl}/health`;
            const healthRes = await fetch(healthUrl, {
              signal: makeTimeoutSignal(controller.signal, 1500),
            });
            if (healthRes.ok) {
              const healthData = (await healthRes.json().catch(() => null)) as {
                ok?: boolean;
                authRequired?: boolean;
                authorized?: boolean;
              } | null;
              bridgeReachable =
                Boolean(healthData?.ok) &&
                !(healthData?.authRequired && healthData?.authorized === false);
            }
          } catch {
            bridgeReachable = false;
          }

          if (cancelled || userOverrodeSourceRef.current) return;

          if (!bridgeReachable && !torrentsOnlyActiveRef.current) {
            toast.warning('Torrent Bridge unreachable — trying Browser P2P');
          }
        }

        const initialSkipScrape = Boolean(effectiveProvider || bridgeReachable);
        let allCandidates = await lookupRankedTorrents(initialSkipScrape);
        if (cancelled || userOverrodeSourceRef.current) return;

        if (allCandidates.length === 0) {
          if (torrentsOnlyActiveRef.current) {
            setLastNativeError('No indexed torrents were found for this title.');
          }
          return;
        }

        // Tier 1: Instant cached Debrid stream if configured
        if (effectiveProvider) {
          const totalBudgetDeadline = Date.now() + 9000;
          const providerLabel = getDebridProviderMeta(effectiveProvider)?.label || effectiveProvider;

          for (const candidate of allCandidates.slice(0, MAX_AUTO_TORRENT_CANDIDATES)) {
            if (cancelled || userOverrodeSourceRef.current) return;
            const remainingMs = totalBudgetDeadline - Date.now();
            if (remainingMs <= 500) break;

            const attemptTimeoutMs = Math.min(3500, remainingMs);
            const headers: Record<string, string> = {
              'Content-Type': 'application/json',
            };
            if (clientToken) {
              headers['x-debrid-token'] = clientToken;
            }

            try {
              const resolveRes = await fetch('/api/torrents/resolve', {
                method: 'POST',
                headers,
                body: JSON.stringify({
                  infoHash: candidate.infoHash,
                  magnet: candidate.magnet,
                  provider: effectiveProvider,
                  fileIdx: candidate.fileIdx,
                  season: type === 'movie' ? undefined : Number(season),
                  episode: type === 'movie' ? undefined : Number(episode),
                  onlyIfCached: true,
                }),
                signal: makeTimeoutSignal(controller.signal, attemptTimeoutMs),
              });

              if (resolveRes.status === 401) {
                break;
              }
              if (!resolveRes.ok || cancelled || userOverrodeSourceRef.current) continue;

              const data = (await resolveRes.json().catch(() => null)) as {
                status?: string;
                url?: string;
              } | null;

              if (!cancelled && !userOverrodeSourceRef.current && data?.status === 'ready' && typeof data.url === 'string') {
                const directItem: SourceItem = {
                  url: data.url,
                  type: 'mp4',
                  quality: candidate.quality,
                  provider: `${providerLabel} · ${candidate.quality}`,
                };
                setIsAutoWebRtcAttempt(false);
                applyNativeList([directItem]);
                return;
              }
            } catch {
              // Try next cached candidate within remaining budget
            }
          }
        }

        // Tier 2: TCP/UDP Torrent-to-HTTP Range Bridge (already health-probed)
        if (!cancelled && !userOverrodeSourceRef.current && bridgeReachable) {
          const bridgeItems: SourceItem[] = [];
          for (const t of allCandidates.slice(0, MAX_AUTO_TORRENT_CANDIDATES)) {
            const streamUrl = buildBridgeStreamUrl({
              magnet: t.magnet,
              season: type === 'movie' ? undefined : season,
              episode: type === 'movie' ? undefined : episode,
              fileIdx: t.fileIdx,
              bridgeConfig,
            });
            if (streamUrl) {
              bridgeItems.push({
                url: streamUrl,
                type: 'mp4',
                quality: t.quality,
                provider: `${t.provider} Bridge · ${t.quality}`,
                size: t.size,
                seeders: String(t.seeders || 0),
              });
            }
          }

          if (bridgeItems.length > 0) {
            setLastNativeError(null);
            setIsAutoWebRtcAttempt(false);
            applyNativeList(bridgeItems);
            return;
          }
        }

        // Tier 3: Direct Browser WebRTC P2P using live WebRTC-seeded torrents
        if (!cancelled && !userOverrodeSourceRef.current && canBrowserP2P) {
          // If Debrid was configured (so scrape was skipped) and returned no cached stream,
          // re-query once with live WebRTC scraping enabled so Tier 3 still works.
          if (initialSkipScrape && !bridgeReachable) {
            const scrapedCandidates = await lookupRankedTorrents(false);
            if (cancelled || userOverrodeSourceRef.current) return;
            if (scrapedCandidates.length > 0) {
              allCandidates = scrapedCandidates;
            }
          }

          const rankedRtc = rankBrowserP2PTorrents(allCandidates, playerPrefs.defaultQuality);
          const seededLimit = torrentsOnlyActiveRef.current ? MAX_AUTO_TORRENT_CANDIDATES : 3;
          const seededCandidates = rankedRtc
            .filter((t) => (t.webrtcSeeders || 0) >= 1)
            .slice(0, seededLimit);
          const webRtcCandidates =
            seededCandidates.length > 0 ? seededCandidates : rankedRtc.slice(0, 2);

          if (webRtcCandidates.length > 0) {
            const p2pItems: SourceItem[] = webRtcCandidates.map((t) => ({
              url: t.magnet,
              type: 'magnet',
              quality: t.quality,
              provider: `${t.provider} Web P2P · ${t.quality}`,
              size: t.size,
              seeders: String(t.webrtcSeeders || t.webrtcPeers || t.seeders || 0),
            }));
            setLastNativeError(null);
            setIsAutoWebRtcAttempt(!torrentsOnlyActiveRef.current);
            applyNativeList(p2pItems);
            return;
          }
        }

        // Tier 4: Streaming servers (default when Torrents-Only is off), else surface clear error
        if (torrentsOnlyActiveRef.current && !cancelled && !userOverrodeSourceRef.current) {
          setLastNativeError(
            bridgeUrl
              ? 'Torrent Bridge is unreachable and no WebRTC browser peers are active. Check Settings or play via Streaming Server.'
              : 'None of the indexed torrents have active WebRTC browser peers right now. Connect a Torrent Bridge or free Debrid key in Settings, or play via Streaming Server.'
          );
        }
      } catch (err) {
        if (torrentsOnlyActiveRef.current && !cancelled && !userOverrodeSourceRef.current) {
          setLastNativeError(
            err instanceof Error ? err.message : 'Failed to look up torrent sources.'
          );
        }
      } finally {
        if (!cancelled) {
          setIsAutoResolvingDirect(false);
        }
      }
    };

    if (isElectron) {
      void runElectronTorrentFirst();
    } else {
      void runWebTorrentFirst();
    }

    return () => {
      cancelled = true;
      controller.abort();
      if (autoResolveAbortRef.current === controller) {
        autoResolveAbortRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    tmdbId,
    season,
    episode,
    type,
    initialSource,
    playerPrefs.preferTorrents,
    playerPrefs.torrentsOnlyMode,
    playerPrefs.defaultQuality,
    playerPrefs.audioLanguage,
    globalPrefs.av1MasterStream,
    forceEmbedForSession,
    torrentRetryNonce,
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

  const activateSource = useCallback(
    (source: SourceItem) => {
      const isNative = isNativeSourceItem(source);
      const { updateMediaSource } = usePlayerStore.getState();

      if (isNative) {
        setForceEmbedForSession(false);
        setActiveSourceUrl(source.url);
        setSelectedEmbedUrl(null);
        setDirectResult({
          sources: [source],
          subtitles: directResult?.subtitles || [],
          provider: source.provider,
        });
        updateMediaSource(source.url);
        setHasFailedNative(false);
        setLastNativeError(null);
      } else {
        setForceEmbedForSession(true);
        setActiveSourceUrl('');
        setSelectedEmbedUrl(source.url);
        setDirectResult(null);
        updateMediaSource(source.url);
      }
    },
    [directResult?.subtitles]
  );

  const handleSourceSelect = useCallback(
    (source: SourceItem) => {
      userOverrodeSourceRef.current = true;
      autoResolveAbortRef.current?.abort();
      setIsAutoResolvingDirect(false);
      nativeFailoverCountRef.current = 0;
      activateSource(source);
    },
    [activateSource]
  );

  const advanceSessionSource = useCallback(() => {
    setSelectedEmbedUrl(null);
    setDirectResult(null);
    setActiveSourceUrl('');
    setHasFailedNative(false);
    setLastNativeError(null);
    setSessionSourceId((currentId) => {
      const currentIdx = SOURCES.findIndex((s) => s.id === currentId);
      const nextIdx = (currentIdx + 1) % SOURCES.length;
      return SOURCES[nextIdx].id;
    });
  }, []);

  const triggerAutoFailover = useCallback(() => {
    if (torrentsOnlyActiveRef.current || !playerPrefs.autoFailover) return false;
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
      const errorMsg =
        error instanceof Error
          ? error.message
          : typeof error === 'string'
            ? error
            : 'Torrent stream failed to start.';

      const currentIdx = allSources.findIndex((s) => s.url === activeSourceUrl);
      const nextSource = currentIdx >= 0 ? allSources[currentIdx + 1] : undefined;
      const isElectronEnv = typeof window !== 'undefined' && Boolean(window.electron);
      const isWebMagnetFail = !torrentsOnlyActiveRef.current && !isElectronEnv && activeSourceUrl.startsWith('magnet:');
      const maxRetries = isWebMagnetFail
        ? 2
        : torrentsOnlyActiveRef.current || isElectronEnv
          ? MAX_NATIVE_FAILOVER_RETRIES
          : 2;

      if (
        nextSource &&
        isNativeSourceItem(nextSource) &&
        nativeFailoverCountRef.current < maxRetries
      ) {
        nativeFailoverCountRef.current += 1;
        activateSource(nextSource);
        return false;
      }

      // Exhausted native torrent candidates
      setDirectResult(null);
      setActiveSourceUrl('');
      setSelectedEmbedUrl(null);
      setIsAutoWebRtcAttempt(false);
      failoverAttemptRef.current = 0;
      setFailoverAttempt(0);
      setLastNativeError(errorMsg);
      setHasFailedNative(true);
      if (!torrentsOnlyActiveRef.current) {
        toast.info('No active torrent peers — switching to backup server');
      }
      return true;
    },
    [allSources, activeSourceUrl, activateSource]
  );

  const retryTorrents = useCallback(() => {
    userOverrodeSourceRef.current = false;
    autoResolveAbortRef.current?.abort();
    nativeFailoverCountRef.current = 0;
    failoverAttemptRef.current = 0;
    setFailoverAttempt(0);
    setForceEmbedForSession(false);
    setDirectResult(null);
    setActiveSourceUrl('');
    setSelectedEmbedUrl(null);
    setHasFailedNative(false);
    setLastNativeError(null);
    setIsAutoWebRtcAttempt(false);
    setIsAutoResolvingDirect(true);
    setTorrentRetryNonce((n) => n + 1);
  }, []);

  const playViaStreamingServer = useCallback(() => {
    userOverrodeSourceRef.current = true;
    autoResolveAbortRef.current?.abort();
    nativeFailoverCountRef.current = 0;
    failoverAttemptRef.current = 0;
    setFailoverAttempt(0);
    setForceEmbedForSession(true);
    setIsAutoResolvingDirect(false);
    setIsAutoWebRtcAttempt(false);
    setDirectResult(null);
    setActiveSourceUrl('');
    setSelectedEmbedUrl(null);
    setHasFailedNative(false);
    setLastNativeError(null);
  }, []);

  // Session-scoped source events (never mutate persistent preferred server in Settings)
  useEffect(() => {
    const handleDirectPlay = (event: Event) => {
      const customEvent = event as CustomEvent<SourceItem>;
      if (customEvent?.detail?.url) {
        userOverrodeSourceRef.current = true;
        autoResolveAbortRef.current?.abort();
        setIsAutoResolvingDirect(false);
        setIsAutoWebRtcAttempt(false);
        setForceEmbedForSession(false);
        failoverAttemptRef.current = 0;
        nativeFailoverCountRef.current = 0;
        setFailoverAttempt(0);
        activateSource(customEvent.detail);
      }
    };

    const handleSelectSource = (event: Event) => {
      const customEvent = event as CustomEvent<{ sourceId?: string }>;
      const sourceId = customEvent?.detail?.sourceId;
      if (!sourceId || !SOURCES.some((s) => s.id === sourceId)) return;
      userOverrodeSourceRef.current = true;
      autoResolveAbortRef.current?.abort();
      setForceEmbedForSession(true);
      setIsAutoResolvingDirect(false);
      setIsAutoWebRtcAttempt(false);
      failoverAttemptRef.current = 0;
      nativeFailoverCountRef.current = 0;
      setFailoverAttempt(0);
      setDirectResult(null);
      setActiveSourceUrl('');
      setSelectedEmbedUrl(null);
      setHasFailedNative(false);
      setLastNativeError(null);
      setSessionSourceId(sourceId);
    };

    const handleNextSource = () => {
      userOverrodeSourceRef.current = true;
      autoResolveAbortRef.current?.abort();

      if (torrentsOnlyActiveRef.current && activeSourceUrl) {
        const currentIdx = allSources.findIndex((s) => s.url === activeSourceUrl);
        const nextSource = currentIdx >= 0 ? allSources[currentIdx + 1] : undefined;
        if (nextSource && isNativeSourceItem(nextSource)) {
          setIsAutoResolvingDirect(false);
          activateSource(nextSource);
          return;
        }
      }

      setForceEmbedForSession(true);
      setIsAutoResolvingDirect(false);
      setIsAutoWebRtcAttempt(false);
      failoverAttemptRef.current = 0;
      nativeFailoverCountRef.current = 0;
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
  }, [activateSource, advanceSessionSource, activeSourceUrl, allSources]);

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
    lastNativeError,
    isAutoWebRtcAttempt,
    torrentsOnlyActive,
    retryTorrents,
    playViaStreamingServer,
    isSearchingSources: isAutoResolvingDirect,
    isYouTubeSource,
    handleSourceSelect,
    handleNativeError,
    cycleToNextSource,
  };
}
