import { NextRequest, NextResponse } from 'next/server';

interface ParsedGorseItem {
  id: string;
  type: 'movie' | 'tv';
}

function resolveGorseConfig(req: NextRequest): { baseUrl: string; apiKey: string } {
  const headerUrl = req.headers.get('x-gorse-url')?.trim() || '';
  const headerKey = req.headers.get('x-gorse-api-key')?.trim() || '';
  const envUrl = process.env.GORSE_API_URL?.trim() || '';
  const envKey = process.env.GORSE_API_KEY?.trim() || '';

  const rawUrl = headerUrl || envUrl;
  const apiKey = headerUrl ? headerKey : envKey;

  if (!rawUrl) {
    return { baseUrl: '', apiKey: '' };
  }

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { baseUrl: '', apiKey: '' };
    }
    return {
      baseUrl: parsed.toString().replace(/\/+$/, ''),
      apiKey,
    };
  } catch {
    return { baseUrl: '', apiKey: '' };
  }
}

function parseGorseItemId(raw: string): ParsedGorseItem | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;

  if (trimmed.includes(':')) {
    const [prefix, id] = trimmed.split(':', 2);
    if (!id || !/^\d+$/.test(id)) return null;
    const lowerPrefix = prefix.toLowerCase();
    const type: 'movie' | 'tv' =
      lowerPrefix === 'tv' || lowerPrefix === 'series' || lowerPrefix === 'anime'
        ? 'tv'
        : 'movie';
    return { id, type };
  }

  if (/^\d+$/.test(trimmed)) {
    return { id: trimmed, type: 'movie' };
  }

  return null;
}

export async function POST(req: NextRequest) {
  const { baseUrl, apiKey } = resolveGorseConfig(req);
  if (!baseUrl) {
    return NextResponse.json({ source: 'sar-local', items: [] });
  }

  const body = (await req.json().catch(() => ({}))) as {
    action?: 'recommend' | 'feedback';
    userId?: string;
    n?: number;
    feedback?: Array<{
      FeedbackType: string;
      UserId: string;
      ItemId: string;
      Timestamp?: string;
    }>;
  };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers['X-API-Key'] = apiKey;
  }

  if (body.action === 'feedback') {
    if (!Array.isArray(body.feedback) || body.feedback.length === 0) {
      return NextResponse.json({ ok: false });
    }
    try {
      const res = await fetch(`${baseUrl}/api/feedback`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body.feedback),
        signal: AbortSignal.timeout(2500),
      });
      return NextResponse.json({ ok: res.ok });
    } catch {
      return NextResponse.json({ ok: false });
    }
  }

  const userId = String(body.userId || 'primary').trim() || 'primary';
  const n = Math.min(30, Math.max(1, Number(body.n) || 12));

  try {
    const res = await fetch(
      `${baseUrl}/api/recommend/${encodeURIComponent(userId)}?n=${n}`,
      {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(2500),
      }
    );

    if (!res.ok) {
      return NextResponse.json({ source: 'gorse-error', items: [] });
    }

    const raw = (await res.json().catch(() => [])) as unknown;
    const rawList = Array.isArray(raw) ? raw : [];
    const items = rawList
      .map((entry) => parseGorseItemId(typeof entry === 'string' ? entry : String(entry)))
      .filter((item): item is ParsedGorseItem => item !== null);

    return NextResponse.json({ source: 'gorse', items });
  } catch {
    return NextResponse.json({ source: 'gorse-error', items: [] });
  }
}
