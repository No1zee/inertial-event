'use client';

import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import Link from 'next/link';
import { useLocalDataStore } from '@/lib/stores/localDataStore';
import { usePlayerStore, usePlayerActions } from '@/lib/stores/playerStore';
import { motion } from 'framer-motion';
import { Loader2 } from 'lucide-react';
import { useActiveSource, usePlayerPreferences } from '@/lib/stores/preferencesStore';
import { useThemeStore } from '@/lib/stores/themeStore';
import NativePlayer from './NativePlayer';
import YouTubePlayer from './YouTubePlayer';
import { useStillWatching } from './hooks/useStillWatching';
import { shallow } from 'zustand/shallow';
import { Content } from '@/lib/types/content';
import { PretextHeadline } from '@/components/Common/PretextHeadline';
import { aegisShield } from '@/services/AegisShield';


import { useSourceState } from './hooks/useSourceState';
import { WebViewBridge } from './WebViewBridge';
import { OverlayContainer } from './overlay/OverlayContainer';
import PlayerControls from './overlay/PlayerControls';

interface VidlinkPlayerProps {
  tmdbId: string;
  type: 'movie' | 'tv' | 'anime' | 'series';
  season?: string | number;
  episode?: string | number;
  content?: Content;
  onNext?: () => void;
  onPrev?: () => void;
  onBack?: () => void;
  hasNext?: boolean;
  hasPrev?: boolean;
  showUI?: boolean;
  onSeasonChange?: (s: number) => void;
  onEpisodeChange?: (e: string) => void;
  initialSource?: string | null;
  initialProgressOverride?: number;
  onActiveSourceChange?: (info: { sourceId: string; isDirect: boolean; provider?: string }) => void;
}

export function VidlinkPlayer({
  tmdbId,
  type,
  season = 1,
  episode = 1,
  content,
  onNext,
  onPrev,
  onBack,
  hasNext,
  hasPrev,
  onSeasonChange,
  onEpisodeChange,
  showUI = true,
  initialSource,
  initialProgressOverride,
  onActiveSourceChange,
}: VidlinkPlayerProps) {
  const addToHistory = useLocalDataStore(state => state.addToWatchHistory);
  const getResumeData = useLocalDataStore(state => state.getResumeData);
  const globalPrefs = useLocalDataStore(state => state.globalPreferences);
  const activeSource = useActiveSource();
  const playerPrefs = usePlayerPreferences();
  const { addToLibrary, removeFromLibrary, isInLibrary } = useLocalDataStore(state => ({
    addToLibrary: state.addToLibrary,
    removeFromLibrary: state.removeFromLibrary,
    isInLibrary: state.isInLibrary
  }), shallow);

  const playerState = usePlayerStore();
  const playerActions = usePlayerActions();
  const theme = useThemeStore((state) => state.theme);

  const [isHydrated, setIsHydrated] = useState(false);
  const [initialProgress, setInitialProgress] = useState(0);
  const [showSourceSwitcher, setShowSourceSwitcher] = useState(false);

  const lastInteractionRef = useRef<number>(Date.now());
  const [showControls, setShowControls] = useState(true);
  const idleTimerRef = useRef<NodeJS.Timeout | null>(null);

  const resetIdleTimer = useCallback(() => {
    setShowControls(true);
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(() => {
      setShowControls(false);
    }, 3000);
  }, []);

  const playbackRef = useRef({ currentTime: 0, duration: 0 });

  const { 
    showStillWatching, 
    checkStillWatching, 
    handleContinueWatching: originalHandleContinueWatching,
    resetConsecutiveAutoplays 
  } = useStillWatching();

  // Guard against double-fires (countdown auto-advance + manual button click coinciding)
  const isNavigatingRef = useRef(false);

  useEffect(() => setIsHydrated(true), []);

  useEffect(() => {
    const unsub = usePlayerStore.subscribe(
      (state) => ({ currentTime: state.currentTime, duration: state.duration }),
      (vals) => { playbackRef.current = vals; }
    );
    return unsub;
  }, []);

  useEffect(() => {
    // Reset navigating guard and consecutive autoplays when changing content
    isNavigatingRef.current = false;
  }, [tmdbId, season, episode, type]);

  const { nextSeasonNumber, nextEpisodeNumber } = useMemo(() => {
    if (type === 'movie') return { nextSeasonNumber: 1, nextEpisodeNumber: 1 };
    const s = Number(season);
    const e = Number(episode);
    const totalSeasons = content?.seasons || content?.seasonsList?.length || 0;
    // Use seasonsList metadata for authoritative episode count (matches watch/page.tsx logic)
    const currentSeasonMeta = content?.seasonsList?.find(m => m.season_number === s);
    
    if (currentSeasonMeta && e >= currentSeasonMeta.episode_count) {
      if (s < totalSeasons) {
        return { nextSeasonNumber: s + 1, nextEpisodeNumber: 1 };
      }
      // End of series — no valid next
      return { nextSeasonNumber: s, nextEpisodeNumber: e };
    }
    return { nextSeasonNumber: s, nextEpisodeNumber: e + 1 };
  }, [type, season, episode, content]);

  const [resumeTimeForSource, setResumeTimeForSource] = useState(0);
  const [dynamicResumeTime, setDynamicResumeTime] = useState(0);
  const lastIdentityRef = useRef<string>('');
  const lastEffectiveSourceIdRef = useRef<string>(activeSource.id);

  useEffect(() => {
    const identityKey = `${tmdbId}-${type}-${season}-${episode}-${initialProgressOverride ?? 'auto'}`;
    if (identityKey !== lastIdentityRef.current) {
      lastIdentityRef.current = identityKey;
      let time = 0;
      if (initialProgressOverride !== undefined && Number.isFinite(initialProgressOverride)) {
        time = Math.max(0, initialProgressOverride);
      } else if (type === 'movie') {
        const resume = getResumeData(tmdbId);
        time = resume && !resume.completed ? resume.currentTime : 0;
      } else {
        const historyId = `${tmdbId}-${type}-${Number(season)}-${Number(episode)}`;
        const exact = useLocalDataStore
          .getState()
          .watchHistory.find((h) => h.id === historyId);
        time = exact && !exact.completed ? exact.currentTime : 0;
      }
      setResumeTimeForSource(time);
      setInitialProgress(time);
      setDynamicResumeTime(time);
    }
  }, [tmdbId, season, episode, type, initialProgressOverride, getResumeData]);

  const {
    src,
    effectiveSource,
    isAutoResolvingDirect,
    failoverAttempt,
    triggerAutoFailover,
    isNativeSource,
    allSources,
    directResult,
    activeSourceUrl,
    hasFailedNative,
    lastNativeError,
    isAutoWebRtcAttempt,
    torrentsOnlyActive,
    retryTorrents,
    playViaStreamingServer,
    isYouTubeSource,
    handleSourceSelect,
    handleNativeError,
    cycleToNextSource
  } = useSourceState({
    tmdbId,
    type,
    season,
    episode,
    content,
    nextSeasonNumber,
    nextEpisodeNumber,
    hasNext,
    initialSource,
    startAt: resumeTimeForSource,
  });

  // Update dynamicResumeTime when effective source changes to keep playback position across failovers
  useEffect(() => {
    if (effectiveSource.id !== lastEffectiveSourceIdRef.current) {
      lastEffectiveSourceIdRef.current = effectiveSource.id;
      const currentTime = usePlayerStore.getState().currentTime;
      if (currentTime > 5) {
        setResumeTimeForSource(currentTime);
        setDynamicResumeTime(currentTime);
      }
    }
  }, [effectiveSource.id]);

  // Update dynamicResumeTime when source URL changes
  useEffect(() => {
    if (src) {
      const currentTime = usePlayerStore.getState().currentTime;
      if (currentTime > 0) {
        setDynamicResumeTime(currentTime);
      }
    }
  }, [src]);

  useEffect(() => {
    aegisShield.updateCurrentSource(effectiveSource.id);
    onActiveSourceChange?.({
      sourceId: effectiveSource.id,
      isDirect: isNativeSource && !hasFailedNative,
      provider: directResult?.provider || effectiveSource.codename,
    });
  }, [effectiveSource.id, effectiveSource.codename, isNativeSource, hasFailedNative, directResult?.provider, onActiveSourceChange]);

  const handleNextEpisode = useCallback(() => {
    // Idempotency guard — prevents simultaneous countdown auto-advance + button click double-fire
    if (isNavigatingRef.current) return;
    isNavigatingRef.current = true;

    // Check if we should show "Are you still watching?" before continuing
    const shouldStop = checkStillWatching(() => {
      window.dispatchEvent(new CustomEvent('AG_PLAYER_COMMAND', { detail: { action: 'pause' } }));
    });

    if (!shouldStop && onNext) {
      onNext();
    } else {
      // If paused by still-watching check, release the guard so user can retry
      isNavigatingRef.current = false;
    }
  }, [onNext, checkStillWatching]);

  const handleToggleSource = useCallback((recommendedSourceId?: string) => {
    if (recommendedSourceId) {
       const rec = allSources.find(s => s.provider === recommendedSourceId || s.url?.includes(recommendedSourceId));
       if (rec) {
         handleSourceSelect(rec);
         return;
       }
    }
    if (allSources.length > 0) setShowSourceSwitcher(prev => !prev);
    else cycleToNextSource();
  }, [allSources, cycleToNextSource, handleSourceSelect]);

  const lastHistoryUpdateRef = useRef<number>(0);

  const updateHistory = useCallback((currentTime: number, duration: number, completed = false) => {
    if (!content) return;
    
    // Throttle history updates to once every 10 seconds, unless completed
    const now = Date.now();
    if (!completed && now - lastHistoryUpdateRef.current < 10000) {
      return;
    }
    lastHistoryUpdateRef.current = now;

    addToHistory({
      contentId: tmdbId,
      type,
      title: content.title || 'Untitled',
      poster: content.poster || '',
      backdrop: content.backdrop || '',
      currentTime: completed ? duration : currentTime,
      duration: duration || 100,
      season: type !== 'movie' ? Number(season) : undefined,
      episode: type !== 'movie' ? Number(episode) : undefined,
      nextSeason: nextSeasonNumber,
      nextEpisode: nextEpisodeNumber,
      genres: content.genres || content.genre_names || [],
    });
  }, [content, tmdbId, type, season, episode, nextSeasonNumber, nextEpisodeNumber, addToHistory]);

  const handleProgress = useCallback((progress: { currentTime: number; duration: number }) => {
    updateHistory(progress.currentTime, progress.duration);
  }, [updateHistory]);

  const handleEnded = useCallback(() => {
    // Force one final history update on completion
    lastHistoryUpdateRef.current = 0; 
    updateHistory(playbackRef.current.duration, playbackRef.current.duration, true);
    if (type !== 'movie' && hasNext) {
      // Defer by 300ms — gives CinematicEndCredits time to render its overlay first.
      // If the overlay's countdown already fired handleNextEpisode, the isNavigatingRef guard
      // makes this a no-op.
      setTimeout(() => handleNextEpisode(), 300);
    }
  }, [updateHistory, type, hasNext, handleNextEpisode]);

  const handleWebviewProgress = useCallback((currentTime: number, duration: number) => {
    // Direct store updates bypass React state for smoother performance
    const state = usePlayerStore.getState();
    
    // Only update store if values changed significantly (at least 0.5s)
    if (Math.abs(state.currentTime - currentTime) > 0.5 || Math.abs(state.duration - duration) > 1) {
      state.setCurrentTime(currentTime);
      state.setDuration(duration);
    }
    
    updateHistory(currentTime, duration);
  }, [updateHistory]);

  useEffect(() => {
    const updateInteraction = () => { 
      lastInteractionRef.current = Date.now();
      resetIdleTimer();
    };
    window.addEventListener('mousemove', updateInteraction);
    window.addEventListener('keydown', updateInteraction);
    window.addEventListener('mousedown', updateInteraction);
    window.addEventListener('touchstart', updateInteraction);
    
    // Initial timer
    resetIdleTimer();

    return () => {
      window.removeEventListener('mousemove', updateInteraction);
      window.removeEventListener('keydown', updateInteraction);
      window.removeEventListener('mousedown', updateInteraction);
      window.removeEventListener('touchstart', updateInteraction);
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    };
  }, [resetIdleTimer]);

  const handleContinueWatching = () => {
    originalHandleContinueWatching(() => {
      lastInteractionRef.current = Date.now();
      window.dispatchEvent(new CustomEvent('AG_PLAYER_COMMAND', { detail: { action: 'play' } }));
    });
  };

  const handleSourceFound = useCallback((_data: { url: string; type: string }) => {
    // Background discovery popup intentionally suppressed to keep playback uninterrupted.
  }, []);

  const memoizedSubtitles = useMemo(() => 
    (directResult?.subtitles || []).map(sub => ({ 
      url: sub.url, 
      label: sub.label || sub.lang || 'Unknown', 
      language: sub.lang 
    })), 
    [directResult?.subtitles]
  );

  const memoizedCast = useMemo(() => 
    (content?.cast || []).map(c => ({
      id: c.id,
      name: c.name,
      character: c.character,
      profile_path: c.profilePath,
    })), 
    [content?.cast]
  );

  const visualEnhancements = useMemo(() => {
    if (typeof window !== 'undefined' && window.electron) return "";
    let classes = "";
    if (globalPrefs.ultraFluidPlayback) classes += " fluid-motion";
    if (globalPrefs.aiUpscaling) classes += " cinematic-ai";
    if (playerPrefs.visualBoost) classes += " visual-boost";
    return classes;
  }, [globalPrefs.ultraFluidPlayback, globalPrefs.aiUpscaling, playerPrefs.visualBoost]);

  const dispatchCommand = useCallback((action: string, value?: any) => {
    window.dispatchEvent(new CustomEvent('AG_PLAYER_COMMAND', { detail: { action, value } }));
  }, []);

  if (!initialSource && (!tmdbId || tmdbId === 'NaN' || isNaN(Number(String(tmdbId).replace('tmdb_', ''))))) {
    return (
      <div className="flex flex-col items-center justify-center h-screen bg-black text-white p-12">
        <div className="w-1.5 h-1.5 rounded-full bg-zinc-800 mb-6" />
        <PretextHeadline text="UNABLE TO LOAD" fontSize={10} fontWeight={900} letterSpacing="0.4em" className="text-zinc-500 mb-4" />
        <h2 className="text-3xl font-black mb-4 uppercase tracking-tighter">Playback Interrupted</h2>
        <p className="text-zinc-500 mb-12 max-w-md text-center leading-relaxed">
          We encountered an issue identifying this title. Please try returning to the home screen to refresh your session.
        </p>
        <button 
          onClick={() => window.location.href = '/'} 
          className="h-14 px-10 bg-white text-black rounded-full font-black uppercase tracking-widest hover:scale-105 transition-transform"
        >
          Return Home
        </button>
      </div>
    );
  }

  return (
    <div className="absolute inset-0 z-[100] bg-black flex flex-col group-player overflow-hidden max-h-screen">
      {!isHydrated ? (
        <div className="absolute inset-0 z-[100] bg-black flex flex-col items-center justify-center">
          <Loader2 className="w-12 h-12 text-brand-primary animate-spin" />
        </div>
      ) : (
        <motion.div initial={{ opacity: 1, scale: 1 }} animate={{ opacity: 1, scale: 1 }} className="flex-1 w-full relative flex flex-col overflow-hidden min-h-0">
          {isAutoResolvingDirect ? (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black overflow-hidden">
              {(content?.backdrop || content?.poster) && (
                <img
                  src={content.backdrop || content.poster || ''}
                  alt=""
                  className="absolute inset-0 w-full h-full object-cover opacity-25 blur-xl scale-105"
                />
              )}
              <div className="absolute inset-0 bg-linear-to-t from-black via-black/60 to-black/70" />
              <div className="relative z-10 flex flex-col items-center text-center px-6 max-w-lg space-y-3">
                <span className="w-2.5 h-2.5 rounded-full bg-primary animate-pulse" />
                {content?.title && (
                  <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
                    {content.title}
                  </h2>
                )}
                {type !== 'movie' && (
                  <p className="text-xs font-medium text-zinc-300 uppercase tracking-widest">
                    S{season} · E{episode}
                  </p>
                )}
                <div className="w-48 h-1 rounded-full bg-white/15 overflow-hidden mt-2">
                  <div className="h-full w-1/2 rounded-full bg-primary animate-pulse" />
                </div>
                <p className="text-xs text-zinc-400">Finding best torrent swarm...</p>
              </div>
            </div>
          ) : (isNativeSource && !hasFailedNative && (activeSourceUrl || directResult?.sources?.[0]?.url)) ? (
            <div className={`w-full h-full relative z-10 flex items-center justify-center min-h-0 ${visualEnhancements}`}>
              <NativePlayer
                src={activeSourceUrl || directResult?.sources?.[0]?.url || ''}
                poster={content?.poster ?? undefined}
                title={content?.title || 'Unknown'}
                subTitle={type !== 'movie' ? `S${season} E${episode}` : undefined}
                type={type}
                season={String(season)}
                episode={String(episode)}
                key={`${tmdbId}-${season}-${episode}`}
                seasons={content?.seasonsList}
                initialTime={initialProgress}
                tmdbId={tmdbId}
                subtitles={memoizedSubtitles}
                cast={memoizedCast}
                genres={content?.genres || content?.genre_names}
                provider={directResult?.provider || (activeSourceUrl ? 'Direct Stream' : undefined)}
                onNext={onNext}
                onPrev={onPrev}
                onEnded={handleEnded}
                onSeasonChange={onSeasonChange}
                onEpisodeChange={onEpisodeChange}
                onFatalError={handleNativeError}
                onToggleSource={handleToggleSource}
                onProgress={handleProgress}
                visualBoost={playerPrefs.visualBoost}
                fastMagnetTimeout={isAutoWebRtcAttempt}
              />
            </div>
          ) : isYouTubeSource ? (
            <div className={`w-full h-full relative z-10 flex items-center justify-center min-h-0 ${visualEnhancements}`}>
              <YouTubePlayer
                src={src || ''}
                tmdbId={tmdbId}
                initialTime={dynamicResumeTime}
                title={content?.title || 'YouTube Content'}
                onEnded={handleEnded}
                onProgress={handleWebviewProgress}
                key={`${tmdbId}-${season}-${episode}-yt`}
              />
            </div>
          ) : torrentsOnlyActive ? (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black text-center px-6">
              <div className="max-w-lg space-y-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-primary">
                  Torrents-Only Mode
                </p>
                <h2 className="text-2xl font-bold tracking-tight text-white">
                  {content?.title || 'Torrent Unavailable'}
                </h2>
                <p className="text-sm text-zinc-400 leading-relaxed">
                  {lastNativeError ||
                    'No active WebRTC-seeded torrent was found for this title right now.'}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => retryTorrents()}
                    className="px-4 py-2 rounded-sm bg-primary text-white text-xs font-semibold hover:opacity-90 transition-opacity"
                  >
                    Retry Torrents
                  </button>
                  <button
                    type="button"
                    onClick={() => playViaStreamingServer()}
                    className="px-4 py-2 rounded-sm bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors"
                  >
                    Play via Streaming Server
                  </button>
                  <button
                    type="button"
                    onClick={() => window.dispatchEvent(new CustomEvent('AG_OPEN_TORRENTS'))}
                    className="px-4 py-2 rounded-sm border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-white transition-colors"
                  >
                    Choose Torrent (T)
                  </button>
                  <Link
                    href="/settings"
                    className="px-4 py-2 rounded-sm border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-semibold text-zinc-200 hover:text-white transition-colors"
                  >
                    Settings
                  </Link>
                </div>
              </div>
            </div>
          ) : (
            <div className={`w-full h-full relative z-10 ${!(typeof window !== 'undefined' && window.electron) ? visualEnhancements : ''}`}>
              {src ? (
                <WebViewBridge
                  key={`${tmdbId}-${season}-${episode}`}
                  src={src}
                  tmdbId={tmdbId}
                  season={season}
                  episode={episode}
                  initialProgress={dynamicResumeTime}
                  visualBoost={playerPrefs.visualBoost}
                  pipBoost={playerPrefs.pipVisualBoost}
                  title={content?.title}
                  subTitle={type !== 'movie' ? `S${season} · E${episode}` : undefined}
                  backdrop={content?.backdrop || content?.poster || undefined}
                  sourceId={effectiveSource.id}
                  sourceName={effectiveSource.codename}
                  theme={theme}
                  autoFailover={playerPrefs.autoFailover}
                  failoverAttempt={failoverAttempt}
                  onAutoFailover={triggerAutoFailover}
                  onEnded={handleEnded}
                  onProgress={handleWebviewProgress}
                  onSourceFound={handleSourceFound}
                />
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-black z-20">
                  <Loader2 className="w-10 h-10 text-primary animate-spin" />
                </div>
              )}
            </div>
          )}
        </motion.div>
      )}

      {isHydrated && (
        <>
          <OverlayContainer
            showSourceSwitcher={showSourceSwitcher}
            onCloseSourceSwitcher={() => setShowSourceSwitcher(false)}
            allSources={allSources}
            activeSourceUrl={activeSourceUrl}
            onSourceSelect={(s) => {
              handleSourceSelect(s);
              setShowSourceSwitcher(false);
            }}
            showStillWatching={showStillWatching}
            onContinueWatching={handleContinueWatching}
            onExitStillWatching={() => onBack?.()}
            showEndCredits={type !== 'movie' && (hasNext ?? false)}
            onNextEpisode={handleNextEpisode}
            onCancelTransition={() => {}}
            contentId={tmdbId}
            type={type === 'series' ? 'tv' : type}
            season={Number(season)}
            nextEpisode={nextEpisodeNumber}
            hasNext={hasNext || false}
            discoveredSource={null}
            onToggleSource={() => setShowSourceSwitcher(true)}
            isNative={isNativeSource}
          />

          {!isNativeSource && typeof window !== 'undefined' && Boolean(window.electron) && (
            <PlayerControls
              show={showControls}
              title={content?.title || 'Unknown Title'}
              subTitle={type !== 'movie' ? `S${season} E${episode}` : undefined}
              currentTime={playerState.currentTime}
              duration={playerState.duration}
              isPaused={!playerState.isPlaying}
              volume={playerState.volume}
              isMuted={playerState.muted}
              isSaved={isInLibrary(tmdbId)}
              downloadUrl={null}
              type={type}
              season={String(season)}
              episode={String(episode)}
              seasons={content?.seasonsList}
              onTogglePlay={() => {
                const newState = !playerState.isPlaying;
                playerActions.setPlaying(newState);
                dispatchCommand(newState ? 'play' : 'pause');
              }}
              onSeek={(time) => {
                playerActions.setCurrentTime(time);
                dispatchCommand('seek', time);
              }}
              onVolumeChange={(vol) => {
                playerActions.setVolume(vol);
                dispatchCommand('volume', vol);
              }}
              onToggleMute={() => {
                const newState = !playerState.muted;
                playerActions.setMuted(newState);
                dispatchCommand('mute', newState);
              }}
              onToggleLibrary={() =>
                isInLibrary(tmdbId)
                  ? removeFromLibrary(tmdbId)
                  : addToLibrary({
                      contentId: tmdbId,
                      type: type as any,
                      title: content?.title || 'Untitled',
                      poster: content?.poster || '',
                      backdrop: content?.backdrop || '',
                      favorite: false,
                      genres: content?.genres || content?.genre_names || [],
                      rating: content?.rating,
                    })
              }
              onDownload={() => {}}
              onToggleSettings={() => {}}
              onTogglePiP={() => {}}
              onToggleCast={() => {}}
              onNext={onNext}
              onPrev={onPrev}
              onSeasonChange={onSeasonChange}
              onEpisodeChange={onEpisodeChange}
              onToggleFullscreen={() => {
                if (document.fullscreenElement) document.exitFullscreen();
                else document.documentElement.requestFullscreen();
              }}
              onToggleLounge={() => {}}
              onToggleSource={handleToggleSource}
              onToggleDialogueSearch={() => {}}
            />
          )}
        </>
      )}
    </div>
  );
}
