'use client';

import * as React from 'react';
import { useEffect, useState, Suspense, useRef, useMemo } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { PlaybackHeader } from '@/components/player/PlaybackHeader';
import { useContentDetails, useSeasonDetails } from '@/hooks/queries/useContent';
import { Content, SeasonDetails } from '@/lib/types/content';
import { EpisodeNavigator } from '@/components/content/EpisodeNavigator';
import { LoungeOverlay } from '@/components/social/LoungeOverlay';
import PostPlayOverlay from '@/components/player/overlay/PostPlayOverlay';
import { TorrentsDrawer } from '@/components/player/controls/TorrentsDrawer';
import { useTorrentSources } from '@/hooks/useTorrentSources';
import { AnimatePresence } from 'framer-motion';

const VidlinkPlayer = dynamic(
  () => import('@/components/player/VidlinkPlayer').then((mod) => mod.VidlinkPlayer),
  {
    ssr: false,
    loading: () => (
      <div className="flex-1 w-full flex items-center justify-center bg-black">
        <div className="w-8 h-8 border-2 border-primary/20 border-t-primary rounded-full animate-spin" />
      </div>
    ),
  }
);

function WatchContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const id = searchParams.get('id');
  const type = (searchParams.get('type') as 'movie' | 'tv' | 'anime' | 'series') || 'movie';
  const initialSeason = Number(searchParams.get('season')) || 1;
  const initialEpisode = Number(searchParams.get('episode')) || 1;
  const source = searchParams.get('source');
  const progressParam = searchParams.get('progress');
  const initialProgressOverride =
    progressParam !== null && Number.isFinite(Number(progressParam))
      ? Math.max(0, Number(progressParam))
      : undefined;

  const [currentSeason, setCurrentSeason] = useState(initialSeason);
  const [currentEpisode, setCurrentEpisode] = useState(initialEpisode);
  const [showPostPlay, setShowPostPlay] = useState(false);
  const [showUI, setShowUI] = useState(true);
  const [showEpisodeNavigator, setShowEpisodeNavigator] = useState(false);
  const [showLounge, setShowLounge] = useState(false);
  const [showTorrents, setShowTorrents] = useState(false);
  const [activeSourceMeta, setActiveSourceMeta] = useState<{
    sourceId: string;
    isDirect: boolean;
    provider?: string;
  }>({ sourceId: 'vidlink', isDirect: false });

  const uiTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const isNavigatingRef = useRef(false);
  const handleNextRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const s = Number(searchParams.get('season'));
    const e = Number(searchParams.get('episode'));
    if (s && s !== currentSeason) setCurrentSeason(s);
    if (e && e !== currentEpisode) setCurrentEpisode(e);
  }, [searchParams, currentSeason, currentEpisode]);

  const navigateToEpisode = React.useCallback(
    (s: number, e: number) => {
      setCurrentSeason(s);
      setCurrentEpisode(e);
      isNavigatingRef.current = false;
      const params = new URLSearchParams(searchParams.toString());
      params.set('season', s.toString());
      params.set('episode', e.toString());
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', `/watch?${params.toString()}`);
      }
    },
    [searchParams]
  );

  useEffect(() => {
    if (!id) {
      router.push('/');
      return;
    }

    if (type !== 'movie' && (!searchParams.get('season') || !searchParams.get('episode'))) {
      navigateToEpisode(currentSeason, currentEpisode);
    }
  }, [id, type, searchParams, currentSeason, currentEpisode, navigateToEpisode, router]);

  const handleBack = React.useCallback(() => {
    if (typeof window !== 'undefined' && window.history.length <= 1) {
      router.push('/');
    } else {
      router.back();
    }
  }, [router]);

  useEffect(() => {
    const handleActivity = () => {
      setShowUI(true);
      if (uiTimeoutRef.current) clearTimeout(uiTimeoutRef.current);
      uiTimeoutRef.current = setTimeout(() => {
        setShowUI(false);
      }, 4500);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;
      if (isTyping) return;

      const key = e.key.toLowerCase();
      if (e.key === 'Escape') {
        handleBack();
      } else if (key === 's') {
        window.dispatchEvent(new CustomEvent('AG_NEXT_SOURCE'));
        handleActivity();
      } else if (key === 'n' && type !== 'movie') {
        handleNextRef.current?.();
        handleActivity();
      } else if (key === 'e' && type !== 'movie') {
        setShowEpisodeNavigator((prev) => !prev);
        handleActivity();
      } else if (key === 't') {
        setShowTorrents((prev) => !prev);
        handleActivity();
      } else if (key === 'i' || e.key === ' ') {
        handleActivity();
      }
    };

    const handleOpenTorrents = () => {
      setShowTorrents(true);
      handleActivity();
    };

    window.addEventListener('mousemove', handleActivity);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('AG_WAKE', handleActivity as EventListener);
    window.addEventListener('AG_OPEN_TORRENTS', handleOpenTorrents);

    handleActivity();

    return () => {
      window.removeEventListener('mousemove', handleActivity);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('AG_WAKE', handleActivity as EventListener);
      window.removeEventListener('AG_OPEN_TORRENTS', handleOpenTorrents);
      if (uiTimeoutRef.current) clearTimeout(uiTimeoutRef.current);
    };
  }, [handleBack, type]);

  // Fetch metadata in the background — NEVER block playback!
  const { data: contentData } = useContentDetails(id || '', type);
  const content = (contentData as Content | null) ?? undefined;

  const { data: seasonData } = useSeasonDetails(id || '', currentSeason, type, type !== 'movie');
  const seasonDetails = seasonData as SeasonDetails | null;

  const normalizedWatchId = (id || '').replace('tmdb_', '');
  const torrentState = useTorrentSources({
    tmdbId: normalizedWatchId,
    type,
    season: currentSeason,
    episode: currentEpisode,
    enabled: Boolean(normalizedWatchId) && showTorrents,
  });

  const handleNext = React.useCallback(() => {
    if (type === 'movie' || isNavigatingRef.current) return;
    isNavigatingRef.current = true;

    let nextSeason = currentSeason;
    let nextEpisode = currentEpisode + 1;
    const totalSeasons = content?.seasons || content?.seasonsList?.length || 0;

    if (seasonDetails?.episodes?.length) {
      if (nextEpisode > seasonDetails.episodes.length) {
        if (currentSeason < totalSeasons) {
          nextSeason = currentSeason + 1;
          nextEpisode = 1;
        } else {
          isNavigatingRef.current = false;
          setShowPostPlay(true);
          return;
        }
      }
    } else if (content?.seasonsList) {
      const currentSeasonMeta = content.seasonsList.find((s) => s.season_number === currentSeason);
      if (currentSeasonMeta && nextEpisode > currentSeasonMeta.episode_count) {
        if (currentSeason < totalSeasons) {
          nextSeason = currentSeason + 1;
          nextEpisode = 1;
        } else {
          isNavigatingRef.current = false;
          setShowPostPlay(true);
          return;
        }
      }
    } else if (currentSeason < totalSeasons) {
      nextSeason = currentSeason + 1;
      nextEpisode = 1;
    }

    navigateToEpisode(nextSeason, nextEpisode);
  }, [currentSeason, currentEpisode, seasonDetails, content, navigateToEpisode, type]);

  useEffect(() => {
    handleNextRef.current = handleNext;
  }, [handleNext]);

  const handlePrev = React.useCallback(() => {
    if (type === 'movie') return;

    let nextSeason = currentSeason;
    let nextEpisode = currentEpisode - 1;

    if (nextEpisode < 1) {
      if (currentSeason > 1) {
        const prevSeasonNum = currentSeason - 1;
        const prevSeason = content?.seasonsList?.find((s) => s.season_number === prevSeasonNum);
        nextSeason = prevSeasonNum;
        nextEpisode = prevSeason?.episode_count || 1;
      } else {
        return;
      }
    }

    navigateToEpisode(nextSeason, nextEpisode);
  }, [currentSeason, currentEpisode, content, navigateToEpisode, type]);

  const hasNext = React.useMemo(() => {
    if (type === 'movie') return false;
    if (seasonDetails?.episodes) {
      if (currentEpisode < seasonDetails.episodes.length) return true;
    } else if (content?.seasonsList) {
      const currentS = content.seasonsList.find((s) => s.season_number === currentSeason);
      if (currentS && currentEpisode < currentS.episode_count) return true;
    }
    const totalSeasons = content?.seasons || content?.seasonsList?.length || 0;
    if (currentSeason < totalSeasons) return true;
    if (!seasonDetails && !content) return true;
    return false;
  }, [type, seasonDetails, currentEpisode, currentSeason, content]);

  const nextEpisodeCoords = useMemo(() => {
    if (type === 'movie') return null;
    const s = currentSeason;
    const e = currentEpisode;
    const totalSeasons = content?.seasons || content?.seasonsList?.length || 0;
    if (seasonDetails?.episodes?.length) {
      if (e < seasonDetails.episodes.length) return { season: s, episode: e + 1 };
      if (s < totalSeasons) return { season: s + 1, episode: 1 };
      return null;
    }
    if (content?.seasonsList) {
      const cur = content.seasonsList.find((m) => m.season_number === s);
      if (cur && e < cur.episode_count) return { season: s, episode: e + 1 };
      if (s < totalSeasons) return { season: s + 1, episode: 1 };
      return null;
    }
    return { season: s, episode: e + 1 };
  }, [type, currentSeason, currentEpisode, seasonDetails, content]);

  const hasPrev = type !== 'movie' && (currentEpisode > 1 || currentSeason > 1);

  if (!id) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-black">
        <div className="w-8 h-8 border-2 border-primary/20 border-t-primary rounded-full animate-spin" />
      </div>
    );
  }

  const cleanTmdbId = id.replace('tmdb_', '');

  return (
    <div className="relative h-screen w-full bg-black overflow-hidden flex flex-col">
      <PlaybackHeader
        show={showUI}
        title={content?.title || ''}
        subTitle={type !== 'movie' ? `S${currentSeason} · E${currentEpisode}` : undefined}
        type={type}
        season={currentSeason}
        episode={currentEpisode}
        hasNext={!!hasNext}
        hasPrev={!!hasPrev}
        onNext={handleNext}
        onPrev={handlePrev}
        onBack={handleBack}
        onLogClick={content?.seasonsList ? () => setShowEpisodeNavigator(true) : undefined}
        onLoungeClick={() => setShowLounge(true)}
        onTorrentsClick={() => setShowTorrents(true)}
        torrentCount={torrentState.torrents.length}
        activeSourceId={activeSourceMeta.sourceId}
        activeProvider={activeSourceMeta.provider}
        isDirectStream={activeSourceMeta.isDirect}
      />

      <main className="flex-1 w-full relative overflow-hidden min-h-0">
        <VidlinkPlayer
          tmdbId={cleanTmdbId}
          type={type}
          season={currentSeason}
          episode={currentEpisode}
          content={content}
          onNext={type !== 'movie' ? handleNext : undefined}
          onPrev={type !== 'movie' ? handlePrev : undefined}
          onBack={handleBack}
          hasNext={!!hasNext}
          hasPrev={!!hasPrev}
          onSeasonChange={(s) => navigateToEpisode(s, 1)}
          onEpisodeChange={(e) => navigateToEpisode(currentSeason, Number(e))}
          showUI={showUI}
          initialSource={source}
          initialProgressOverride={initialProgressOverride}
          onActiveSourceChange={setActiveSourceMeta}
        />
      </main>

      <AnimatePresence>
        {showPostPlay && (
          <PostPlayOverlay
            show={showPostPlay}
            onClose={() => setShowPostPlay(false)}
            currentId={cleanTmdbId}
            type={type}
            nextEpisode={nextEpisodeCoords}
            onPlay={(nid, ntype, ns, ne) => {
              setShowPostPlay(false);
              if (ns && ne) {
                router.push(`/watch?id=${nid}&type=${ntype}&season=${ns}&episode=${ne}`);
              } else {
                router.push(`/watch?id=${nid}&type=${ntype}`);
              }
            }}
          />
        )}
      </AnimatePresence>

      {(type === 'tv' || type === 'anime' || type === 'series') && content?.seasonsList && (
        <EpisodeNavigator
          show={showEpisodeNavigator}
          onClose={() => setShowEpisodeNavigator(false)}
          tmdbId={cleanTmdbId}
          type={type}
          currentSeason={currentSeason}
          currentEpisode={currentEpisode}
          onSelect={(s, e) => {
            setShowEpisodeNavigator(false);
            navigateToEpisode(s, e);
          }}
          seasons={content.seasonsList}
        />
      )}

      <LoungeOverlay
        show={showLounge}
        onClose={() => setShowLounge(false)}
        roomUrl={typeof window !== 'undefined' ? window.location.href : ''}
      />

      <TorrentsDrawer
        show={showTorrents}
        onClose={() => setShowTorrents(false)}
        torrents={torrentState.torrents}
        isLoading={torrentState.isLoading}
        isFetching={torrentState.isFetching}
        error={torrentState.error}
        onRefresh={() => {
          void torrentState.refetch();
        }}
        debridConfig={torrentState.debridConfig}
        setDebridConfig={torrentState.setDebridConfig}
        hasDebrid={torrentState.hasDebrid}
        resolveDebridStream={torrentState.resolveDebridStream}
        title={content?.title}
        season={type !== 'movie' ? currentSeason : undefined}
        episode={type !== 'movie' ? currentEpisode : undefined}
      />
    </div>
  );
}

export default function WatchPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen w-full items-center justify-center bg-black">
          <div className="w-8 h-8 border-2 border-primary/20 border-t-primary rounded-full animate-spin" />
        </div>
      }
    >
      <WatchContent />
    </Suspense>
  );
}
