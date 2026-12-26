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

interface ResolveRequestBody {
  infoHash?: string;
  magnet?: string;
  provider?: 'real-debrid' | 'torbox';
  fileIdx?: number;
}

async function resolveRealDebrid(
  token: string,
  magnet: string,
  fileIdx?: number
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
  const videoFiles = files.filter((f) => VIDEO_EXT_RE.test(f.path || ''));

  let selectedFile =
    typeof fileIdx === 'number'
      ? files.find((f) => f.id === fileIdx + 1 || f.id === fileIdx)
      : undefined;

  if (!selectedFile && videoFiles.length > 0) {
    selectedFile = videoFiles.sort((a, b) => (b.bytes || 0) - (a.bytes || 0))[0];
  } else if (!selectedFile && files.length > 0) {
    selectedFile = [...files].sort((a, b) => (b.bytes || 0) - (a.bytes || 0))[0];
  }

  const fileParam = selectedFile ? String(selectedFile.id) : 'all';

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
    filename: unrestricted.filename || selectedFile?.path?.split('/').pop() || 'stream.mp4',
  });
}

async function resolveTorBox(
  token: string,
  magnet: string
): Promise<NextResponse> {
  const baseUrl = 'https://api.torbox.app/v1/api';
  const authHeaders = {
    Authorization: `Bearer ${token}`,
  };

  // 1. Add magnet via FormData
  const form = new FormData();
  form.append('magnet', magnet);

  const createRes = await fetch(`${baseUrl}/torrents/createtorrent`, {
    method: 'POST',
    headers: authHeaders,
    body: form,
    signal: AbortSignal.timeout(8000),
  });

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    return NextResponse.json(
      { status: 'error', error: errText || `TorBox rejected magnet (${createRes.status})` },
      { status: createRes.status === 401 ? 401 : 502 }
    );
  }

  const createData = await createRes.json();
  const torrentId = createData?.data?.torrent_id;
  if (!torrentId) {
    return NextResponse.json({ status: 'error', error: createData?.detail || 'TorBox returned no torrent ID' }, { status: 502 });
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

  const files: Array<{ id: number; name?: string; short_name?: string; size?: number }> =
    Array.isArray(torrent.files) ? torrent.files : [];
  const videoFiles = files.filter((f) => VIDEO_EXT_RE.test(f.short_name || f.name || ''));
  const selectedFile = (videoFiles.length > 0 ? videoFiles : files).sort(
    (a, b) => (b.size || 0) - (a.size || 0)
  )[0];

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
    filename: selectedFile.short_name || selectedFile.name || 'stream.mp4',
  });
}

export async function POST(request: NextRequest) {
  const token = request.headers.get('x-debrid-token')?.trim() || '';
  if (!token) {
    return NextResponse.json({ status: 'error', error: 'Missing x-debrid-token header' }, { status: 401 });
  }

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

  const provider = body.provider;
  if (provider !== 'real-debrid' && provider !== 'torbox') {
    return NextResponse.json({ status: 'error', error: 'Unsupported debrid provider' }, { status: 400 });
  }

  const magnet =
    typeof body.magnet === 'string' && body.magnet.startsWith('magnet:')
      ? body.magnet
      : buildMagnet(infoHash);

  try {
    if (provider === 'real-debrid') {
      return await resolveRealDebrid(token, magnet, body.fileIdx);
    }
    return await resolveTorBox(token, magnet);
  } catch (err: any) {
    return NextResponse.json(
      { status: 'error', error: err?.message || 'Debrid resolution failed' },
      { status: 502 }
    );
  }
}
