'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  useUserPreferencesStore,
  usePreferencesActions,
  type Theme,
  type Quality,
} from '@/lib/stores/preferencesStore';
import { useActiveProfile, useProfileActions } from '@/lib/stores/localDataStore';
import { SOURCES } from '@/lib/config/sources';
import {
  DEBRID_PROVIDERS,
  getDebridProviderMeta,
  readDebridConfig,
  writeDebridConfig,
  type DebridConfig,
  type DebridProvider,
} from '@/hooks/useTorrentSources';
import {
  readGorseConfig,
  writeGorseConfig,
  type GorseConfig,
} from '@/lib/recommendations/sarEngine';
import {
  getEffectiveTorrentBridgeConfig,
  readStoredTorrentBridgeConfig,
  testTorrentBridge,
  writeTorrentBridgeConfig,
  type EffectiveTorrentBridgeConfig,
} from '@/lib/torrent/bridgeConfig';
import { Switch } from '@/components/ui/Switch';
import { Select } from '@/components/ui/Select';
import {
  Play,
  Sparkles,
  Globe,
  Palette,
  SlidersHorizontal,
  RotateCcw,
  Check,
  ShieldCheck,
  ChevronDown,
  UserRound,
  ExternalLink,
  Server,
} from 'lucide-react';
import { cn } from '@/lib/utils';

const GENRE_OPTIONS = [
  { id: 'action', name: 'Action' },
  { id: 'sci-fi', name: 'Sci-Fi' },
  { id: 'thriller', name: 'Thriller' },
  { id: 'drama', name: 'Drama' },
  { id: 'comedy', name: 'Comedy' },
  { id: 'anime', name: 'Anime' },
  { id: 'horror', name: 'Horror' },
  { id: 'documentary', name: 'Docs' },
  { id: 'fantasy', name: 'Fantasy' },
  { id: 'crime', name: 'Crime' },
  { id: 'k-drama', name: 'K-Drama' },
  { id: 'romance', name: 'Romance' },
];

const THEME_OPTIONS: { id: Theme; name: string; color: string; subtitle: string }[] = [
  { id: 'Nova', name: 'Swiss Obsidian', color: '#F01828', subtitle: 'Minimalist Dark' },
  { id: 'ghost', name: 'Swiss Paper', color: '#F7F7F7', subtitle: 'Minimalist Light' },
  { id: 'oled', name: 'Pure OLED', color: '#FFFFFF', subtitle: 'True Black' },
  { id: 'titanium', name: 'Titanium', color: '#A9ADB6', subtitle: 'Industrial Steel' },
  { id: 'ocean', name: 'Oceanic', color: '#0EA5E9', subtitle: 'Deep Blue Calm' },
  { id: 'heritage', name: 'Heritage', color: '#FFB700', subtitle: 'Royal Gold' },
  { id: 'aurora', name: 'Aurora', color: '#00FF80', subtitle: 'Northern Lights' },
  { id: 'cyberpunk', name: 'Cyberpunk', color: '#FF00BB', subtitle: 'Neon Streets' },
];

export default function SettingsPage() {
  const preferences = useUserPreferencesStore();
  const actions = usePreferencesActions();
  const activeProfile = useActiveProfile();
  const { updateProfile } = useProfileActions();

  const [debridConfig, setDebridConfig] = useState<DebridConfig>({ provider: 'none', token: '' });
  const [draftProvider, setDraftProvider] = useState<DebridProvider>('none');
  const [draftToken, setDraftToken] = useState('');
  const [debridSaved, setDebridSaved] = useState(false);

  const [bridgeConfig, setBridgeConfig] = useState<EffectiveTorrentBridgeConfig>({
    url: '',
    token: '',
    source: 'none',
  });
  const [draftBridgeUrl, setDraftBridgeUrl] = useState('');
  const [draftBridgeToken, setDraftBridgeToken] = useState('');
  const [bridgeSaved, setBridgeSaved] = useState(false);
  const [bridgeTesting, setBridgeTesting] = useState(false);
  const [bridgeTestResult, setBridgeTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const [gorseConfig, setGorseConfig] = useState<GorseConfig>({ url: '', apiKey: '' });
  const [draftGorseUrl, setDraftGorseUrl] = useState('');
  const [draftGorseKey, setDraftGorseKey] = useState('');
  const [gorseSaved, setGorseSaved] = useState(false);

  useEffect(() => {
    const stored = readDebridConfig();
    setDebridConfig(stored);
    setDraftProvider(stored.provider);
    setDraftToken(stored.token);

    const effectiveBridge = getEffectiveTorrentBridgeConfig();
    const storedBridge = readStoredTorrentBridgeConfig();
    setBridgeConfig(effectiveBridge);
    setDraftBridgeUrl(storedBridge.url || effectiveBridge.url);
    setDraftBridgeToken(storedBridge.token);

    const storedGorse = readGorseConfig();
    setGorseConfig(storedGorse);
    setDraftGorseUrl(storedGorse.url);
    setDraftGorseKey(storedGorse.apiKey);
  }, []);

  const hasDebrid = debridConfig.provider !== 'none' && Boolean(debridConfig.token);
  const hasBridge = Boolean(bridgeConfig.url);
  const hasGorse = Boolean(gorseConfig.url);

  const handleSaveBridge = (e: React.FormEvent) => {
    e.preventDefault();
    writeTorrentBridgeConfig({ url: draftBridgeUrl, token: draftBridgeToken });
    const next = getEffectiveTorrentBridgeConfig();
    setBridgeConfig(next);
    setDraftBridgeUrl(readStoredTorrentBridgeConfig().url || next.url);
    setBridgeSaved(true);
    setBridgeTestResult(null);
    window.setTimeout(() => setBridgeSaved(false), 2000);
  };

  const handleClearBridge = () => {
    writeTorrentBridgeConfig({ url: '', token: '' });
    const next = getEffectiveTorrentBridgeConfig();
    setBridgeConfig(next);
    setDraftBridgeUrl(next.url);
    setDraftBridgeToken('');
    setBridgeSaved(false);
    setBridgeTestResult(null);
  };

  const handleTestBridge = async () => {
    const target = draftBridgeUrl.trim() || bridgeConfig.url;
    setBridgeTesting(true);
    setBridgeTestResult(null);
    const res = await testTorrentBridge(target, draftBridgeToken);
    setBridgeTesting(false);
    if (res.ok) {
      setBridgeTestResult({
        ok: true,
        text: `Connected (${res.activeTorrents ?? 0} active torrents)`,
      });
    } else {
      setBridgeTestResult({
        ok: false,
        text: res.error || 'Bridge unreachable',
      });
    }
  };

  const handleSaveGorse = (e: React.FormEvent) => {
    e.preventDefault();
    const next: GorseConfig = {
      url: draftGorseUrl.trim().replace(/\/+$/, ''),
      apiKey: draftGorseKey.trim(),
    };
    writeGorseConfig(next);
    setGorseConfig(next);
    setDraftGorseUrl(next.url);
    setDraftGorseKey(next.apiKey);
    setGorseSaved(true);
    window.setTimeout(() => setGorseSaved(false), 2000);
  };

  const handleClearGorse = () => {
    const cleared: GorseConfig = { url: '', apiKey: '' };
    writeGorseConfig(cleared);
    setGorseConfig(cleared);
    setDraftGorseUrl('');
    setDraftGorseKey('');
    setGorseSaved(false);
  };

  const selectedGenres =
    activeProfile?.preferences?.genres?.length
      ? activeProfile.preferences.genres
      : preferences.preferredGenres || [];

  const toggleGenre = (genreId: string) => {
    const next = selectedGenres.includes(genreId)
      ? selectedGenres.filter((g) => g !== genreId)
      : [...selectedGenres, genreId];

    const genreWeights: Record<string, number> = {};
    next.forEach((id) => {
      genreWeights[id] = 1;
    });

    actions.setPreferredGenres(next);
    actions.setGenreWeights(genreWeights);
    updateProfile(activeProfile?.id || 'primary', {
      preferences: {
        ...activeProfile?.preferences,
        genres: next,
        genreWeights,
        vibes: activeProfile?.preferences?.vibes || [],
      },
    });
  };

  const handleSaveDebrid = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedToken = draftToken.trim();
    const next: DebridConfig =
      draftProvider !== 'none' && cleanedToken
        ? { provider: draftProvider, token: cleanedToken }
        : { provider: 'none', token: '' };
    writeDebridConfig(next);
    setDebridConfig(next);
    setDraftProvider(next.provider);
    setDraftToken(next.token);
    setDebridSaved(true);
    window.setTimeout(() => setDebridSaved(false), 2000);
  };

  const handleDisconnectDebrid = () => {
    const cleared: DebridConfig = { provider: 'none', token: '' };
    writeDebridConfig(cleared);
    setDebridConfig(cleared);
    setDraftProvider('none');
    setDraftToken('');
    setDebridSaved(false);
  };

  const qualityOptions = [
    { value: 'auto', label: 'Auto (Recommended)' },
    { value: '4k', label: '4K Ultra HD' },
    { value: '1080p', label: '1080p Full HD' },
    { value: '720p', label: '720p HD' },
    { value: '360p', label: '360p Data Saver' },
  ];

  const langOptions = [
    { value: 'en', label: 'English' },
    { value: 'es', label: 'Spanish' },
    { value: 'fr', label: 'French' },
    { value: 'de', label: 'German' },
    { value: 'ja', label: 'Japanese' },
    { value: 'ko', label: 'Korean' },
    { value: 'zh', label: 'Chinese' },
  ];

  const serverOptions = SOURCES.map((source) => ({
    value: source.id,
    label: source.codename,
  }));

  return (
    <div className="px-4 sm:px-6 lg:px-10 py-8 md:py-12 max-w-4xl mx-auto space-y-10">
      <header className="border-b border-border pb-6">
        <h1 className="text-3xl font-bold tracking-tight text-foreground">Settings</h1>
        <p className="text-sm text-muted-foreground mt-1.5">
          Everything works automatically out of the box. Adjust preferences here anytime.
        </p>
      </header>

      {/* 1. Streaming & Sources */}
      <section className="space-y-6">
        <div className="flex items-center gap-2.5 border-b border-border pb-2.5">
          <Play size={18} className="text-primary" />
          <h2 className="text-lg font-semibold tracking-tight text-foreground">
            Streaming &amp; Sources
          </h2>
        </div>

        {/* Source Selection Mode */}
        <div className="space-y-2.5">
          <div>
            <p className="text-sm font-medium text-foreground">Source Mode</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Let NovaStream choose the best available stream automatically, or lock a preferred server.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              {
                id: 'auto' as const,
                title: 'Automatic (Recommended)',
                desc: 'Starts the fastest working stream with silent backup switching.',
              },
              {
                id: 'manual' as const,
                title: 'Manual',
                desc: 'Always start on your chosen server below.',
              },
            ].map((mode) => {
              const active = preferences.sourceSelectionMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => actions.setSourceSelectionMode(mode.id)}
                  className={cn(
                    'p-4 rounded-xl border text-left transition-colors',
                    active
                      ? 'border-primary bg-primary/10'
                      : 'border-border bg-card hover:border-foreground/30'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-foreground">{mode.title}</span>
                    {active && <Check size={15} className="text-primary shrink-0" />}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">{mode.desc}</p>
                </button>
              );
            })}
          </div>
        </div>

        {preferences.sourceSelectionMode === 'manual' && (
          <div className="max-w-sm space-y-1.5">
            <label className="block text-sm font-medium text-foreground">Preferred Server</label>
            <p className="text-xs text-muted-foreground">Used as your starting server when playing.</p>
            <Select
              value={preferences.activeSourceId}
              onChange={(e) => actions.setActiveSourceId(e.target.value)}
              options={serverOptions}
            />
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-card border border-border">
            <div>
              <p className="text-sm font-medium text-foreground">Automatic Failover</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Automatically try a backup stream if one stalls or fails.
              </p>
            </div>
            <Switch checked={preferences.autoFailover} onChange={actions.setAutoFailover} />
          </div>

          <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-card border border-border">
            <div>
              <p className="text-sm font-medium text-foreground">Auto-Play Next Episode</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Continue straight into the next episode when one ends.
              </p>
            </div>
            <Switch checked={preferences.autoPlayNext} onChange={actions.setAutoPlayNext} />
          </div>
        </div>

        <div className="max-w-sm space-y-1.5">
          <label className="block text-sm font-medium text-foreground">Preferred Quality</label>
          <p className="text-xs text-muted-foreground">
            Guides automatic stream selection when multiple resolutions are available.
          </p>
          <Select
            value={preferences.defaultQuality}
            onChange={(e) => actions.setDefaultQuality(e.target.value as Quality)}
            options={qualityOptions}
          />
        </div>

        {/* Torrents First & Debrid Streams */}
        <div className="p-5 rounded-2xl bg-card border border-border space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-sm font-semibold text-foreground">
                  Torrents First &amp; Debrid (Free Tiers Supported)
                </p>
                {hasDebrid && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500 text-[11px] font-semibold">
                    <ShieldCheck size={12} />
                    Connected
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Torrents play first automatically via built-in P2P (WebTorrent in Browser &amp; Desktop) or via your optional Debrid service for wider swarms &amp; 4K instant cache, then fall back seamlessly to streaming servers.
              </p>
            </div>
            <Switch checked={preferences.preferTorrents} onChange={actions.setPreferTorrents} />
          </div>

          <div className="flex items-center justify-between gap-4 pt-3 border-t border-border">
            <div>
              <p className="text-sm font-medium text-foreground">
                Torrents Only (Disable Embed Fallback)
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Stay strictly on Debrid, Torrent Bridge, or Browser WebRTC P2P instead of falling back to streaming servers.
              </p>
            </div>
            <Switch
              checked={preferences.torrentsOnlyMode}
              onChange={actions.setTorrentsOnlyMode}
            />
          </div>

          <form onSubmit={handleSaveDebrid} className="space-y-3 pt-3 border-t border-border">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1">
                  Provider
                </label>
                <Select
                  value={draftProvider}
                  onChange={(e) => setDraftProvider(e.target.value as DebridProvider)}
                  options={[
                    { value: 'none', label: 'None' },
                    ...DEBRID_PROVIDERS.map((p) => ({
                      value: p.id,
                      label: `${p.label} (${p.badge})`,
                    })),
                  ]}
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="debrid-api-key"
                  className="block text-xs font-medium text-muted-foreground mb-1"
                >
                  API Key
                </label>
                <input
                  id="debrid-api-key"
                  type="password"
                  value={draftToken}
                  disabled={draftProvider === 'none'}
                  onChange={(e) => setDraftToken(e.target.value)}
                  placeholder={
                    getDebridProviderMeta(draftProvider)
                      ? `Paste your ${getDebridProviderMeta(draftProvider)?.label} API key`
                      : 'Select a provider to connect'
                  }
                  className="w-full h-10 rounded-lg bg-background border border-border px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary disabled:opacity-50"
                />
              </div>
            </div>

            {getDebridProviderMeta(draftProvider) && (
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground flex-wrap">
                <span>{getDebridProviderMeta(draftProvider)?.hint}</span>
                <a
                  href={getDebridProviderMeta(draftProvider)?.keyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-foreground hover:text-primary underline underline-offset-2 shrink-0"
                >
                  <span>Get API key</span>
                  <ExternalLink size={12} />
                </a>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 flex-wrap">
              <p className="text-[11px] text-muted-foreground">
                Stored locally in your browser only — never saved to our servers.
              </p>
              <div className="flex items-center gap-2">
                {hasDebrid && (
                  <button
                    type="button"
                    onClick={handleDisconnectDebrid}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium text-red-500 hover:bg-red-500/10 transition-colors"
                  >
                    Disconnect
                  </button>
                )}
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition-opacity inline-flex items-center gap-1.5"
                >
                  {debridSaved ? (
                    <>
                      <Check size={13} />
                      <span>Saved</span>
                    </>
                  ) : (
                    <span>Save</span>
                  )}
                </button>
              </div>
            </div>
          </form>
        </div>

        {/* TCP/UDP Torrent Bridge (Self-Hosted HTTP Range Streaming) */}
        <div className="p-5 rounded-2xl bg-card border border-border space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <Server size={15} className="text-primary" />
                <p className="text-sm font-semibold text-foreground">
                  Torrent Bridge (TCP/UDP &rarr; HTTP)
                </p>
                {hasBridge && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500 text-[11px] font-semibold">
                    <Check size={12} />
                    {bridgeConfig.source === 'env' ? 'Server Env' : 'Connected'}
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Streams any standard TCP/UDP BitTorrent swarm directly into your browser without Debrid. Deploy <code className="text-foreground">torrent-bridge/</code> on Docker, Fly.io, Railway, or locally and paste its URL here (or set <code className="text-foreground">NEXT_PUBLIC_TORRENT_BRIDGE_URL</code> on Vercel).
              </p>
            </div>
          </div>

          <form onSubmit={handleSaveBridge} className="space-y-3 pt-3 border-t border-border">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="torrent-bridge-url"
                  className="block text-xs font-medium text-muted-foreground mb-1"
                >
                  Bridge URL
                </label>
                <input
                  id="torrent-bridge-url"
                  type="url"
                  value={draftBridgeUrl}
                  onChange={(e) => setDraftBridgeUrl(e.target.value)}
                  placeholder="https://your-torrent-bridge.fly.dev"
                  className="w-full h-10 rounded-lg bg-background border border-border px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
                />
              </div>

              <div>
                <label
                  htmlFor="torrent-bridge-token"
                  className="block text-xs font-medium text-muted-foreground mb-1"
                >
                  Auth Token (Optional)
                </label>
                <input
                  id="torrent-bridge-token"
                  type="password"
                  value={draftBridgeToken}
                  onChange={(e) => setDraftBridgeToken(e.target.value)}
                  placeholder="Optional token"
                  className="w-full h-10 rounded-lg bg-background border border-border px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
                />
              </div>
            </div>

            {bridgeTestResult && (
              <p
                className={cn(
                  'text-xs font-medium',
                  bridgeTestResult.ok ? 'text-emerald-500' : 'text-red-500'
                )}
              >
                {bridgeTestResult.text}
              </p>
            )}

            <div className="flex items-center justify-between gap-3 flex-wrap">
              <p className="text-[11px] text-muted-foreground">
                Priority order: Debrid (instant cache) &rarr; Torrent Bridge &rarr; Browser WebRTC P2P.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleTestBridge}
                  disabled={bridgeTesting || (!draftBridgeUrl.trim() && !bridgeConfig.url)}
                  className="px-3 py-1.5 rounded-lg border border-border text-xs font-medium text-foreground hover:bg-foreground/5 disabled:opacity-50 transition-colors"
                >
                  {bridgeTesting ? 'Testing…' : 'Test Connection'}
                </button>
                {bridgeConfig.source === 'local' && (
                  <button
                    type="button"
                    onClick={handleClearBridge}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium text-red-500 hover:bg-red-500/10 transition-colors"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition-opacity inline-flex items-center gap-1.5"
                >
                  {bridgeSaved ? (
                    <>
                      <Check size={13} />
                      <span>Saved</span>
                    </>
                  ) : (
                    <span>Save</span>
                  )}
                </button>
              </div>
            </div>
          </form>
        </div>
      </section>

      {/* 2. Taste & Personalization */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4 border-b border-border pb-2.5 flex-wrap">
          <div className="flex items-center gap-2.5">
            <Sparkles size={18} className="text-primary" />
            <h2 className="text-lg font-semibold tracking-tight text-foreground">
              Taste &amp; Personalization (Optional)
            </h2>
          </div>
          <Link
            href="/onboarding"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            <UserRound size={14} />
            <span>Customize Name &amp; Avatar</span>
          </Link>
        </div>

        <p className="text-xs text-muted-foreground">
          Toggle genres you love to sharpen recommendations on your home feed.
        </p>

        <div className="flex flex-wrap gap-2">
          {GENRE_OPTIONS.map((genre) => {
            const active = selectedGenres.includes(genre.id);
            return (
              <button
                key={genre.id}
                type="button"
                onClick={() => toggleGenre(genre.id)}
                className={cn(
                  'px-3.5 py-2 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors',
                  active
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-card text-foreground border-border hover:border-foreground/30'
                )}
              >
                {active && <Check size={12} strokeWidth={3} />}
                <span>{genre.name}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. Language & Subtitles */}
      <section className="space-y-5">
        <div className="flex items-center gap-2.5 border-b border-border pb-2.5">
          <Globe size={18} className="text-primary" />
          <h2 className="text-lg font-semibold tracking-tight text-foreground">
            Language &amp; Subtitles
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-foreground">Audio Language</label>
            <p className="text-xs text-muted-foreground">Preferred audio track language.</p>
            <Select
              value={preferences.audioLanguage}
              onChange={(e) => actions.setAudioLanguage(e.target.value)}
              options={langOptions}
            />
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-card border border-border">
              <span className="text-sm font-medium text-foreground">Always Show Subtitles</span>
              <Switch
                checked={preferences.subtitlesEnabled}
                onChange={actions.setSubtitlesEnabled}
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-foreground">Subtitle Language</label>
              <Select
                value={preferences.subtitleLanguage}
                onChange={(e) => actions.setSubtitleLanguage(e.target.value)}
                options={langOptions}
                disabled={!preferences.subtitlesEnabled}
              />
            </div>
          </div>
        </div>
      </section>

      {/* 4. Appearance */}
      <section className="space-y-5">
        <div className="flex items-center gap-2.5 border-b border-border pb-2.5">
          <Palette size={18} className="text-primary" />
          <h2 className="text-lg font-semibold tracking-tight text-foreground">Appearance</h2>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {THEME_OPTIONS.map((themeItem) => {
            const active = preferences.theme === themeItem.id;
            return (
              <button
                key={themeItem.id}
                type="button"
                onClick={() => actions.setTheme(themeItem.id)}
                className={cn(
                  'p-3.5 rounded-xl border text-left transition-colors',
                  active
                    ? 'border-primary bg-primary/10'
                    : 'border-border bg-card hover:border-foreground/30'
                )}
              >
                <div className="flex items-center gap-2.5 mb-1">
                  <span
                    className="w-4 h-4 rounded-full ring-1 ring-foreground/20 shrink-0"
                    style={{ backgroundColor: themeItem.color }}
                  />
                  <span className="text-xs font-semibold text-foreground truncate">
                    {themeItem.name}
                  </span>
                </div>
                <span className="text-[11px] text-muted-foreground pl-6 block truncate">
                  {themeItem.subtitle}
                </span>
              </button>
            );
          })}
        </div>

        <div className="max-w-md flex items-center justify-between gap-4 p-4 rounded-xl bg-card border border-border">
          <div>
            <p className="text-sm font-medium text-foreground">Visual Boost</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Subtle contrast and color enhancement during playback.
            </p>
          </div>
          <Switch
            checked={preferences.visualBoost || false}
            onChange={actions.setVisualBoost}
          />
        </div>
      </section>

      {/* 5. Advanced (collapsed by default) */}
      <details className="group rounded-2xl border border-border bg-card overflow-hidden">
        <summary className="list-none cursor-pointer px-5 py-4 flex items-center justify-between gap-4 select-none hover:bg-foreground/5 transition-colors">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal size={16} className="text-muted-foreground" />
            <span className="text-sm font-semibold text-foreground">Advanced</span>
          </div>
          <ChevronDown
            size={16}
            className="text-muted-foreground transition-transform group-open:rotate-180"
          />
        </summary>

        <div className="px-5 pb-5 pt-2 border-t border-border space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2 p-4 rounded-xl bg-background border border-border">
              <div className="flex items-center justify-between">
                <label className="text-sm font-medium text-foreground">Atmosphere Intensity</label>
                <span className="text-xs font-semibold text-primary tabular-nums">
                  {Math.round((preferences.atmosphereIntensity || 0.6) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min="0"
                max="1"
                step="0.1"
                value={preferences.atmosphereIntensity || 0.6}
                onChange={(e) => actions.setAtmosphereIntensity(parseFloat(e.target.value))}
                className="w-full accent-primary h-1.5 rounded-lg cursor-pointer"
              />
            </div>

            <div className="space-y-1.5 p-4 rounded-xl bg-background border border-border">
              <label className="block text-sm font-medium text-foreground">Buffer Strategy</label>
              <Select
                value={preferences.bufferStrategy}
                onChange={(e) =>
                  actions.setBufferStrategy(
                    e.target.value as 'standard' | 'aggressive' | 'minimal'
                  )
                }
                options={[
                  { value: 'standard', label: 'Standard (Balanced)' },
                  { value: 'aggressive', label: 'Aggressive (Pre-cache)' },
                  { value: 'minimal', label: 'Minimal (Data Saver)' },
                ]}
              />
            </div>

            <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-background border border-border">
              <div>
                <p className="text-sm font-medium text-foreground">Hardware Acceleration</p>
                <p className="text-xs text-muted-foreground">Use GPU decoding (restart required).</p>
              </div>
              <Switch
                checked={preferences.hardwareAcceleration}
                onChange={actions.setHardwareAcceleration}
              />
            </div>

            <div className="flex items-center justify-between gap-4 p-4 rounded-sm bg-background border border-border">
              <div>
                <p className="text-sm font-medium text-foreground">Diagnostics Overlay</p>
                <p className="text-xs text-muted-foreground">Show engine logs during playback.</p>
              </div>
              <Switch
                checked={preferences.diagnosticsEnabled}
                onChange={actions.setDiagnosticsEnabled}
              />
            </div>
          </div>

          {/* Optional External Recommender (Gorse) */}
          <form
            onSubmit={handleSaveGorse}
            className="p-4 rounded-sm bg-background border border-border space-y-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-sm font-medium text-foreground">
                    External Recommender (Gorse)
                  </p>
                  {hasGorse && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-xs bg-emerald-500/15 text-emerald-500 text-[10px] font-semibold">
                      <Check size={11} />
                      Connected
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Built-in SAR recommendations run automatically with zero setup. Optionally connect a self-hosted <code className="text-foreground">gorse-io/gorse</code> server.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="gorse-url"
                  className="block text-xs font-medium text-muted-foreground mb-1"
                >
                  Server URL
                </label>
                <input
                  id="gorse-url"
                  type="url"
                  value={draftGorseUrl}
                  onChange={(e) => setDraftGorseUrl(e.target.value)}
                  placeholder="https://gorse.example.com"
                  className="w-full h-9 rounded-sm bg-card border border-border px-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
                />
              </div>

              <div>
                <label
                  htmlFor="gorse-api-key"
                  className="block text-xs font-medium text-muted-foreground mb-1"
                >
                  API Key (Optional)
                </label>
                <input
                  id="gorse-api-key"
                  type="password"
                  value={draftGorseKey}
                  onChange={(e) => setDraftGorseKey(e.target.value)}
                  placeholder="Optional key"
                  className="w-full h-9 rounded-sm bg-card border border-border px-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap">
              <p className="text-[11px] text-muted-foreground">
                Stored in this browser&apos;s <code className="text-foreground">localStorage</code> only.
              </p>
              <div className="flex items-center gap-2">
                {hasGorse && (
                  <button
                    type="button"
                    onClick={handleClearGorse}
                    className="px-3 py-1.5 rounded-sm text-xs font-medium text-red-500 hover:bg-red-500/10 transition-colors"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded-sm bg-foreground text-background text-xs font-semibold hover:opacity-90 transition-opacity inline-flex items-center gap-1.5"
                >
                  {gorseSaved ? (
                    <>
                      <Check size={12} />
                      <span>Saved</span>
                    </>
                  ) : (
                    <span>Save</span>
                  )}
                </button>
              </div>
            </div>
          </form>

          <div className="pt-2 flex items-center justify-end">
            <button
              type="button"
              onClick={actions.resetAllPreferences}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-sm text-xs font-medium text-muted-foreground hover:text-red-500 hover:bg-red-500/10 transition-colors"
            >
              <RotateCcw size={14} />
              <span>Reset to Defaults</span>
            </button>
          </div>
        </div>
      </details>
    </div>
  );
}
