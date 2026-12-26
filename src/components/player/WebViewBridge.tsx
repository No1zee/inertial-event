import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Loader2 } from 'lucide-react';
import {
  KNOWN_EMBED_ORIGINS,
  getThemeAccentHex,
  getVidFastStyleConfig,
} from '@/lib/config/sources';
import { OptimizedImage } from '@/components/ui/OptimizedImage';
import { cn } from '@/lib/utils';

interface ElectronWebView extends HTMLWebViewElement {
  executeJavaScript(script: string): Promise<unknown>;
}

interface WebviewIpcEvent extends Event {
  channel: string;
  args: unknown[];
}

interface WebViewBridgeProps {
  src: string;
  tmdbId: string;
  season?: string | number;
  episode?: string | number;
  initialProgress: number;
  visualBoost: boolean;
  pipBoost: boolean;
  title?: string;
  subTitle?: string;
  backdrop?: string;
  sourceId?: string;
  sourceName?: string;
  theme?: string;
  autoFailover?: boolean;
  failoverAttempt?: number;
  onAutoFailover?: () => boolean | void;
  onEnded: () => void;
  onProgress: (currentTime: number, duration: number) => void;
  onSourceFound?: (source: { url: string; type: string }) => void;
}

export function WebViewBridge({
  src,
  tmdbId,
  season,
  episode,
  initialProgress,
  visualBoost,
  pipBoost,
  title,
  subTitle,
  backdrop,
  sourceName = 'Nova Prime',
  theme,
  autoFailover = true,
  failoverAttempt = 0,
  onAutoFailover,
  onEnded,
  onProgress,
  onSourceFound,
}: WebViewBridgeProps) {
  const [preloadPath, setPreloadPath] = useState<string | null>(null);
  const [isWebviewReady, setIsWebviewReady] = useState(false);
  const [isPlaybackActive, setIsPlaybackActive] = useState(false);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [showSlowHint, setShowSlowHint] = useState(false);
  const [initMessage, setInitMessage] = useState('Starting stream...');
  const [initFailed, setInitFailed] = useState(false);

  const webviewRef = useRef<ElectronWebView | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const isWebviewAttachedRef = useRef(false);
  const initialProgressRef = useRef(initialProgress);
  const pipBoostRef = useRef(pipBoost);
  const transitionTriggeredRef = useRef(false);
  const styleAppliedRef = useRef(false);
  const styleTimerRef = useRef<number | null>(null);
  const pollTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const initTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const autoFailoverRef = useRef(autoFailover);
  const failoverAttemptRef = useRef(failoverAttempt);
  const onAutoFailoverRef = useRef(onAutoFailover);

  useEffect(() => {
    autoFailoverRef.current = autoFailover;
    failoverAttemptRef.current = failoverAttempt;
    onAutoFailoverRef.current = onAutoFailover;
  }, [autoFailover, failoverAttempt, onAutoFailover]);

  const [isSourceReady, setIsSourceReady] = useState(!src.startsWith('http://127.0.0.1:'));
  const accentHex = getThemeAccentHex(theme);
  const isElectron = typeof window !== 'undefined' && Boolean(window.electron);

  useEffect(() => {
    initialProgressRef.current = initialProgress;
  }, [initialProgress]);

  const safeExecute = useCallback(
    (script: string) => {
      if (!webviewRef.current || !isWebviewReady || !isWebviewAttachedRef.current) {
        return;
      }
      try {
        const wv = webviewRef.current as any;
        if (typeof wv.executeJavaScript === 'function') {
          wv.executeJavaScript(script).catch((err: any) => {
            if (!String(err).includes('attached to the DOM')) {
              console.warn('[NovaStream] Script execution error:', err);
            }
          });
        }
      } catch {
        console.warn('[NovaStream] WebView execution blocked: Runtime exception.');
      }
    },
    [isWebviewReady]
  );

  useEffect(() => {
    pipBoostRef.current = pipBoost;
    if (isWebviewReady && webviewRef.current && isWebviewAttachedRef.current) {
      safeExecute('if (window.__applyPipBoost) window.__applyPipBoost();');
    }
  }, [pipBoost, isWebviewReady, safeExecute]);

  // Reset transition guard and curtain whenever media or server changes
  useEffect(() => {
    transitionTriggeredRef.current = false;
    styleAppliedRef.current = false;
    setIsPlaybackActive(false);
    setIframeLoaded(false);
    setShowSlowHint(false);
    setInitFailed(false);
    setInitMessage(failoverAttemptRef.current > 0 ? 'Trying backup stream...' : 'Starting stream...');
    setIsSourceReady(!src.startsWith('http://127.0.0.1:'));
    if (styleTimerRef.current) {
      window.clearTimeout(styleTimerRef.current);
      styleTimerRef.current = null;
    }
  }, [tmdbId, season, episode, src]);

  // Silently advance to a backup stream if a web iframe does not signal load within 7s.
  // Once iframeLoaded is true, never auto-failover (mirrors like vidsrc/smashystream don't emit PLAYER_EVENT).
  useEffect(() => {
    if (isElectron || iframeLoaded || isPlaybackActive) return;

    const timer = window.setTimeout(() => {
      if (autoFailoverRef.current && onAutoFailoverRef.current && failoverAttemptRef.current < 2) {
        const switched = onAutoFailoverRef.current();
        if (switched === false) {
          setShowSlowHint(true);
        }
      } else {
        setShowSlowHint(true);
      }
    }, 7000);

    return () => window.clearTimeout(timer);
  }, [isElectron, src, iframeLoaded, isPlaybackActive]);

  // Cross-origin postMessage bridge for web iframes (VidLink / VidFast PLAYER_EVENT & MEDIA_DATA)
  useEffect(() => {
    if (isElectron) return;

    const handleWindowMessage = (event: MessageEvent) => {
      if (!KNOWN_EMBED_ORIGINS.has(event.origin)) return;

      let payload: any = event.data;
      if (typeof payload === 'string') {
        try {
          payload = JSON.parse(payload);
        } catch {
          return;
        }
      }
      if (!payload || typeof payload !== 'object') return;

      if (payload.type === 'PLAYER_EVENT' && payload.data) {
        const evtName = String(payload.data.event || '').toLowerCase();
        if (evtName === 'styleapplied') {
          styleAppliedRef.current = true;
          if (styleTimerRef.current) {
            window.clearTimeout(styleTimerRef.current);
            styleTimerRef.current = null;
          }
          return;
        }

        if (evtName === 'play' || evtName === 'playing') {
          setIsPlaybackActive(true);
          setIframeLoaded(true);
          setShowSlowHint(false);
        }

        const currentTime = Number(payload.data.currentTime);
        const duration = Number(payload.data.duration);
        if (
          (evtName === 'timeupdate' || evtName === 'pause' || evtName === 'seeked') &&
          Number.isFinite(currentTime) &&
          Number.isFinite(duration) &&
          duration > 0
        ) {
          onProgress(currentTime, duration);
        }

        if (evtName === 'ended' && !transitionTriggeredRef.current) {
          transitionTriggeredRef.current = true;
          onEnded();
        }
      } else if (payload.type === 'MEDIA_DATA' && payload.data) {
        const watched = Number(payload.data?.progress?.watched ?? payload.data?.watched);
        const duration = Number(payload.data?.progress?.duration ?? payload.data?.duration);
        if (Number.isFinite(watched) && Number.isFinite(duration) && duration > 0) {
          onProgress(watched, duration);
        }
      }
    };

    window.addEventListener('message', handleWindowMessage);
    return () => window.removeEventListener('message', handleWindowMessage);
  }, [isElectron, onProgress, onEnded]);

  // Inject NovaStream theme variables/CSS into VidFast iframe via postMessage
  const injectVidFastStyle = useCallback(() => {
    if (isElectron || !src.includes('vidfast.')) return;

    if (styleTimerRef.current) {
      window.clearTimeout(styleTimerRef.current);
      styleTimerRef.current = null;
    }

    const stylePayload = getVidFastStyleConfig(accentHex);
    let targetOrigin = 'https://vidfast.pro';
    try {
      targetOrigin = new URL(src).origin;
    } catch {
      // Keep default
    }

    let attempts = 0;
    const maxAttempts = 10;

    const sendStyle = () => {
      if (styleAppliedRef.current || attempts >= maxAttempts) return;
      attempts += 1;
      const win = iframeRef.current?.contentWindow;
      if (win) {
        try {
          win.postMessage({ command: 'setStyle', ...stylePayload }, targetOrigin);
          // VidFast redirects .pro -> .vc, so also target vidfast.vc if needed
          if (targetOrigin === 'https://vidfast.pro') {
            win.postMessage({ command: 'setStyle', ...stylePayload }, 'https://vidfast.vc');
          }
        } catch {
          // Cross-origin frame may still be navigating
        }
      }
      styleTimerRef.current = window.setTimeout(sendStyle, 400);
    };

    sendStyle();
  }, [isElectron, src, accentHex]);

  useEffect(() => {
    if (!isElectron && iframeLoaded && src.includes('vidfast.')) {
      injectVidFastStyle();
    }
    return () => {
      if (styleTimerRef.current) {
        window.clearTimeout(styleTimerRef.current);
        styleTimerRef.current = null;
      }
    };
  }, [isElectron, iframeLoaded, src, injectVidFastStyle]);

  // Local stream health verification (Electron torrent bridge)
  useEffect(() => {
    if (src.startsWith('http://127.0.0.1:')) {
      setIsSourceReady(false);
      let attempts = 0;
      const maxAttempts = 40;

      const poll = async () => {
        try {
          await fetch(src, { method: 'HEAD', mode: 'no-cors' });
          setIsSourceReady(true);
        } catch {
          attempts++;
          if (attempts < maxAttempts) {
            pollTimeoutRef.current = setTimeout(poll, 500);
          } else {
            if (autoFailoverRef.current && onAutoFailoverRef.current && failoverAttemptRef.current < 3) {
              const switched = onAutoFailoverRef.current();
              if (switched !== false) return;
            }
            setInitFailed(true);
            setInitMessage('Stream unavailable');
          }
        }
      };

      poll();
    } else {
      setIsSourceReady(true);
    }

    return () => {
      if (pollTimeoutRef.current) clearTimeout(pollTimeoutRef.current);
    };
  }, [src]);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.electron?.ipcRenderer) {
      window.electron.ipcRenderer.invoke('get-player-preload-path').then((path: unknown) => {
        if (typeof path === 'string') setPreloadPath(path);
      });
    }
  }, []);

  useEffect(() => {
    if (isWebviewReady && !isPlaybackActive) {
      setInitFailed(false);
      setInitMessage(failoverAttemptRef.current > 0 ? 'Trying backup stream...' : 'Starting stream...');

      if (initTimeoutRef.current) clearTimeout(initTimeoutRef.current);

      const autoDismissTimeout = setTimeout(() => {
        setIsPlaybackActive(true);
      }, 12000);

      initTimeoutRef.current = setTimeout(() => {
        if (autoFailoverRef.current && onAutoFailoverRef.current && failoverAttemptRef.current < 3) {
          const switched = onAutoFailoverRef.current();
          if (switched !== false) return;
        }
        setInitFailed(true);
        setInitMessage('Connection is slow');
      }, 15000);

      return () => {
        clearTimeout(autoDismissTimeout);
        if (initTimeoutRef.current) clearTimeout(initTimeoutRef.current);
      };
    } else if (isPlaybackActive) {
      if (initTimeoutRef.current) {
        clearTimeout(initTimeoutRef.current);
        initTimeoutRef.current = null;
      }
      setInitFailed(false);
    }

    return () => {
      if (initTimeoutRef.current) clearTimeout(initTimeoutRef.current);
    };
  }, [isWebviewReady, isPlaybackActive]);

  const handleIpcMessage = useCallback(
    (event: Event) => {
      const electronEvent = event as WebviewIpcEvent;
      const channel = electronEvent.channel;
      const data = electronEvent.args?.[0] as Record<string, unknown> | undefined;

      if (channel === 'video-ended' || channel === 'AG_ENDED') {
        if (!transitionTriggeredRef.current) {
          transitionTriggeredRef.current = true;
          onEnded();
        }
      } else if (channel === 'AG_UPDATE' && data) {
        const { currentTime, duration } = data as { currentTime: number; duration: number };
        onProgress(currentTime, duration);
      } else if (channel === 'AG_PLAYBACK_STARTED' || channel === 'AG_CANPLAY') {
        setIsPlaybackActive(true);
      } else if (channel === 'AG_SOURCE_FOUND' && data && onSourceFound) {
        const { url, type } = data as { url: string; type: string };
        onSourceFound({ url, type });
      } else if (channel === 'AG_DIAGNOSTIC' && data) {
        setInitMessage(failoverAttemptRef.current > 0 ? 'Trying backup stream...' : 'Starting stream...');
      } else if (channel === 'AG_ERROR' && data) {
        console.warn('[VidlinkPlayer] Stream error:', data.error);
        if (autoFailoverRef.current && onAutoFailoverRef.current && failoverAttemptRef.current < 3) {
          const switched = onAutoFailoverRef.current();
          if (switched !== false) return;
        }
        setInitFailed(true);
        setInitMessage('Stream unavailable');
      }
    },
    [onEnded, onProgress, onSourceFound]
  );

  const syncPlaybackState = useCallback(() => {
    if (!webviewRef.current || !isWebviewAttachedRef.current) return;
    const wv = webviewRef.current as any;
    if (typeof wv.send === 'function') {
      wv.send('AG_SET_VISUAL_BOOST', visualBoost);
    }
  }, [visualBoost]);

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv) return;

    const handleReady = () => {
      if (isWebviewAttachedRef.current) {
        setIsWebviewReady(true);
        setInitMessage(failoverAttemptRef.current > 0 ? 'Trying backup stream...' : 'Starting stream...');
        syncPlaybackState();
      }
    };
    const handleStartLoading = () => {
      setIsWebviewReady(false);
      setIsPlaybackActive(false);
      setInitFailed(false);
      setInitMessage(failoverAttemptRef.current > 0 ? 'Trying backup stream...' : 'Starting stream...');
    };
    const handleFailLoad = (e: any) => {
      if (e.errorCode === -3) return;
      console.warn('[VidlinkPlayer] Webview Load Failed:', e);
      if (autoFailoverRef.current && onAutoFailoverRef.current && failoverAttemptRef.current < 3) {
        const switched = onAutoFailoverRef.current();
        if (switched !== false) return;
      }
      setInitFailed(true);
      setInitMessage('Stream unavailable');
    };
    const ipcHandler = handleIpcMessage as unknown as EventListener;

    wv.addEventListener('dom-ready', handleReady);
    wv.addEventListener('did-start-loading', handleStartLoading);
    wv.addEventListener('did-fail-load', handleFailLoad);
    wv.addEventListener('ipc-message', ipcHandler);

    return () => {
      wv.removeEventListener('dom-ready', handleReady);
      wv.removeEventListener('did-start-loading', handleStartLoading);
      wv.removeEventListener('did-fail-load', handleFailLoad);
      wv.removeEventListener('ipc-message', ipcHandler);
    };
  }, [handleIpcMessage, syncPlaybackState]);

  const onWebviewRef = useCallback((wv: HTMLWebViewElement | null) => {
    if (!wv) {
      setIsWebviewReady(false);
      isWebviewAttachedRef.current = false;
      webviewRef.current = null;
      return;
    }
    if (webviewRef.current === wv) return;
    webviewRef.current = wv as unknown as ElectronWebView;
    isWebviewAttachedRef.current = true;
  }, []);

  useEffect(() => {
    if (isWebviewReady) syncPlaybackState();
  }, [visualBoost, isWebviewReady, syncPlaybackState]);

  useEffect(() => {
    const handleGlobalCommand = (e: CustomEvent) => {
      const { action } = e.detail;
      const wv = webviewRef.current as any;
      if (!wv || typeof wv.send !== 'function') return;
      if (action === 'pause') wv.send('AG_PAUSE');
      else if (action === 'play') wv.send('AG_PLAY');
    };
    window.addEventListener('AG_PLAYER_COMMAND' as any, handleGlobalCommand);
    return () => window.removeEventListener('AG_PLAYER_COMMAND' as any, handleGlobalCommand);
  }, []);

  const curtainVisible = !iframeLoaded && !isPlaybackActive;

  return (
    <div className="relative flex-1 w-full h-full bg-black overflow-hidden">
      {isElectron ? (
        <>
          {!isPlaybackActive && isWebviewReady && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black z-20 transition-opacity duration-300">
              <Loader2 className={cn('w-10 h-10 animate-spin mb-4', initFailed ? 'text-red-500' : 'text-primary')} />
              <p className={cn('text-xs font-semibold uppercase tracking-[0.25em]', initFailed ? 'text-red-400' : 'text-zinc-400')}>
                {initMessage}
              </p>
              {initFailed && (
                <div className="flex gap-3 mt-6 pointer-events-auto">
                  <button
                    type="button"
                    onClick={() => {
                      const wv = webviewRef.current as any;
                      if (wv && typeof wv.reload === 'function') {
                        setIsPlaybackActive(false);
                        setIsWebviewReady(false);
                        setInitFailed(false);
                        setInitMessage('Retrying stream...');
                        wv.reload();
                      }
                    }}
                    className="px-5 py-2 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white transition-colors"
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={() => window.dispatchEvent(new CustomEvent('AG_NEXT_SOURCE'))}
                    className="px-5 py-2 rounded-full bg-primary text-black text-xs font-bold transition-opacity hover:opacity-90"
                  >
                    Try another stream
                  </button>
                </div>
              )}
            </div>
          )}

          {!preloadPath || !isSourceReady ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black z-20">
              <Loader2 className={cn('w-10 h-10 animate-spin mb-4', initFailed ? 'text-red-500' : 'text-primary')} />
              <p className="text-xs font-medium text-zinc-400">
                {initFailed ? initMessage : 'Starting stream...'}
              </p>
            </div>
          ) : (
            <webview
              key={`${tmdbId}-${season}-${episode}-${src}`}
              ref={onWebviewRef}
              src={src}
              preload={preloadPath || undefined}
              className="flex-1 w-full h-full"
              allowFullScreen
              {...({
                allowpopups: 'true',
                allowrunninginsecurecontent: 'true',
                webpreferences:
                  'contextIsolation=no, nodeIntegration=no, webSecurity=no, nodeIntegrationInSubFrames=true, autoplayPolicy=no-user-gesture-required',
                partition: 'persist:novastream',
                useragent:
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
              } as any)}
              data-testid="video-player"
            />
          )}
        </>
      ) : (
        <div className="relative w-full h-full bg-black">
          <iframe
            key={src}
            ref={iframeRef}
            src={src}
            title={title ? `${title} — ${sourceName}` : 'Video Player'}
            className="w-full h-full border-none bg-black"
            allowFullScreen
            referrerPolicy="origin"
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            onLoad={() => {
              setIframeLoaded(true);
              if (src.includes('vidfast.')) {
                injectVidFastStyle();
              }
            }}
            onError={() => {
              if (autoFailoverRef.current && onAutoFailoverRef.current && failoverAttemptRef.current < 2) {
                const switched = onAutoFailoverRef.current();
                if (switched === false) {
                  setShowSlowHint(true);
                }
              } else {
                setShowSlowHint(true);
              }
            }}
            data-testid="video-player"
          />

          {/* Unified NovaStream Cinema Loading Curtain */}
          <div
            className={cn(
              'absolute inset-0 z-10 flex flex-col items-center justify-center bg-black transition-opacity duration-300 pointer-events-none overflow-hidden',
              curtainVisible ? 'opacity-100' : 'opacity-0'
            )}
          >
            {backdrop && (
              <OptimizedImage
                src={backdrop}
                alt=""
                fill
                className="object-cover opacity-25 blur-xl scale-105"
                sizes="100vw"
              />
            )}
            <div className="absolute inset-0 bg-linear-to-t from-black via-black/60 to-black/70" />

            <div className="relative z-10 flex flex-col items-center text-center px-6 max-w-lg space-y-3">
              <span
                className="w-2.5 h-2.5 rounded-full animate-pulse"
                style={{ backgroundColor: accentHex }}
              />

              {title && (
                <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
                  {title}
                </h2>
              )}

              {subTitle && (
                <p className="text-xs font-medium text-zinc-300 uppercase tracking-widest">
                  {subTitle}
                </p>
              )}

              <div className="w-48 h-1 rounded-full bg-white/15 overflow-hidden mt-2">
                <div
                  className="h-full w-1/2 rounded-full animate-pulse"
                  style={{ backgroundColor: accentHex }}
                />
              </div>

              <p className="text-xs text-zinc-400">
                {failoverAttempt > 0 ? 'Trying backup stream...' : 'Starting stream...'}
              </p>
            </div>
          </div>

          {showSlowHint && curtainVisible && (
            <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-50">
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('AG_NEXT_SOURCE'))}
                className="px-5 py-2.5 rounded-full bg-zinc-900/95 hover:bg-primary hover:text-black border border-white/20 text-xs font-semibold text-white shadow-2xl transition-colors"
              >
                Try another stream
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
