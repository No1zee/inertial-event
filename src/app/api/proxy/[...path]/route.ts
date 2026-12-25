import { NextRequest, NextResponse } from 'next/server';

export async function generateStaticParams() {
  return [];
}

const BRIDGE_ORIGIN = 'http://localhost:5000';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const searchParams = request.nextUrl.searchParams;
  const { path: pathSegments } = await params;

  if (
    !Array.isArray(pathSegments) ||
    pathSegments.length === 0 ||
    pathSegments.some(
      (segment) =>
        segment === '..' ||
        segment === '.' ||
        segment.includes('\\') ||
        /[\x00-\x1f\x7f]/.test(segment)
    )
  ) {
    return NextResponse.json({ error: 'Invalid proxy path' }, { status: 400 });
  }

  const path = pathSegments.join('/');

  // Construct the target URL (local bridge) and enforce same origin
  let targetUrl: URL;
  try {
    targetUrl = new URL(`${BRIDGE_ORIGIN}/${path}`);
  } catch {
    return NextResponse.json({ error: 'Invalid proxy path' }, { status: 400 });
  }

  if (targetUrl.origin !== BRIDGE_ORIGIN) {
    return NextResponse.json({ error: 'Invalid proxy target origin' }, { status: 400 });
  }

  // Forward all query parameters
  searchParams.forEach((value, key) => {
    targetUrl.searchParams.append(key, value);
  });

  const requestHeaders: HeadersInit = {};
  const rangeHeader = request.headers.get('Range');
  if (rangeHeader) {
    requestHeaders['Range'] = rangeHeader;
  }

  try {
    const response = await fetch(targetUrl.toString(), {
      method: 'GET',
      headers: requestHeaders,
      signal: AbortSignal.timeout(30000),
    });

    // If it's a 404 or other error from bridge
    if (!response.ok && response.status !== 206) {
      const errorHeaders = new Headers();
      const upstreamContentType = response.headers.get('Content-Type');
      if (upstreamContentType) {
        errorHeaders.set('Content-Type', upstreamContentType);
      }
      return new NextResponse(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: errorHeaders,
      });
    }

    // Proxy the response headers
    const headers = new Headers();
    const headersToForward = [
      'Content-Type',
      'Content-Length',
      'Content-Range',
      'Accept-Ranges',
      'Cache-Control'
    ];

    headersToForward.forEach(h => {
      const val = response.headers.get(h);
      if (val) headers.set(h, val);
    });

    // Handle Streaming
    return new NextResponse(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers
    });

  } catch (error) {
    console.error('Proxy Error:', error);
    return NextResponse.json(
      { error: 'Local Bridge Unreachable. Ensure the NovaStream bridge is running locally.' },
      { status: 502 }
    );
  }
}
