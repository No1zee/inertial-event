'use client';

import { Fragment, useEffect, useState, useRef, useCallback } from 'react';
import { type Content, type CastMember, type Season } from '@/lib/types/content';
import { OptimizedImage } from '../ui/OptimizedImage';
import { getOptimizedImageUrl } from '@/lib/utils/image';
import { Dialog, Transition } from '@headlessui/react';
import { motion } from 'framer-motion';
import { Play, Plus, Check, X, Star, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';
import { contentApi } from '@/lib/api/content';
import { useLocalDataStore, useLibraryActions } from '@/lib/stores/localDataStore';
import { useUIStore } from '@/lib/stores/uiStore';
import { shallow } from 'zustand/shallow';
import { useHydrated } from '@/lib/hooks/useHydrated';
import {
  buildUserTasteProfile,
  rankCandidatesSAR,
} from '@/lib/recommendations/sarEngine';
import { usePreferencesStore } from '@/lib/stores/preferencesStore';

interface TMDBEpisode {
  id: number;
  name: string;
  overview: string;
  episode_number: number;
  air_date: string;
  still_path: string | null;
  runtime: number | null;
}

interface TMDBSeasonResponse {
  episodes: TMDBEpisode[];
}

function EpisodeProgressBar({ percent }: { percent: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.style.setProperty('--width', `${percent}%`);
    }
  }, [percent]);

  if (percent <= 0) return null;

  return (
    <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/10">
      <div ref={ref} className="h-full bg-primary dynamic-width" />
    </div>
  );
}

export default function ContentModal() {
  const { isOpen, content, providerId, closeModal, openCastModal, openContentModal } = useUIStore(
    state => ({
      isOpen: state.contentModal.isOpen,
      content: state.contentModal.content,
      providerId: state.contentModal.providerId,
      closeModal: state.closeContentModal,
      openCastModal: state.openCastModal,
      openContentModal: state.openContentModal,
    }),
    shallow
  );
  const router = useRouter();
  const { addToLibrary, removeFromLibrary, isInLibrary } = useLibraryActions();
  const [detailedContent, setDetailedContent] = useState<Content | null>(null);
  const [selectedSeason, setSelectedSeason] = useState(1);
  const [episodes, setEpisodes] = useState<TMDBEpisode[]>([]);
  const [isLoadingEpisodes, setIsLoadingEpisodes] = useState(false);
  const [recommendations, setRecommendations] = useState<Content[]>([]);
  const [activeTab, setActiveTab] = useState<'overview' | 'documentation' | 'episodes'>('overview');

  const isHydrated = useHydrated();
  const states = useLocalDataStore(state => state.contentState);
  const getResumeData = useLocalDataStore(state => state.getResumeData);
  const watchHistory = useLocalDataStore(state => state.watchHistory);
  const library = useLocalDataStore(state => state.library);
  const preferredGenres = usePreferencesStore(state => state.preferredGenres);
  const preferredVibes = usePreferencesStore(state => state.preferredVibes);

  // Source preloading removed from hover — was causing spurious backend requests.
  // Sources are loaded by VidlinkPlayer/useSourceState when playback begins.

  const inLibrary = useLocalDataStore(
    state => state.library.some(item => item.contentId === String(content?.id)),
    shallow
  );

  // Reset and Fetch
  useEffect(() => {
    if (isHydrated && isOpen && content) {
      setIsNavigating(false);
      setDetailedContent(content);

      const type = content.type || (content.seasonsList && content.seasonsList.length > 0 ? 'tv' : 'movie');
      const apiType = type === 'anime' ? 'tv' : type;
      const isMock = String(content.id).startsWith('mock-');

      if (!isMock) {
        contentApi.getDetails(content.id, apiType as 'movie' | 'tv').then(details => {
          if (details) {
            setDetailedContent(details);
            if (details.seasonsList && details.seasonsList.length > 0) {
              const state = states[String(content.id)];
              if (state) {
                setSelectedSeason(state.lastWatchedSeason || details.seasonsList[0].season_number);
              } else {
                setSelectedSeason(details.seasonsList[0].season_number);
              }
            }
          }
        });

        contentApi.getRecommendations(content.id, apiType as 'movie' | 'tv').then(items => {
          const profile = buildUserTasteProfile({
            watchHistory,
            library,
            preferredGenres,
            preferredVibes,
          });
          const ranked = rankCandidatesSAR(
            items.map((item, rank) => ({
              item,
              seed: {
                contentId: String(content.id).replace(/^(tmdb_|tv_|movie_|series_)/, ''),
                type: apiType as 'movie' | 'tv',
                title: content.title,
                weight: 2.0,
              },
              rank,
            })),
            profile,
            { limit: 12, excludeIds: new Set([String(content.id)]) }
          );
          setRecommendations(ranked.length > 0 ? ranked : items.slice(0, 12));
        });
      } else {
        setDetailedContent(content);
        setRecommendations([]);
      }
    }
  }, [isHydrated, isOpen, content, states, watchHistory, library, preferredGenres, preferredVibes]);

  // Episodes fetch
  useEffect(() => {
    if (!isOpen || !content) return;
    const actualType = content.type || (content.seasonsList && content.seasonsList.length > 0 ? 'tv' : 'movie');
    if (actualType === 'tv' || actualType === 'anime') {
      const isMock = String(content.id).startsWith('mock-');
      if (isMock) {
        setEpisodes([]);
        return;
      }

      setIsLoadingEpisodes(true);
      contentApi.getSeasonDetails(content.id, selectedSeason).then(data => {
        const seasonData = data as TMDBSeasonResponse;
        if (seasonData && seasonData.episodes) {
          setEpisodes(seasonData.episodes);
        }
        setIsLoadingEpisodes(false);
      });
    }
  }, [isOpen, content, selectedSeason]);

  const [isNavigating, setIsNavigating] = useState(false);
  const resumeData = content ? getResumeData(String(content.id)) : null;

  const handlePlay = useCallback(() => {
    if (!content || isNavigating) return;
    setIsNavigating(true);
    
    const type = content.type || (content.seasonsList && content.seasonsList.length > 0 ? 'tv' : 'movie');
    const providerQuery = providerId ? `&provider=${providerId}` : '';

    // Schedule modal close regardless of router.push success to avoid infinite loading locks
    setTimeout(() => {
      closeModal();
      setIsNavigating(false);
    }, 150);

    try {
      if (resumeData) {
        const { season, episode, currentTime, completed } = resumeData;
        if (!completed) {
          router.push(
            `/watch?id=${content.id}&type=${type}${season ? `&season=${season}` : ''}${episode ? `&episode=${episode}` : ''}&progress=${currentTime}${providerQuery}`
          );
        } else {
          // If series, try to watch next episode. If movie, just replay.
          if (type === 'movie') {
            router.push(`/watch?id=${content.id}&type=movie&progress=0${providerQuery}`);
          } else {
            router.push(`/watch?id=${content.id}&type=${type}&season=${season ?? 1}&episode=${(episode ?? 1) + 1}${providerQuery}`);
          }
        }
      } else {
        router.push(`/watch?id=${content.id}&type=${type}${providerQuery}`);
      }
    } catch (error) {
      console.error('Navigation failed:', error);
      setIsNavigating(false);
    }
  }, [closeModal, content, router, resumeData, providerId, isNavigating]);

  const toggleWatchlist = useCallback(() => {
    if (!content) return;
    if (inLibrary) {
      removeFromLibrary(String(content.id));
    } else {
      const yearNum = parseInt(String(content.year || content.releaseDate?.substring(0, 4) || ''), 10);
      addToLibrary({
        contentId: String(content.id),
        type: content.type || 'movie',
        title: content.title,
        poster: content.poster ?? undefined,
        backdrop: content.backdrop ?? undefined,
        favorite: false,
        genres: detailedContent?.genres || content.genres || content.genre_names || [],
        rating: detailedContent?.rating || content.rating,
        year: Number.isFinite(yearNum) ? yearNum : undefined,
      });
    }
  }, [inLibrary, content, detailedContent, removeFromLibrary, addToLibrary]);

  if (!isHydrated || !content) return null;

  return (
    <Transition show={isOpen} as={Fragment}>
      <Dialog onClose={closeModal} className="relative z-[1150]">
        {/* Backdrop */}
        <Transition.Child
          as={Fragment}
          enter="ease-out duration-200"
          enterFrom="opacity-0"
          enterTo="opacity-100"
          leave="ease-in duration-150"
          leaveFrom="opacity-100"
          leaveTo="opacity-0"
        >
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm" aria-hidden="true" />
        </Transition.Child>

        <div className="fixed inset-0 overflow-y-auto w-screen p-0 sm:p-6 md:p-10 flex items-start justify-center pt-6">
          <Transition.Child
            as={Fragment}
            enter="ease-out duration-250"
            enterFrom="opacity-0 translate-y-6 scale-[0.98]"
            enterTo="opacity-100 translate-y-0 scale-100"
            leave="ease-in duration-150"
            leaveFrom="opacity-100 translate-y-0 scale-100"
            leaveTo="opacity-0 translate-y-6 scale-[0.98]"
          >
            <Dialog.Panel
              data-testid="content-modal"
              className="w-full max-w-5xl bg-background text-foreground rounded-sm overflow-hidden shadow-2xl border border-border swiss-hairline relative"
            >
              {/* Close Button */}
              <button
                onClick={closeModal}
                title="Close modal"
                aria-label="Close modal"
                className="absolute top-4 right-4 z-[60] w-9 h-9 flex items-center justify-center bg-black/70 hover:bg-black rounded-sm text-white border border-white/20 transition-colors"
              >
                <X size={18} />
              </button>

              {/* Hero Image Section */}
              <div className="relative aspect-21/9 w-full bg-black">
                <OptimizedImage
                  src={content.backdrop || content.poster || content.backdrop_path || content.poster_path}
                  alt={content.title}
                  fill
                  className="object-cover brightness-[0.85]"
                  priority
                />

                <div className="absolute inset-0 bg-linear-to-t from-black/95 via-black/35 to-transparent pointer-events-none" />

                <div className="absolute bottom-0 left-0 p-6 sm:p-8 w-full z-30 space-y-3">
                  {content.editorialReason && (
                    <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-primary">
                      {content.editorialReason}
                    </p>
                  )}

                  <h2 className="text-2xl sm:text-4xl font-bold tracking-[-0.03em] text-white leading-tight">
                    {content.title}
                  </h2>

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <Button
                      size="lg"
                      onClick={handlePlay}
                      state={isNavigating ? 'loading' : 'default'}
                      className="bg-white hover:bg-primary text-black hover:text-white font-semibold px-6 h-10 text-sm rounded-sm transition-colors"
                    >
                      {!isNavigating && <Play size={16} fill="currentColor" className="mr-2" />}
                      {resumeData
                        ? resumeData.completed
                          ? `Watch S${resumeData.season ?? 1} E${(resumeData.episode ?? 1) + 1}`
                          : content.type === 'movie'
                            ? 'Resume'
                            : `Resume S${resumeData.season} E${resumeData.episode}`
                        : 'Play'}
                    </Button>

                    {resumeData && !resumeData.completed && (
                      <button
                        onClick={() => {
                          if (content.type === 'movie') {
                            router.push(`/watch?id=${content.id}&type=movie&progress=0`);
                          } else {
                            router.push(`/watch?id=${content.id}&type=${content.type}&season=${resumeData.season}&episode=${resumeData.episode}&progress=0`);
                          }
                          closeModal();
                        }}
                        className="h-10 px-4 flex items-center justify-center rounded-sm border border-white/30 text-white hover:bg-white/15 transition-colors bg-black/45 font-medium text-sm"
                      >
                        Restart
                      </button>
                    )}

                    <button
                      onClick={toggleWatchlist}
                      aria-label={inLibrary ? 'Remove from My List' : 'Add to My List'}
                      className={cn(
                        'w-10 h-10 flex items-center justify-center rounded-sm border transition-colors',
                        inLibrary
                          ? 'bg-primary border-primary text-white'
                          : 'border-white/30 text-white hover:bg-white/15 bg-black/45'
                      )}
                    >
                      {inLibrary ? <Check size={18} /> : <Plus size={18} />}
                    </button>
                  </div>
                </div>
              </div>

              {/* Tab Switcher */}
              <div className="px-6 sm:px-8 border-b border-border swiss-hairline flex gap-6 bg-card">
                <button
                  onClick={() => setActiveTab('overview')}
                  className={cn(
                    'py-3.5 text-xs font-semibold uppercase tracking-[0.08em] transition-colors relative border-b-2',
                    activeTab === 'overview'
                      ? 'text-foreground border-primary'
                      : 'text-muted-foreground border-transparent hover:text-foreground'
                  )}
                >
                  Overview
                </button>

                {content.heritage && (
                  <button
                    onClick={() => setActiveTab('documentation')}
                    className={cn(
                      'py-3.5 text-xs font-semibold uppercase tracking-[0.08em] transition-colors relative border-b-2',
                      activeTab === 'documentation'
                        ? 'text-foreground border-primary'
                        : 'text-muted-foreground border-transparent hover:text-foreground'
                    )}
                  >
                    Details
                  </button>
                )}

                {(content.type === 'tv' || content.type === 'anime') && (
                  <button
                    onClick={() => setActiveTab('episodes')}
                    className={cn(
                      'py-3.5 text-xs font-semibold uppercase tracking-[0.08em] transition-colors relative border-b-2',
                      activeTab === 'episodes'
                        ? 'text-foreground border-primary'
                        : 'text-muted-foreground border-transparent hover:text-foreground'
                    )}
                  >
                    Episodes
                  </button>
                )}
              </div>

              {/* Content Views */}
              <div className="px-6 sm:px-8 py-8">
                {activeTab === 'overview' && (
                  <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
                    <div className="lg:col-span-3 space-y-8">
                      <div className="flex flex-wrap items-center gap-3 text-muted-foreground text-xs tabular-nums">
                        <div className="inline-flex items-center gap-1 px-2 py-0.5 bg-card border border-border rounded-xs text-foreground font-semibold">
                          <Star size={12} className="text-yellow-500 fill-yellow-500" />
                          <span>{content.rating?.toFixed(1) || '0.0'}</span>
                        </div>

                        {(detailedContent?.ratings?.imdb || content.ratings?.imdb) && (
                          <div className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-card border border-border rounded-xs text-foreground font-medium">
                            <span className="text-muted-foreground">IMDb</span>
                            <span>{detailedContent?.ratings?.imdb?.score || content.ratings?.imdb?.score}</span>
                          </div>
                        )}

                        {(detailedContent?.ratings?.rottenTomatoes || content.ratings?.rottenTomatoes) && (
                          <div className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-card border border-border rounded-xs text-foreground font-medium">
                            <span className="text-muted-foreground">RT</span>
                            <span>{detailedContent?.ratings?.rottenTomatoes?.score || content.ratings?.rottenTomatoes?.score}%</span>
                          </div>
                        )}

                        <span className="text-foreground font-medium">{content.releaseDate?.substring(0, 4)}</span>
                        <span className="border border-border px-1.5 py-0.5 rounded-xs text-[10px] uppercase font-semibold tracking-wider text-muted-foreground">
                          {content.type === 'tv' ? 'Series' : 'Movie'}
                        </span>
                      </div>

                      <p
                        data-testid="modal-overview"
                        className="text-base text-foreground/90 leading-relaxed max-w-3xl"
                      >
                        {detailedContent?.description || content.description || detailedContent?.overview || content.overview || 'No description available.'}
                      </p>

                      {detailedContent?.cast && detailedContent.cast.length > 0 && (
                        <div className="space-y-3">
                          <h3 className="text-muted-foreground text-[11px] font-semibold uppercase tracking-[0.08em]">
                            Featured Cast
                          </h3>
                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                            {detailedContent.cast.map((c: CastMember) => (
                              <div
                                key={c.id}
                                className="group/cast space-y-1.5 cursor-pointer"
                                onClick={() => openCastModal(c.id, c.name)}
                              >
                                <div className="aspect-4/5 relative rounded-sm overflow-hidden bg-card border border-border group-hover/cast:border-foreground/40 transition-colors">
                                  <OptimizedImage
                                    src={c.profilePath || '/images/cast_placeholder.jpg'}
                                    alt={c.name}
                                    fill
                                    className="object-cover group-hover/cast:scale-[1.03] transition-transform duration-300"
                                  />
                                </div>
                                <div>
                                  <p className="text-foreground font-semibold text-xs truncate">{c.name}</p>
                                  <p className="text-muted-foreground text-[11px] truncate">
                                    {c.character}
                                  </p>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {recommendations.length > 0 && (
                        <div className="space-y-3 pt-4 border-t border-border">
                          <h3 className="text-foreground text-xs font-bold uppercase tracking-[0.08em]">
                            More Like This
                          </h3>
                          <div className="flex gap-3 overflow-x-auto scrollbar-hide pb-2">
                            {recommendations.map(item => (
                              <div
                                key={item.id}
                                onClick={() => openContentModal(item, providerId)}
                                className="w-32 shrink-0 group/rec cursor-pointer space-y-1.5"
                              >
                                <div className="aspect-2/3 relative rounded-sm overflow-hidden bg-card border border-border group-hover/rec:border-foreground/50 transition-colors">
                                  <OptimizedImage
                                    src={item.poster || item.poster_path || item.backdrop || item.backdrop_path}
                                    alt={item.title}
                                    fill
                                    className="object-cover transition-transform duration-300 group-hover/rec:scale-[1.03]"
                                  />
                                </div>
                                <p className="text-xs font-medium text-foreground truncate">
                                  {item.title}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="space-y-5 lg:border-l lg:border-border lg:pl-6">
                      <div className="space-y-1">
                        <span className="text-muted-foreground text-[10px] uppercase font-semibold tracking-[0.08em]">
                          Director
                        </span>
                        <p className="text-foreground text-sm font-medium">
                          {detailedContent?.director || 'N/A'}
                        </p>
                      </div>
                      <div className="space-y-2">
                        <span className="text-muted-foreground text-[10px] uppercase font-semibold tracking-[0.08em]">
                          Genres
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {(detailedContent?.genres || content.genres)?.map(g => (
                            <span
                              key={g}
                              className="text-xs text-foreground bg-card px-2 py-0.5 rounded-xs border border-border"
                            >
                              {g}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {activeTab === 'documentation' && content.heritage && (
                  <div className="space-y-12 animate-in fade-in slide-in-from-bottom-4 duration-500">
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-12">
                      <div className="lg:col-span-2 space-y-8">
                        <div className="space-y-4">
                          <h3 className="text-amber-500 text-xs font-black uppercase tracking-[0.3em]">
                            Cultural Context
                          </h3>
                          <div className="text-xl text-zinc-300 leading-relaxed font-light space-y-6 italic">
                            {content.heritage.culturalContext ? (
                              content.heritage.culturalContext.split('\n').map((para, i) => <p key={i}>{para}</p>)
                            ) : (
                              <p>Documentation is being curated for this title.</p>
                            )}
                          </div>
                        </div>

                        {content.heritage.accuracyVerified && (
                          <div className="flex items-center gap-6 p-8 rounded-xl bg-amber-500/5 border border-amber-500/20 shadow-2xl">
                            <div className="w-16 h-16 rounded-full bg-amber-500/10 flex items-center justify-center text-amber-500 shadow-inner">
                              <Check size={32} strokeWidth={3} />
                            </div>
                            <div className="space-y-1">
                              <h4 className="text-lg font-black text-white uppercase tracking-tight italic">
                                Verified Accurate
                              </h4>
                              <p className="text-sm text-zinc-400 font-medium">
                                This content has been cross-referenced for historical and cultural accuracy by African
                                Cinematic Universe historians.
                              </p>
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="space-y-8">
                        <div className="p-6 rounded-xl bg-zinc-900/50 border border-white/5 space-y-6">
                          <h4 className="text-zinc-500 text-xs font-black uppercase tracking-widest border-b border-white/5 pb-4">
                            Production Details
                          </h4>
                          <div className="space-y-4">
                            <div className="flex flex-col gap-1">
                              <span className="text-[10px] font-black text-amber-500/60 uppercase">
                                Regional Origins
                              </span>
                              <span className="text-sm text-white font-bold">
                                {content.heritage.regionalOrigins?.join(', ') || 'Pan-African'}
                              </span>
                            </div>
                            <div className="flex flex-col gap-1">
                              <span className="text-[10px] font-black text-amber-500/60 uppercase">
                                Reference ID
                              </span>
                              <span className="text-sm text-white font-mono uppercase tracking-tighter">
                                ACU-REF-{content.id.substring(0, 8)}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="p-6 rounded-xl bg-amber-500 text-black space-y-3">
                          <h4 className="text-[10px] font-black uppercase tracking-widest opacity-60">
                            Director&apos;s Note
                          </h4>
                          <p className="text-sm font-bold leading-tight italic">
                            &ldquo;{content.heritage.curatorNote || 'A masterpiece of African vision and heritage.'}
                            &rdquo;
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {activeTab === 'episodes' &&
                  (content.type === 'tv' || content.type === 'anime') &&
                  detailedContent?.seasonsList && (
                    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                      <div className="flex items-center justify-between mb-12">
                        <h3 className="text-3xl font-black text-white tracking-tight">Episodes</h3>
                        <select
                          value={selectedSeason}
                          onChange={e => setSelectedSeason(Number(e.target.value))}
                          className="bg-zinc-900 text-white px-6 py-3 rounded-xl border border-white/10 font-bold min-w-[160px]"
                          title="Select season"
                          aria-label="Select season"
                        >
                          {detailedContent.seasonsList.map((s: Season) => (
                            <option key={s.id} value={s.season_number}>
                              {s.name || `Season ${s.season_number}`}
                            </option>
                          ))}
                        </select>
                      </div>

                      {isLoadingEpisodes ? (
                        <div className="flex flex-col items-center justify-center py-24 gap-4">
                          <Loader2 className="animate-spin text-zinc-600" size={48} />
                          <span className="text-zinc-500 text-sm font-medium animate-pulse">Loading episodes...</span>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-4">
                          {episodes.map((ep: TMDBEpisode) => {
                            const historyItemId = `${content.id}-${content.type}-${selectedSeason}-${ep.episode_number}`;
                            const historyItem = watchHistory.find(h => h.id === historyItemId);
                            const progressPercent = historyItem?.progress || 0;
                            return (
                              <div
                                key={ep.id}
                                className="group/ep flex flex-col sm:flex-row items-center gap-8 p-6 rounded-2xl transition-all hover:bg-white/5 cursor-pointer"
                                onClick={() => {
                                  closeModal();
                                  router.push(
                                    `/watch?id=${content.id}&type=${content.type}&season=${selectedSeason}&episode=${ep.episode_number}${providerId ? `&provider=${providerId}` : ''}`
                                  );
                                }}
                              >
                                <div className="text-xl font-bold text-zinc-600 w-8 text-center">
                                  {ep.episode_number}
                                </div>
                                <div className="relative aspect-video w-full sm:w-64 shrink-0 rounded-xl overflow-hidden shadow-2xl ring-1 ring-white/10">
                                  <OptimizedImage
                                    src={
                                      ep.still_path
                                        ? getOptimizedImageUrl(ep.still_path, 'w500')
                                        : (content.backdrop || content.backdrop_path || content.poster || content.poster_path || '/images/hero_placeholder.jpg')
                                    }
                                    alt={ep.name}
                                    fill
                                    className="object-cover group-hover/ep:scale-110 transition-transform duration-700"
                                  />
                                  <EpisodeProgressBar percent={progressPercent} />
                                </div>
                                <div className="flex-1 min-w-0">
                                  <h4 className="font-bold text-xl mb-3 text-white">{ep.name}</h4>
                                  <p className="text-zinc-400 text-sm line-clamp-2 font-light">
                                    {ep.overview || 'No description available.'}
                                  </p>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
              </div>
            </Dialog.Panel>
          </Transition.Child>
        </div>
      </Dialog>
    </Transition>
  );
}

