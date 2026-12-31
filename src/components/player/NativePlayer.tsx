'use client';

import '@vidstack/react/player/styles/base.css';
import React, { useEffect, useRef, useState } from 'react';
import {
  MediaPlayer,
  MediaProvider,
  Track,
  useMediaRemote,
  useMediaState,
  MediaPlayerInstance,
  useMediaPlayer,
  Poster,
} from '@vidstack/react';
import PlayerControls from './overlay/PlayerControls';
import SettingsOverlay from './overlay/SettingsOverlay';
import CastModal, { CastDevice } from './overlay/CastModal';
import { Season, SeasonEpisode } from '@/lib/types/content';
import { useLibraryActions, useWatchHistoryActions, useLocalDataStore } from '@/lib/stores/localDataStore';
import { usePlayerActions, usePlayerStore } from '@/lib/stores/playerStore';
import { aegisShield, type ShieldStatus } from '@/services/AegisShield';
import { AnimatePresence } from 'framer-motion';
import { cn } from '@/lib/utils';
import { shallow } from 'zustand/shallow';
import { Play } from 'lucide-react';
import { useUserPreferencesStore } from '@/lib/stores/preferencesStore';
import { useTorrentEngine } from '@/hooks/useTorrentEngine';
import TorrentFileSelector from './overlay/TorrentFileSelector';
import { SkipOverlay } from './SkipOverlay';
import { DialogueSearch } from './DialogueSearch';
import { XRayOverlay } from './XRayOverlay';

interface NativePlayerProps {
  src: string;
  poster?: string;
  title: string;
  subTitle?: string;
  type: 'movie' | 'tv' | 'anime' | 'series';
  season?: string;
  episode?: string;
  seasons?: Season[];
  episodeDetails?: SeasonEpisode[];
  subtitles?: { url: string; label: string; language: string }[];
  onNext?: () => void;
  onPrev?: () => void;
  onEnded?: () => void;
  onFatalError?: (error: unknown) => void;
  onProgress?: (progress: { currentTime: number; duration: number }) => void;
  onToggleSource?: (recommendedSourceId?: string) => void;
  onSeasonChange?: (s: number) => void;
  onEpisodeChange?: (e: string) => void;
  onBack?: () => void;
  initialTime?: number;
  tmdbId?: string;
  cast?: { id: number; name: string; character: string; profile_path: string | null }[];
  genres?: string[];
  provider?: string;
  visualBoost?: boolean;
  fastMagnetTimeout?: boolean;
}

export default function NativePlayer({
  src,
  poster,
  title,
  subTitle,
  type,
  season = '1',
  episode = '1',
  seasons = [],
  episodeDetails = [],
  subtitles = [],
  onNext,
  onPrev,
  onEnded,
  onFatalError: _onFatalError,
  onProgress,
  onToggleSource,
  onSeasonChange,
  onEpisodeChange,
  onBack,
  initialTime = 0,
  tmdbId: _tmdbId,
  cast = [],
  genres = [],
  visualBoost = false,
  fastMagnetTimeout = false,
}: NativePlayerProps) {
  const playerRef = useRef<MediaPlayerInstance>(null);
  const torrentEngine = useTorrentEngine();
  const { status: torrentStatus, error: torrentError, startTorrent, stopTorrent, getMetadata } = torrentEngine;
  const [actualSrc, setActualSrc] = useState(src.startsWith('magnet:') ? '' : src);
  const [isTorrentStarting, setIsTorrentStarting] = useState(src.startsWith('magnet:'));
  const [hasCanPlay, setHasCanPlay] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [metadata, setMetadata] = useState<any>(null);
  const [bridgeSubtitles, setBridgeSubtitles] = useState<{ url: string; label: string; language: string }[]>([]);
  const [selectedFileIndex, setSelectedFileIndex] = useState<number | null>(null);
  const [selectedAudioTrackIndex, setSelectedAudioTrackIndex] = useState<number | null>(null);
  const [showFileSelector, setShowFileSelector] = useState(false);

  // --- Local UI State ---
  const [isLoungeOpen, setIsLoungeOpen] = useState(false);
  const [showDialogueSearch, setShowDialogueSearch] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showCast, setShowCast] = useState(false);
  const [showXRay, setShowXRay] = useState(false);
  const [shieldStatus, setShieldStatus] = useState<ShieldStatus | null>(null);
  const [castDevices] = useState<CastDevice[]>([]);
  const handshakeStartTime = useRef<number>(Date.now());
  const lastStartedKeyRef = useRef<string | null>(null);
  const canPlayRef = useRef<boolean>(false);
  const hasAppliedInitialSeekRef = useRef<boolean>(false);
  const failoverTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const fatalReportedForSrcRef = useRef<string | null>(null);
  const onFatalErrorRef = useRef(_onFatalError);
  const stopTorrentRef = useRef(stopTorrent);

  useEffect(() => {
    onFatalErrorRef.current = _onFatalError;
  }, [_onFatalError]);

  useEffect(() => {
    stopTorrentRef.current = stopTorrent;
  }, [stopTorrent]);

  const reportFatalOnce = React.useCallback(
    (err: unknown) => {
      if (fatalReportedForSrcRef.current === src) return;
      fatalReportedForSrcRef.current = src;
      if (failoverTimeoutRef.current) {
        clearTimeout(failoverTimeoutRef.current);
        failoverTimeoutRef.current = null;
      }
      if (src.startsWith('magnet:') && typeof stopTorrentRef.current === 'function') {
        void stopTorrentRef.current();
      }
      onFatalErrorRef.current?.(err);
    },
    [src]
  );

  const applyInitialSeek = React.useCallback(() => {
    if (initialTime <= 5 || hasAppliedInitialSeekRef.current || !playerRef.current) {
      return;
    }
    const duration = playerRef.current.duration || playerRef.current.state?.duration || 0;
    if (!Number.isFinite(duration) || duration <= 0) {
      return;
    }
    const target = Math.min(initialTime, Math.max(0, duration - 5));
    try {
      playerRef.current.currentTime = target;
      hasAppliedInitialSeekRef.current = true;
    } catch {
      // Retry on canPlay if element wasn't seekable yet
    }
  }, [initialTime]);

  useEffect(() => {
    hasAppliedInitialSeekRef.current = false;
  }, [_tmdbId, season, episode, src]);

  useEffect(() => {
    setHasCanPlay(false);
    setAutoplayBlocked(false);
    canPlayRef.current = false;
  }, [actualSrc]);

  const { addToLibrary, removeFromLibrary } = useLibraryActions();
  const { addToWatchHistory } = useWatchHistoryActions();
  const { loadMedia } = usePlayerActions();

  const contentId = _tmdbId || title;
  const isSaved = useLocalDataStore(
    (state) => state.library.some((item) => item.contentId === contentId),
    shallow
  );

  const bufferStrategy = useUserPreferencesStore((state) => state.bufferStrategy);
  const diagnosticsEnabled = useUserPreferencesStore((state) => state.diagnosticsEnabled);

  useEffect(() => {
    const { currentMedia, updateMediaSource } = usePlayerStore.getState();
    const isSameMedia =
      currentMedia &&
      currentMedia.id === (_tmdbId || '') &&
      currentMedia.season === Number(season) &&
      currentMedia.episode === Number(episode);

    if (!isSameMedia) {
      loadMedia(
        {
          id: _tmdbId || '',
          type,
          title,
          poster,
          season: Number(season),
          episode: Number(episode),
          source: src,
          fileIndex: selectedFileIndex ?? undefined,
        },
        initialTime
      );
    } else {
      if (currentMedia.fileIndex !== undefined && selectedFileIndex === null) {
        setSelectedFileIndex(currentMedia.fileIndex);
      }

      if (currentMedia.source !== src) {
        updateMediaSource(src, selectedFileIndex ?? undefined);
      }
    }
  }, [loadMedia, _tmdbId, type, title, poster, season, episode, src, selectedFileIndex, initialTime]);

  useEffect(() => {
    let isMounted = true;
    let handshakeTimer: NodeJS.Timeout | null = null;
    canPlayRef.current = false;
    fatalReportedForSrcRef.current = null;
    const isMagnet = src.startsWith('magnet:');
    const startKey = `${src}|${selectedFileIndex ?? 'auto'}|${selectedAudioTrackIndex ?? 'auto'}`;

    if (isMagnet) {
      if (lastStartedKeyRef.current === startKey && !torrentError) {
        return;
      }
      setIsTorrentStarting(true);
      setHasCanPlay(false);
      lastStartedKeyRef.current = startKey;
      aegisShield.setMonitoringEnabled(false);
      setActualSrc('');

      const fetchAndStart = async () => {
        handshakeStartTime.current = Date.now();
        try {
          const enginePromise = startTorrent(
            src,
            Number(season),
            Number(episode),
            bufferStrategy,
            selectedFileIndex,
            selectedAudioTrackIndex ?? undefined,
            fastMagnetTimeout
              ? { noPeerTimeoutMs: 7500, readyTimeoutMs: 14000 }
              : { noPeerTimeoutMs: 15000, readyTimeoutMs: 25000 }
          );

          const handshakeLimitMs = fastMagnetTimeout ? 16000 : 28000;
          const timeoutPromise = new Promise<never>((_, reject) => {
            handshakeTimer = setTimeout(() => {
              reject(new Error(`Torrent handshake timed out (${Math.round(handshakeLimitMs / 1000)}s)`));
            }, handshakeLimitMs);
          });

          const streamUrl = await Promise.race([enginePromise, timeoutPromise]);

          if (handshakeTimer) {
            clearTimeout(handshakeTimer);
            handshakeTimer = null;
          }

          if (isMounted && lastStartedKeyRef.current === startKey) {
            if (streamUrl) {
              if (window.electron?.ipcRenderer?.log) {
                const handshakeLatency = Date.now() - handshakeStartTime.current;
                window.electron.ipcRenderer.log(
                  `[NativePlayer] Torrent engine provided stream URL: ${streamUrl} in ${handshakeLatency}ms`
                );
              }
              setActualSrc(streamUrl);
              setIsTorrentStarting(false);

              getMetadata(src)
                .then((meta) => {
                  if (isMounted && lastStartedKeyRef.current === startKey && meta) {
                    setMetadata(meta);
                  }
                })
                .catch((err) => {
                  console.warn('[NativePlayer] Metadata fetch failed:', err);
                });
            } else {
              setIsTorrentStarting(false);
              aegisShield.setMonitoringEnabled(true);
              reportFatalOnce(new Error('Torrent stream failed to initialize'));
            }
          }
        } catch (err) {
          if (handshakeTimer) {
            clearTimeout(handshakeTimer);
            handshakeTimer = null;
          }
          if (isMounted) {
            setIsTorrentStarting(false);
            aegisShield.setMonitoringEnabled(true);
            reportFatalOnce(err);
          }
        }
      };

      fetchAndStart();
    } else {
      handshakeStartTime.current = Date.now();
      setIsTorrentStarting(false);
      let nextActualSrc = src;
      if (/\/stream\?.*magnet=/i.test(src) && selectedFileIndex !== null) {
        try {
          const u = new URL(src);
          u.searchParams.set('fileIdx', String(selectedFileIndex));
          nextActualSrc = u.toString();
        } catch {
          // Leave original URL intact if parsing fails
        }
      }
      setActualSrc(nextActualSrc);
      lastStartedKeyRef.current = null;
      aegisShield.setMonitoringEnabled(true);
    }

    return () => {
      isMounted = false;
      if (handshakeTimer) {
        clearTimeout(handshakeTimer);
      }
      lastStartedKeyRef.current = null;
      if (isMagnet && typeof stopTorrent === 'function') {
        void stopTorrent();
      }
    };
  }, [
    src,
    startTorrent,
    getMetadata,
    stopTorrent,
    selectedFileIndex,
    selectedAudioTrackIndex,
    _tmdbId,
    season,
    episode,
    bufferStrategy,
    reportFatalOnce,
    torrentError,
    fastMagnetTimeout,
  ]);

  const isWebTorrentSwStream = actualSrc.startsWith('/webtorrent/');
  const isBridgeStream = /\/stream\?.*magnet=/i.test(actualSrc);

  // Reset file selector state when switching to a different source URL
  useEffect(() => {
    setSelectedFileIndex(null);
    setSelectedAudioTrackIndex(null);
    setBridgeSubtitles([]);
  }, [src]);

  // Non-blocking fetch of Bridge /info (file list + SRT->VTT subtitle tracks)
  useEffect(() => {
    if (!isBridgeStream || !actualSrc) {
      setBridgeSubtitles([]);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);

    let infoUrl: string;
    let origin: string;
    let magnet: string;
    let token: string;
    try {
      const parsed = new URL(actualSrc);
      origin = parsed.origin;
      magnet = parsed.searchParams.get('magnet') || '';
      token = parsed.searchParams.get('token') || '';
      const infoObj = new URL(`${origin}/info`);
      for (const key of ['magnet', 'season', 'episode', 'fileIdx', 'token']) {
        const val = parsed.searchParams.get(key);
        if (val !== null && val !== '') {
          infoObj.searchParams.set(key, val);
        }
      }
      infoUrl = infoObj.toString();
    } catch {
      clearTimeout(timer);
      return;
    }

    if (!magnet) {
      clearTimeout(timer);
      return;
    }

    fetch(infoUrl, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        if (Array.isArray(data.files) && data.files.length > 0) {
          setMetadata({
            name: String(data.name || title),
            infoHash: String(data.infoHash || ''),
            files: data.files.map((f: any, idx: number) => ({
              index: typeof f?.index === 'number' ? f.index : idx,
              name: String(f?.name || `file-${idx}`),
              length: Number(f?.length) || 0,
            })),
          });
        }
        if (Array.isArray(data.subtitles) && data.subtitles.length > 0) {
          const mappedSubs = data.subtitles.map((sub: any) => {
            const subObj = new URL(`${origin}/subtitles`);
            subObj.searchParams.set('magnet', magnet);
            subObj.searchParams.set('fileIdx', String(sub.index));
            if (token) {
              subObj.searchParams.set('token', token);
            }
            const lang = String(sub.lang || 'und');
            const rawName = String(sub.name || '').split('/').pop() || lang.toUpperCase();
            return {
              url: subObj.toString(),
              label: rawName.replace(/\.(srt|vtt)$/i, ''),
              language: lang,
            };
          });
          setBridgeSubtitles(mappedSubs);
        } else {
          setBridgeSubtitles([]);
        }
      })
      .catch(() => {
        // Non-blocking: ignore metadata/subtitle fetch errors
      })
      .finally(() => {
        clearTimeout(timer);
      });

    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [isBridgeStream, actualSrc, title]);

  // Startup watchdog: 32s for cold TCP/UDP torrent bridge swarms, 16s for Debrid/direct streams
  useEffect(() => {
    if (failoverTimeoutRef.current) {
      clearTimeout(failoverTimeoutRef.current);
      failoverTimeoutRef.current = null;
    }

    if (!actualSrc || isTorrentStarting || canPlayRef.current) {
      return;
    }

    const timeoutMs = isBridgeStream ? 32000 : 16000;
    failoverTimeoutRef.current = setTimeout(() => {
      if (!canPlayRef.current) {
        console.warn(`[NovaStream] Native stream startup timeout (${timeoutMs}ms). Triggering failover...`);
        reportFatalOnce(
          new Error(
            isBridgeStream
              ? 'Torrent Bridge took too long to start streaming'
              : 'Native stream startup timeout'
          )
        );
      }
    }, timeoutMs);

    return () => {
      if (failoverTimeoutRef.current) {
        clearTimeout(failoverTimeoutRef.current);
        failoverTimeoutRef.current = null;
      }
    };
  }, [actualSrc, isTorrentStarting, isBridgeStream, reportFatalOnce]);

  useEffect(() => {
    const unsub = aegisShield.startMonitoring((status) => {
      setShieldStatus(status);
    });
    return unsub;
  }, [isTorrentStarting, actualSrc]);

  const handleAudioTrackChange = (index: number) => {
    setSelectedAudioTrackIndex(index);
  };

  const lastHistoryUpdateRef = useRef<number>(0);

  const updateHistory = React.useCallback(
    (currentTime: number, duration: number, completed = false) => {
      if (!contentId) return;

      // Throttle history updates to once every 10 seconds, unless completed
      const now = Date.now();
      if (!completed && now - lastHistoryUpdateRef.current < 10000) {
        return;
      }
      lastHistoryUpdateRef.current = now;

      addToWatchHistory({
        contentId,
        type: type as any,
        title,
        poster: poster || '',
        backdrop: '',
        currentTime: completed ? duration : currentTime,
        duration: duration || 100,
        season: type !== 'movie' ? Number(season) : undefined,
        episode: type !== 'movie' ? Number(episode) : undefined,
        genres,
      });
    },
    [contentId, type, title, poster, season, episode, genres, addToWatchHistory]
  );

  // Always pass an explicit MIME type object for HTTP/Debrid/Bridge/SW URLs so Vidstack
  // mounts the HTML5 <video> provider even for .mkv or extensionless CDN URLs.
  const resolvedMediaSrc = React.useMemo(() => {
    if (!actualSrc) return '';
    if (/\.m3u8(\?|$)/i.test(actualSrc)) {
      return { src: actualSrc, type: 'application/x-mpegurl' as const };
    }
    if (/\.mpd(\?|$)/i.test(actualSrc)) {
      return { src: actualSrc, type: 'application/dash+xml' as const };
    }
    return {
      src: actualSrc,
      type: (/\.webm(\?|$)/i.test(actualSrc) ? 'video/webm' : 'video/mp4') as
        | 'video/webm'
        | 'video/mp4',
    };
  }, [actualSrc]);

  return (
    <div
      className="w-full h-full bg-black relative overflow-hidden flex items-center justify-center group max-h-screen min-h-0"
      aria-label="Media player container"
      data-testid="video-player"
    >
      <MediaPlayer
        ref={playerRef}
        src={resolvedMediaSrc}
        className={cn(
          'w-full h-full bg-black overflow-hidden [&_video]:w-full [&_video]:h-full [&_video]:max-h-full [&_video]:max-w-full [&_video]:object-contain transition-all duration-700',
          visualBoost && 'brightness-110 contrast-110 saturate-[1.1]'
        )}
        // Only send crossOrigin='anonymous' for CORS-enabled torrent-bridge streams;
        // third-party Debrid CDNs and /webtorrent/ SW URLs may fail under forced CORS.
        crossOrigin={isBridgeStream ? 'anonymous' : undefined}
        autoPlay
        onLoadedMetadata={() => {
          applyInitialSeek();
        }}
        onCanPlay={() => {
          const latency = Date.now() - handshakeStartTime.current;
          aegisShield.setHandshakeLatency(latency);
          aegisShield.setMonitoringEnabled(true);
          canPlayRef.current = true;
          setHasCanPlay(true);
          if (failoverTimeoutRef.current) {
            clearTimeout(failoverTimeoutRef.current);
            failoverTimeoutRef.current = null;
          }
          applyInitialSeek();
          const playPromise = playerRef.current?.play();
          if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch((err: any) => {
              if (err?.name === 'NotAllowedError') {
                setAutoplayBlocked(true);
              }
            });
          }
        }}
        onPlaying={() => {
          canPlayRef.current = true;
          setHasCanPlay(true);
          setAutoplayBlocked(false);
          if (failoverTimeoutRef.current) {
            clearTimeout(failoverTimeoutRef.current);
            failoverTimeoutRef.current = null;
          }
        }}
        onLoadStart={() => {
          canPlayRef.current = false;
        }}
        onEnded={() => {
          const d = playerRef.current?.duration || playerRef.current?.state?.duration || 0;
          lastHistoryUpdateRef.current = 0;
          updateHistory(d, d, true);
          onEnded?.();
        }}
        onError={(event: any) => {
          if (isTorrentStarting) return;
          aegisShield.triggerCriticalFailover();
          reportFatalOnce(event);
        }}
      >
        <MediaProvider className="w-full h-full flex items-center justify-center">
          {poster && (
            <Poster
              src={poster}
              className="vds-poster absolute inset-0 w-full h-full object-contain bg-black opacity-0 data-[visible]:opacity-100 transition-opacity pointer-events-none"
            />
          )}
          {[...subtitles, ...bridgeSubtitles].map((sub) => (
            <Track
              key={sub.url}
              src={sub.url}
              label={sub.label}
              language={sub.language}
              kind="subtitles"
            />
          ))}
        </MediaProvider>

        <MediaUI
          title={title}
          subTitle={subTitle}
          type={type}
          isTorrent={src.startsWith('magnet:') || isWebTorrentSwStream || isBridgeStream}
          season={season}
          episode={episode}
          seasons={seasons}
          episodeDetails={episodeDetails}
          onBack={onBack}
          isSaved={isSaved}
          onToggleLibrary={() =>
            isSaved
              ? removeFromLibrary(contentId)
              : addToLibrary({
                  contentId,
                  title,
                  poster: poster || '',
                  backdrop: poster || '',
                  type: type as any,
                  favorite: false,
                  genres,
                })
          }
          onNext={onNext}
          onPrev={onPrev}
          onSeasonChange={onSeasonChange}
          onEpisodeChange={onEpisodeChange}
          shieldStatus={shieldStatus}
          diagnosticsEnabled={diagnosticsEnabled}
          torrentStatus={torrentStatus}
          isLoungeOpen={isLoungeOpen}
          setIsLoungeOpen={setIsLoungeOpen}
          showDialogueSearch={showDialogueSearch}
          setShowDialogueSearch={setShowDialogueSearch}
          showSettings={showSettings}
          setShowSettings={setShowSettings}
          showCast={showCast}
          setShowCast={setShowCast}
          showXRay={showXRay}
          setShowXRay={setShowXRay}
          cast={cast}
          castDevices={castDevices}
          metadata={metadata}
          selectedFileIndex={selectedFileIndex}
          setSelectedFileIndex={setSelectedFileIndex}
          showFileSelector={showFileSelector}
          setShowFileSelector={setShowFileSelector}
          handleAudioTrackChange={handleAudioTrackChange}
          selectedAudioTrackIndex={selectedAudioTrackIndex}
          src={src}
          downloadUrl={actualSrc.startsWith('http') ? actualSrc : null}
          onToggleSource={onToggleSource}
          onToggleTorrentFiles={() => setShowFileSelector(true)}
          updateHistory={updateHistory}
          onProgress={onProgress}
        />
      </MediaPlayer>

      {/* P2P Magnet Handshake Overlay */}
      {isTorrentStarting && (
        <div className="absolute inset-0 z-[150] bg-black/90 flex flex-col items-center justify-center p-6 text-center">
          <div className="w-8 h-8 border-2 border-primary/25 border-t-primary rounded-full animate-spin mb-5" />
          <h3 className="text-lg font-semibold tracking-tight text-white max-w-md truncate">
            {title}
          </h3>
          {subTitle && (
            <p className="text-xs font-medium text-zinc-400 uppercase tracking-widest mt-1">
              {subTitle}
            </p>
          )}
          <p className="text-sm text-zinc-300 mt-4 tabular-nums">
            {torrentStatus && torrentStatus.peers > 0
              ? `Connected to ${torrentStatus.peers} peer${torrentStatus.peers === 1 ? '' : 's'} · ${(torrentStatus.downloadSpeed / (1024 * 1024)).toFixed(2)} MB/s`
              : torrentStatus?.message || 'Connecting to P2P torrent swarm...'}
          </p>
          <button
            type="button"
            onClick={() => reportFatalOnce(new Error('User skipped to next torrent'))}
            className="mt-6 px-4 py-2 rounded-sm border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-300 hover:text-white transition-colors"
          >
            Try next torrent
          </button>
        </div>
      )}

      {/* Native HTTP / Bridge / SW Buffering Overlay */}
      {!isTorrentStarting && Boolean(actualSrc) && !hasCanPlay && (
        <div className="absolute inset-0 z-[140] bg-black/85 flex flex-col items-center justify-center p-6 text-center">
          <div className="w-8 h-8 border-2 border-primary/25 border-t-primary rounded-full animate-spin mb-5" />
          <h3 className="text-lg font-semibold tracking-tight text-white max-w-md truncate">
            {title}
          </h3>
          {subTitle && (
            <p className="text-xs font-medium text-zinc-400 uppercase tracking-widest mt-1">
              {subTitle}
            </p>
          )}
          <p className="text-sm text-zinc-300 mt-4">
            {isBridgeStream
              ? 'Connecting to BitTorrent swarm via Bridge...'
              : 'Starting native stream...'}
          </p>
          <button
            type="button"
            onClick={() => reportFatalOnce(new Error('User skipped stream'))}
            className="mt-6 px-4 py-2 rounded-sm border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-300 hover:text-white transition-colors"
          >
            Try next stream
          </button>
        </div>
      )}

      {/* Autoplay Blocked Click-to-Play Overlay */}
      {autoplayBlocked && hasCanPlay && (
        <div className="absolute inset-0 z-[145] bg-black/45 flex items-center justify-center">
          <button
            type="button"
            onClick={() => {
              setAutoplayBlocked(false);
              void playerRef.current?.play()?.catch(() => {});
            }}
            aria-label="Click to play video"
            className="flex items-center gap-3 px-7 py-4 rounded-full bg-white text-black font-bold text-sm shadow-2xl hover:scale-105 active:scale-95 transition-transform"
          >
            <Play size={20} className="fill-black" />
            <span>Play</span>
          </button>
        </div>
      )}
    </div>
  );
}

function MediaUI(props: any) {
  const player = useMediaPlayer();
  const [isProxyReady, setIsProxyReady] = React.useState(false);

  React.useEffect(() => {
    if (player) {
      const timer = setTimeout(() => {
        if (player && player.$state) {
          setIsProxyReady(true);
        }
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [player]);

  if (!player || !isProxyReady) return null;

  return <MediaUIInner {...props} />;
}

function MediaUIInner({
  title,
  subTitle,
  type,
  isTorrent,
  season,
  episode,
  seasons,
  episodeDetails,
  onNext,
  onPrev,
  onSeasonChange,
  onEpisodeChange,
  shieldStatus,
  diagnosticsEnabled,
  torrentStatus,
  isLoungeOpen,
  setIsLoungeOpen,
  showDialogueSearch,
  setShowDialogueSearch,
  showSettings,
  setShowSettings,
  showCast,
  setShowCast,
  showXRay,
  setShowXRay,
  cast,
  castDevices,
  metadata,
  selectedFileIndex,
  setSelectedFileIndex,
  showFileSelector,
  setShowFileSelector,
  handleAudioTrackChange,
  selectedAudioTrackIndex,
  onToggleSource,
  onToggleTorrentFiles,
  isSaved,
  onToggleLibrary,
  downloadUrl,
  updateHistory,
  onProgress,
}: any) {
  const player = useMediaPlayer();
  const remote = useMediaRemote();

  const currentTime = useMediaState('currentTime');
  const duration = useMediaState('duration');
  const bufferedEnd = useMediaState('bufferedEnd');
  const playing = useMediaState('playing');
  const qualities = useMediaState('qualities');
  const audioTracks = useMediaState('audioTracks');
  const textTracks = useMediaState('textTracks');
  const playbackRate = useMediaState('playbackRate');
  const volume = useMediaState('volume');
  const muted = useMediaState('muted');
  const canPlay = useMediaState('canPlay');

  const [showControls, setShowControls] = useState(true);
  const controlsTimeout = useRef<NodeJS.Timeout | null>(null);
  const lastStoreSyncRef = useRef<number>(0);

  const revealControls = React.useCallback(() => {
    setShowControls(true);
    if (controlsTimeout.current) clearTimeout(controlsTimeout.current);
    controlsTimeout.current = setTimeout(() => {
      if (playing && !showSettings && !isLoungeOpen && !showDialogueSearch && !showXRay && !showCast) {
        setShowControls(false);
      }
    }, 3000);
  }, [playing, showSettings, isLoungeOpen, showDialogueSearch, showXRay, showCast]);

  // Sync playback state into playerStore (throttled ~500ms) + AegisShield real metrics
  useEffect(() => {
    const state = usePlayerStore.getState();
    state.setPlaying(playing);
    if (duration > 0 && Math.abs(state.duration - duration) > 0.5) {
      state.setDuration(duration);
    }

    const now = Date.now();
    if (now - lastStoreSyncRef.current >= 500 || (!playing && currentTime > 0)) {
      lastStoreSyncRef.current = now;
      if (Number.isFinite(currentTime) && Math.abs(state.currentTime - currentTime) > 0.25) {
        state.setCurrentTime(currentTime);
      }
      if (duration > 0) {
        onProgress?.({ currentTime, duration });
      }
    }

    if (playing && duration > 0) {
      const bufferedAhead = Math.max(0, (Number.isFinite(bufferedEnd) ? bufferedEnd : 0) - currentTime);
      aegisShield.updateMetrics(bufferedAhead, 0);
      updateHistory(currentTime, duration);
    }
  }, [currentTime, duration, bufferedEnd, playing, updateHistory, onProgress]);

  // Native keyboard shortcuts (ignore inputs/textareas/contentEditable)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;
      if (isTyping || !player || e.metaKey || e.ctrlKey || e.altKey) return;

      const key = e.key.toLowerCase();
      if (e.key === ' ' || key === 'k') {
        e.preventDefault();
        if (playing) player.pause();
        else void player.play()?.catch(() => {});
        revealControls();
      } else if (e.key === 'ArrowLeft' || key === 'j') {
        e.preventDefault();
        player.currentTime = Math.max(0, (player.currentTime || 0) - 10);
        revealControls();
      } else if (e.key === 'ArrowRight' || key === 'l') {
        e.preventDefault();
        const maxDur = player.duration || duration || 0;
        const targetTime = (player.currentTime || 0) + 10;
        player.currentTime = maxDur > 0 ? Math.min(maxDur, targetTime) : targetTime;
        revealControls();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        player.volume = Math.min(1, Number(((player.volume ?? 1) + 0.1).toFixed(2)));
        player.muted = false;
        revealControls();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        player.volume = Math.max(0, Number(((player.volume ?? 1) - 0.1).toFixed(2)));
        revealControls();
      } else if (key === 'm') {
        e.preventDefault();
        player.muted = !muted;
        revealControls();
      } else if (key === 'f') {
        e.preventDefault();
        remote.toggleFullscreen();
        revealControls();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [player, remote, playing, muted, duration, revealControls]);

  useEffect(() => {
    return () => {
      if (controlsTimeout.current) clearTimeout(controlsTimeout.current);
    };
  }, []);

  const handleBackdropClick = () => {
    revealControls();
    if (!canPlay || !player) return;
    if (playing) player.pause();
    else void player.play()?.catch(() => {});
  };

  const handleBackdropDoubleClick = () => {
    if (!canPlay) return;
    remote.toggleFullscreen();
  };

  const bufferedFraction = duration > 0 && Number.isFinite(bufferedEnd) ? Math.min(1, Math.max(0, bufferedEnd / duration)) : 0;

  return (
    <div
      className="absolute inset-0 z-[100]"
      onMouseMove={revealControls}
      onClick={handleBackdropClick}
      onDoubleClick={handleBackdropDoubleClick}
    >
      <AegisShieldOverlay
        status={shieldStatus}
        diagnosticsEnabled={diagnosticsEnabled}
        isTorrent={isTorrent}
        torrentStatus={torrentStatus}
        show={showControls}
      />

      <PlayerControls
        show={showControls}
        title={title}
        subTitle={subTitle}
        currentTime={currentTime}
        duration={duration}
        buffered={bufferedFraction}
        isPaused={!playing}
        volume={volume}
        isMuted={muted}
        isSaved={isSaved}
        downloadUrl={downloadUrl}
        onToggleLibrary={onToggleLibrary}
        type={type}
        isTorrent={isTorrent}
        season={season}
        episode={episode}
        seasons={seasons}
        episodeDetails={episodeDetails}
        onNext={onNext}
        onPrev={onPrev}
        onTogglePlay={() => {
          if (!canPlay || !player) return;
          if (playing) player.pause();
          else void player.play()?.catch(() => {});
        }}
        onSeek={(time) => {
          if (!canPlay || !player) return;
          player.currentTime = time;
        }}
        onVolumeChange={(v) => {
          if (!canPlay || !player) return;
          player.volume = v;
        }}
        onToggleMute={() => {
          if (!canPlay || !player) return;
          player.muted = !muted;
        }}
        onDownload={() => downloadUrl && window.open(downloadUrl, '_blank')}
        onToggleSettings={() => {
          if (!canPlay) return;
          setShowSettings(!showSettings);
        }}
        onTogglePiP={() => {
          if (!canPlay || !player) return;
          player.enterPictureInPicture();
        }}
        onToggleCast={() => {
          if (!canPlay) return;
          setShowCast(true);
        }}
        onSeasonChange={onSeasonChange}
        onEpisodeChange={onEpisodeChange}
        onToggleFullscreen={() => {
          if (!canPlay) return;
          remote.toggleFullscreen();
        }}
        onToggleLounge={() => {
          if (!canPlay) return;
          setIsLoungeOpen(!isLoungeOpen);
        }}
        onToggleDialogueSearch={() => {
          if (!canPlay) return;
          setShowDialogueSearch(!showDialogueSearch);
        }}
        onToggleXRay={() => {
          if (!canPlay) return;
          setShowXRay(true);
        }}
        onToggleSource={onToggleSource}
        onToggleTorrentFiles={onToggleTorrentFiles}
      />

      <SkipOverlay
        currentTime={currentTime}
        duration={duration}
        onSkip={(seconds) => {
          if (!canPlay) return;
          remote.seek(currentTime + seconds);
        }}
      />

      <XRayOverlay
        show={showXRay}
        onClose={() => setShowXRay(false)}
        cast={cast}
        trivia={['Production was filmed in 4K high-fidelity.', 'Director requested a custom HSL color palette.']}
      />

      <DialogueSearch
        show={showDialogueSearch}
        onClose={() => setShowDialogueSearch(false)}
        onJump={(time) => {
          if (!canPlay) return;
          remote.seek(time);
          setShowDialogueSearch(false);
        }}
        subtitles={[]}
      />

      <SettingsOverlay
        show={showSettings}
        onClose={() => setShowSettings(false)}
        tracks={textTracks.map((t) => ({
          label: t.label,
          language: t.language ?? 'en',
          active: t.mode === 'showing',
        }))}
        audioTracks={
          isTorrent && metadata?.audioTracks?.length > 0
            ? metadata.audioTracks.map((t: any, idx: number) => ({
                label:
                  typeof t === 'string'
                    ? t
                    : `${t.language.toUpperCase()} (${t.codec}${t.channels ? ` ${t.channels}ch` : ''})`,
                language:
                  typeof t === 'string'
                    ? t.toLowerCase().includes('eng')
                      ? 'en'
                      : 'unknown'
                    : t.language,
                active:
                  selectedAudioTrackIndex === idx || (selectedAudioTrackIndex === null && idx === 0),
              }))
            : audioTracks.map((t) => ({
                label: t.label,
                language: t.language ?? 'en',
                active: t.selected,
              }))
        }
        qualities={qualities.map((q) => ({
          label: `${q.height}p`,
          height: q.height,
          active: q.selected,
        }))}
        playbackSpeed={playbackRate}
        onTrackChange={(idx) => {
          if (idx === -1) {
            remote.changeTextTrackMode(-1, 'disabled');
          } else {
            remote.changeTextTrackMode(idx, 'showing');
          }
        }}
        onAudioTrackChange={handleAudioTrackChange}
        onQualityChange={(idx) => remote.changeQuality(idx)}
        onSpeedChange={(v) => remote.changePlaybackRate(v)}
      />

      <AnimatePresence>
        {showFileSelector && metadata && (
          <TorrentFileSelector
            metadata={metadata}
            currentIndex={selectedFileIndex ?? undefined}
            onSelect={(index) => {
              setSelectedFileIndex(index);
              setShowFileSelector(false);
            }}
            onClose={() => setShowFileSelector(false)}
          />
        )}
      </AnimatePresence>

      <CastModal
        isOpen={showCast}
        onClose={() => setShowCast(false)}
        devices={castDevices}
        onSelect={(device) => console.log('Casting to:', device)}
        isScanning={false}
      />
    </div>
  );
}

function AegisShieldOverlay({
  status,
  diagnosticsEnabled,
  isTorrent,
  torrentStatus,
  show,
}: {
  status: ShieldStatus | null;
  diagnosticsEnabled: boolean;
  isTorrent: boolean;
  torrentStatus: any;
  show: boolean;
}) {
  const showFullDiagnostics = diagnosticsEnabled && status;
  const showP2PPill = isTorrent && torrentStatus && torrentStatus.peers > 0 && show;

  if (!showFullDiagnostics && !showP2PPill) return null;

  return (
    <div
      className={cn(
        'absolute top-20 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-2 transition-opacity duration-500 pointer-events-none',
        show ? 'opacity-100' : 'opacity-0'
      )}
    >
      {showFullDiagnostics && (
        <div
          className={cn(
            'flex items-center gap-3',
            status.health === 'optimal'
              ? 'text-emerald-400'
              : status.health === 'degraded'
                ? 'text-amber-400'
                : 'text-rose-400'
          )}
        >
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/60 border border-white/10 shadow-2xl">
            <div className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.6)]" />
            <span className="text-[11px] font-bold text-white/90 tracking-widest uppercase">Aegis Active</span>
          </div>
          <div className="px-3 py-1.5 rounded-full bg-black/60 border border-white/10 shadow-2xl">
            <span className="text-[11px] font-bold text-white/70 tracking-widest uppercase">
              {status.health} · {Math.round(status.bufferedDuration)}s buf
            </span>
          </div>
        </div>
      )}

      {showP2PPill && (
        <div className="px-3 py-1 bg-black/60 border border-white/10 rounded-full backdrop-blur-md text-[10px] text-zinc-200 font-mono uppercase tracking-wider tabular-nums">
          Peers: {torrentStatus.peers} · Down: {(torrentStatus.downloadSpeed / 1024 / 1024).toFixed(2)} MB/s
        </div>
      )}
    </div>
  );
}
