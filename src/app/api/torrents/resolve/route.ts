import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const VIDEO_EXT_RE = /\.(mp4|mkv|webm|mov|avi|m4v)$/i;

const TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://tracker.openbittorrent.com:80/announce',
  'udp://open.stealth.si:80/announce',
];

function buildMagnet(infoHash: string): string {
  const tr = TRACKERS.map((t) => `&tr=${encodeURIComponent(t)}`).join('');
  return `magnet:?xt=urn:btih:${infoHash}${tr}`;
}

type DebridProviderId =
  | 'torbox'
  | 'offcloud'
  | 'debrid-link'
  | 'alldebrid'
  | 'real-debrid';

const SERVER_DEBRID_ENV_KEYS: Record<DebridProviderId, string> = {
  torbox: 'TORBOX_API_KEY',
  offcloud: 'OFFCLOUD_API_KEY',
  'debrid-link': 'DEBRID_LINK_API_KEY',
  alldebrid: 'ALLDEBRID_API_KEY',
  'real-debrid': 'REAL_DEBRID_API_KEY',
};

const SUPPORTED_PROVIDERS = new Set<string>(Object.keys(SERVER_DEBRID_ENV_KEYS));

interface ResolveRequestBody {
  infoHash?: string;
  magnet?: string;
  provider?: DebridProviderId;
  fileIdx?: number;
  season?: number;
  episode?: number;
  onlyIfCached?: boolean;
}

const SAMPLE_RE = /\bsample\b/i;

function buildEpisodeRegex(season: number, episode: number): RegExp {
  const s = String(season).padStart(2, '0');
  const e = String(episode).padStart(2, '0');
  return new RegExp(
    `(?:s0?${season}[\\s._-]*e0?${episode}|s${s}e${e}|\\b${season}x0?${episode}\\b)`,
    'i'
  );
}

function getFileNameFromPath(rawPath: string): string {
  const cleaned = rawPath.split('?')[0];
  const parts = cleaned.split('/').filter(Boolean);
  return parts[parts.length - 1] || 'stream.mp4';
}

function selectTargetFile<T extends { name: string; size: number }>(
  files: T[],
  fileIdx?: number,
  season?: number,
  episode?: number
): T | undefined {
  if (files.length === 0) return undefined;
  const videoFiles = files.filter((f) => VIDEO_EXT_RE.test(f.name));
  if (videoFiles.length === 0) return undefined;

  if (typeof fileIdx === 'number' && fileIdx >= 0 && fileIdx < files.length) {
    if (VIDEO_EXT_RE.test(files[fileIdx].name)) {
      return files[fileIdx];
    }
  }

  const substantial = videoFiles.filter(
    (f) => (!f.size || f.size >= 5 * 1024 * 1024) && !SAMPLE_RE.test(f.name)
  );
  let pool = substantial.length > 0 ? substantial : videoFiles;

  if (
    typeof season === 'number' &&
    typeof episode === 'number' &&
    Number.isFinite(season) &&
    Number.isFinite(episode) &&
    season > 0 &&
    episode > 0 &&
    pool.length > 1
  ) {
    const epRe = buildEpisodeRegex(season, episode);
    const matches = pool.filter((f) => epRe.test(f.name));
    if (matches.length > 0) pool = matches;
  }

  return [...pool].sort((a, b) => (b.size || 0) - (a.size || 0))[0];
}

async function resolveRealDebrid(
  token: string,
  magnet: string,
  fileIdx?: number,
  onlyIfCached?: boolean,
  season?: number,
  episode?: number
): Promise<NextResponse> {
  const baseUrl = 'https://api.real-debrid.com/rest/1.0';
  const authHeaders = {
    Authorization: `Bearer ${token}`,
  };

  // 1. Add magnet
  const addRes = await fetch(`${baseUrl}/torrents/addMagnet`, {
    method: 'POST',
    headers: {
      ...authHeaders,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ magnet }).toString(),
    signal: AbortSignal.timeout(8000),
  });

  if (!addRes.ok) {
    const errText = await addRes.text().catch(() => '');
    return NextResponse.json(
      { status: 'error', error: errText || `Real-Debrid rejected magnet (${addRes.status})` },
      { status: addRes.status === 401 ? 401 : 502 }
    );
  }

  const addData = await addRes.json();
  const torrentId = addData?.id;
  if (!torrentId) {
    return NextResponse.json({ status: 'error', error: 'Real-Debrid returned no torrent ID' }, { status: 502 });
  }

  // 2. Inspect files and select target video file
  const infoRes = await fetch(`${baseUrl}/torrents/info/${encodeURIComponent(torrentId)}`, {
    headers: authHeaders,
    signal: AbortSignal.timeout(8000),
  });
  if (!infoRes.ok) {
    return NextResponse.json({ status: 'error', error: `Failed to inspect torrent (${infoRes.status})` }, { status: 502 });
  }

  const info = await infoRes.json();
  const files: Array<{ id: number; path: string; bytes: number }> = Array.isArray(info?.files) ? info.files : [];
  const normalizedRd = files.map((f) => ({ id: f.id, name: f.path || '', size: f.bytes || 0 }));
  const indexedTarget =
    typeof fileIdx === 'number'
      ? normalizedRd.find((f) => (f.id === fileIdx + 1 || f.id === fileIdx) && VIDEO_EXT_RE.test(f.name))
      : undefined;
  const selectedFile = indexedTarget || selectTargetFile(normalizedRd, undefined, season, episode);

  if (!selectedFile) {
    if (onlyIfCached) {
      void fetch(`${baseUrl}/torrents/delete/${encodeURIComponent(torrentId)}`, {
        method: 'DELETE',
        headers: authHeaders,
        signal: AbortSignal.timeout(4000),
      }).catch(() => {});
    }
    return NextResponse.json(
      { status: 'error', error: 'No playable video file found in Real-Debrid torrent' },
      { status: 404 }
    );
  }

  const fileParam = String(selectedFile.id);

  if (info?.status === 'waiting_files_selection' || !info?.links?.length) {
    const selRes = await fetch(`${baseUrl}/torrents/selectFiles/${encodeURIComponent(torrentId)}`, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ files: fileParam }).toString(),
      signal: AbortSignal.timeout(8000),
    });

    if (!selRes.ok && selRes.status !== 204) {
      return NextResponse.json({ status: 'error', error: 'Failed to select torrent file on Real-Debrid' }, { status: 502 });
    }
  }

  // 3. Re-check info for ready link
  const infoRes2 = await fetch(`${baseUrl}/torrents/info/${encodeURIComponent(torrentId)}`, {
    headers: authHeaders,
    signal: AbortSignal.timeout(8000),
  });
  if (!infoRes2.ok) {
    return NextResponse.json({ status: 'caching', progress: Number(info?.progress) || 0 });
  }

  const updated = await infoRes2.json();
  const hostLink = Array.isArray(updated?.links) ? updated.links[0] : null;
  if (!hostLink) {
    if (onlyIfCached) {
      // Avoid cluttering the user's RD list during uncached auto-play probes
      void fetch(`${baseUrl}/torrents/delete/${encodeURIComponent(torrentId)}`, {
        method: 'DELETE',
        headers: authHeaders,
        signal: AbortSignal.timeout(4000),
      }).catch(() => {});
    }
    return NextResponse.json({
      status: 'caching',
      progress: Math.round(Number(updated?.progress) || 0),
    });
  }

  // 4. Unrestrict into direct HTTPS stream URL
  const unrestrictRes = await fetch(`${baseUrl}/unrestrict/link`, {
    method: 'POST',
    headers: {
      ...authHeaders,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ link: hostLink }).toString(),
    signal: AbortSignal.timeout(8000),
  });

  if (!unrestrictRes.ok) {
    return NextResponse.json({ status: 'error', error: 'Failed to unrestrict Real-Debrid link' }, { status: 502 });
  }

  const unrestricted = await unrestrictRes.json();
  if (!unrestricted?.download) {
    return NextResponse.json({ status: 'error', error: 'Real-Debrid returned empty stream URL' }, { status: 502 });
  }

  return NextResponse.json({
    status: 'ready',
    url: unrestricted.download,
    filename: unrestricted.filename || selectedFile.name.split('/').pop() || 'stream.mp4',
  });
}

async function resolveTorBox(
  token: string,
  infoHash: string,
  magnet: string,
  fileIdx?: number,
  onlyIfCached?: boolean,
  season?: number,
  episode?: number
): Promise<NextResponse> {
  const baseUrl = 'https://api.torbox.app/v1/api';
  const authHeaders = {
    Authorization: `Bearer ${token}`,
  };

  // Pre-check instant cache during auto-play probes so we don't burn a free-tier download slot
  if (onlyIfCached) {
    try {
      const cacheRes = await fetch(
        `${baseUrl}/torrents/checkcached?format=list&list_files=false`,
        {
          method: 'POST',
          headers: {
            ...authHeaders,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ hashes: [infoHash] }),
          signal: AbortSignal.timeout(8000),
        }
      );

      if (cacheRes.status === 401) {
        return NextResponse.json(
          { status: 'error', error: 'Invalid TorBox API key' },
          { status: 401 }
        );
      }

      if (cacheRes.ok) {
        const cacheData = await cacheRes.json().catch(() => null);
        if (
          cacheData?.success !== false &&
          (!Array.isArray(cacheData?.data) || cacheData.data.length === 0)
        ) {
          return NextResponse.json({ status: 'caching', progress: 0 });
        }
      }
      // On 402/403/5xx, fall through gracefully to createtorrent
    } catch {
      // Fall through to createtorrent
    }
  }

  // 1. Add magnet via FormData
  const form = new FormData();
  form.append('magnet', magnet);
  form.append('allow_zip', 'false');

  const createRes = await fetch(`${baseUrl}/torrents/createtorrent`, {
    method: 'POST',
    headers: authHeaders,
    body: form,
    signal: AbortSignal.timeout(8000),
  });

  const createData = await createRes.json().catch(() => null);
  const tbError = typeof createData?.error === 'string' ? createData.error : '';

  if (createRes.status === 401 || tbError === 'AUTH_ERROR' || tbError === 'BAD_TOKEN') {
    return NextResponse.json(
      { status: 'error', error: createData?.detail || 'Invalid TorBox API key' },
      { status: 401 }
    );
  }

  if (!createRes.ok || createData?.success === false) {
    return NextResponse.json(
      { status: 'error', error: createData?.detail || tbError || `TorBox rejected magnet (${createRes.status})` },
      { status: 502 }
    );
  }

  const torrentId = createData?.data?.torrent_id;
  if (!torrentId) {
    return NextResponse.json(
      { status: 'error', error: createData?.detail || 'TorBox returned no torrent ID' },
      { status: 502 }
    );
  }

  // 2. Fetch torrent metadata
  const listRes = await fetch(`${baseUrl}/torrents/mylist?id=${encodeURIComponent(String(torrentId))}`, {
    headers: authHeaders,
    signal: AbortSignal.timeout(8000),
  });
  if (!listRes.ok) {
    return NextResponse.json({ status: 'error', error: `Failed to fetch TorBox torrent (${listRes.status})` }, { status: 502 });
  }

  const listData = await listRes.json();
  const torrent = Array.isArray(listData?.data) ? listData.data[0] : listData?.data;
  if (!torrent) {
    return NextResponse.json({ status: 'caching', progress: 0 });
  }

  const isReady =
    Boolean(torrent.download_finished) ||
    Boolean(torrent.download_present) ||
    String(torrent.download_state || '').toLowerCase() === 'cached' ||
    Number(torrent.progress) >= 1;

  if (!isReady) {
    return NextResponse.json({
      status: 'caching',
      progress: Math.round((Number(torrent.progress) || 0) * 100),
    });
  }

  const rawFiles: Array<{ id: number; name?: string; short_name?: string; size?: number }> =
    Array.isArray(torrent.files) ? torrent.files : [];
  const normalizedFiles = rawFiles.map((f) => ({
    id: f.id,
    name: f.short_name || f.name || '',
    size: f.size || 0,
  }));
  const selectedFile = selectTargetFile(normalizedFiles, fileIdx, season, episode);

  if (!selectedFile) {
    return NextResponse.json({ status: 'error', error: 'No playable video file found in TorBox torrent' }, { status: 404 });
  }

  // 3. Request direct download/stream link
  const dlUrl = `${baseUrl}/torrents/requestdl?token=${encodeURIComponent(token)}&torrent_id=${encodeURIComponent(String(torrentId))}&file_id=${encodeURIComponent(String(selectedFile.id))}&zip_link=false`;
  const dlRes = await fetch(dlUrl, {
    signal: AbortSignal.timeout(8000),
  });
  if (!dlRes.ok) {
    return NextResponse.json({ status: 'error', error: 'Failed to request TorBox stream link' }, { status: 502 });
  }

  const dlData = await dlRes.json();
  if (!dlData?.data || typeof dlData.data !== 'string') {
    return NextResponse.json({ status: 'error', error: dlData?.detail || 'TorBox returned empty stream URL' }, { status: 502 });
  }

  return NextResponse.json({
    status: 'ready',
    url: dlData.data,
    filename: selectedFile.name || 'stream.mp4',
  });
}

async function resolveOffcloud(
  token: string,
  magnet: string,
  fileIdx?: number,
  onlyIfCached?: boolean,
  season?: number,
  episode?: number
): Promise<NextResponse> {
  const baseUrl = 'https://offcloud.com';
  const authHeaders = {
    Authorization: `Bearer ${token}`,
  };

  if (onlyIfCached) {
    try {
      const cacheRes = await fetch(`${baseUrl}/api/cache/info`, {
        method: 'POST',
        headers: {
          ...authHeaders,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ urls: [magnet] }),
        signal: AbortSignal.timeout(8000),
      });
      if (cacheRes.status === 401) {
        return NextResponse.json({ status: 'error', error: 'Invalid Offcloud API key' }, { status: 401 });
      }
      if (cacheRes.ok) {
        const items = await cacheRes.json().catch(() => null);
        if (Array.isArray(items) && items[0]?.cached === false) {
          return NextResponse.json({ status: 'caching', progress: 0 });
        }
      }
    } catch {
      // Fall through to /api/cloud
    }
  }

  const addRes = await fetch(`${baseUrl}/api/cloud`, {
    method: 'POST',
    headers: {
      ...authHeaders,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ url: magnet }),
    signal: AbortSignal.timeout(8000),
  });

  const addData = await addRes.json().catch(() => null);
  const errMsg =
    typeof addData?.error === 'string'
      ? addData.error
      : addData?.not_available
        ? `not_available: ${String(addData.not_available)}`
        : '';

  if (addRes.status === 401 || /auth|unauthor|invalid.*key|api.*key/i.test(errMsg)) {
    return NextResponse.json(
      { status: 'error', error: errMsg || 'Invalid Offcloud API key' },
      { status: 401 }
    );
  }

  if (!addRes.ok || errMsg) {
    return NextResponse.json(
      { status: 'error', error: errMsg || `Offcloud rejected magnet (${addRes.status})` },
      { status: 502 }
    );
  }

  const status = String(addData?.status || '').toLowerCase();
  if (status !== 'downloaded') {
    return NextResponse.json({
      status: 'caching',
      progress: status === 'downloading' ? 50 : 0,
    });
  }

  const requestId = addData?.requestId;
  if (requestId) {
    const exploreRes = await fetch(
      `${baseUrl}/api/cloud/explore/${encodeURIComponent(String(requestId))}?format=detailed`,
      {
        headers: authHeaders,
        signal: AbortSignal.timeout(8000),
      }
    );

    if (exploreRes.ok) {
      const exploreData = await exploreRes.json().catch(() => null);

      // Detailed format: { files: Array<{ name, path, size, url }> }
      if (Array.isArray(exploreData?.files) && exploreData.files.length > 0) {
        const candidates: Array<{ name: string; size: number; url: string }> = exploreData.files
          .filter((f: any) => typeof f?.url === 'string' && f.url.length > 0)
          .map((f: any) => ({
            name: String(f.name || f.path || getFileNameFromPath(f.url)),
            size: Number(f.size) || 0,
            url: String(f.url),
          }));
        const selected = selectTargetFile(candidates, fileIdx, season, episode);
        if (selected) {
          return NextResponse.json({
            status: 'ready',
            url: selected.url,
            filename: selected.name,
          });
        }
      }

      // Plain string URL array format
      if (Array.isArray(exploreData) && exploreData.length > 0) {
        const candidates: Array<{ name: string; size: number; url: string }> = exploreData
          .filter((u: any) => typeof u === 'string' && u.startsWith('http'))
          .map((u: string) => ({
            name: getFileNameFromPath(u),
            size: 0,
            url: u,
          }));
        const selected = selectTargetFile(candidates, fileIdx, season, episode);
        if (selected) {
          return NextResponse.json({
            status: 'ready',
            url: selected.url,
            filename: selected.name,
          });
        }
      }
    }
  }

  // Fallback to single-file download URL if returned directly
  if (typeof addData?.url === 'string' && addData.url.startsWith('http')) {
    return NextResponse.json({
      status: 'ready',
      url: addData.url,
      filename: String(addData.fileName || getFileNameFromPath(addData.url)),
    });
  }

  return NextResponse.json(
    { status: 'error', error: 'No playable video file found in Offcloud download' },
    { status: 404 }
  );
}

async function resolveDebridLink(
  token: string,
  magnet: string,
  fileIdx?: number,
  season?: number,
  episode?: number
): Promise<NextResponse> {
  const baseUrl = 'https://debrid-link.com/api';
  const authHeaders = {
    Authorization: `Bearer ${token}`,
  };

  const addRes = await fetch(`${baseUrl}/v2/seedbox/add`, {
    method: 'POST',
    headers: {
      ...authHeaders,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ url: magnet, wait: false }),
    signal: AbortSignal.timeout(8000),
  });

  const data = await addRes.json().catch(() => null);
  const dlError = typeof data?.error === 'string' ? data.error : '';

  if (addRes.status === 401 || dlError === 'badToken' || dlError === 'invalid_token') {
    return NextResponse.json(
      { status: 'error', error: 'Invalid Debrid-Link API key' },
      { status: 401 }
    );
  }

  if (!addRes.ok || data?.success === false) {
    const message =
      dlError === 'freeServerOverload'
        ? 'Debrid-Link free servers are currently full — try again shortly.'
        : dlError || `Debrid-Link rejected magnet (${addRes.status})`;
    return NextResponse.json({ status: 'error', error: message }, { status: 502 });
  }

  const torrent = data?.value;
  if (!torrent) {
    return NextResponse.json({ status: 'caching', progress: 0 });
  }

  const isReady = Boolean(torrent.downloaded) || Number(torrent.downloadPercent) >= 100;
  if (!isReady) {
    return NextResponse.json({
      status: 'caching',
      progress: Math.round(Number(torrent.downloadPercent) || 0),
    });
  }

  const files: Array<{ name?: string; size?: number; downloadUrl?: string }> = Array.isArray(
    torrent.files
  )
    ? torrent.files
    : [];
  const candidates = files
    .filter((f) => typeof f?.downloadUrl === 'string' && f.downloadUrl.length > 0)
    .map((f) => ({
      name: String(f.name || getFileNameFromPath(f.downloadUrl || '')),
      size: Number(f.size) || 0,
      downloadUrl: String(f.downloadUrl),
    }));

  const selected = selectTargetFile(candidates, fileIdx, season, episode);
  if (!selected) {
    return NextResponse.json(
      { status: 'error', error: 'No playable video file found in Debrid-Link torrent' },
      { status: 404 }
    );
  }

  return NextResponse.json({
    status: 'ready',
    url: selected.downloadUrl,
    filename: selected.name,
  });
}

interface AllDebridFileNode {
  n?: string;
  s?: number;
  l?: string;
  e?: AllDebridFileNode[];
}

function flattenAllDebridFiles(
  nodes: AllDebridFileNode[],
  out: Array<{ name: string; size: number; link: string }> = []
): Array<{ name: string; size: number; link: string }> {
  for (const node of nodes) {
    if (Array.isArray(node?.e) && node.e.length > 0) {
      flattenAllDebridFiles(node.e, out);
    } else if (typeof node?.l === 'string' && node.l.length > 0) {
      out.push({
        name: String(node.n || 'stream.mp4'),
        size: Number(node.s) || 0,
        link: node.l,
      });
    }
  }
  return out;
}

async function resolveAllDebrid(
  token: string,
  magnet: string,
  fileIdx?: number,
  onlyIfCached?: boolean,
  season?: number,
  episode?: number
): Promise<NextResponse> {
  const baseUrl = 'https://api.alldebrid.com';
  const authHeaders = {
    Authorization: `Bearer ${token}`,
  };

  // 1. Upload magnet
  const uploadRes = await fetch(`${baseUrl}/v4/magnet/upload?agent=NovaStream`, {
    method: 'POST',
    headers: {
      ...authHeaders,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ 'magnets[]': magnet }).toString(),
    signal: AbortSignal.timeout(8000),
  });

  const uploadData = await uploadRes.json().catch(() => null);
  const uploadErrCode = String(uploadData?.error?.code || '');
  if (uploadRes.status === 401 || uploadErrCode.startsWith('AUTH_')) {
    return NextResponse.json(
      { status: 'error', error: uploadData?.error?.message || 'Invalid AllDebrid API key' },
      { status: 401 }
    );
  }

  if (!uploadRes.ok || uploadData?.status === 'error') {
    return NextResponse.json(
      { status: 'error', error: uploadData?.error?.message || `AllDebrid rejected magnet (${uploadRes.status})` },
      { status: 502 }
    );
  }

  const uploaded = uploadData?.data?.magnets?.[0];
  if (uploaded?.error) {
    return NextResponse.json(
      { status: 'error', error: uploaded.error.message || 'AllDebrid magnet error' },
      { status: 502 }
    );
  }

  const magnetId = uploaded?.id;
  if (!uploaded?.ready) {
    if (onlyIfCached && magnetId) {
      void fetch(
        `${baseUrl}/v4/magnet/delete?agent=NovaStream&id=${encodeURIComponent(String(magnetId))}`,
        {
          headers: authHeaders,
          signal: AbortSignal.timeout(4000),
        }
      ).catch(() => {});
    }
    return NextResponse.json({ status: 'caching', progress: 0 });
  }

  // 2. Fetch magnet files tree
  const filesRes = await fetch(
    `${baseUrl}/v4/magnet/files?agent=NovaStream&id[]=${encodeURIComponent(String(magnetId))}`,
    {
      headers: authHeaders,
      signal: AbortSignal.timeout(8000),
    }
  );
  if (!filesRes.ok) {
    return NextResponse.json(
      { status: 'error', error: `Failed to fetch AllDebrid files (${filesRes.status})` },
      { status: 502 }
    );
  }

  const filesData = await filesRes.json().catch(() => null);
  const tree: AllDebridFileNode[] = Array.isArray(filesData?.data?.magnets?.[0]?.files)
    ? filesData.data.magnets[0].files
    : [];
  const flatFiles = flattenAllDebridFiles(tree);
  const selected = selectTargetFile(flatFiles, fileIdx, season, episode);

  if (!selected) {
    return NextResponse.json(
      { status: 'error', error: 'No playable video file found in AllDebrid magnet' },
      { status: 404 }
    );
  }

  // 3. Unlock link into direct HTTPS URL
  const unlockRes = await fetch(
    `${baseUrl}/v4/link/unlock?agent=NovaStream&link=${encodeURIComponent(selected.link)}`,
    {
      headers: authHeaders,
      signal: AbortSignal.timeout(8000),
    }
  );
  if (!unlockRes.ok) {
    return NextResponse.json(
      { status: 'error', error: 'Failed to unlock AllDebrid stream link' },
      { status: 502 }
    );
  }

  const unlockData = await unlockRes.json().catch(() => null);
  const streamUrl = unlockData?.data?.link;
  if (typeof streamUrl !== 'string' || !streamUrl) {
    return NextResponse.json(
      { status: 'error', error: unlockData?.error?.message || 'AllDebrid returned empty stream URL' },
      { status: 502 }
    );
  }

  return NextResponse.json({
    status: 'ready',
    url: streamUrl,
    filename: unlockData?.data?.filename || selected.name,
  });
}

export async function POST(request: NextRequest) {
  let body: ResolveRequestBody;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ status: 'error', error: 'Invalid JSON body' }, { status: 400 });
  }

  const infoHash = typeof body.infoHash === 'string' ? body.infoHash.trim().toLowerCase() : '';
  if (!/^[a-f0-9]{40}$/.test(infoHash)) {
    return NextResponse.json({ status: 'error', error: 'Invalid 40-char hex infoHash' }, { status: 400 });
  }

  const rawProvider = body.provider;
  if (!rawProvider || !SUPPORTED_PROVIDERS.has(rawProvider)) {
    return NextResponse.json({ status: 'error', error: 'Unsupported debrid provider' }, { status: 400 });
  }
  const provider = rawProvider as DebridProviderId;

  const headerToken = request.headers.get('x-debrid-token')?.trim() || '';
  const envToken = process.env[SERVER_DEBRID_ENV_KEYS[provider]]?.trim() || '';
  const token = headerToken || envToken;

  if (!token) {
    return NextResponse.json({ status: 'error', error: 'Missing debrid API token' }, { status: 401 });
  }

  const onlyIfCached = Boolean(body.onlyIfCached);
  const season = typeof body.season === 'number' && Number.isFinite(body.season) ? body.season : undefined;
  const episode = typeof body.episode === 'number' && Number.isFinite(body.episode) ? body.episode : undefined;
  const magnet =
    typeof body.magnet === 'string' && body.magnet.startsWith('magnet:')
      ? body.magnet
      : buildMagnet(infoHash);

  try {
    switch (provider) {
      case 'torbox':
        return await resolveTorBox(token, infoHash, magnet, body.fileIdx, onlyIfCached, season, episode);
      case 'offcloud':
        return await resolveOffcloud(token, magnet, body.fileIdx, onlyIfCached, season, episode);
      case 'debrid-link':
        return await resolveDebridLink(token, magnet, body.fileIdx, season, episode);
      case 'alldebrid':
        return await resolveAllDebrid(token, magnet, body.fileIdx, onlyIfCached, season, episode);
      case 'real-debrid':
        return await resolveRealDebrid(token, magnet, body.fileIdx, onlyIfCached, season, episode);
    }
  } catch (err: any) {
    return NextResponse.json(
      { status: 'error', error: err?.message || 'Debrid resolution failed' },
      { status: 502 }
    );
  }
}
