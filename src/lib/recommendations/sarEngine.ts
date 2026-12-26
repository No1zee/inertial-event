import type { Content } from '@/lib/types/content';
import type { LibraryItem, WatchHistoryItem } from '@/lib/stores/localDataStore';

export interface SeedSignal {
  contentId: string;
  type: 'movie' | 'tv' | 'anime' | 'series';
  title: string;
  weight: number;
}

export interface UserTasteProfile {
  genreAffinity: Record<string, number>;
  topGenreLabels: string[];
  topSeeds: SeedSignal[];
  formatPreference: { movie: number; tv: number };
  seenIds: Set<string>;
  hasSignals: boolean;
}

export interface CandidateWithProvenance {
  item: Content;
  seed?: SeedSignal;
  rank?: number;
  fromGorse?: boolean;
}

export interface ScoredRecommendation extends Content {
  sarScore: number;
  editorialReason: string;
}

export interface GorseConfig {
  url: string;
  apiKey: string;
}

export const GORSE_STORAGE_KEY = 'novastream_gorse_config';

const DEFAULT_GORSE_CONFIG: GorseConfig = {
  url: '',
  apiKey: '',
};

const HALF_LIFE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const DAY_MS = 24 * 60 * 60 * 1000;

const CANONICAL_GENRE_MAP: Record<string, string> = {
  action: 'Action',
  'action & adventure': 'Action',
  adventure: 'Adventure',
  animation: 'Animation',
  anime: 'Animation',
  cartoon: 'Animation',
  comedy: 'Comedy',
  crime: 'Crime',
  documentary: 'Documentary',
  docs: 'Documentary',
  drama: 'Drama',
  'k-drama': 'Drama',
  kdrama: 'Drama',
  family: 'Family',
  fantasy: 'Fantasy',
  history: 'History',
  horror: 'Horror',
  music: 'Music',
  mystery: 'Mystery',
  romance: 'Romance',
  'sci-fi': 'Sci-Fi',
  scifi: 'Sci-Fi',
  'science fiction': 'Sci-Fi',
  'sci-fi & fantasy': 'Sci-Fi',
  thriller: 'Thriller',
  war: 'War',
  'war & politics': 'War',
  western: 'Western',
};

const VIBE_TO_GENRES: Record<string, string[]> = {
  chilled: ['Romance', 'Comedy'],
  'high-energy': ['Action', 'Thriller', 'Adventure'],
  'thought-provoking': ['Drama', 'Documentary', 'Mystery'],
  'dark-gritty': ['Crime', 'Horror', 'Thriller'],
  lighthearted: ['Comedy', 'Family'],
  epic: ['Adventure', 'Fantasy', 'Sci-Fi'],
};

export function readGorseConfig(): GorseConfig {
  if (typeof window === 'undefined') return DEFAULT_GORSE_CONFIG;
  try {
    const raw = window.localStorage.getItem(GORSE_STORAGE_KEY);
    if (!raw) return DEFAULT_GORSE_CONFIG;
    const parsed = JSON.parse(raw);
    return {
      url: typeof parsed?.url === 'string' ? parsed.url.trim() : '',
      apiKey: typeof parsed?.apiKey === 'string' ? parsed.apiKey.trim() : '',
    };
  } catch {
    return DEFAULT_GORSE_CONFIG;
  }
}

export function writeGorseConfig(config: GorseConfig): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized: GorseConfig = {
      url: config.url.trim().replace(/\/+$/, ''),
      apiKey: config.apiKey.trim(),
    };
    if (!normalized.url) {
      window.localStorage.removeItem(GORSE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(GORSE_STORAGE_KEY, JSON.stringify(normalized));
    }
  } catch {
    // Ignore storage quota/privacy mode failures
  }
}

export function canonicalizeGenre(raw: string): string {
  const key = String(raw || '').trim().toLowerCase();
  if (!key) return '';
  return (
    CANONICAL_GENRE_MAP[key] ||
    raw
      .trim()
      .split(/\s+/)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
      .join(' ')
  );
}

export function computeBayesianScore(
  rating: number,
  popularity?: number,
  votes?: number
): number {
  const safeRating = Number.isFinite(rating) && rating > 0 ? rating : 0;
  const priorMean = 6.8;
  const minVotes = 120;
  const effectiveVotes =
    typeof votes === 'number' && votes > 0
      ? votes
      : Math.min(2000, Math.round((popularity || 25) * 6));

  if (safeRating === 0) {
    return Math.min(1, Math.max(0, (priorMean - 1) / 9));
  }

  const weighted =
    (effectiveVotes / (effectiveVotes + minVotes)) * safeRating +
    (minVotes / (effectiveVotes + minVotes)) * priorMean;

  // Map practical TMDB range [4.5, 9.2] smoothly into [0, 1]
  return Math.min(1, Math.max(0, (weighted - 4.5) / 4.7));
}

function normalizeContentId(id: string | number): string {
  return String(id || '').replace(/^(tmdb_|tv_|movie_|series_)/, '');
}

function isTvLike(type?: string): boolean {
  return type === 'tv' || type === 'series' || type === 'anime';
}

export function buildUserTasteProfile(params: {
  watchHistory: WatchHistoryItem[];
  library: LibraryItem[];
  preferredGenres?: string[];
  preferredVibes?: string[];
  now?: number;
}): UserTasteProfile {
  const {
    watchHistory = [],
    library = [],
    preferredGenres = [],
    preferredVibes = [],
    now = Date.now(),
  } = params;

  const rawGenreWeights: Record<string, number> = {};
  const seedMap = new Map<string, SeedSignal>();
  const seenIds = new Set<string>();
  let movieWeight = 0;
  let tvWeight = 0;

  const addGenreWeight = (genre: string, weight: number) => {
    const canonical = canonicalizeGenre(genre);
    if (!canonical || weight <= 0) return;
    rawGenreWeights[canonical] = (rawGenreWeights[canonical] || 0) + weight;
  };

  const addSeedWeight = (
    contentId: string,
    type: 'movie' | 'tv' | 'anime' | 'series',
    title: string,
    weight: number
  ) => {
    const cleanId = normalizeContentId(contentId);
    if (!cleanId || weight <= 0) return;
    const existing = seedMap.get(cleanId);
    if (existing) {
      existing.weight += weight;
      if (!existing.title && title) existing.title = title;
    } else {
      seedMap.set(cleanId, { contentId: cleanId, type, title, weight });
    }
  };

  // Watch history signals with 30-day exponential time decay
  for (const item of watchHistory) {
    if (!item?.contentId) continue;
    const cleanId = normalizeContentId(item.contentId);
    const ageMs = Math.max(0, now - (item.lastWatched || now));
    const decay = Math.pow(2, -ageMs / HALF_LIFE_MS);
    const progress = Number(item.progress) || 0;
    const watchCount = Number(item.watchCount) || 1;

    let baseWeight = 1.4;
    if (item.completed || progress >= 80) {
      baseWeight = 4.0 * (1 + 0.25 * Math.min(watchCount - 1, 4));
    } else if (progress >= 20) {
      baseWeight = 2.5;
    } else if (progress > 0 && progress < 10 && ageMs > DAY_MS) {
      baseWeight = 0.2;
    }

    const weight = baseWeight * decay;

    if (item.completed || progress >= 15 || progress > 0) {
      seenIds.add(cleanId);
    }

    addSeedWeight(cleanId, item.type || 'movie', item.title || '', weight);

    if (isTvLike(item.type)) tvWeight += weight;
    else movieWeight += weight;

    for (const g of item.genres || []) {
      addGenreWeight(g, weight);
    }
    if (item.vibeLabel) {
      for (const vg of VIBE_TO_GENRES[item.vibeLabel.toLowerCase()] || []) {
        addGenreWeight(vg, weight * 0.5);
      }
    }
  }

  // Library / My List signals
  for (const item of library) {
    if (!item?.contentId) continue;
    const cleanId = normalizeContentId(item.contentId);
    const ageMs = Math.max(0, now - (item.addedAt || now));
    const decay = Math.pow(2, -ageMs / HALF_LIFE_MS);
    const baseWeight = item.favorite ? 3.5 : 2.2;
    const weight = baseWeight * decay;

    addSeedWeight(cleanId, item.type || 'movie', item.title || '', weight);

    if (isTvLike(item.type)) tvWeight += weight;
    else movieWeight += weight;

    for (const g of item.genres || []) {
      addGenreWeight(g, weight);
    }
  }

  // Explicit preferred genres & vibes
  for (const g of preferredGenres) {
    addGenreWeight(g, 2.0);
  }
  for (const vibe of preferredVibes) {
    const mapped = VIBE_TO_GENRES[String(vibe || '').toLowerCase()] || [];
    for (const g of mapped) {
      addGenreWeight(g, 1.2);
    }
  }

  // Normalize genre affinity to [0, 1]
  const maxGenreWeight = Math.max(0, ...Object.values(rawGenreWeights));
  const genreAffinity: Record<string, number> = {};
  if (maxGenreWeight > 0) {
    for (const [genre, weight] of Object.entries(rawGenreWeights)) {
      genreAffinity[genre] = weight / maxGenreWeight;
    }
  }

  const topGenreLabels = Object.entries(genreAffinity)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([genre]) => genre);

  const topSeeds = [...seedMap.values()]
    .filter((s) => s.weight > 0.25 && /^\d+$/.test(s.contentId))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 4);

  const totalFormatWeight = movieWeight + tvWeight;
  const formatPreference =
    totalFormatWeight > 0
      ? {
          movie: movieWeight / totalFormatWeight,
          tv: tvWeight / totalFormatWeight,
        }
      : { movie: 0.55, tv: 0.45 };

  const hasSignals =
    watchHistory.length > 0 || library.length > 0 || preferredGenres.length > 0;

  return {
    genreAffinity,
    topGenreLabels,
    topSeeds,
    formatPreference,
    seenIds,
    hasSignals,
  };
}

function getCanonicalGenreSet(item: Content): Set<string> {
  const result = new Set<string>();
  const rawList = item.genres?.length ? item.genres : item.genre_names || [];
  for (const g of rawList) {
    const canonical = canonicalizeGenre(g);
    if (canonical) result.add(canonical);
  }
  return result;
}

function computeGenreCosine(
  itemGenres: Set<string>,
  affinity: Record<string, number>
): number {
  const userEntries = Object.entries(affinity);
  if (itemGenres.size === 0 || userEntries.length === 0) return 0;

  let dot = 0;
  for (const genre of itemGenres) {
    dot += affinity[genre] || 0;
  }
  if (dot === 0) return 0;

  const userNorm = Math.sqrt(userEntries.reduce((acc, [, v]) => acc + v * v, 0));
  const itemNorm = Math.sqrt(itemGenres.size);
  if (userNorm === 0 || itemNorm === 0) return 0;

  return Math.min(1, dot / (userNorm * itemNorm));
}

function computeJaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const value of a) {
    if (b.has(value)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function computeRecencyScore(item: Content, currentYear: number): number {
  const year = parseInt(String(item.year || item.releaseDate || ''), 10);
  if (Number.isNaN(year)) return 0.65;
  const age = currentYear - year;
  if (age <= 2) return 1.0;
  if (age <= 6) return 0.8;
  if (age <= 15) return 0.65;
  return (item.rating || 0) >= 8.0 ? 0.75 : 0.4;
}

interface AggregatedCandidate {
  item: Content;
  canonicalGenres: Set<string>;
  seedSupport: number;
  seedCount: number;
  matchedSeeds: { title: string; weight: number }[];
  fromGorse: boolean;
  baseScore: number;
  topSeedTitle?: string;
}

export function rankCandidatesSAR(
  candidates: CandidateWithProvenance[],
  profile: UserTasteProfile,
  options?: {
    limit?: number;
    excludeIds?: Set<string>;
    diversityLambda?: number;
  }
): ScoredRecommendation[] {
  const limit = options?.limit ?? 24;
  const excludeIds = options?.excludeIds;
  const diversityLambda = options?.diversityLambda ?? 0.18;
  const currentYear = new Date().getFullYear();

  const aggregated = new Map<string, AggregatedCandidate>();

  for (const entry of candidates) {
    const item = entry?.item;
    if (!item?.id) continue;

    const cleanId = normalizeContentId(item.id);
    if (profile.seenIds.has(cleanId)) continue;
    if (excludeIds?.has(cleanId) || excludeIds?.has(String(item.id))) continue;

    // Require real artwork to avoid empty placeholder cards
    const hasArt = Boolean(
      (item.poster && !item.poster.includes('placeholder')) ||
        item.poster_path ||
        (item.backdrop && !item.backdrop.includes('placeholder')) ||
        item.backdrop_path
    );
    if (!hasArt) continue;

    let agg = aggregated.get(cleanId);
    if (!agg) {
      agg = {
        item,
        canonicalGenres: getCanonicalGenreSet(item),
        seedSupport: 0,
        seedCount: 0,
        matchedSeeds: [],
        fromGorse: false,
        baseScore: 0,
      };
      aggregated.set(cleanId, agg);
    } else if (
      (!agg.item.backdrop && item.backdrop) ||
      (!agg.item.genres?.length && item.genres?.length)
    ) {
      agg.item = { ...agg.item, ...item };
      agg.canonicalGenres = getCanonicalGenreSet(agg.item);
    }

    if (entry.fromGorse) {
      agg.fromGorse = true;
    }

    if (entry.seed) {
      const rank = typeof entry.rank === 'number' && entry.rank >= 0 ? entry.rank : 0;
      const rankDecay = 1 / Math.log2(rank + 2);
      const contribution = entry.seed.weight * rankDecay;
      agg.seedSupport += contribution;

      const existingSeed = agg.matchedSeeds.find((s) => s.title === entry.seed!.title);
      if (existingSeed) {
        existingSeed.weight += contribution;
      } else {
        agg.matchedSeeds.push({ title: entry.seed.title, weight: contribution });
        agg.seedCount += 1;
      }
    }
  }

  if (aggregated.size === 0) return [];

  const maxSeedSupport = Math.max(
    1,
    ...[...aggregated.values()].map((c) => c.seedSupport)
  );

  for (const agg of aggregated.values()) {
    const normalizedSeedSupport = agg.seedSupport / maxSeedSupport;
    const multiSeedBonus = agg.seedCount >= 2 ? 0.2 : 0;
    const gorseBonus = agg.fromGorse ? 0.35 : 0;
    const collabScore = Math.min(1, normalizedSeedSupport + multiSeedBonus + gorseBonus);

    const genreScore = computeGenreCosine(agg.canonicalGenres, profile.genreAffinity);
    const qualityScore = computeBayesianScore(
      agg.item.rating || 0,
      agg.item.popularity,
      agg.item.ratings?.imdb?.votes
    );
    const recencyScore = computeRecencyScore(agg.item, currentYear);
    const formatScore = isTvLike(agg.item.type)
      ? profile.formatPreference.tv
      : profile.formatPreference.movie;

    agg.baseScore = profile.hasSignals
      ? 0.42 * collabScore +
        0.28 * genreScore +
        0.18 * qualityScore +
        0.07 * recencyScore +
        0.05 * formatScore
      : 0.65 * qualityScore + 0.35 * recencyScore;

    if (agg.matchedSeeds.length > 0) {
      agg.matchedSeeds.sort((a, b) => b.weight - a.weight);
      agg.topSeedTitle = agg.matchedSeeds[0].title;
    }
  }

  // MMR Diversity Re-ranking with per-seed cap so one seed doesn't dominate the rail
  const remaining = [...aggregated.values()].sort((a, b) => b.baseScore - a.baseScore);
  const selected: AggregatedCandidate[] = [];
  const seedCounts = new Map<string, number>();

  while (remaining.length > 0 && selected.length < limit) {
    let bestIdx = 0;
    let bestMmr = -Infinity;
    const recentWindow = selected.slice(-6);

    for (let i = 0; i < remaining.length; i++) {
      const candidate = remaining[i];

      // Soft cap: if a seed already accounts for 4 picks and other candidates exist, deprioritize it
      let seedPenalty = 0;
      if (candidate.topSeedTitle && (seedCounts.get(candidate.topSeedTitle) || 0) >= 4) {
        seedPenalty = 0.25;
      }

      let maxOverlap = 0;
      for (const prev of recentWindow) {
        const overlap = computeJaccard(candidate.canonicalGenres, prev.canonicalGenres);
        if (overlap > maxOverlap) maxOverlap = overlap;
      }

      const mmrScore = candidate.baseScore - diversityLambda * maxOverlap - seedPenalty;
      if (mmrScore > bestMmr) {
        bestMmr = mmrScore;
        bestIdx = i;
      }
    }

    const [picked] = remaining.splice(bestIdx, 1);
    selected.push(picked);
    if (picked.topSeedTitle) {
      seedCounts.set(picked.topSeedTitle, (seedCounts.get(picked.topSeedTitle) || 0) + 1);
    }
  }

  return selected.map((agg) => {
    let editorialReason = 'Trending pick';
    if (agg.topSeedTitle) {
      editorialReason = `Because you watched ${agg.topSeedTitle}`;
    } else if (agg.fromGorse) {
      editorialReason = 'Recommended by Gorse for your taste';
    } else {
      const matchedTopGenres = profile.topGenreLabels.filter((g) =>
        agg.canonicalGenres.has(g)
      );
      if (matchedTopGenres.length > 0) {
        editorialReason = `Matches your ${matchedTopGenres.slice(0, 2).join(' & ')} taste`;
      } else if ((agg.item.rating || 0) >= 8.0) {
        editorialReason = `Critically acclaimed · ${agg.item.rating.toFixed(1)}`;
      }
    }

    return {
      ...agg.item,
      sarScore: Number(agg.baseScore.toFixed(4)),
      editorialReason,
    };
  });
}
