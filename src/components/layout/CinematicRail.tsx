'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Home, Film, Tv, Search, Bookmark } from 'lucide-react';
import { useLayoutActions } from '@/lib/stores/uiStore';
import { cn } from '@/lib/utils';

export const CinematicRail: React.FC = () => {
  const pathname = usePathname();
  const { setSearchOpen } = useLayoutActions();

  if (pathname?.startsWith('/watch')) return null;

  const navItems = [
    { label: 'Home', icon: Home, href: '/' },
    { label: 'Movies', icon: Film, href: '/browse/movies' },
    { label: 'Series', icon: Tv, href: '/browse/tv-shows' },
    { label: 'My List', icon: Bookmark, href: '/watchlist' },
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      className="md:hidden fixed bottom-0 inset-x-0 z-40 h-16 bg-background/95 backdrop-blur-md border-t border-white/10 flex items-center justify-around px-2"
    >
      {navItems.slice(0, 3).map((item) => {
        const isActive =
          item.href === '/' ? pathname === '/' : pathname?.startsWith(item.href);

        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              'flex flex-col items-center justify-center gap-1 flex-1 h-full text-[11px] font-medium transition-colors',
              isActive ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <item.icon size={20} strokeWidth={isActive ? 2.25 : 1.75} />
            <span>{item.label}</span>
          </Link>
        );
      })}

      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        className="flex flex-col items-center justify-center gap-1 flex-1 h-full text-[11px] font-medium text-muted-foreground hover:text-foreground transition-colors"
        aria-label="Search"
      >
        <Search size={20} strokeWidth={1.75} />
        <span>Search</span>
      </button>

      {navItems.slice(3).map((item) => {
        const isActive = pathname?.startsWith(item.href);

        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              'flex flex-col items-center justify-center gap-1 flex-1 h-full text-[11px] font-medium transition-colors',
              isActive ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <item.icon size={20} strokeWidth={isActive ? 2.25 : 1.75} />
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
};
