'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Menu, Transition } from '@headlessui/react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  RefreshCw,
  Check,
  Magnet,
  Users,
  Settings,
  Server,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';
import { SOURCES } from '@/lib/config/sources';

interface PlaybackHeaderProps {
  show: boolean;
  title: string;
  subTitle?: string;
  type: 'movie' | 'tv' | 'anime' | 'series';
  season?: number;
  episode?: number;
  onBack?: () => void;
  onNext?: () => void;
  onPrev?: () => void;
  hasNext?: boolean;
  hasPrev?: boolean;
  onLogClick?: () => void;
  onLoungeClick?: () => void;
  onTorrentsClick?: () => void;
  torrentCount?: number;
  activeSourceId?: string;
  activeProvider?: string;
  isDirectStream?: boolean;
}

export function PlaybackHeader({
  show,
  title,
  subTitle,
  type,
  onBack,
  onNext,
  onPrev,
  hasNext,
  hasPrev,
  onLogClick,
  onLoungeClick,
  onTorrentsClick,
  torrentCount = 0,
  activeSourceId,
  activeProvider,
  isDirectStream = false,
}: PlaybackHeaderProps) {
  const router = useRouter();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showServerList, setShowServerList] = useState(false);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, []);

  const handleBack = () => {
    if (onBack) {
      onBack();
    } else if (typeof window !== 'undefined' && window.history.length <= 1) {
      router.push('/');
    } else {
      router.back();
    }
  };

  const handleToggleFullscreen = () => {
    if (typeof document === 'undefined') return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      document.documentElement.requestFullscreen().catch(() => {});
    }
  };

  const handleTryAnotherStream = () => {
    window.dispatchEvent(new CustomEvent('AG_NEXT_SOURCE'));
  };

  const handleSelectServer = (sourceId: string) => {
    window.dispatchEvent(new CustomEvent('AG_SELECT_SOURCE', { detail: { sourceId } }));
  };

  const activeSourceLabel =
    isDirectStream
      ? activeProvider || 'Direct Stream'
      : SOURCES.find((s) => s.id === activeSourceId)?.codename || SOURCES[0].codename;

  return (
    <div className="fixed top-0 left-0 right-0 z-[9999] pointer-events-none">
      {/* Subtle top readability scrim */}
      <div
        aria-hidden="true"
        className={cn(
          'absolute inset-x-0 top-0 h-24 bg-linear-to-b from-black/75 via-black/30 to-transparent transition-opacity duration-300 pointer-events-none',
          show ? 'opacity-100' : 'opacity-0'
        )}
      />

      <div
        className={cn(
          'relative max-w-[1800px] mx-auto p-4 sm:p-6 flex items-center justify-between gap-4 transition-opacity duration-300',
          show ? 'opacity-100' : 'opacity-0'
        )}
      >
        {/* Left: Back + Title + Episode Badge */}
        <div className="flex items-center gap-3 min-w-0 pointer-events-auto">
          <button
            type="button"
            onClick={handleBack}
            className="w-10 h-10 rounded-full bg-black/70 hover:bg-white text-white hover:text-black border border-white/15 backdrop-blur-md flex items-center justify-center transition-colors shrink-0"
            aria-label="Go back"
          >
            <ArrowLeft size={18} />
          </button>

          {(title || subTitle) && (
            <div className="min-w-0 flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-black/60 border border-white/10 backdrop-blur-md">
              {title && (
                <span className="text-sm font-semibold text-white truncate max-w-[170px] sm:max-w-[360px]">
                  {title}
                </span>
              )}
              {subTitle && (
                <span className="px-2 py-0.5 rounded-full bg-white/10 text-[11px] font-medium text-zinc-200 shrink-0 tabular-nums">
                  {subTitle}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Right: Series Controls + Quiet Overflow Menu + Fullscreen */}
        <div className="flex items-center gap-2 shrink-0 pointer-events-auto">
          {type !== 'movie' && (onNext || onPrev) && (
            <div className="hidden sm:flex items-center gap-0.5 px-1 py-1 rounded-full bg-black/65 border border-white/10 backdrop-blur-md">
              <button
                type="button"
                onClick={onPrev}
                disabled={!hasPrev}
                className={cn(
                  'p-1.5 rounded-full transition-colors',
                  hasPrev ? 'text-white hover:bg-white/15' : 'text-white/25 cursor-not-allowed'
                )}
                aria-label="Previous episode"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                onClick={onNext}
                disabled={!hasNext}
                className={cn(
                  'p-1.5 rounded-full transition-colors',
                  hasNext ? 'text-white hover:bg-white/15' : 'text-white/25 cursor-not-allowed'
                )}
                aria-label="Next episode"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}

          {type !== 'movie' && onLogClick && (
            <button
              type="button"
              onClick={onLogClick}
              className="hidden sm:inline-flex items-center h-10 px-4 rounded-full bg-black/70 hover:bg-white/15 border border-white/15 backdrop-blur-md text-xs font-semibold text-white transition-colors"
            >
              Episodes
            </button>
          )}

          {onTorrentsClick && (
            <button
              type="button"
              onClick={onTorrentsClick}
              title={isDirectStream ? `Active torrent: ${activeSourceLabel} (T)` : 'Open torrent streams (T)'}
              className={cn(
                'inline-flex items-center gap-2 h-10 px-3.5 rounded-full border backdrop-blur-md text-xs font-semibold transition-colors max-w-[190px] sm:max-w-[240px]',
                isDirectStream
                  ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-400/35 text-emerald-200'
                  : 'bg-black/70 hover:bg-white/15 border-white/15 text-white'
              )}
            >
              {isDirectStream ? (
                <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
              ) : (
                <Magnet size={14} className="text-primary shrink-0" />
              )}
              <span className="truncate">
                {isDirectStream ? activeProvider || 'Torrent' : 'Torrents'}
              </span>
              {!isDirectStream && torrentCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-white/10 text-[10px] font-semibold text-zinc-200 tabular-nums shrink-0">
                  {torrentCount}
                </span>
              )}
            </button>
          )}

          {/* Optional power-user menu */}
          <Menu as="div" className="relative inline-block text-left">
            <Menu.Button
              aria-label="More playback options"
              title="More playback options"
              className="w-10 h-10 rounded-full bg-black/70 hover:bg-white/15 border border-white/15 backdrop-blur-md flex items-center justify-center text-white transition-colors shrink-0"
            >
              <MoreHorizontal size={18} />
            </Menu.Button>

            <Transition
              as={React.Fragment}
              enter="transition ease-out duration-150"
              enterFrom="transform opacity-0 scale-95 -translate-y-1"
              enterTo="transform opacity-100 scale-100 translate-y-0"
              leave="transition ease-in duration-100"
              leaveFrom="transform opacity-100 scale-100 translate-y-0"
              leaveTo="transform opacity-0 scale-95 -translate-y-1"
            >
              <Menu.Items className="absolute right-0 mt-2 w-64 origin-top-right rounded-2xl bg-zinc-950/95 backdrop-blur-xl border border-white/15 shadow-2xl focus:outline-none p-1.5 z-[300] space-y-0.5">
                {onTorrentsClick && (
                  <Menu.Item>
                    {({ active }) => (
                      <button
                        type="button"
                        onClick={onTorrentsClick}
                        className={cn(
                          'w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-white transition-colors text-left',
                          active && 'bg-white/10'
                        )}
                      >
                        <Magnet size={14} className="text-primary shrink-0" />
                        <span className="flex-1">Torrent Streams</span>
                        {torrentCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-white/10 text-[10px] font-semibold text-zinc-300 tabular-nums">
                            {torrentCount}
                          </span>
                        )}
                      </button>
                    )}
                  </Menu.Item>
                )}

                <Menu.Item>
                  {({ active }) => (
                    <button
                      type="button"
                      onClick={handleTryAnotherStream}
                      className={cn(
                        'w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-white transition-colors text-left',
                        active && 'bg-white/10'
                      )}
                    >
                      <RefreshCw size={14} className="text-zinc-400 shrink-0" />
                      <span className="flex-1">Try another stream</span>
                      <span className="text-[10px] text-zinc-500">S</span>
                    </button>
                  )}
                </Menu.Item>

                <div className="px-1">
                  <button
                    type="button"
                    onClick={() => setShowServerList((prev) => !prev)}
                    className="w-full flex items-center gap-2.5 px-2 py-2 rounded-xl text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/10 transition-colors text-left"
                  >
                    <Server size={14} className="text-zinc-400 shrink-0" />
                    <span className="flex-1">Backup Servers</span>
                    <span className="text-[11px] text-zinc-500 truncate max-w-[96px]">
                      {activeSourceLabel}
                    </span>
                  </button>

                  {showServerList && (
                    <div className="mt-1 mb-1 pl-2 pr-1 space-y-0.5 border-l border-white/10 ml-3.5">
                      {SOURCES.map((source) => {
                        const isSelected = !isDirectStream && activeSourceId === source.id;
                        return (
                          <Menu.Item key={source.id}>
                            {({ active }) => (
                              <button
                                type="button"
                                onClick={() => handleSelectServer(source.id)}
                                className={cn(
                                  'w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors text-left',
                                  isSelected
                                    ? 'bg-primary/15 text-primary font-semibold'
                                    : active
                                      ? 'bg-white/10 text-white'
                                      : 'text-zinc-300'
                                )}
                              >
                                <span className="truncate">{source.codename}</span>
                                {isSelected && <Check size={13} className="shrink-0" />}
                              </button>
                            )}
                          </Menu.Item>
                        );
                      })}
                    </div>
                  )}
                </div>

                {onLoungeClick && (
                  <Menu.Item>
                    {({ active }) => (
                      <button
                        type="button"
                        onClick={onLoungeClick}
                        className={cn(
                          'w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-white transition-colors text-left',
                          active && 'bg-white/10'
                        )}
                      >
                        <Users size={14} className="text-zinc-400 shrink-0" />
                        <span>Watch Party</span>
                      </button>
                    )}
                  </Menu.Item>
                )}

                <div className="my-1 border-t border-white/10" />

                <Menu.Item>
                  {({ active }) => (
                    <Link
                      href="/settings"
                      className={cn(
                        'w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium text-zinc-200 transition-colors',
                        active && 'bg-white/10 text-white'
                      )}
                    >
                      <Settings size={14} className="text-zinc-400 shrink-0" />
                      <span>Playback Settings</span>
                    </Link>
                  )}
                </Menu.Item>
              </Menu.Items>
            </Transition>
          </Menu>

          <button
            type="button"
            onClick={handleToggleFullscreen}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            className="w-10 h-10 rounded-full bg-black/70 hover:bg-white/15 border border-white/15 backdrop-blur-md flex items-center justify-center text-white transition-colors shrink-0"
          >
            {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
      </div>
    </div>
  );
}
