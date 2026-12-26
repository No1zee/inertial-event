'use client';

import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  SkipForward,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';
import { SourceSwitcher } from './controls/SourceSwitcher';
import { useUserPreferencesStore } from '@/lib/stores/preferencesStore';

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
}: PlaybackHeaderProps) {
  const router = useRouter();
  const cycleToNextSource = useUserPreferencesStore((state) => state.cycleToNextSource);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const handleNextSource = () => {
      cycleToNextSource();
    };
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };

    window.addEventListener('AG_NEXT_SOURCE', handleNextSource);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      window.removeEventListener('AG_NEXT_SOURCE', handleNextSource);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, [cycleToNextSource]);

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

  return (
    <div className="fixed top-0 left-0 right-0 z-[9999] pointer-events-none">
      {/* Subtle top readability scrim */}
      <div
        aria-hidden="true"
        className={cn(
          'absolute inset-x-0 top-0 h-28 bg-linear-to-b from-black/75 via-black/30 to-transparent transition-opacity duration-300 pointer-events-none',
          show ? 'opacity-100' : 'opacity-0'
        )}
      />

      <div
        className={cn(
          'relative max-w-[1800px] mx-auto p-4 sm:p-6 flex items-center justify-between gap-4 transition-opacity duration-300',
          show ? 'opacity-100' : 'opacity-0'
        )}
      >
        {/* Left: Back + Title + Episode Prev/Next */}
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
            <div className="min-w-0 px-3 py-1.5 rounded-full bg-black/60 border border-white/10 backdrop-blur-md">
              <div className="flex items-center gap-2 min-w-0">
                {title && (
                  <span className="text-sm font-semibold text-white truncate max-w-[180px] sm:max-w-[340px]">
                    {title}
                  </span>
                )}
                {subTitle && (
                  <span className="text-xs font-medium text-zinc-300 shrink-0">{subTitle}</span>
                )}
              </div>
            </div>
          )}

          {type !== 'movie' && (onNext || onPrev) && (
            <div className="hidden sm:flex items-center gap-1 px-1.5 py-1 rounded-full bg-black/65 border border-white/10 backdrop-blur-md">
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
        </div>

        {/* Right: Episodes + Watch Party + Next Server + Server Picker + Fullscreen */}
        <div className="flex items-center gap-2 shrink-0 pointer-events-auto">
          {type !== 'movie' && onLogClick && (
            <button
              type="button"
              onClick={onLogClick}
              className="hidden sm:inline-flex items-center h-10 px-4 rounded-full bg-black/70 hover:bg-white/15 border border-white/15 backdrop-blur-md text-xs font-semibold text-white transition-colors"
            >
              Episodes
            </button>
          )}

          {type !== 'movie' && onLoungeClick && (
            <button
              type="button"
              onClick={onLoungeClick}
              className="hidden md:inline-flex items-center h-10 px-4 rounded-full bg-black/70 hover:bg-white/15 border border-white/15 backdrop-blur-md text-xs font-semibold text-white transition-colors"
            >
              Watch Party
            </button>
          )}

          <button
            type="button"
            onClick={cycleToNextSource}
            title="Switch to next server (S)"
            className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-full bg-black/70 hover:bg-primary hover:text-black border border-white/15 backdrop-blur-md text-xs font-semibold text-white transition-colors"
          >
            <SkipForward size={14} />
            <span className="hidden sm:inline">Next Server</span>
          </button>

          <SourceSwitcher />

          <button
            type="button"
            onClick={handleToggleFullscreen}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen with NovaStream controls'}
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
