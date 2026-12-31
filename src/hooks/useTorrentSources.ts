import { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

export interface TorrentItem {
  infoHash: string;
  magnet: string;
  title: string;
  quality: '4K' | '1080p' | '720p' | '480p' | 'SD';
  size: string;
  seeders: number;
  webrtcSeeders?: number;
  webrtcPeers?: number;
  provider: string;
  codec: string;
  fileIdx?: number;
}

export type ActiveDebridProvider =
  | 'torbox'
  | 'offcloud'
  | 'debrid-link'
  | 'alldebrid'
  | 'real-debrid';

export type DebridProvider = 'none' | ActiveDebridProvider;

export interface DebridProviderMeta {
  id: ActiveDebridProvider;
  label: string;
  badge: 'Free Tier' | '7-Day Trial' | 'Paid';
  hint: string;
  keyUrl: string;
}

export const DEBRID_PROVIDERS: DebridProviderMeta[] = [
  {
    id: 'torbox',
    label: 'TorBox',
    badge: 'Free Tier',
    hint: 'Free tier (10 downloads/mo) · Copy API key from TorBox Settings',
    keyUrl: 'https://torbox.app/settings',
  },
  {
    id: 'offcloud',
    label: 'Offcloud',
    badge: 'Free Tier',
    hint: 'Free tier (3 cloud links, up to 10 GB) · Copy API key from Account',
    keyUrl: 'https://offcloud.com/#/account',
  },
  {
    id: 'debrid-link',
    label: 'Debrid-Link',
    badge: 'Free Tier',
    hint: 'Free seedbox tier · Copy API key from WebApp Settings',
    keyUrl: 'https://debrid-link.com/webapp/apikey',
  },
  {
    id: 'alldebrid',
    label: 'AllDebrid',
    badge: '7-Day Trial',
    hint: '7-day free trial · Create an API key in AllDebrid API Keys',
    keyUrl: 'https://alldebrid.com/apikeys',
  },
  {
    id: 'real-debrid',
    label: 'Real-Debrid',
    badge: 'Paid',
    hint: 'Largest instant cache · Copy API token from Devices',
    keyUrl: 'https://real-debrid.com/apitoken',
  },
];

const DEBRID_PROVIDER_IDS = new Set<string>(DEBRID_PROVIDERS.map((p) => p.id));

export function isValidDebridProvider(value: unknown): value is ActiveDebridProvider {
  return typeof value === 'string' && DEBRID_PROVIDER_IDS.has(value);
}

export function getDebridProviderMeta(provider: DebridProvider): DebridProviderMeta | null {
  if (provider === 'none') return null;
  return DEBRID_PROVIDERS.find((p) => p.id === provider) || null;
}

export interface DebridConfig {
  provider: DebridProvider;
  token: string;
}

export type DebridResolveResult =
  | { status: 'ready'; url: string; filename: string }
  | { status: 'caching'; progress: number }
  | { status: 'error'; error: string };

const DEBRID_STORAGE_KEY = 'novastream_debrid_config';
const DEFAULT_DEBRID_CONFIG: DebridConfig = { provider: 'none', token: '' };

let cachedServerDebrid: ActiveDebridProvider | null | undefined;
let serverDebridInFlight: Promise<ActiveDebridProvider | null> | null = null;

export function getCachedServerDebrid(): ActiveDebridProvider | null | undefined {
  return cachedServerDebrid;
}

export async function fetchServerDebridCapability(): Promise<ActiveDebridProvider | null> {
  if (cachedServerDebrid !== undefined) {
    return cachedServerDebrid;
  }
  if (typeof window === 'undefined') {
    return null;
  }
  if (serverDebridInFlight) {
    return serverDebridInFlight;
  }

  serverDebridInFlight = (async () => {
    try {
      const res = await fetch('/api/torrents?capabilities=1', {
        signal: AbortSignal.timeout(1200),
      });
      if (!res.ok) {
        cachedServerDebrid = null;
        return null;
      }
      const data = (await res.json().catch(() => null)) as { serverDebrid?: unknown } | null;
      cachedServerDebrid = isValidDebridProvider(data?.serverDebrid) ? data.serverDebrid : null;
      return cachedServerDebrid;
    } catch {
      cachedServerDebrid = null;
      return null;
    } finally {
      serverDebridInFlight = null;
    }
  })();

  return serverDebridInFlight;
}

export function readDebridConfig(): DebridConfig {
  if (typeof window === 'undefined') return DEFAULT_DEBRID_CONFIG;
  try {
    const raw = window.localStorage.getItem(DEBRID_STORAGE_KEY);
    if (!raw) return DEFAULT_DEBRID_CONFIG;
    const parsed = JSON.parse(raw);
    const provider: DebridProvider = isValidDebridProvider(parsed?.provider)
      ? parsed.provider
      : 'none';
    const token = typeof parsed?.token === 'string' ? parsed.token : '';
    return { provider, token };
  } catch {
    return DEFAULT_DEBRID_CONFIG;
  }
}

export function writeDebridConfig(config: DebridConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEBRID_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage errors (private browsing / quota)
  }
}

const TORRENTIO_TRACKER_QUERY = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://tracker.openbittorrent.com:80/announce',
  'udp://open.stealth.si:80/announce',
  'udp://exodus.desync.com:6969/announce',
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.webtorrent.dev',
  'wss://tracker.novage.com.ua:443/announce',
  'wss://open.ftorrent.com:443',
]
  .map((t) => `&tr=${encodeURIComponent(t)}`)
  .join('');

function normalizeTorrentQuality(raw: string): TorrentItem['quality'] {
  const lower = raw.toLowerCase();
  if (lower.includes('2160') || lower.includes('4k') || lower.includes('uhd')) return '4K';
  if (lower.includes('1080')) return '1080p';
  if (lower.includes('720')) return '720p';
  if (lower.includes('480')) return '480p';
  return 'SD';
}

function detectTorrentCodec(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower.includes('av1')) return 'AV1';
  if (lower.includes('hevc') || lower.includes('x265') || lower.includes('h265') || lower.includes('h.265')) return 'HEVC';
  if (lower.includes('x264') || lower.includes('h264') || lower.includes('h.264') || lower.includes('avc')) return 'H.264';
  if (lower.includes('xvid')) return 'XviD';
  return '';
}

export async function fetchTorrentioDirect(
  imdbId: string,
  type: 'movie' | 'tv' | 'anime' | 'series',
  season: number,
  episode: number
): Promise<TorrentItem[]> {
  if (!/^tt\d+$/.test(imdbId)) return [];
  const isMovie = type === 'movie';
  const url = isMovie
    ? `https://torrentio.strem.fun/stream/movie/${imdbId}.json`
    : `https://torrentio.strem.fun/stream/series/${imdbId}:${season}:${episode}.json`;

  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const streams: any[] = Array.isArray(data?.streams) ? data.streams : [];

    return streams
      .map((stream): TorrentItem | null => {
        const rawHash =
          typeof stream?.infoHash === 'string' ? stream.infoHash.trim().toLowerCase() : '';
        if (!/^[a-f0-9]{40}$/.test(rawHash)) return null;

        const rawTitle = String(stream?.title || stream?.description || stream?.name || 'Stream');
        const lines = rawTitle
          .split('\n')
          .map((l: string) => l.trim())
          .filter(Boolean);
        const displayTitle = lines[0] || rawTitle;
        const metaLine = lines.slice(1).join(' ');

        const seedersMatch = rawTitle.match(/👤\s*(\d+)/);
        const sizeMatch =
          rawTitle.match(/💾\s*([\d.]+\s*(?:GB|MB|TB))/i) || rawTitle.match(/([\d.]+\s*(?:GB|MB))/i);
        const sourceMatch = rawTitle.match(/⚙️\s*([^\n]+)/);

        return {
          infoHash: rawHash,
          magnet: `magnet:?xt=urn:btih:${rawHash}&dn=${encodeURIComponent(displayTitle)}${TORRENTIO_TRACKER_QUERY}`,
          title: displayTitle,
          quality: normalizeTorrentQuality(`${stream?.name || ''} ${rawTitle}`),
          size: sizeMatch ? sizeMatch[1].replace(/\s+/, ' ') : '',
          seeders: seedersMatch ? Number(seedersMatch[1]) : 0,
          provider: sourceMatch ? sourceMatch[1].trim() : 'Torrentio',
          codec: detectTorrentCodec(`${displayTitle} ${metaLine}`),
          fileIdx: typeof stream?.fileIdx === 'number' ? stream.fileIdx : undefined,
        };
      })
      .filter((item): item is TorrentItem => item !== null);
  } catch {
    return [];
  }
}

export function mergeAndDedupeTorrents(
  primary: TorrentItem[],
  extra: TorrentItem[]
): TorrentItem[] {
  const byHash = new Map<string, TorrentItem>();

  const upsert = (item: TorrentItem) => {
    const key = (item.infoHash || '').trim().toLowerCase();
    if (!key) return;
    const normalized: TorrentItem = { ...item, infoHash: key };
    const existing = byHash.get(key);
    if (!existing) {
      byHash.set(key, normalized);
      return;
    }

    const webrtcSeeders = Math.max(existing.webrtcSeeders || 0, normalized.webrtcSeeders || 0);
    const webrtcPeers = Math.max(existing.webrtcPeers || 0, normalized.webrtcPeers || 0);

    const preferIncoming =
      normalized.seeders > existing.seeders ||
      (normalized.seeders === existing.seeders &&
        normalized.fileIdx !== undefined &&
        existing.fileIdx === undefined);

    if (preferIncoming) {
      byHash.set(key, {
        ...normalized,
        size: normalized.size || existing.size,
        codec: normalized.codec || existing.codec,
        fileIdx: normalized.fileIdx ?? existing.fileIdx,
        webrtcSeeders,
        webrtcPeers,
      });
    } else {
      byHash.set(key, {
        ...existing,
        size: existing.size || normalized.size,
        codec: existing.codec || normalized.codec,
        fileIdx: existing.fileIdx ?? normalized.fileIdx,
        webrtcSeeders,
        webrtcPeers,
      });
    }
  };

  for (const item of primary) upsert(item);
  for (const item of extra) upsert(item);

  return Array.from(byHash.values());
}

interface UseTorrentSourcesParams {
  tmdbId: string;
  type: 'movie' | 'tv' | 'anime' | 'series';
  season?: number;
  episode?: number;
  imdbId?: string | null;
  enabled?: boolean;
}

export function useTorrentSources({
  tmdbId,
  type,
  season = 1,
  episode = 1,
  imdbId,
  enabled = true,
}: UseTorrentSourcesParams) {
  const [debridConfig, setDebridConfigState] = useState<DebridConfig>(DEFAULT_DEBRID_CONFIG);
  const [serverDebrid, setServerDebrid] = useState<ActiveDebridProvider | null>(
    cachedServerDebrid ?? null
  );

  useEffect(() => {
    setDebridConfigState(readDebridConfig());
    let cancelled = false;
    fetchServerDebridCapability().then((provider) => {
      if (!cancelled) setServerDebrid(provider);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const setDebridConfig = useCallback((next: DebridConfig) => {
    const normalized: DebridConfig = {
      provider: isValidDebridProvider(next.provider) ? next.provider : 'none',
      token: next.token.trim(),
    };
    setDebridConfigState(normalized);
    writeDebridConfig(normalized);
  }, []);

  const cleanId = String(tmdbId || '').replace(/^(tmdb_|tv_|movie_|series_)/, '');

  const query = useQuery<{
    imdbId: string | null;
    sources: TorrentItem[];
    serverDebrid?: ActiveDebridProvider | null;
    activeProviders?: string[];
  }>({
    queryKey: ['torrents', cleanId, type, season, episode, imdbId || ''],
    queryFn: async () => {
      const params = new URLSearchParams({
        id: cleanId,
        type,
        season: String(season),
        episode: String(episode),
      });
      if (imdbId) params.set('imdbId', imdbId);

      const res = await fetch(`/api/torrents?${params.toString()}`, {
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        throw new Error(`Torrent lookup failed (${res.status})`);
      }
      const data = await res.json();
      if (isValidDebridProvider(data?.serverDebrid)) {
        cachedServerDebrid = data.serverDebrid;
        setServerDebrid(data.serverDebrid);
      } else if (data?.serverDebrid === null) {
        cachedServerDebrid = null;
        setServerDebrid(null);
      }

      const activeProviders: string[] = Array.isArray(data?.activeProviders)
        ? [...data.activeProviders]
        : [];
      let sources: TorrentItem[] = Array.isArray(data?.sources) ? data.sources : [];

      if (data?.imdbId && !activeProviders.includes('Torrentio')) {
        const directTorrentio = await fetchTorrentioDirect(data.imdbId, type, season, episode);
        if (directTorrentio.length > 0) {
          sources = mergeAndDedupeTorrents(sources, directTorrentio);
          activeProviders.unshift('Torrentio');
        }
      }

      return {
        ...data,
        sources,
        activeProviders,
      };
    },
    enabled: enabled && /^\d+$/.test(cleanId),
    staleTime: 15 * 60 * 1000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const clientProvider: ActiveDebridProvider | null =
    isValidDebridProvider(debridConfig.provider) && Boolean(debridConfig.token)
      ? debridConfig.provider
      : null;

  const queryServerDebrid: ActiveDebridProvider | null = isValidDebridProvider(
    query.data?.serverDebrid
  )
    ? query.data.serverDebrid
    : serverDebrid;

  const effectiveProvider: ActiveDebridProvider | null = clientProvider || queryServerDebrid;
  const hasDebrid = Boolean(effectiveProvider);

  const resolveDebridStream = useCallback(
    async (torrent: TorrentItem): Promise<DebridResolveResult> => {
      if (!effectiveProvider) {
        return { status: 'error', error: 'Connect a Debrid service first.' };
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (clientProvider && debridConfig.token) {
        headers['x-debrid-token'] = debridConfig.token;
      }

      try {
        const res = await fetch('/api/torrents/resolve', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            infoHash: torrent.infoHash,
            magnet: torrent.magnet,
            provider: effectiveProvider,
            fileIdx: torrent.fileIdx,
          }),
          signal: AbortSignal.timeout(20000),
        });

        const data = await res.json().catch(() => null);
        if (!res.ok || data?.status === 'error') {
          return {
            status: 'error',
            error: data?.error || `Failed to resolve stream (${res.status})`,
          };
        }

        if (data?.status === 'ready' && typeof data.url === 'string') {
          return {
            status: 'ready',
            url: data.url,
            filename: data.filename || torrent.title,
          };
        }

        return {
          status: 'caching',
          progress: typeof data?.progress === 'number' ? data.progress : 0,
        };
      } catch (err: any) {
        return {
          status: 'error',
          error: err?.message || 'Network error resolving debrid stream',
        };
      }
    },
    [clientProvider, debridConfig.token, effectiveProvider]
  );

  return {
    torrents: query.data?.sources || [],
    imdbId: query.data?.imdbId || null,
    activeProviders: query.data?.activeProviders || [],
    serverDebrid: queryServerDebrid,
    effectiveProvider,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error ? (query.error as Error).message : null,
    refetch: query.refetch,
    debridConfig,
    setDebridConfig,
    hasDebrid,
    resolveDebridStream,
  };
}
