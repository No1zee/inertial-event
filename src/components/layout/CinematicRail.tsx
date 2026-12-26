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
      className="md:hidden fixed bottom-0 inset-x-0 z-40 h-14 bg-background/95 backdrop-blur-sm border-t border-border swiss-hairline flex items-center justify-around px-1"
    >
      {navItems.slice(0, 3).map((item) => {
        const isActive =
          item.href === '/' ? pathname === '/' : pathname?.startsWith(item.href);

        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              'flex flex-col items-center justify-center gap-0.5 flex-1 h-full text-[10px] font-medium transition-colors border-t-2',
              isActive
                ? 'border-primary text-foreground font-semibold'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            )}
          >
            <item.icon size={18} strokeWidth={isActive ? 2.25 : 1.75} />
            <span>{item.label}</span>
          </Link>
        );
      })}

      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        className="flex flex-col items-center justify-center gap-0.5 flex-1 h-full text-[10px] font-medium text-muted-foreground hover:text-foreground transition-colors border-t-2 border-transparent"
        aria-label="Search"
      >
        <Search size={18} strokeWidth={1.75} />
        <span>Search</span>
      </button>

      {navItems.slice(3).map((item) => {
        const isActive = pathname?.startsWith(item.href);

        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(
              'flex flex-col items-center justify-center gap-0.5 flex-1 h-full text-[10px] font-medium transition-colors border-t-2',
              isActive
                ? 'border-primary text-foreground font-semibold'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            )}
          >
            <item.icon size={18} strokeWidth={isActive ? 2.25 : 1.75} />
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
};
