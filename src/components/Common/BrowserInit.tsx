'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { initializeTheme, usePreferencesStore, useUIStore } from '@/lib/stores';
import { useLocalDataStore } from '@/lib/stores/localDataStore';
import { getOptimizedImageUrl } from '@/lib/utils/image';

type DebugLogKind = 'meta' | 'ok' | 'err' | 'rej';

interface DebugLogEntry {
  id: number;
  kind: DebugLogKind;
  text: string;
}

const MAX_DEBUG_LOGS = 50;

const DEBUG_LOG_CLASS: Record<DebugLogKind, string> = {
  meta: 'debug-meta',
  ok: 'debug-ok',
  err: 'debug-err',
  rej: 'debug-rej',
};

export default function BrowserInit() {
  const [showDebug, setShowDebug] = useState(false);
  const [debugLogs, setDebugLogs] = useState<DebugLogEntry[]>([]);
  const nextLogIdRef = useRef(1);

  const appendDebugLog = useCallback((kind: DebugLogKind, text: string) => {
    const id = nextLogIdRef.current++;
    setDebugLogs((prev) => {
      const next = [...prev, { id, kind, text }];
      return next.length > MAX_DEBUG_LOGS ? next.slice(next.length - MAX_DEBUG_LOGS) : next;
    });
  }, []);

  const { activeProfileId, profiles, deleteProfile } = useLocalDataStore();
  const { setHasCompletedOnboarding } = usePreferencesStore();

  useEffect(() => {
    initializeTheme();

    // Guest Mode Reset Logic (Resets after every visit)
    const activeProfile = profiles.find((p) => p.id === activeProfileId);

    if (activeProfile?.isGuest) {
      console.log('🧹 [AG] Guest Session detected in BrowserInit. checking route...');
      // Only reset if we are NOT on the onboarding page (prevents loop during onboarding)
      if (window.location.pathname !== '/onboarding') {
        console.log('🧹 [AG] Resetting guest session for new visit...');
        deleteProfile(activeProfileId!);
        setHasCompletedOnboarding(false);
      }
    }

    const handleServiceWorkerLoad = () => {
      navigator.serviceWorker
        .register('/sw.js')
        .then((registration) => {
          console.log('SW registered: ', registration);
        })
        .catch((registrationError) => {
          console.log('SW registration failed: ', registrationError);
        });
    };

    const shouldRegisterSw =
      'serviceWorker' in navigator && process.env.NODE_ENV === 'production';
    if (shouldRegisterSw) {
      window.addEventListener('load', handleServiceWorkerLoad);
    }

    // Global uncaught error logging
    const handleWindowError = (event: ErrorEvent) => {
      const { message, filename: source, lineno, colno, error } = event;
      // Filter out known player/image noise to prevent excessive console clutter
      const messageStr = message?.toString() || '';
      const errorStr = error?.toString() || '';
      if (
        messageStr.includes('media is not ready') ||
        messageStr.includes('OptimizedImage') ||
        errorStr.includes('media is not ready') ||
        errorStr.includes('OptimizedImage')
      ) {
        event.preventDefault();
        return;
      }

      const errorDetails =
        error instanceof Error
          ? {
              name: error.name,
              message: error.message,
              stack: error.stack,
            }
          : error;

      console.error('[AG] Global Uncaught Error:', messageStr || 'No message', {
        source,
        lineno,
        colno,
        error: errorDetails,
      });

      // NovaStream Stability: Prevent "Empty Object" logging by ensuring we capture the message
      if (!error && message === 'Script error.') {
        console.warn('[AG] External Script Error detected. This is usually cross-origin noise.');
      }

      // NovaStream Recovery Logic: Handle ChunkLoadError
      const isChunkError =
        messageStr.includes('ChunkLoadError') || (error && error.name === 'ChunkLoadError');

      if (isChunkError) {
        try {
          const hasReloaded = sessionStorage.getItem('ag_chunk_reload');
          if (!hasReloaded) {
            sessionStorage.setItem('ag_chunk_reload', 'true');
            console.log('[AG] ChunkLoadError detected. Attempting automatic recovery reload...');
            window.location.reload();
            return;
          }
        } catch {
          // Ignore sessionStorage errors
        }
      }

      appendDebugLog('err', `ERR: ${messageStr || 'Unknown error'}`);
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      // Filter out known player/image noise in promises
      const reasonStr = event.reason?.toString() || '';
      if (
        reasonStr.includes('media is not ready') ||
        reasonStr.includes('OptimizedImage')
      ) {
        event.preventDefault();
        return;
      }

      console.error('[AG] Global Unhandled Rejection:', event.reason);

      // NovaStream Recovery Logic: Handle ChunkLoadError in promises
      if (reasonStr.includes('ChunkLoadError')) {
        try {
          const hasReloaded = sessionStorage.getItem('ag_chunk_reload');
          if (!hasReloaded) {
            sessionStorage.setItem('ag_chunk_reload', 'true');
            console.log('[AG] Promise ChunkLoadError detected. Attempting recovery reload...');
            window.location.reload();
            return;
          }
        } catch {
          // Ignore sessionStorage errors
        }
      }

      appendDebugLog('rej', `REJ: ${reasonStr || 'Unknown rejection'}`);
    };

    // Keyboard listener for Ctrl/Cmd+Shift+D to toggle debug overlay
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if typing in an input
      const activeElement = document.activeElement;
      const isTyping =
        activeElement?.tagName === 'INPUT' ||
        activeElement?.tagName === 'TEXTAREA' ||
        (activeElement as HTMLElement)?.isContentEditable;
      if (isTyping) return;

      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        setShowDebug((prev) => !prev);
      }
    };

    window.addEventListener('error', handleWindowError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);
    window.addEventListener('keydown', handleKeyDown);

    // NovaStream In-App Browser Listener
    const handleOpenExternal = (_event: any, data: { url: string; title?: string }) => {
      console.log('🌐 [AG] Opening In-App Browser:', data.url);
      useUIStore.getState().openBrowserModal(data.url, data.title);
    };

    const hasElectronIpc = Boolean(window.electron?.ipcRenderer);
    if (hasElectronIpc) {
      window.electron?.ipcRenderer?.on?.('OPEN_EXTERNAL_LINK', handleOpenExternal);
    }

    return () => {
      if (shouldRegisterSw) {
        window.removeEventListener('load', handleServiceWorkerLoad);
      }
      window.removeEventListener('error', handleWindowError);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
      window.removeEventListener('keydown', handleKeyDown);
      if (hasElectronIpc) {
        window.electron?.ipcRenderer?.off?.('OPEN_EXTERNAL_LINK', handleOpenExternal);
      }
    };
  }, [activeProfileId, appendDebugLog, deleteProfile, profiles, setHasCompletedOnboarding]);

  // Safe "process" check
  const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';

  // Active TMDB & Google Ping
  useEffect(() => {
    if (!showDebug) return;

    let cancelled = false;

    const ping = async () => {
      if (cancelled) return;

      appendDebugLog('meta', '--- DIAGNOSTIC ---');
      appendDebugLog('meta', `Date: ${new Date().toLocaleTimeString()}`);

      // 1. Google Ping (Internet Check)
      try {
        const start = Date.now();
        await fetch('https://www.google.com/favicon.ico', { mode: 'no-cors' });
        if (!cancelled) {
          appendDebugLog('ok', `NET: INTERNET OK (${Date.now() - start}ms)`);
        }
      } catch {
        if (!cancelled) {
          appendDebugLog('err', 'NET: NO INTERNET');
        }
      }

      // 2. TMDB Ping (Image Check)
      try {
        const start = Date.now();
        // Fetch a small known image via proxy
        const testUrl = getOptimizedImageUrl('qJ2tW6WMUDux911r6m7haRef0WH.jpg', 'ambiance');
        await fetch(testUrl, { mode: 'no-cors' });
        if (!cancelled) {
          appendDebugLog('ok', `TMDB PROXY: REACHABLE (${Date.now() - start}ms)`);
        }
      } catch {
        if (!cancelled) {
          appendDebugLog('err', 'TMDB PROXY: BLOCKED/UNREACHABLE');
        }
      }
    };

    const timer = window.setTimeout(ping, 500);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [appendDebugLog, showDebug]);

  if (!showDebug) return null;

  return (
    <div id="ag-debug-log" className="debug-overlay">
      <div className="debug-header">
        DEBUG OVERLAY v3 <span className="text-[10px] opacity-60">(Ctrl+Shift+D to hide)</span>
      </div>
      <div>API: {apiUrl}</div>
      <div id="log-container">
        {debugLogs.map((entry) => (
          <div key={entry.id} className={DEBUG_LOG_CLASS[entry.kind]}>
            {entry.text}
          </div>
        ))}
      </div>
    </div>
  );
}
