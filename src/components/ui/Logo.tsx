'use client';

import React from 'react';
import { Play } from 'lucide-react';
import { cn } from '@/lib/utils';

interface LogoProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  showText?: boolean;
  animated?: boolean;
}

export function Logo({ className, size = 'md', showText = true }: LogoProps) {
  const sizes = {
    sm: 'w-7 h-7',
    md: 'w-9 h-9',
    lg: 'w-12 h-12',
    xl: 'w-16 h-16',
  };

  const textSizes = {
    sm: 'text-[13px]',
    md: 'text-base',
    lg: 'text-2xl',
    xl: 'text-4xl',
  };

  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <div
        className={cn(
          'rounded-[2px] bg-primary flex items-center justify-center shrink-0',
          sizes[size]
        )}
      >
        <Play fill="white" className="w-[46%] h-[46%] text-white ml-0.5" />
      </div>

      {showText && (
        <span
          className={cn(
            'font-bold uppercase tracking-[-0.04em] text-foreground leading-none',
            textSizes[size]
          )}
        >
          NOVA<span className="text-muted-foreground font-semibold">STREAM</span>
        </span>
      )}
    </div>
  );
}
