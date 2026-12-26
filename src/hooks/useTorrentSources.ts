import { useCallback, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

export interface TorrentItem {
  infoHash: string;
  magnet: string;
  title: string;
  quality: '4K' | '1080p' | '720p' | '480p' | 'SD';
  size: string;
  seeders: number;
  provider: string;
  codec: string;
  fileIdx?: number;
}

export type DebridProvider = 'none' | 'real-debrid' | 'torbox';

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

export function readDebridConfig(): DebridConfig {
  if (typeof window === 'undefined') return DEFAULT_DEBRID_CONFIG;
  try {
    const raw = window.localStorage.getItem(DEBRID_STORAGE_KEY);
    if (!raw) return DEFAULT_DEBRID_CONFIG;
    const parsed = JSON.parse(raw);
    const provider: DebridProvider =
      parsed?.provider === 'real-debrid' || parsed?.provider === 'torbox'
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

  useEffect(() => {
    setDebridConfigState(readDebridConfig());
  }, []);

  const setDebridConfig = useCallback((next: DebridConfig) => {
    const normalized: DebridConfig = {
      provider: next.provider,
      token: next.token.trim(),
    };
    setDebridConfigState(normalized);
    writeDebridConfig(normalized);
  }, []);

  const cleanId = String(tmdbId || '').replace(/^(tmdb_|tv_|movie_|series_)/, '');

  const query = useQuery<{ imdbId: string | null; sources: TorrentItem[] }>({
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
      return res.json();
    },
    enabled: enabled && /^\d+$/.test(cleanId),
    staleTime: 15 * 60 * 1000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const resolveDebridStream = useCallback(
    async (torrent: TorrentItem): Promise<DebridResolveResult> => {
      if (debridConfig.provider === 'none' || !debridConfig.token) {
        return { status: 'error', error: 'Connect Real-Debrid or TorBox first.' };
      }

      try {
        const res = await fetch('/api/torrents/resolve', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-debrid-token': debridConfig.token,
          },
          body: JSON.stringify({
            infoHash: torrent.infoHash,
            magnet: torrent.magnet,
            provider: debridConfig.provider,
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
    [debridConfig]
  );

  return {
    torrents: query.data?.sources || [],
    imdbId: query.data?.imdbId || null,
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error ? (query.error as Error).message : null,
    refetch: query.refetch,
    debridConfig,
    setDebridConfig,
    hasDebrid: debridConfig.provider !== 'none' && Boolean(debridConfig.token),
    resolveDebridStream,
  };
}
