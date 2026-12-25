import { NextRequest, NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  const type = searchParams.get('type');
  const season = searchParams.get('season') || '1';
  const episode = searchParams.get('episode') || '1';
  const title = searchParams.get('title') || '';
  const audioPreference = searchParams.get('audioPreference') || 'dub';

  if (!id || !id.trim()) {
    return NextResponse.json({ error: 'Missing required parameter: id' }, { status: 400 });
  }

  if (!type || !/^[a-zA-Z0-9_-]+$/.test(type)) {
    return NextResponse.json({ error: 'Invalid or missing parameter: type' }, { status: 400 });
  }

  const backendUrl = process.env.NEXT_PUBLIC_API_URL || '';

  if (!backendUrl) {
    console.warn('[SourcesProxy] NEXT_PUBLIC_API_URL is not set. Returning empty sources.');
    return NextResponse.json({ sources: [], subtitles: [] });
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL('/api/sources', backendUrl);
  } catch {
    console.error('[SourcesProxy] Invalid NEXT_PUBLIC_API_URL configuration.');
    return NextResponse.json({ error: 'Invalid backend URL configuration' }, { status: 500 });
  }

  targetUrl.searchParams.set('id', id.trim());
  targetUrl.searchParams.set('type', type);
  targetUrl.searchParams.set('season', season);
  targetUrl.searchParams.set('episode', episode);
  targetUrl.searchParams.set('title', title);
  targetUrl.searchParams.set('audioPreference', audioPreference);

  console.log(`[SourcesProxy] Fetching from: ${targetUrl.toString()}`);

  try {
    const response = await fetch(targetUrl.toString(), {
      headers: {
        'Accept': 'application/json',
      },
      signal: AbortSignal.timeout(15000),
      next: { revalidate: 3600 } // Cache for 1 hour
    });

    if (!response.ok) {
      return NextResponse.json({ error: 'Failed to fetch sources from backend' }, { status: response.status });
    }

    const data = await response.json();
    return NextResponse.json(data);
  } catch (error) {
    console.error('[SourcesProxy] Error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
