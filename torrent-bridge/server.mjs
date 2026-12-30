import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import torrentStream from 'torrent-stream';

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
const AUTH_TOKEN = (process.env.BRIDGE_AUTH_TOKEN || '').trim();
const ALLOWED_ORIGIN = (process.env.CORS_ORIGIN || '*').trim();
const METADATA_TIMEOUT_MS = Number(process.env.METADATA_TIMEOUT_MS || 30_000);
const IDLE_TTL_MS = Number(process.env.IDLE_TTL_MS || 10 * 60_000);
const MAX_ACTIVE_TORRENTS = Number(process.env.MAX_ACTIVE_TORRENTS || 8);
const DOWNLOAD_ROOT = path.join(os.tmpdir(), 'novastream-torrent-bridge');

fs.mkdirSync(DOWNLOAD_ROOT, { recursive: true });

const EXTRA_TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://tracker.bittor.pw:1337/announce',
  'udp://public.popcorn-tracker.org:6969/announce',
  'udp://tracker.dler.org:6969/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://open.demonii.com:1337/announce',
];

const VIDEO_EXT_RE = /\.(mp4|m4v|mkv|webm|mov|avi|ts)$/i;
const SUBTITLE_EXT_RE = /\.(srt|vtt)$/i;
const SAMPLE_RE = /\bsample\b/i;

function getMimeType(filename) {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.avi')) return 'video/x-msvideo';
  if (lower.endsWith('.ts')) return 'video/mp2t';
  return 'video/mp4';
}

function detectSubtitleLang(filename) {
  const base = path.basename(filename).replace(/\.(srt|vtt)$/i, '');
  const parts = base.split(/[._\-\s]+/).filter(Boolean);
  const last = parts[parts.length - 1]?.toLowerCase() || '';
  if (/^[a-z]{2,3}$/.test(last)) return last;
  return 'und';
}

function srtToVtt(srt) {
  return (
    'WEBVTT\n\n' +
    srt
      .replace(/^\uFEFF/, '')
      .replace(/\r+/g, '')
      .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
  );
}

function extractInfoHash(magnet) {
  const match = magnet.match(/btih:([a-fA-F0-9]{40}|[A-Za-z2-7]{32})/i);
  return match ? match[1].toLowerCase() : null;
}

function selectTargetVideoFile(files, season, episode, fileIdx) {
  const videoFiles = files.filter((f) => VIDEO_EXT_RE.test(f.name));
  if (videoFiles.length === 0) return null;

  if (
    typeof fileIdx === 'number' &&
    Number.isInteger(fileIdx) &&
    fileIdx >= 0 &&
    fileIdx < files.length &&
    VIDEO_EXT_RE.test(files[fileIdx].name)
  ) {
    return files[fileIdx];
  }

  const substantial = videoFiles.filter(
    (f) => f.length >= 5 * 1024 * 1024 && !SAMPLE_RE.test(f.name)
  );
  const pool = substantial.length > 0 ? substantial : videoFiles;

  if (Number.isFinite(season) && Number.isFinite(episode) && season > 0 && episode > 0) {
    const s = String(season).padStart(2, '0');
    const e = String(episode).padStart(2, '0');
    const epRe = new RegExp(
      `(?:s0?${season}[\\s._-]*e0?${episode}|s${s}e${e}|\\b${season}x0?${episode}\\b)`,
      'i'
    );
    const matched = pool.find((f) => epRe.test(f.name));
    if (matched) return matched;
  }

  // Prefer MP4/WebM over MKV when sizes are comparable, otherwise largest video
  const sorted = [...pool].sort((a, b) => {
    const aMp4 = /\.(mp4|m4v|webm)$/i.test(a.name) ? 1 : 0;
    const bMp4 = /\.(mp4|m4v|webm)$/i.test(b.name) ? 1 : 0;
    if (aMp4 !== bMp4 && Math.min(a.length, b.length) / Math.max(a.length, b.length) > 0.65) {
      return bMp4 - aMp4;
    }
    return b.length - a.length;
  });

  return sorted[0] || null;
}

/** @type {Map<string, { engine: any; ready: boolean; lastAccess: number; activeStreams: number; selectedFileIndex: number; dir: string }>} */
const managedTorrents = new Map();

function destroyEntry(hash) {
  const entry = managedTorrents.get(hash);
  if (!entry) return;
  managedTorrents.delete(hash);
  try {
    entry.engine.destroy(() => {
      fs.rm(entry.dir, { recursive: true, force: true }, () => {});
    });
  } catch {
    fs.rm(entry.dir, { recursive: true, force: true }, () => {});
  }
}

function evictIfNeeded() {
  if (managedTorrents.size < MAX_ACTIVE_TORRENTS) return;
  const idleEntries = [...managedTorrents.entries()]
    .filter(([, entry]) => entry.activeStreams <= 0)
    .sort((a, b) => a[1].lastAccess - b[1].lastAccess);
  while (managedTorrents.size >= MAX_ACTIVE_TORRENTS && idleEntries.length > 0) {
    const [oldestHash] = idleEntries.shift();
    console.log(`[torrent-bridge] LRU evicting idle torrent ${oldestHash}`);
    destroyEntry(oldestHash);
  }
}

const cleanupInterval = setInterval(() => {
  const now = Date.now();
  for (const [hash, entry] of managedTorrents.entries()) {
    if (entry.activeStreams <= 0 && now - entry.lastAccess > IDLE_TTL_MS) {
      console.log(`[torrent-bridge] Cleaning up idle torrent ${hash}`);
      destroyEntry(hash);
    }
  }
}, 60_000);
cleanupInterval.unref?.();

async function ensureTorrent(magnet) {
  const hash = extractInfoHash(magnet);
  if (!hash) {
    throw Object.assign(new Error('Invalid magnet link (missing btih infoHash)'), {
      statusCode: 400,
    });
  }

  let entry = managedTorrents.get(hash);
  if (entry) {
    entry.lastAccess = Date.now();
  } else {
    evictIfNeeded();
    const dir = path.join(DOWNLOAD_ROOT, hash);
    fs.mkdirSync(dir, { recursive: true });
    const engine = torrentStream(magnet, {
      connections: 75,
      uploads: 5,
      tmp: dir,
      path: dir,
      verify: true,
      dht: true,
      tracker: true,
      trackers: EXTRA_TRACKERS,
    });
    engine.on('error', (err) => {
      console.error('[torrent-bridge] Engine error:', err?.message || err);
    });
    entry = {
      engine,
      ready: false,
      lastAccess: Date.now(),
      activeStreams: 0,
      selectedFileIndex: -1,
      dir,
    };
    engine.on('ready', () => {
      entry.ready = true;
    });
    managedTorrents.set(hash, entry);
  }

  const { engine } = entry;
  if (entry.ready && Array.isArray(engine.files) && engine.files.length > 0) {
    return { hash, entry, engine };
  }

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      const peers = engine.swarm?.wires?.length || 0;
      if (entry.activeStreams <= 0) {
        destroyEntry(hash);
      }
      reject(
        Object.assign(
          new Error(
            `Timed out waiting for torrent metadata (${Math.round(METADATA_TIMEOUT_MS / 1000)}s, ${peers} peers)`
          ),
          { statusCode: 504 }
        )
      );
    }, METADATA_TIMEOUT_MS);

    const onReady = () => {
      entry.ready = true;
      cleanup();
      resolve();
    };
    const cleanup = () => {
      clearTimeout(timer);
      engine.removeListener('ready', onReady);
    };

    engine.once('ready', onReady);
  });

  entry.lastAccess = Date.now();
  return { hash, entry, engine };
}

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type, Authorization');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Range, Accept-Ranges, Content-Length, Content-Type'
  );
}

function sendJson(res, statusCode, payload) {
  setCorsHeaders(res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function isAuthorized(req, urlObj) {
  if (!AUTH_TOKEN) return true;
  const queryToken = urlObj.searchParams.get('token') || '';
  const authHeader = req.headers.authorization || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  return queryToken === AUTH_TOKEN || bearer === AUTH_TOKEN;
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  setCorsHeaders(res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (urlObj.pathname === '/health') {
    sendJson(res, 200, {
      ok: true,
      service: 'novastream-torrent-bridge',
      activeTorrents: managedTorrents.size,
      uptimeSec: Math.round(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      authRequired: Boolean(AUTH_TOKEN),
      authorized: isAuthorized(req, urlObj),
    });
    return;
  }

  if (!isAuthorized(req, urlObj)) {
    sendJson(res, 401, { error: 'Unauthorized' });
    return;
  }

  if (urlObj.pathname === '/subtitles') {
    const magnet = urlObj.searchParams.get('magnet') || '';
    const fileIdxParam = urlObj.searchParams.get('fileIdx');
    const fileIdx = fileIdxParam !== null && fileIdxParam !== '' ? Number(fileIdxParam) : NaN;

    if (!magnet.startsWith('magnet:?')) {
      sendJson(res, 400, { error: 'Missing or invalid magnet query parameter' });
      return;
    }

    try {
      const { entry, engine } = await ensureTorrent(magnet);
      const subFile =
        Number.isInteger(fileIdx) &&
        fileIdx >= 0 &&
        fileIdx < engine.files.length &&
        SUBTITLE_EXT_RE.test(engine.files[fileIdx].name)
          ? engine.files[fileIdx]
          : engine.files.find((f) => SUBTITLE_EXT_RE.test(f.name));

      if (!subFile) {
        sendJson(res, 404, { error: 'No subtitle file found in torrent' });
        return;
      }

      entry.lastAccess = Date.now();
      subFile.select?.();

      const chunks = [];
      const stream = subFile.createReadStream();
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const rawText = Buffer.concat(chunks).toString('utf8');
      const vttText = subFile.name.toLowerCase().endsWith('.vtt') ? rawText : srtToVtt(rawText);

      setCorsHeaders(res);
      res.writeHead(200, {
        'Content-Type': 'text/vtt; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(vttText);
      return;
    } catch (err) {
      const code = typeof err?.statusCode === 'number' ? err.statusCode : 500;
      sendJson(res, code, { error: err?.message || 'Failed to load subtitles' });
      return;
    }
  }

  if (urlObj.pathname === '/info' || urlObj.pathname === '/stream') {
    const magnet = urlObj.searchParams.get('magnet') || '';
    const seasonParam = urlObj.searchParams.get('season');
    const episodeParam = urlObj.searchParams.get('episode');
    const fileIdxParam = urlObj.searchParams.get('fileIdx');

    const season = seasonParam ? Number(seasonParam) : NaN;
    const episode = episodeParam ? Number(episodeParam) : NaN;
    const fileIdx = fileIdxParam !== null && fileIdxParam !== '' ? Number(fileIdxParam) : undefined;

    if (!magnet.startsWith('magnet:?')) {
      sendJson(res, 400, { error: 'Missing or invalid magnet query parameter' });
      return;
    }

    try {
      const { hash, entry, engine } = await ensureTorrent(magnet);
      const targetFile = selectTargetVideoFile(engine.files, season, episode, fileIdx);

      if (!targetFile) {
        sendJson(res, 422, {
          error: 'This torrent contains no playable video files (promo/archive only).',
          files: engine.files.map((f, index) => ({ index, name: f.name, length: f.length })),
        });
        return;
      }

      if (urlObj.pathname === '/info') {
        const subtitles = engine.files
          .map((f, index) => ({
            index,
            name: f.name,
            lang: detectSubtitleLang(f.name),
          }))
          .filter((f) => SUBTITLE_EXT_RE.test(f.name));

        sendJson(res, 200, {
          infoHash: hash,
          name: engine.torrent?.name || targetFile.name,
          peers: engine.swarm?.wires?.length || 0,
          downloadSpeed: engine.swarm?.downloadSpeed?.() || 0,
          selectedFile: {
            index: engine.files.indexOf(targetFile),
            name: targetFile.name,
            length: targetFile.length,
            mime: getMimeType(targetFile.name),
          },
          subtitles,
          files: engine.files.map((f, index) => ({
            index,
            name: f.name,
            length: f.length,
            isVideo: VIDEO_EXT_RE.test(f.name),
          })),
        });
        return;
      }

      // Only update piece selection when target file changes (avoids thrashing on every Range seek)
      const targetIdx = engine.files.indexOf(targetFile);
      if (entry.selectedFileIndex !== targetIdx) {
        for (const f of engine.files) {
          if (f !== targetFile) {
            f.deselect?.();
          }
        }
        targetFile.select?.();
        entry.selectedFileIndex = targetIdx;
      }

      const totalLength = targetFile.length;
      const contentType = getMimeType(targetFile.name);
      const rangeHeader = req.headers.range;

      let start = 0;
      let end = totalLength - 1;
      let statusCode = 200;

      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
          res.writeHead(416, { 'Content-Range': `bytes */${totalLength}` });
          res.end();
          return;
        }
        const rawStart = match[1];
        const rawEnd = match[2];

        if (rawStart === '' && rawEnd !== '') {
          const suffix = Number(rawEnd);
          start = Math.max(0, totalLength - suffix);
          end = totalLength - 1;
        } else {
          start = rawStart ? Number(rawStart) : 0;
          end = rawEnd ? Math.min(Number(rawEnd), totalLength - 1) : totalLength - 1;
        }

        if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalLength) {
          res.writeHead(416, { 'Content-Range': `bytes */${totalLength}` });
          res.end();
          return;
        }
        statusCode = 206;
      }

      const chunkSize = end - start + 1;
      const headers = {
        'Content-Type': contentType,
        'Content-Length': String(chunkSize),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
        'Content-Disposition': `inline; filename="${encodeURIComponent(path.basename(targetFile.name))}"`,
      };
      if (statusCode === 206) {
        headers['Content-Range'] = `bytes ${start}-${end}/${totalLength}`;
      }

      res.writeHead(statusCode, headers);

      if (req.method === 'HEAD') {
        res.end();
        return;
      }

      entry.activeStreams += 1;
      entry.lastAccess = Date.now();

      const stream = targetFile.createReadStream({ start, end });
      let closed = false;
      const release = () => {
        if (closed) return;
        closed = true;
        entry.activeStreams = Math.max(0, entry.activeStreams - 1);
        entry.lastAccess = Date.now();
        try {
          stream.destroy();
        } catch {
          // ignore
        }
      };

      // In Node 18-22, IncomingMessage 'close' fires once the GET request is read,
      // before the response finishes streaming. Listen on res 'close'/'finish' instead.
      res.on('close', release);
      res.on('finish', release);
      stream.on('end', release);
      stream.on('error', (err) => {
        release();
        if (!res.headersSent) {
          sendJson(res, 500, { error: err?.message || 'Stream read error' });
        } else {
          res.destroy();
        }
      });

      stream.pipe(res);
      return;
    } catch (err) {
      const code = typeof err?.statusCode === 'number' ? err.statusCode : 500;
      sendJson(res, code, { error: err?.message || 'Torrent bridge error' });
      return;
    }
  }

  sendJson(res, 404, { error: 'Not found. Use /health, /info, /stream, or /subtitles.' });
});

server.listen(PORT, HOST, () => {
  console.log(`[torrent-bridge] Listening on http://${HOST}:${PORT}`);
});

function shutdown() {
  console.log('[torrent-bridge] Shutting down...');
  clearInterval(cleanupInterval);
  server.close();
  for (const hash of [...managedTorrents.keys()]) {
    destroyEntry(hash);
  }
  setTimeout(() => {
    fs.rm(DOWNLOAD_ROOT, { recursive: true, force: true }, () => {
      process.exit(0);
    });
  }, 300);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
