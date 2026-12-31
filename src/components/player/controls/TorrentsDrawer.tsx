'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  X,
  Play,
  Copy,
  Check,
  ExternalLink,
  Loader2,
  RefreshCw,
  HardDrive,
  Users,
  Settings2,
  ShieldCheck,
  AlertCircle,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  DEBRID_PROVIDERS,
  getDebridProviderMeta,
  type DebridConfig,
  type DebridProvider,
  type DebridResolveResult,
  type TorrentItem,
} from '@/hooks/useTorrentSources';
import { isBrowserWebTorrentSupported } from '@/lib/torrent/browserTorrentEngine';
import {
  buildBridgeStreamUrl,
  getEffectiveTorrentBridgeUrl,
} from '@/lib/torrent/bridgeConfig';

interface TorrentsDrawerProps {
  show: boolean;
  onClose: () => void;
  torrents: TorrentItem[];
  isLoading: boolean;
  isFetching: boolean;
  error: string | null;
  onRefresh: () => void;
  debridConfig: DebridConfig;
  setDebridConfig: (config: DebridConfig) => void;
  hasDebrid: boolean;
  resolveDebridStream: (torrent: TorrentItem) => Promise<DebridResolveResult>;
  title?: string;
  season?: number;
  episode?: number;
}

type QualityFilter = 'ALL' | 'WEBRTC' | '4K' | '1080p' | '720p';

const QUALITY_FILTERS: QualityFilter[] = ['ALL', 'WEBRTC', '4K', '1080p', '720p'];

export function TorrentsDrawer({
  show,
  onClose,
  torrents,
  isLoading,
  isFetching,
  error,
  onRefresh,
  debridConfig,
  setDebridConfig,
  hasDebrid,
  resolveDebridStream,
  title,
  season,
  episode,
}: TorrentsDrawerProps) {
  const [qualityFilter, setQualityFilter] = useState<QualityFilter>('ALL');
  const [showDebridSetup, setShowDebridSetup] = useState(false);
  const [draftProvider, setDraftProvider] = useState<DebridProvider>(debridConfig.provider);
  const [draftToken, setDraftToken] = useState(debridConfig.token);
  const [resolvingHash, setResolvingHash] = useState<string | null>(null);
  const [statusByHash, setStatusByHash] = useState<Record<string, { kind: 'info' | 'error'; text: string }>>({});
  const [copiedHash, setCopiedHash] = useState<string | null>(null);

  const isElectron = typeof window !== 'undefined' && Boolean(window.electron);
  const hasBridge = typeof window !== 'undefined' && Boolean(getEffectiveTorrentBridgeUrl());
  const canBrowserP2P = !isElectron && isBrowserWebTorrentSupported();
  const activeMeta = getDebridProviderMeta(debridConfig.provider);
  const activeProviderLabel = activeMeta?.label || 'Debrid';
  const draftMeta = getDebridProviderMeta(draftProvider);

  const filteredTorrents = useMemo(() => {
    const base =
      qualityFilter === 'ALL'
        ? torrents
        : qualityFilter === 'WEBRTC'
          ? torrents.filter((t) => (t.webrtcSeeders || 0) > 0 || (t.webrtcPeers || 0) > 0)
          : torrents.filter((t) => t.quality === qualityFilter);
    if (!canBrowserP2P || hasDebrid || hasBridge) return base;
    return [...base].sort((a, b) => {
      const aRtc = (a.webrtcSeeders || 0) * 10 + (a.webrtcPeers || 0);
      const bRtc = (b.webrtcSeeders || 0) * 10 + (b.webrtcPeers || 0);
      return bRtc - aRtc;
    });
  }, [torrents, qualityFilter, canBrowserP2P, hasDebrid, hasBridge]);

  if (!show) return null;

  const openDebridSetup = () => {
    setDraftProvider(debridConfig.provider === 'none' ? 'torbox' : debridConfig.provider);
    setDraftToken(debridConfig.token);
    setShowDebridSetup(true);
  };

  const handleSaveDebrid = (e: React.FormEvent) => {
    e.preventDefault();
    setDebridConfig({
      provider: draftToken.trim() ? draftProvider : 'none',
      token: draftToken.trim(),
    });
    setShowDebridSetup(false);
  };

  const handleDisconnectDebrid = () => {
    setDraftProvider('none');
    setDraftToken('');
    setDebridConfig({ provider: 'none', token: '' });
    setShowDebridSetup(false);
  };

  const handleCopyMagnet = async (torrent: TorrentItem) => {
    try {
      await navigator.clipboard.writeText(torrent.magnet);
      setCopiedHash(torrent.infoHash);
      window.setTimeout(() => {
        setCopiedHash((prev) => (prev === torrent.infoHash ? null : prev));
      }, 2000);
    } catch {
      setStatusByHash((prev) => ({
        ...prev,
        [torrent.infoHash]: { kind: 'error', text: 'Could not copy magnet link.' },
      }));
    }
  };

  const handlePlayTorrent = async (torrent: TorrentItem) => {
    setStatusByHash((prev) => {
      const next = { ...prev };
      delete next[torrent.infoHash];
      return next;
    });

    // Electron Desktop: Play natively via built-in WebTorrent engine
    if (isElectron) {
      window.dispatchEvent(
        new CustomEvent('AG_PLAY_DIRECT_SOURCE', {
          detail: {
            url: torrent.magnet,
            type: 'magnet',
            quality: torrent.quality,
            provider: `${torrent.provider} P2P`,
          },
        })
      );
      onClose();
      return;
    }

    // Web without Debrid: prefer TCP/UDP Torrent Bridge when configured, else Browser WebRTC P2P
    if (!hasDebrid) {
      const bridgeStreamUrl = buildBridgeStreamUrl({
        magnet: torrent.magnet,
        season,
        episode,
        fileIdx: torrent.fileIdx,
      });

      if (bridgeStreamUrl) {
        window.dispatchEvent(
          new CustomEvent('AG_PLAY_DIRECT_SOURCE', {
            detail: {
              url: bridgeStreamUrl,
              type: 'mp4',
              quality: torrent.quality,
              provider: `${torrent.provider} Bridge · ${torrent.quality}`,
            },
          })
        );
        onClose();
        return;
      }

      if (canBrowserP2P) {
        window.dispatchEvent(
          new CustomEvent('AG_PLAY_DIRECT_SOURCE', {
            detail: {
              url: torrent.magnet,
              type: 'magnet',
              quality: torrent.quality,
              provider: `${torrent.provider} Web P2P · ${torrent.quality}`,
            },
          })
        );
        onClose();
        return;
      }

      openDebridSetup();
      setStatusByHash((prev) => ({
        ...prev,
        [torrent.infoHash]: {
          kind: 'info',
          text: 'Connect a Debrid service (free tiers available) for instant in-browser playback, or use Open Magnet.',
        },
      }));
      return;
    }

    // Web with Debrid: resolve direct HTTPS MP4/MKV stream for NativePlayer
    setResolvingHash(torrent.infoHash);
    const result = await resolveDebridStream(torrent);
    setResolvingHash(null);

    if (result.status === 'ready') {
      window.dispatchEvent(
        new CustomEvent('AG_PLAY_DIRECT_SOURCE', {
          detail: {
            url: result.url,
            type: 'mp4',
            quality: torrent.quality,
            provider: `${activeProviderLabel} · ${torrent.quality}`,
          },
        })
      );
      onClose();
    } else if (result.status === 'caching') {
      setStatusByHash((prev) => ({
        ...prev,
        [torrent.infoHash]: {
          kind: 'info',
          text: `Caching on ${activeProviderLabel} (${result.progress}%) — try another high-seed torrent or retry shortly.`,
        },
      }));
    } else {
      setStatusByHash((prev) => ({
        ...prev,
        [torrent.infoHash]: {
          kind: 'error',
          text: result.error,
        },
      }));
    }
  };

  return (
    <div
      className="fixed inset-0 z-[10000] flex justify-end bg-black/70 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        aria-label="Torrent Streams"
        className="relative w-full max-w-lg h-full bg-zinc-950 border-l border-white/10 flex flex-col shadow-2xl"
      >
        {/* Header */}
        <div className="p-5 border-b border-white/10 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-white">Ad-Free Torrent Streams</h2>
              <span className="px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[11px] font-semibold">
                {torrents.length}
              </span>
            </div>
            <p className="text-xs text-zinc-400 truncate mt-0.5">
              {title ? `${title} · ` : ''}6 ranked free indexers · Torrentio, Torz, Peerflix, TPB, Knaben, YTS/EZTV
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              disabled={isFetching}
              title="Refresh torrents"
              aria-label="Refresh torrents"
              className="p-2 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors disabled:opacity-40"
            >
              <RefreshCw size={16} className={cn(isFetching && 'animate-spin')} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close torrents drawer"
              className="p-2 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Mode / Debrid Status Strip */}
        <div className="px-5 py-3 border-b border-white/10 bg-white/[0.02]">
          {isElectron ? (
            <div className="flex items-center gap-2 text-xs text-emerald-400">
              <ShieldCheck size={15} className="shrink-0" />
              <span>Desktop P2P engine ready — click any stream to play natively, zero ads.</span>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs min-w-0">
                  <ShieldCheck
                    size={15}
                    className={cn('shrink-0', hasDebrid || hasBridge ? 'text-emerald-400' : 'text-zinc-500')}
                  />
                  <span className={cn('truncate', hasDebrid || hasBridge || canBrowserP2P ? 'text-emerald-300' : 'text-zinc-300')}>
                    {hasDebrid
                      ? `${activeProviderLabel} connected · Native HTTPS streaming`
                      : hasBridge
                        ? 'Torrent Bridge connected · Full TCP/UDP streaming'
                        : canBrowserP2P
                          ? 'Browser P2P ready (WebRTC) · Click any torrent to stream, or connect Debrid for wider swarms'
                          : 'Browser mode · Connect Debrid (free tiers) or open Magnet'}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Link
                    href="/settings"
                    className="text-[11px] font-medium text-zinc-400 hover:text-white underline underline-offset-2 whitespace-nowrap"
                  >
                    Manage in Settings
                  </Link>
                  <button
                    type="button"
                    onClick={() => (showDebridSetup ? setShowDebridSetup(false) : openDebridSetup())}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white shrink-0 transition-colors"
                  >
                    <Settings2 size={13} />
                    <span>{hasDebrid ? 'Manage' : 'Connect'}</span>
                  </button>
                </div>
              </div>

              {showDebridSetup && (
                <form
                  onSubmit={handleSaveDebrid}
                  className="p-3.5 rounded-2xl bg-zinc-900 border border-white/10 space-y-3"
                >
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    Your API key is stored only in this browser&apos;s <code className="text-zinc-200">localStorage</code> and sent directly to resolve HTTPS streams.
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {DEBRID_PROVIDERS.map((provider) => {
                      const active = draftProvider === provider.id;
                      return (
                        <button
                          key={provider.id}
                          type="button"
                          onClick={() => setDraftProvider(provider.id)}
                          className={cn(
                            'px-2.5 py-2 rounded-xl text-left border transition-colors flex items-center justify-between gap-1.5',
                            active
                              ? 'bg-primary text-white border-primary'
                              : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10'
                          )}
                        >
                          <span className="text-xs font-semibold truncate">{provider.label}</span>
                          <span
                            className={cn(
                              'text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded shrink-0',
                              active
                                ? 'bg-black/25 text-white'
                                : provider.badge === 'Free Tier'
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : provider.badge === '7-Day Trial'
                                    ? 'bg-amber-500/15 text-amber-300'
                                    : 'bg-white/10 text-zinc-400'
                            )}
                          >
                            {provider.badge}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {draftMeta && (
                    <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                      <span className="truncate">{draftMeta.hint}</span>
                      <a
                        href={draftMeta.keyUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-zinc-200 hover:text-white underline underline-offset-2 shrink-0"
                      >
                        <span>Get API key</span>
                        <ExternalLink size={10} />
                      </a>
                    </div>
                  )}
                  <input
                    type="password"
                    value={draftToken}
                    onChange={(e) => setDraftToken(e.target.value)}
                    placeholder={`Paste ${draftMeta?.label || 'Debrid'} API key`}
                    className="w-full h-10 rounded-xl bg-black/50 border border-white/15 px-3 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-primary/60"
                  />
                  <div className="flex items-center justify-between gap-2">
                    {hasDebrid ? (
                      <button
                        type="button"
                        onClick={handleDisconnectDebrid}
                        className="text-xs font-medium text-red-400 hover:text-red-300"
                      >
                        Disconnect
                      </button>
                    ) : (
                      <span />
                    )}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowDebridSetup(false)}
                        className="px-3 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-white"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={!draftToken.trim()}
                        className="px-4 py-1.5 rounded-lg bg-white hover:bg-zinc-200 disabled:opacity-40 text-black text-xs font-bold"
                      >
                        Save Key
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Quality Filter Pills */}
        <div className="px-5 py-3 flex items-center gap-2 overflow-x-auto border-b border-white/5">
          {QUALITY_FILTERS.map((q) => {
            const count =
              q === 'ALL'
                ? torrents.length
                : q === 'WEBRTC'
                  ? torrents.filter((t) => (t.webrtcSeeders || 0) > 0 || (t.webrtcPeers || 0) > 0).length
                  : torrents.filter((t) => t.quality === q).length;
            const active = qualityFilter === q;
            const label = q === 'ALL' ? 'All' : q === 'WEBRTC' ? 'Web P2P' : q;
            return (
              <button
                key={q}
                type="button"
                onClick={() => setQualityFilter(q)}
                className={cn(
                  'px-3 py-1.5 rounded-full text-xs font-semibold transition-colors border shrink-0',
                  active
                    ? q === 'WEBRTC'
                      ? 'bg-emerald-500 text-black border-emerald-500'
                      : 'bg-primary text-black border-primary'
                    : q === 'WEBRTC' && count > 0
                      ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/20'
                      : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10 hover:text-white'
                )}
              >
                {label} {count > 0 && <span className="opacity-70 ml-0.5 tabular-nums">{count}</span>}
              </button>
            );
          })}
        </div>

        {/* Torrent List */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-20 text-zinc-400 gap-3">
              <Loader2 className="w-7 h-7 animate-spin text-primary" />
              <span className="text-xs font-medium">Searching 6 live torrent indexers...</span>
            </div>
          ) : error ? (
            <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-300 text-xs flex items-start gap-2.5">
              <AlertCircle size={16} className="shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          ) : filteredTorrents.length === 0 ? (
            <div className="py-16 text-center space-y-2">
              <p className="text-sm font-semibold text-zinc-300">No torrents found</p>
              <p className="text-xs text-zinc-500">
                {qualityFilter === 'WEBRTC'
                  ? 'No WebRTC browser-seeded swarms found right now — try All with a Torrent Bridge or Debrid key.'
                  : qualityFilter !== 'ALL'
                    ? `No ${qualityFilter} streams indexed — try selecting All.`
                    : 'Try the backup streaming servers instead, or refresh.'}
              </p>
            </div>
          ) : (
            filteredTorrents.map((torrent) => {
              const isResolving = resolvingHash === torrent.infoHash;
              const rowStatus = statusByHash[torrent.infoHash];
              const isCopied = copiedHash === torrent.infoHash;

              return (
                <div
                  key={torrent.infoHash}
                  className="p-3.5 rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/10 transition-colors space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            'px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide',
                            torrent.quality === '4K'
                              ? 'bg-amber-500/20 text-amber-300'
                              : torrent.quality === '1080p'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-white/10 text-zinc-300'
                          )}
                        >
                          {torrent.quality}
                        </span>
                        {torrent.codec && (
                          <span className="px-2 py-0.5 rounded-md bg-white/10 text-zinc-200 text-[10px] font-semibold">
                            {torrent.codec}
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-md bg-white/5 text-zinc-400 text-[10px] font-medium">
                          {torrent.provider}
                        </span>
                        {((torrent.webrtcSeeders || 0) > 0 || (torrent.webrtcPeers || 0) > 0) && (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 text-[10px] font-semibold">
                            Web P2P · {torrent.webrtcSeeders || torrent.webrtcPeers}
                          </span>
                        )}
                      </div>

                      <p className="text-xs font-medium text-white line-clamp-2 break-words">
                        {torrent.title}
                      </p>

                      <div className="flex items-center gap-3 text-[11px] text-zinc-400 tabular-nums">
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <Users size={11} />
                          {torrent.seeders} seeders
                        </span>
                        {torrent.size && (
                          <span className="inline-flex items-center gap-1">
                            <HardDrive size={11} />
                            {torrent.size}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handlePlayTorrent(torrent)}
                      disabled={isResolving}
                      className="h-9 px-3.5 rounded-xl bg-white hover:bg-primary text-black text-xs font-bold inline-flex items-center gap-1.5 shrink-0 transition-colors disabled:opacity-60"
                    >
                      {isResolving ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <Play size={13} className="fill-black" />
                      )}
                      <span>
                        {isElectron
                          ? 'Stream P2P'
                          : hasDebrid
                            ? 'Play'
                            : hasBridge
                              ? 'Play via Bridge'
                              : canBrowserP2P
                                ? 'Stream P2P'
                                : 'Stream'}
                      </span>
                    </button>
                  </div>

                  {/* Secondary Actions: Open Magnet / Copy */}
                  <div className="flex items-center gap-2 pt-1 border-t border-white/5">
                    <a
                      href={torrent.magnet}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-medium text-zinc-300 hover:text-white transition-colors"
                    >
                      <ExternalLink size={12} />
                      <span>Open Magnet</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => handleCopyMagnet(torrent)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-medium text-zinc-300 hover:text-white transition-colors"
                    >
                      {isCopied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                      <span>{isCopied ? 'Copied' : 'Copy Magnet'}</span>
                    </button>
                  </div>

                  {rowStatus && (
                    <div
                      className={cn(
                        'flex items-center justify-between gap-2 text-[11px] leading-snug px-2.5 py-1.5 rounded-lg',
                        rowStatus.kind === 'error'
                          ? 'bg-red-500/10 text-red-300'
                          : 'bg-white/5 text-zinc-300'
                      )}
                    >
                      <span>{rowStatus.text}</span>
                      {hasDebrid && hasBridge && (
                        <button
                          type="button"
                          onClick={() => {
                            const url = buildBridgeStreamUrl({
                              magnet: torrent.magnet,
                              season,
                              episode,
                              fileIdx: torrent.fileIdx,
                            });
                            if (!url) return;
                            window.dispatchEvent(
                              new CustomEvent('AG_PLAY_DIRECT_SOURCE', {
                                detail: {
                                  url,
                                  type: 'mp4',
                                  quality: torrent.quality,
                                  provider: `${torrent.provider} Bridge · ${torrent.quality}`,
                                },
                              })
                            );
                            onClose();
                          }}
                          className="shrink-0 px-2.5 py-1 rounded-md bg-white/15 hover:bg-primary text-white hover:text-black font-semibold transition-colors"
                        >
                          Play via Bridge
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
