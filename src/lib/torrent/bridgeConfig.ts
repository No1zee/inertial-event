export interface TorrentBridgeConfig {
  url: string;
  token: string;
}

export interface EffectiveTorrentBridgeConfig extends TorrentBridgeConfig {
  source: 'local' | 'env' | 'none';
}

const BRIDGE_STORAGE_KEY = 'novastream_torrent_bridge_config';

function normalizeBridgeUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) return '';
  return trimmed;
}

export function getEnvTorrentBridgeUrl(): string {
  return normalizeBridgeUrl(process.env.NEXT_PUBLIC_TORRENT_BRIDGE_URL || '');
}

export function readStoredTorrentBridgeConfig(): TorrentBridgeConfig {
  if (typeof window === 'undefined') return { url: '', token: '' };
  try {
    const raw = window.localStorage.getItem(BRIDGE_STORAGE_KEY);
    if (!raw) return { url: '', token: '' };
    const parsed = JSON.parse(raw);
    return {
      url: typeof parsed?.url === 'string' ? normalizeBridgeUrl(parsed.url) : '',
      token: typeof parsed?.token === 'string' ? parsed.token.trim() : '',
    };
  } catch {
    return { url: '', token: '' };
  }
}

export function writeTorrentBridgeConfig(config: TorrentBridgeConfig): void {
  if (typeof window === 'undefined') return;
  try {
    const cleaned: TorrentBridgeConfig = {
      url: normalizeBridgeUrl(config.url),
      token: config.token.trim(),
    };
    if (!cleaned.url) {
      window.localStorage.removeItem(BRIDGE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(BRIDGE_STORAGE_KEY, JSON.stringify(cleaned));
    }
  } catch {
    // Ignore storage errors
  }
}

export function getEffectiveTorrentBridgeConfig(): EffectiveTorrentBridgeConfig {
  const stored = readStoredTorrentBridgeConfig();
  if (stored.url) {
    return { ...stored, source: 'local' };
  }
  const envUrl = getEnvTorrentBridgeUrl();
  if (envUrl) {
    return { url: envUrl, token: stored.token, source: 'env' };
  }
  return { url: '', token: '', source: 'none' };
}

export function getEffectiveTorrentBridgeUrl(): string {
  return getEffectiveTorrentBridgeConfig().url;
}

export function buildBridgeStreamUrl(params: {
  magnet: string;
  season?: string | number;
  episode?: string | number;
  fileIdx?: number;
  bridgeConfig?: TorrentBridgeConfig;
}): string | null {
  const cfg = params.bridgeConfig?.url
    ? { url: normalizeBridgeUrl(params.bridgeConfig.url), token: params.bridgeConfig.token.trim() }
    : getEffectiveTorrentBridgeConfig();

  if (!cfg.url) return null;

  const qs = new URLSearchParams({ magnet: params.magnet });
  if (params.season !== undefined && params.season !== '' && Number(params.season) > 0) {
    qs.set('season', String(params.season));
  }
  if (params.episode !== undefined && params.episode !== '' && Number(params.episode) > 0) {
    qs.set('episode', String(params.episode));
  }
  if (typeof params.fileIdx === 'number' && Number.isInteger(params.fileIdx) && params.fileIdx >= 0) {
    qs.set('fileIdx', String(params.fileIdx));
  }
  if (cfg.token) {
    qs.set('token', cfg.token);
  }

  return `${cfg.url}/stream?${qs.toString()}`;
}

export async function testTorrentBridge(
  url: string,
  token?: string
): Promise<{ ok: boolean; activeTorrents?: number; authRequired?: boolean; error?: string }> {
  const normalized = normalizeBridgeUrl(url);
  if (!normalized) {
    return { ok: false, error: 'Enter a valid http:// or https:// URL' };
  }
  try {
    const cleanedToken = (token || '').trim();
    const healthUrl = cleanedToken
      ? `${normalized}/health?token=${encodeURIComponent(cleanedToken)}`
      : `${normalized}/health`;
    const res = await fetch(healthUrl, {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      return { ok: false, error: `Bridge returned HTTP ${res.status}` };
    }
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      activeTorrents?: number;
      authRequired?: boolean;
      authorized?: boolean;
    } | null;
    if (!data?.ok) {
      return { ok: false, error: 'Unexpected response from /health' };
    }
    if (data.authRequired && data.authorized === false) {
      return {
        ok: false,
        authRequired: true,
        error: 'Invalid Bridge Auth Token',
      };
    }
    return {
      ok: true,
      activeTorrents: data.activeTorrents ?? 0,
      authRequired: Boolean(data.authRequired),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not reach torrent bridge',
    };
  }
}
