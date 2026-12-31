export interface BrowserTorrentStatus {
  progress: number;
  downloadSpeed: number;
  uploadSpeed: number;
  peers: number;
  timeRemaining: number;
  message?: string;
}

export interface BrowserTorrentFileMeta {
  index: number;
  name: string;
  length: number;
}

export interface StartBrowserTorrentOptions {
  magnetUri: string;
  season?: number;
  episode?: number;
  fileIndex?: number | null;
  onStatus?: (status: BrowserTorrentStatus) => void;
  noPeerTimeoutMs?: number;
  readyTimeoutMs?: number;
}

export interface StartBrowserTorrentResult {
  streamUrl: string;
  files: BrowserTorrentFileMeta[];
}

export const WEBRTC_TRACKERS: string[] = [
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.webtorrent.dev',
  'wss://tracker.novage.com.ua:443/announce',
  'wss://open.ftorrent.com:443',
];

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:global.stun.twilio.com:3478' },
];

const VIDEO_EXT_RE = /\.(mp4|m4v|webm|mkv|avi|mov)$/i;
const BROWSER_NATIVE_EXT_RE = /\.(mp4|m4v|webm)$/i;

declare global {
  interface Window {
    __NOVASTREAM_WEBTORRENT__?: any;
  }
}

let clientInstance: any = null;
let clientInitPromise: Promise<any> | null = null;
let loaderPromise: Promise<any> | null = null;
let activeTorrent: any = null;
let activeStatusTimer: ReturnType<typeof setInterval> | null = null;
let activeRunId = 0;
let unloadBound = false;

export function isBrowserWebTorrentSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    !window.electron &&
    typeof RTCPeerConnection !== 'undefined' &&
    'serviceWorker' in navigator
  );
}

function loadWebTorrentClass(): Promise<any> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('WebTorrent is only available in the browser'));
  }
  if (window.__NOVASTREAM_WEBTORRENT__) {
    return Promise.resolve(window.__NOVASTREAM_WEBTORRENT__);
  }
  if (loaderPromise) return loaderPromise;

  loaderPromise = new Promise((resolve, reject) => {
    let settled = false;
    const timeout = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('novastream:webtorrent-ready', handleReady);
      loaderPromise = null;
      reject(new Error('Timed out loading WebTorrent browser engine'));
    }, 8000);

    const handleReady = () => {
      if (settled) return;
      if (window.__NOVASTREAM_WEBTORRENT__) {
        settled = true;
        window.clearTimeout(timeout);
        window.removeEventListener('novastream:webtorrent-ready', handleReady);
        resolve(window.__NOVASTREAM_WEBTORRENT__);
      }
    };

    window.addEventListener('novastream:webtorrent-ready', handleReady);

    const existing = document.querySelector('script[data-novastream-webtorrent="true"]');
    if (!existing) {
      const script = document.createElement('script');
      script.type = 'module';
      script.src = '/vendor/webtorrent-loader.js';
      script.dataset.novastreamWebtorrent = 'true';
      script.onerror = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        window.removeEventListener('novastream:webtorrent-ready', handleReady);
        loaderPromise = null;
        reject(new Error('Failed to load WebTorrent browser bundle'));
      };
      document.head.appendChild(script);
    }
  });

  return loaderPromise;
}

async function probeServiceWorkerIntercept(): Promise<boolean> {
  try {
    const res = await fetch('/webtorrent/keepalive/', { cache: 'no-store' });
    return res.ok && res.headers.get('X-NovaStream-SW') === '1';
  } catch {
    return false;
  }
}

async function ensureServiceWorkerReady(): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  registration.update().catch(() => {});
  const readyReg = await navigator.serviceWorker.ready;

  if (await probeServiceWorkerIntercept()) {
    return readyReg;
  }

  if (!navigator.serviceWorker.controller) {
    await new Promise<void>((resolve) => {
      const timeout = window.setTimeout(() => {
        navigator.serviceWorker.removeEventListener('controllerchange', handleChange);
        resolve();
      }, 3000);

      const handleChange = () => {
        window.clearTimeout(timeout);
        navigator.serviceWorker.removeEventListener('controllerchange', handleChange);
        resolve();
      };

      navigator.serviceWorker.addEventListener('controllerchange', handleChange);
    });
  }

  if (!(await probeServiceWorkerIntercept())) {
    throw new Error('Service Worker is not active on this tab yet — refresh once to enable Browser P2P.');
  }

  return readyReg;
}

async function ensureClient(): Promise<any> {
  if (clientInstance && !clientInstance.destroyed) {
    return clientInstance;
  }
  if (clientInitPromise) return clientInitPromise;

  clientInitPromise = (async () => {
    const [WebTorrent, registration] = await Promise.all([
      loadWebTorrentClass(),
      ensureServiceWorkerReady(),
    ]);

    const client = new WebTorrent({
      tracker: {
        announce: WEBRTC_TRACKERS,
        rtcConfig: {
          iceServers: ICE_SERVERS,
        },
      },
    });

    client.on('error', (err: unknown) => {
      console.warn('[BrowserTorrent] Client error:', err);
    });

    if (typeof client.createServer === 'function') {
      client.createServer({ controller: registration });
    }

    if (!unloadBound) {
      unloadBound = true;
      window.addEventListener('beforeunload', () => {
        if (clientInstance && !clientInstance.destroyed) {
          try {
            clientInstance.destroy();
          } catch {
            // Ignore shutdown errors
          }
        }
      });
    }

    clientInstance = client;
    return client;
  })();

  try {
    return await clientInitPromise;
  } finally {
    clientInitPromise = null;
  }
}

function buildEpisodeRegex(season: number, episode: number): RegExp {
  return new RegExp(
    `(?:^|[^a-z0-9])(?:s0*${season}[ ._-]?e0*${episode}|0*${season}x0*${episode})(?!\\d)`,
    'i'
  );
}

function selectTargetTorrentFile(
  files: any[],
  season?: number,
  episode?: number,
  fileIndex?: number | null
): any | null {
  if (!Array.isArray(files) || files.length === 0) return null;

  const isVideoFile = (f: any) => VIDEO_EXT_RE.test(String(f?.name || f?.path || ''));

  if (
    typeof fileIndex === 'number' &&
    fileIndex >= 0 &&
    fileIndex < files.length &&
    isVideoFile(files[fileIndex])
  ) {
    return files[fileIndex];
  }

  const videoFiles = files.filter(isVideoFile);
  if (videoFiles.length === 0) {
    // Reject promo/fake torrents that only contain .jpg/.txt/.nfo files
    return null;
  }

  // Filter out tiny sample clips (< 5 MB) when larger video files exist
  const MIN_MAIN_VIDEO_BYTES = 5 * 1024 * 1024;
  const nonSamples = videoFiles.filter(
    (f) =>
      (Number(f?.length) || 0) >= MIN_MAIN_VIDEO_BYTES &&
      !/\bsample\b/i.test(String(f?.name || ''))
  );
  let pool = nonSamples.length > 0 ? nonSamples : videoFiles;

  if (
    typeof season === 'number' &&
    typeof episode === 'number' &&
    season > 0 &&
    episode > 0 &&
    pool.length > 1
  ) {
    const epRe = buildEpisodeRegex(season, episode);
    const epMatches = pool.filter((f) => epRe.test(String(f?.name || f?.path || '')));
    if (epMatches.length > 0) {
      pool = epMatches;
    }
  }

  const nativeMatches = pool.filter((f) => BROWSER_NATIVE_EXT_RE.test(String(f?.name || f?.path || '')));
  const rankedPool = nativeMatches.length > 0 ? nativeMatches : pool;

  return [...rankedPool].sort((a, b) => (Number(b?.length) || 0) - (Number(a?.length) || 0))[0] || null;
}

function clearStatusTimer() {
  if (activeStatusTimer) {
    clearInterval(activeStatusTimer);
    activeStatusTimer = null;
  }
}

export async function stopBrowserTorrent(): Promise<void> {
  activeRunId += 1;
  clearStatusTimer();

  const torrent = activeTorrent;
  activeTorrent = null;

  if (torrent && !torrent.destroyed) {
    await new Promise<void>((resolve) => {
      try {
        torrent.destroy({ destroyStore: true }, () => resolve());
      } catch {
        resolve();
      }
    });
  }
}

export function getBrowserTorrentMetadata(): {
  name: string;
  infoHash: string;
  files: BrowserTorrentFileMeta[];
} | null {
  if (!activeTorrent || activeTorrent.destroyed || !activeTorrent.ready) {
    return null;
  }
  const files: BrowserTorrentFileMeta[] = Array.isArray(activeTorrent.files)
    ? activeTorrent.files.map((f: any, index: number) => ({
        index,
        name: String(f?.name || `file-${index}`),
        length: Number(f?.length) || 0,
      }))
    : [];
  return {
    name: String(activeTorrent.name || ''),
    infoHash: String(activeTorrent.infoHash || ''),
    files,
  };
}

export async function startBrowserTorrent({
  magnetUri,
  season,
  episode,
  fileIndex = null,
  onStatus,
  noPeerTimeoutMs = 15000,
  readyTimeoutMs = 25000,
}: StartBrowserTorrentOptions): Promise<StartBrowserTorrentResult> {
  if (!isBrowserWebTorrentSupported()) {
    throw new Error('Browser WebTorrent P2P is not supported in this environment');
  }

  onStatus?.({
    progress: 0,
    downloadSpeed: 0,
    uploadSpeed: 0,
    peers: 0,
    timeRemaining: 0,
    message: 'Initializing browser WebTorrent & Service Worker...',
  });

  await stopBrowserTorrent();
  const runId = activeRunId;
  const client = await ensureClient();

  if (runId !== activeRunId) {
    throw new Error('superseded');
  }

  return new Promise<StartBrowserTorrentResult>((resolve, reject) => {
    let settled = false;
    let noPeerTimer: ReturnType<typeof setTimeout> | null = null;
    let readyTimer: ReturnType<typeof setTimeout> | null = null;
    let phaseMessage = 'Announcing to WebRTC trackers...';

    const cleanupTimers = () => {
      if (noPeerTimer) {
        clearTimeout(noPeerTimer);
        noPeerTimer = null;
      }
      if (readyTimer) {
        clearTimeout(readyTimer);
        readyTimer = null;
      }
    };

    const failAndDestroy = (err: Error, torrentRef?: any) => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      if (runId === activeRunId) {
        clearStatusTimer();
      }
      const target = torrentRef || activeTorrent;
      if (target && !target.destroyed) {
        try {
          target.destroy({ destroyStore: true });
        } catch {
          // Ignore destroy errors
        }
      }
      if (activeTorrent === target) {
        activeTorrent = null;
      }
      reject(err);
    };

    const sanitizeMagnetForBrowser = (rawMagnet: string): string => {
      if (!rawMagnet.startsWith('magnet:?')) return rawMagnet;
      try {
        const query = rawMagnet.slice('magnet:?'.length);
        const kept = query.split('&').filter((part) => {
          if (!part) return false;
          const eqIdx = part.indexOf('=');
          if (eqIdx === -1) return true;
          const key = part.slice(0, eqIdx).toLowerCase();
          if (key !== 'tr') return true;
          const val = decodeURIComponent(part.slice(eqIdx + 1)).trim().toLowerCase();
          return val.startsWith('wss://') || val.startsWith('ws://');
        });
        return `magnet:?${kept.join('&')}`;
      } catch {
        return rawMagnet;
      }
    };

    const extractInfoHash = (rawMagnet: string): string | null => {
      const m = rawMagnet.match(/btih:([a-fA-F0-9]{40}|[A-Za-z2-7]{32})/i);
      return m ? m[1].toLowerCase() : null;
    };

    const sanitizedMagnet = sanitizeMagnetForBrowser(magnetUri);
    const infoHash = extractInfoHash(sanitizedMagnet);
    if (infoHash && typeof client.get === 'function') {
      const existingTorrent = client.get(infoHash);
      if (existingTorrent && !existingTorrent.destroyed) {
        try {
          existingTorrent.destroy({ destroyStore: true });
        } catch {
          // Ignore duplicate cleanup errors
        }
      }
    }

    let torrent: any;
    try {
      torrent = client.add(sanitizedMagnet, { announce: WEBRTC_TRACKERS });
      activeTorrent = torrent;
    } catch (err) {
      failAndDestroy(err instanceof Error ? err : new Error('Failed to add magnet to WebTorrent'));
      return;
    }

    const emitStatus = () => {
      if (!onStatus || !torrent || torrent.destroyed) return;
      onStatus({
        progress: Number(torrent.progress) || 0,
        downloadSpeed: Number(torrent.downloadSpeed) || 0,
        uploadSpeed: Number(torrent.uploadSpeed) || 0,
        peers: Number(torrent.numPeers) || 0,
        timeRemaining: Number(torrent.timeRemaining) || 0,
        message: phaseMessage,
      });
    };

    emitStatus();

    clearStatusTimer();
    activeStatusTimer = setInterval(() => {
      if (runId !== activeRunId || !torrent || torrent.destroyed) {
        clearStatusTimer();
        return;
      }
      emitStatus();
    }, 500);

    torrent.on('wire', () => {
      phaseMessage = `Peer connected (${torrent.numPeers || 1}) · fetching torrent metadata...`;
      emitStatus();
    });

    torrent.on('warning', (warn: unknown) => {
      const msg = warn instanceof Error ? warn.message : String(warn || '');
      if (msg && !/unsupported tracker protocol/i.test(msg)) {
        phaseMessage = msg.slice(0, 90);
        emitStatus();
      }
    });

    // No-peer watchdog
    noPeerTimer = setTimeout(() => {
      if (!torrent.ready && (Number(torrent.numPeers) || 0) === 0) {
        failAndDestroy(
          new Error(`No WebRTC peers connected within ${Math.round(noPeerTimeoutMs / 1000)}s (${phaseMessage})`),
          torrent
        );
      }
    }, noPeerTimeoutMs);

    // Metadata ready watchdog
    readyTimer = setTimeout(() => {
      if (!torrent.ready) {
        failAndDestroy(
          new Error(`Torrent metadata timed out (${torrent.numPeers || 0} peers · ${phaseMessage})`),
          torrent
        );
      }
    }, readyTimeoutMs);

    torrent.on('error', (err: unknown) => {
      failAndDestroy(
        err instanceof Error ? err : new Error(String(err || 'WebTorrent error')),
        torrent
      );
    });

    torrent.on('ready', () => {
      if (settled) return;
      if (runId !== activeRunId) {
        failAndDestroy(new Error('superseded'), torrent);
        return;
      }

      cleanupTimers();

      const files: any[] = Array.isArray(torrent.files) ? torrent.files : [];
      const targetFile = selectTargetTorrentFile(files, season, episode, fileIndex);

      if (!targetFile) {
        failAndDestroy(new Error('No playable video file found in torrent'), torrent);
        return;
      }

      for (const file of files) {
        if (file !== targetFile && typeof file.deselect === 'function') {
          file.deselect();
        }
      }
      if (typeof targetFile.select === 'function') {
        targetFile.select();
      }

      const streamUrl = targetFile.streamURL;
      if (!streamUrl || typeof streamUrl !== 'string') {
        failAndDestroy(new Error('WebTorrent Service Worker stream URL unavailable'), torrent);
        return;
      }

      settled = true;
      emitStatus();
      resolve({
        streamUrl,
        files: files.map((f, index) => ({
          index,
          name: String(f?.name || `file-${index}`),
          length: Number(f?.length) || 0,
        })),
      });
    });
  });
}
