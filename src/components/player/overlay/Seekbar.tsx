'use client';

import React, { useState, useEffect, useRef } from 'react';

interface SeekbarProps {
  currentTime: number;
  duration: number;
  onSeek: (time: number) => void;
  buffered?: number; // 0-1 or 0-duration, future proofing
  className?: string;
}

// Helper: Format Seconds to MM:SS
const formatTime = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);

  if (h > 0) {
    return `${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  }
  return `${m}:${s < 10 ? '0' : ''}${s}`;
};

export default function Seekbar({ currentTime, duration, onSeek, buffered = 0, className = '' }: SeekbarProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [localValue, setLocalValue] = useState(0);

  // safe inputs
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const safeTime = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;
  const safeBuffered = Number.isFinite(buffered) ? Math.min(1, Math.max(0, buffered)) : 0;

  // Sync local value with prop when not dragging
  useEffect(() => {
    if (!isDragging) {
      setLocalValue(safeTime);
    }
  }, [safeTime, isDragging]);

  const activeValue = isDragging ? localValue : safeTime;
  const percent = safeDuration > 0 ? Math.min(100, Math.max(0, (activeValue / safeDuration) * 100)) : 0;
  const bufferedPercent = safeBuffered * 100;

  const localValueRef = useRef(0);
  localValueRef.current = localValue;

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    if (Number.isFinite(val)) {
      setIsDragging(true);
      setLocalValue(val);
      localValueRef.current = val;
    }
  };

  const handleCommit = () => {
    setIsDragging(false);
    if (safeDuration > 0) {
      onSeek(localValueRef.current);
    }
  };

  return (
    <div className={`flex items-center gap-3 w-full group/progress ${className}`}>
      {/* Current Time */}
      <span className="text-xs font-medium text-white/80 w-12 text-right tabular-nums shrink-0">
        {formatTime(activeValue)}
      </span>

      {/* Layered Slider */}
      <div className="relative flex-1 h-5 flex items-center">
        {/* Background rail */}
        <div className="relative w-full h-1.5 group-hover/progress:h-2 transition-all rounded-full bg-white/20 overflow-hidden pointer-events-none">
          {/* Buffered bar */}
          <div
            className="absolute inset-y-0 left-0 bg-white/35 rounded-full transition-[width] duration-150"
            style={{ width: `${bufferedPercent}%` }}
          />
          {/* Played fill */}
          <div
            className="absolute inset-y-0 left-0 bg-primary rounded-full"
            style={{ width: `${percent}%` }}
          />
        </div>

        {/* Thumb indicator */}
        <div
          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white border-2 border-primary shadow-md pointer-events-none transition-transform group-hover/progress:scale-110"
          style={{ left: `${percent}%` }}
        />

        {/* Transparent accessible full-hit-area range input */}
        <input
          type="range"
          aria-label="Seek timeline"
          min={0}
          max={safeDuration || 100}
          step={0.1}
          disabled={safeDuration <= 0}
          value={Math.min(activeValue, safeDuration || 100)}
          onChange={handleChange}
          onMouseUp={handleCommit}
          onPointerUp={handleCommit}
          onTouchEnd={handleCommit}
          onKeyUp={handleCommit}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed z-10"
        />
      </div>

      {/* Duration */}
      <span className="text-xs font-medium text-white/60 w-12 tabular-nums shrink-0">{formatTime(safeDuration)}</span>
    </div>
  );
}
