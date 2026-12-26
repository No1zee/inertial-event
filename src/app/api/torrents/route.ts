import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://tracker.openbittorrent.com:80/announce',
  'udp://open.stealth.si:80/announce',
  'udp://exodus.desync.com:6969/announce',
];

const TRACKER_QUERY = TRACKERS.map((t) => `&tr=${encodeURIComponent(t)}`).join('');

const TORRENTIO_BASE = 'https://torrentio.strem.fun/stream';
const YTS_MIRRORS = ['https://movies-api.accel.li', 'https://yts.lt'];

export interface TorrentSourceDTO {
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

function buildMagnet(infoHash: string, title: string): string {
  return `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(title || 'video')}${TRACKER_QUERY}`;
}

function normalizeQuality(raw: string): TorrentSourceDTO['quality'] {
  const lower = raw.toLowerCase();
  if (lower.includes('2160') || lower.includes('4k') || lower.includes('uhd')) return '4K';
  if (lower.includes('1080')) return '1080p';
  if (lower.includes('720')) return '720p';
  if (lower.includes('480')) return '480p';
  return 'SD';
}

function detectCodec(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower.includes('av1')) return 'AV1';
  if (lower.includes('hevc') || lower.includes('x265') || lower.includes('h265') || lower.includes('h.265')) return 'HEVC';
  if (lower.includes('x264') || lower.includes('h264') || lower.includes('h.264') || lower.includes('avc')) return 'H.264';
  if (lower.includes('xvid')) return 'XviD';
  return '';
}

function getScore(item: TorrentSourceDTO): number {
  let score = Math.min(item.seeders, 1000);
  // Bonus for broad browser/Electron codec compatibility
  if (item.codec === 'H.264') score += 200;
  else if (item.provider === 'YTS') score += 180;
  else if (item.codec === 'HEVC' || item.codec === 'AV1') score += 40;
  // Bonus for high quality when seeded
  if (item.seeders > 5) {
    if (item.quality === '1080p') score += 150;
    else if (item.quality === '4K') score += 120;
    else if (item.quality === '720p') score += 80;
  }
  // Heavily penalize dead torrents
  if (item.seeders === 0) score -= 500;
  return score;
}

async function resolveImdbId(
  tmdbId: string,
  isMovie: boolean
): Promise<string | null> {
  const tmdbKey = process.env.TMDB_API_KEY || process.env.NEXT_PUBLIC_TMDB_API_KEY;
  if (!tmdbKey || tmdbKey === 'your_tmdb_key_here') return null;

  try {
    const endpoint = `https://api.themoviedb.org/3/${isMovie ? 'movie' : 'tv'}/${encodeURIComponent(tmdbId)}/external_ids?api_key=${encodeURIComponent(tmdbKey)}`;
    const res = await fetch(endpoint, {
      signal: AbortSignal.timeout(4000),
      next: { revalidate: 86400 },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const imdb = data?.imdb_id;
    return typeof imdb === 'string' && /^tt\d+$/.test(imdb) ? imdb : null;
  } catch {
    return null;
  }
}

async function fetchTorrentio(
  imdbId: string,
  isMovie: boolean,
  season: string,
  episode: string
): Promise<TorrentSourceDTO[]> {
  const url = isMovie
    ? `${TORRENTIO_BASE}/movie/${imdbId}.json`
    : `${TORRENTIO_BASE}/series/${imdbId}:${season}:${episode}.json`;

  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(4500),
  });
  if (!res.ok) return [];

  const data = await res.json();
  const streams: any[] = Array.isArray(data?.streams) ? data.streams : [];

  return streams
    .map((stream): TorrentSourceDTO | null => {
      const infoHash = typeof stream?.infoHash === 'string' ? stream.infoHash.trim().toLowerCase() : '';
      if (!/^[a-f0-9]{40}$/.test(infoHash)) return null;

      const rawTitle = String(stream?.title || stream?.name || 'Stream');
      const lines = rawTitle.split('\n').map((l: string) => l.trim()).filter(Boolean);
      const displayTitle = lines[0] || rawTitle;
      const metaLine = lines.slice(1).join(' ');

      const seedersMatch = rawTitle.match(/👤\s*(\d+)/);
      const sizeMatch = rawTitle.match(/💾\s*([\d.]+\s*(?:GB|MB|TB))/i) || rawTitle.match(/([\d.]+\s*(?:GB|MB))/i);
      const sourceMatch = rawTitle.match(/⚙️\s*([^\n]+)/);
      const combinedQuality = `${stream?.name || ''} ${rawTitle}`;

      return {
        infoHash,
        magnet: buildMagnet(infoHash, displayTitle),
        title: displayTitle,
        quality: normalizeQuality(combinedQuality),
        size: sizeMatch ? sizeMatch[1].replace(/\s+/, ' ') : '',
        seeders: seedersMatch ? Number(seedersMatch[1]) : 0,
        provider: sourceMatch ? sourceMatch[1].trim() : 'Torrentio',
        codec: detectCodec(`${displayTitle} ${metaLine}`),
        fileIdx: typeof stream?.fileIdx === 'number' ? stream.fileIdx : undefined,
      };
    })
    .filter((item): item is TorrentSourceDTO => item !== null);
}

async function fetchYts(imdbId: string): Promise<TorrentSourceDTO[]> {
  for (const mirror of YTS_MIRRORS) {
    try {
      const url = `${mirror}/api/v2/list_movies.json?query_term=${encodeURIComponent(imdbId)}&limit=1`;
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) continue;

      const data = await res.json();
      const movie = data?.data?.movies?.[0];
      const torrents: any[] = Array.isArray(movie?.torrents) ? movie.torrents : [];
      if (torrents.length === 0) continue;

      return torrents
        .map((t): TorrentSourceDTO | null => {
          const infoHash = typeof t?.hash === 'string' ? t.hash.trim().toLowerCase() : '';
          if (!/^[a-f0-9]{40}$/.test(infoHash)) return null;

          const qualityRaw = String(t?.quality || '720p');
          const releaseType = t?.type ? String(t.type).toUpperCase() : '';
          const title = `${movie?.title_long || movie?.title || 'Movie'} ${qualityRaw}${releaseType ? ` ${releaseType}` : ''}`;

          return {
            infoHash,
            magnet: buildMagnet(infoHash, title),
            title,
            quality: normalizeQuality(qualityRaw),
            size: String(t?.size || ''),
            seeders: Number(t?.seeds) || 0,
            provider: 'YTS',
            codec: detectCodec(String(t?.video_codec || 'x264')),
          };
        })
        .filter((item): item is TorrentSourceDTO => item !== null);
    } catch {
      // Try next mirror
    }
  }
  return [];
}

type ServerDebridProvider =
  | 'torbox'
  | 'offcloud'
  | 'debrid-link'
  | 'alldebrid'
  | 'real-debrid';

function detectServerDebridProvider(): ServerDebridProvider | null {
  if (process.env.TORBOX_API_KEY?.trim()) return 'torbox';
  if (process.env.OFFCLOUD_API_KEY?.trim()) return 'offcloud';
  if (process.env.DEBRID_LINK_API_KEY?.trim()) return 'debrid-link';
  if (process.env.ALLDEBRID_API_KEY?.trim()) return 'alldebrid';
  if (process.env.REAL_DEBRID_API_KEY?.trim()) return 'real-debrid';
  return null;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const serverDebrid = detectServerDebridProvider();

  if (searchParams.get('capabilities') === '1') {
    return NextResponse.json(
      { serverDebrid },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        },
      }
    );
  }

  const id = searchParams.get('id')?.trim() || '';
  const type = searchParams.get('type')?.trim() || '';
  const season = searchParams.get('season')?.trim() || '1';
  const episode = searchParams.get('episode')?.trim() || '1';
  const providedImdb = searchParams.get('imdbId')?.trim() || '';

  const cleanId = id.replace(/^(tmdb_|tv_|movie_|series_)/, '');
  if (!cleanId || !/^\d+$/.test(cleanId)) {
    return NextResponse.json({ error: 'Invalid or missing parameter: id' }, { status: 400 });
  }

  if (!['movie', 'tv', 'anime', 'series'].includes(type)) {
    return NextResponse.json({ error: 'Invalid or missing parameter: type' }, { status: 400 });
  }

  if (!/^\d+$/.test(season) || !/^\d+$/.test(episode)) {
    return NextResponse.json({ error: 'Invalid season or episode parameter' }, { status: 400 });
  }

  const isMovie = type === 'movie';
  const imdbId = /^tt\d+$/.test(providedImdb)
    ? providedImdb
    : await resolveImdbId(cleanId, isMovie);

  if (!imdbId) {
    return NextResponse.json(
      { imdbId: null, sources: [], serverDebrid },
      { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' } }
    );
  }

  const tasks: Promise<TorrentSourceDTO[]>[] = [
    fetchTorrentio(imdbId, isMovie, season, episode),
  ];
  if (isMovie) {
    tasks.push(fetchYts(imdbId));
  }

  const settled = await Promise.allSettled(tasks);
  const combined: TorrentSourceDTO[] = [];
  for (const result of settled) {
    if (result.status === 'fulfilled' && Array.isArray(result.value)) {
      combined.push(...result.value);
    }
  }

  // Deduplicate by lowercase infoHash, keeping entry with more metadata / seeders
  const byHash = new Map<string, TorrentSourceDTO>();
  for (const item of combined) {
    const existing = byHash.get(item.infoHash);
    if (!existing || item.seeders > existing.seeders || (existing.provider !== 'YTS' && item.provider === 'YTS')) {
      byHash.set(item.infoHash, item);
    }
  }

  const sources = Array.from(byHash.values())
    .sort((a, b) => getScore(b) - getScore(a))
    .slice(0, 20);

  return NextResponse.json(
    { imdbId, sources, serverDebrid },
    {
      headers: {
        'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=3600',
      },
    }
  );
}
