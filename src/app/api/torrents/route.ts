import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const LIVE_WEBRTC_TRACKERS = [
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.webtorrent.dev',
  'wss://tracker.novage.com.ua:443/announce',
  'wss://open.ftorrent.com:443',
];

const TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://tracker.openbittorrent.com:80/announce',
  'udp://open.stealth.si:80/announce',
  'udp://exodus.desync.com:6969/announce',
  ...LIVE_WEBRTC_TRACKERS,
];

const TRACKER_QUERY = TRACKERS.map((t) => `&tr=${encodeURIComponent(t)}`).join('');

const TORRENTIO_BASE = 'https://torrentio.strem.fun/stream';
const STREMTHRU_TORZ_BASE =
  'https://stremthru.13377001.xyz/stremio/torz/eyJzdG9yZXMiOlt7ImMiOiJwMnAiLCJ0IjoiIn1dfQ==/stream';
const PEERFLIX_BASE = 'https://addon.peerflix.mov/stream';
const APIBAY_BASE = 'https://apibay.org';
const KNABEN_BASE = 'https://api.knaben.org/v2/search';
const EZTV_BASE = 'https://eztvx.to/api/get-torrents';
const YTS_MIRRORS = ['https://movies-api.accel.li', 'https://yts.lt'];

const NO_RESULTS_HASH = '0'.repeat(40);
const HEX_40_RE = /^[a-f0-9]{40}$/;

export interface TorrentSourceDTO {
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

interface ProviderFetchResult {
  providerKey: string;
  items: TorrentSourceDTO[];
}

interface MediaMeta {
  imdbId: string | null;
  title: string;
  year: string;
}

function getValidTmdbKey(): string | null {
  const candidates = [process.env.NEXT_PUBLIC_TMDB_API_KEY, process.env.TMDB_API_KEY];
  let fallback: string | null = null;

  for (const raw of candidates) {
    const key = raw?.trim().replace(/^["']|["']$/g, '') || '';
    if (!key || key.length < 16) continue;
    if (/your|change|placeholder/i.test(key)) continue;
    if (/^[a-f0-9]{32}$/i.test(key)) return key;
    if (!fallback) fallback = key;
  }

  return fallback;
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

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  const gb = 1024 ** 3;
  const mb = 1024 ** 2;
  if (bytes >= gb) return `${(bytes / gb).toFixed(2)} GB`;
  if (bytes >= mb) return `${Math.round(bytes / mb)} MB`;
  return '';
}

function buildEpisodeRegex(season: string, episode: string): RegExp {
  const sNum = Number(season);
  const eNum = Number(episode);
  return new RegExp(
    `(?:^|[^a-z0-9])(?:s0*${sNum}[ ._-]?e0*${eNum}|0*${sNum}x0*${eNum})(?!\\d)`,
    'i'
  );
}

function extractInfoHashFromMagnet(magnet: string): string {
  const match = magnet.match(/btih:([a-f0-9]{40})/i);
  return match ? match[1].toLowerCase() : '';
}

function matchesMovieTitle(candidateTitle: string, expectedTitle: string): boolean {
  const normalize = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((tok) => tok.length > 1 && !['the', 'and', 'for'].includes(tok));

  const expectedTokens = normalize(expectedTitle);
  if (expectedTokens.length === 0) return true;
  const normalizedCandidate = candidateTitle.toLowerCase().replace(/[^a-z0-9]/g, ' ');
  return expectedTokens.every((tok) => normalizedCandidate.includes(tok));
}

function getProviderBonus(item: TorrentSourceDTO): number {
  const p = item.provider.toLowerCase();
  if (p === 'torrentio') return 40;
  if (p.startsWith('stremthru torz')) return 38;
  if (p.startsWith('peerflix')) return 35;
  if (p === 'yts') return 35;
  if (p === 'eztv') return 25;
  if (p === 'the pirate bay') return 20;
  if (p.startsWith('knaben')) return 15;
  // Sub-tracker names returned by Torrentio (e.g. 1337x, ThePirateBay, TorrentGalaxy)
  return 38;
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
  // Ranked provider reliability tie-breaker
  score += getProviderBonus(item);
  // Heavily penalize dead torrents
  if (item.seeders === 0) score -= 500;
  return score;
}

async function resolveMediaMeta(tmdbId: string, isMovie: boolean): Promise<MediaMeta> {
  const tmdbKey = getValidTmdbKey();
  if (!tmdbKey) return { imdbId: null, title: '', year: '' };

  try {
    const endpoint = `https://api.themoviedb.org/3/${isMovie ? 'movie' : 'tv'}/${encodeURIComponent(tmdbId)}?api_key=${encodeURIComponent(tmdbKey)}&append_to_response=external_ids`;
    const res = await fetch(endpoint, {
      signal: AbortSignal.timeout(3000),
      next: { revalidate: 86400 },
    });
    if (!res.ok) return { imdbId: null, title: '', year: '' };
    const data = await res.json();
    const rawImdb = data?.external_ids?.imdb_id ?? data?.imdb_id;
    const imdbId = typeof rawImdb === 'string' && /^tt\d+$/.test(rawImdb) ? rawImdb : null;
    const title = String(data?.title || data?.name || '').trim();
    const rawDate = String(data?.release_date || data?.first_air_date || '');
    const yearMatch = rawDate.match(/^(\d{4})/);
    return { imdbId, title, year: yearMatch ? yearMatch[1] : '' };
  } catch {
    return { imdbId: null, title: '', year: '' };
  }
}

function parseStremioStreams(
  streams: any[],
  fallbackProvider: string,
  defaultRankProvider: string
): TorrentSourceDTO[] {
  return streams
    .map((stream): TorrentSourceDTO | null => {
      const directHash =
        typeof stream?.infoHash === 'string' ? stream.infoHash.trim().toLowerCase() : '';
      const magnetHash =
        typeof stream?.url === 'string' && stream.url.startsWith('magnet:')
          ? extractInfoHashFromMagnet(stream.url)
          : '';
      const infoHash = HEX_40_RE.test(directHash) ? directHash : magnetHash;
      if (!HEX_40_RE.test(infoHash)) return null;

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
      const combinedQuality = `${stream?.name || ''} ${rawTitle}`;
      const trackerLabel = sourceMatch ? sourceMatch[1].trim() : '';
      const provider =
        defaultRankProvider === 'Torrentio'
          ? trackerLabel || fallbackProvider
          : trackerLabel
            ? `${defaultRankProvider} · ${trackerLabel}`
            : fallbackProvider;

      return {
        infoHash,
        magnet:
          typeof stream?.url === 'string' && stream.url.startsWith('magnet:')
            ? stream.url
            : buildMagnet(infoHash, displayTitle),
        title: displayTitle,
        quality: normalizeQuality(combinedQuality),
        size: sizeMatch ? sizeMatch[1].replace(/\s+/, ' ') : '',
        seeders: seedersMatch ? Number(seedersMatch[1]) : 0,
        provider,
        codec: detectCodec(`${displayTitle} ${metaLine}`),
        fileIdx: typeof stream?.fileIdx === 'number' ? stream.fileIdx : undefined,
      };
    })
    .filter((item): item is TorrentSourceDTO => item !== null);
}

async function fetchStremioAddon(
  providerKey: string,
  baseUrl: string,
  imdbId: string,
  isMovie: boolean,
  season: string,
  episode: string
): Promise<ProviderFetchResult> {
  const url = isMovie
    ? `${baseUrl}/movie/${imdbId}.json`
    : `${baseUrl}/series/${imdbId}:${season}:${episode}.json`;

  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return { providerKey, items: [] };

    const data = await res.json();
    const streams: any[] = Array.isArray(data?.streams) ? data.streams : [];
    return {
      providerKey,
      items: parseStremioStreams(streams, providerKey, providerKey),
    };
  } catch {
    return { providerKey, items: [] };
  }
}

async function fetchPirateBay(
  imdbId: string,
  title: string,
  isMovie: boolean,
  season: string,
  episode: string
): Promise<ProviderFetchResult> {
  const providerKey = 'The Pirate Bay';
  try {
    const sPad = season.padStart(2, '0');
    const ePad = episode.padStart(2, '0');
    const query = isMovie ? imdbId : title ? `${title} S${sPad}E${ePad}` : '';
    if (!query) return { providerKey, items: [] };

    const epRegex = buildEpisodeRegex(season, episode);
    const url = `${APIBAY_BASE}/q.php?q=${encodeURIComponent(query)}&cat=200`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return { providerKey, items: [] };

    const data = await res.json();
    if (!Array.isArray(data)) return { providerKey, items: [] };

    const items = data
      .map((row: any): TorrentSourceDTO | null => {
        const infoHash =
          typeof row?.info_hash === 'string' ? row.info_hash.trim().toLowerCase() : '';
        if (!HEX_40_RE.test(infoHash) || infoHash === NO_RESULTS_HASH) return null;

        const name = String(row?.name || '').trim();
        if (!name) return null;
        if (!isMovie && !epRegex.test(name)) return null;

        return {
          infoHash,
          magnet: buildMagnet(infoHash, name),
          title: name,
          quality: normalizeQuality(name),
          size: formatBytes(Number(row?.size)),
          seeders: Number(row?.seeders) || 0,
          provider: providerKey,
          codec: detectCodec(name),
        };
      })
      .filter((item): item is TorrentSourceDTO => item !== null);

    return { providerKey, items };
  } catch {
    return { providerKey, items: [] };
  }
}

async function fetchKnaben(
  title: string,
  year: string,
  type: string,
  isMovie: boolean,
  season: string,
  episode: string
): Promise<ProviderFetchResult> {
  const providerKey = 'Knaben';
  if (!title) return { providerKey, items: [] };

  try {
    const sPad = season.padStart(2, '0');
    const ePad = episode.padStart(2, '0');
    const query = isMovie ? `${title}${year ? ` ${year}` : ''}` : `${title} S${sPad}E${ePad}`;
    const category = isMovie ? '3000000' : type === 'anime' ? '6000000' : '2000000';
    const epRegex = buildEpisodeRegex(season, episode);

    const url = `${KNABEN_BASE}?q=${encodeURIComponent(query)}&s=40&c=${category}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return { providerKey, items: [] };

    const data = await res.json();
    const hits: any[] = Array.isArray(data?.hits) ? data.hits : [];

    const items = hits
      .map((hit: any): TorrentSourceDTO | null => {
        const directHash = typeof hit?.hash === 'string' ? hit.hash.trim().toLowerCase() : '';
        const magnetUrl = typeof hit?.magnetUrl === 'string' ? hit.magnetUrl : '';
        const infoHash = HEX_40_RE.test(directHash)
          ? directHash
          : extractInfoHashFromMagnet(magnetUrl);
        if (!HEX_40_RE.test(infoHash) || infoHash === NO_RESULTS_HASH) return null;

        const hitTitle = String(hit?.title || '').trim();
        if (!hitTitle) return null;
        if (isMovie && !matchesMovieTitle(hitTitle, title)) return null;
        if (!isMovie && !epRegex.test(hitTitle)) return null;

        const tracker = typeof hit?.tracker === 'string' ? hit.tracker.trim() : '';

        return {
          infoHash,
          magnet: magnetUrl.startsWith('magnet:') ? magnetUrl : buildMagnet(infoHash, hitTitle),
          title: hitTitle,
          quality: normalizeQuality(hitTitle),
          size: formatBytes(Number(hit?.bytes)),
          seeders: Number(hit?.seeders) || 0,
          provider: tracker ? `Knaben · ${tracker}` : 'Knaben',
          codec: detectCodec(hitTitle),
        };
      })
      .filter((item): item is TorrentSourceDTO => item !== null);

    return { providerKey, items };
  } catch {
    return { providerKey, items: [] };
  }
}

async function fetchEztv(
  imdbId: string,
  season: string,
  episode: string
): Promise<ProviderFetchResult> {
  const providerKey = 'EZTV';
  try {
    const numericImdb = imdbId.replace(/^tt/i, '');
    const url = `${EZTV_BASE}?imdb_id=${encodeURIComponent(numericImdb)}&limit=100`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return { providerKey, items: [] };

    const data = await res.json();
    const torrents: any[] = Array.isArray(data?.torrents) ? data.torrents : [];
    const targetSeason = Number(season);
    const targetEpisode = Number(episode);

    const items = torrents
      .filter(
        (t) => Number(t?.season) === targetSeason && Number(t?.episode) === targetEpisode
      )
      .map((t): TorrentSourceDTO | null => {
        const infoHash = typeof t?.hash === 'string' ? t.hash.trim().toLowerCase() : '';
        if (!HEX_40_RE.test(infoHash)) return null;

        const title = String(t?.title || t?.filename || 'Episode').trim();
        const magnetUrl =
          typeof t?.magnet_url === 'string' && t.magnet_url.startsWith('magnet:')
            ? t.magnet_url
            : buildMagnet(infoHash, title);

        return {
          infoHash,
          magnet: magnetUrl,
          title,
          quality: normalizeQuality(`${title} ${t?.filename || ''}`),
          size: formatBytes(Number(t?.size_bytes)),
          seeders: Number(t?.seeds) || 0,
          provider: providerKey,
          codec: detectCodec(`${title} ${t?.filename || ''}`),
        };
      })
      .filter((item): item is TorrentSourceDTO => item !== null);

    return { providerKey, items };
  } catch {
    return { providerKey, items: [] };
  }
}

async function fetchYts(imdbId: string): Promise<ProviderFetchResult> {
  const providerKey = 'YTS';
  for (const mirror of YTS_MIRRORS) {
    try {
      const url = `${mirror}/api/v2/list_movies.json?query_term=${encodeURIComponent(imdbId)}&limit=1`;
      const res = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) continue;

      const data = await res.json();
      const movie = data?.data?.movies?.[0];
      const torrents: any[] = Array.isArray(movie?.torrents) ? movie.torrents : [];
      if (torrents.length === 0) continue;

      const items = torrents
        .map((t): TorrentSourceDTO | null => {
          const infoHash = typeof t?.hash === 'string' ? t.hash.trim().toLowerCase() : '';
          if (!HEX_40_RE.test(infoHash)) return null;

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
            provider: providerKey,
            codec: detectCodec(String(t?.video_codec || 'x264')),
          };
        })
        .filter((item): item is TorrentSourceDTO => item !== null);

      return { providerKey, items };
    } catch {
      // Try next mirror
    }
  }
  return { providerKey, items: [] };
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

async function scrapeSingleWebRtcTracker(
  trackerUrl: string,
  hashes: string[],
  timeoutMs: number
): Promise<Map<string, { complete: number; incomplete: number }>> {
  const counts = new Map<string, { complete: number; incomplete: number }>();
  if (hashes.length === 0 || typeof WebSocket === 'undefined') return counts;

  return new Promise((resolve) => {
    let done = false;
    let ws: WebSocket | null = null;

    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        // Ignore close errors
      }
      resolve(counts);
    };

    const timer = setTimeout(finish, timeoutMs);

    try {
      ws = new WebSocket(trackerUrl);
      ws.onopen = () => {
        if (done || !ws) return;
        try {
          ws.send(
            JSON.stringify({
              action: 'scrape',
              info_hash: hashes.map((h) => Buffer.from(h, 'hex').toString('binary')),
            })
          );
        } catch {
          finish();
        }
      };
      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data));
          const files = parsed?.files;
          if (files && typeof files === 'object') {
            for (const [binHash, stats] of Object.entries<any>(files)) {
              const hex = Buffer.from(binHash, 'binary').toString('hex').toLowerCase();
              if (HEX_40_RE.test(hex)) {
                counts.set(hex, {
                  complete: Number(stats?.complete) || 0,
                  incomplete: Number(stats?.incomplete) || 0,
                });
              }
            }
          }
        } catch {
          // Ignore malformed tracker response
        }
        finish();
      };
      ws.onerror = () => finish();
    } catch {
      finish();
    }
  });
}

const WEBRTC_SCRAPE_MAX_HASHES = 180;
const WEBRTC_SCRAPE_BATCH_SIZE = 60;

async function enrichWithWebRtcCounts(sources: TorrentSourceDTO[]): Promise<TorrentSourceDTO[]> {
  if (sources.length === 0) return sources;
  const pool = sources.slice(0, WEBRTC_SCRAPE_MAX_HASHES);
  const batches: string[][] = [];
  for (let i = 0; i < pool.length; i += WEBRTC_SCRAPE_BATCH_SIZE) {
    batches.push(pool.slice(i, i + WEBRTC_SCRAPE_BATCH_SIZE).map((s) => s.infoHash));
  }

  const settled = await Promise.allSettled(
    batches.flatMap((batch) =>
      LIVE_WEBRTC_TRACKERS.map((tracker) => scrapeSingleWebRtcTracker(tracker, batch, 2200))
    )
  );

  const merged = new Map<string, { seeders: number; peers: number }>();
  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    for (const [hash, stats] of res.value.entries()) {
      const prev = merged.get(hash) || { seeders: 0, peers: 0 };
      merged.set(hash, {
        seeders: Math.max(prev.seeders, stats.complete),
        peers: Math.max(prev.peers, stats.complete + stats.incomplete),
      });
    }
  }

  return sources.map((item) => {
    const stats = merged.get(item.infoHash);
    return {
      ...item,
      webrtcSeeders: stats?.seeders ?? 0,
      webrtcPeers: stats?.peers ?? 0,
    };
  });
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
  const skipScrape = searchParams.get('skipScrape') === '1';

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
  const meta = await resolveMediaMeta(cleanId, isMovie);
  const imdbId = /^tt\d+$/.test(providedImdb) ? providedImdb : meta.imdbId;

  if (!imdbId) {
    return NextResponse.json(
      { imdbId: null, sources: [], serverDebrid, activeProviders: [] },
      { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' } }
    );
  }

  // 6 ranked free, zero-key torrent indexers queried in parallel
  const tasks: Promise<ProviderFetchResult>[] = [
    fetchStremioAddon('Torrentio', TORRENTIO_BASE, imdbId, isMovie, season, episode),
    fetchStremioAddon('StremThru Torz', STREMTHRU_TORZ_BASE, imdbId, isMovie, season, episode),
    fetchStremioAddon('Peerflix', PEERFLIX_BASE, imdbId, isMovie, season, episode),
    fetchPirateBay(imdbId, meta.title, isMovie, season, episode),
    fetchKnaben(meta.title, meta.year, type, isMovie, season, episode),
    isMovie ? fetchYts(imdbId) : fetchEztv(imdbId, season, episode),
  ];

  const settled = await Promise.allSettled(tasks);
  const combined: TorrentSourceDTO[] = [];
  const activeProviders: string[] = [];

  for (const result of settled) {
    if (result.status === 'fulfilled' && result.value.items.length > 0) {
      activeProviders.push(result.value.providerKey);
      combined.push(...result.value.items);
    }
  }

  // Deduplicate by lowercase infoHash, keeping richer metadata and higher seeders
  const byHash = new Map<string, TorrentSourceDTO>();
  for (const item of combined) {
    const existing = byHash.get(item.infoHash);
    if (!existing) {
      byHash.set(item.infoHash, item);
      continue;
    }

    const preferIncoming =
      item.seeders > existing.seeders ||
      (item.seeders === existing.seeders &&
        item.fileIdx !== undefined &&
        existing.fileIdx === undefined) ||
      (existing.provider !== 'YTS' && item.provider === 'YTS' && item.seeders >= existing.seeders);

    if (preferIncoming) {
      byHash.set(item.infoHash, {
        ...item,
        size: item.size || existing.size,
        codec: item.codec || existing.codec,
        fileIdx: item.fileIdx ?? existing.fileIdx,
      });
    } else if (!existing.size || !existing.codec || existing.fileIdx === undefined) {
      byHash.set(item.infoHash, {
        ...existing,
        size: existing.size || item.size,
        codec: existing.codec || item.codec,
        fileIdx: existing.fileIdx ?? item.fileIdx,
      });
    }
  }

  const rankedAll = Array.from(byHash.values()).sort((a, b) => getScore(b) - getScore(a));

  if (skipScrape) {
    return NextResponse.json(
      { imdbId, sources: rankedAll.slice(0, 40), serverDebrid, activeProviders, webrtcCount: 0 },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=3600',
        },
      }
    );
  }

  const candidatePool = rankedAll.slice(0, WEBRTC_SCRAPE_MAX_HASHES);
  const enriched = await enrichWithWebRtcCounts(candidatePool);

  const isHevcOrDv = (item: TorrentSourceDTO): boolean => {
    const combined = `${item.codec || ''} ${item.title || ''}`.toLowerCase();
    const hasDv = /\b(dv|dovi|dolby\s*vision)\b/.test(combined);
    const hasHevc = /\b(hevc|x265|h\.?265)\b/.test(combined);
    const hasH264 = /\b(x264|h\.?264|avc)\b/.test(combined);
    return hasDv || (hasHevc && !hasH264);
  };

  const webrtcHits = enriched
    .filter((item) => (item.webrtcSeeders || 0) > 0 || (item.webrtcPeers || 0) > 0)
    .sort((a, b) => {
      const seedDiff = (b.webrtcSeeders || 0) - (a.webrtcSeeders || 0);
      if (seedDiff !== 0) return seedDiff;
      const aHevc = isHevcOrDv(a) ? 1 : 0;
      const bHevc = isHevcOrDv(b) ? 1 : 0;
      if (aHevc !== bHevc) return aHevc - bHevc;
      const peerDiff = (b.webrtcPeers || 0) - (a.webrtcPeers || 0);
      if (peerDiff !== 0) return peerDiff;
      return getScore(b) - getScore(a);
    });

  const seenHashes = new Set(webrtcHits.map((item) => item.infoHash));
  const fillLimit = Math.max(0, 40 - webrtcHits.length);
  const nonWebRtcFill = enriched
    .filter((item) => !seenHashes.has(item.infoHash))
    .slice(0, fillLimit);

  const sources = [...webrtcHits, ...nonWebRtcFill];

  return NextResponse.json(
    { imdbId, sources, serverDebrid, activeProviders, webrtcCount: webrtcHits.length },
    {
      headers: {
        'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=3600',
      },
    }
  );
}
