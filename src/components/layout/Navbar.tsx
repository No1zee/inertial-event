'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Search, Settings } from 'lucide-react';
import { useLayoutActions, useAuthStore, useActiveProfile } from '@/lib/stores';
import { OptimizedImage } from '@/components/ui/OptimizedImage';
import { NotificationDropdown } from '@/components/layout/NotificationDropdown';
import { Logo } from '@/components/ui/Logo';
import { cn } from '@/lib/utils';

const NAV_LINKS = [
  { label: 'Home', href: '/' },
  { label: 'Movies', href: '/browse/movies' },
  { label: 'Series', href: '/browse/tv-shows' },
  { label: 'Anime', href: '/browse/anime' },
  { label: 'Live TV', href: '/channels' },
  { label: 'My List', href: '/watchlist' },
];

export function Navbar() {
  const pathname = usePathname();
  const { setSearchOpen } = useLayoutActions();
  const { user } = useAuthStore();
  const activeProfile = useActiveProfile();

  const displayName = activeProfile?.name || user?.username || 'Guest';
  const avatarUrl =
    activeProfile?.avatar ||
    user?.avatar ||
    `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(displayName)}`;

  return (
    <header className="sticky top-0 z-40 w-full h-16 bg-background/85 backdrop-blur-md border-b border-white/5 px-4 sm:px-6 lg:px-10 flex items-center justify-between gap-4">
      <div className="flex items-center gap-6 min-w-0">
        <Link href="/" className="shrink-0 flex items-center" aria-label="NovaStream Home">
          <Logo size="sm" showText animated={false} />
        </Link>

        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1">
          {NAV_LINKS.map((link) => {
            const isActive =
              link.href === '/' ? pathname === '/' : pathname?.startsWith(link.href);

            return (
              <Link
                key={link.href}
                href={link.href}
                className={cn(
                  'px-3 py-1.5 rounded-full text-sm font-medium transition-colors whitespace-nowrap',
                  isActive
                    ? 'bg-white/10 text-foreground'
                    : 'text-muted-foreground hover:text-foreground hover:bg-white/5'
                )}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="flex items-center gap-2.5 h-9 px-3 sm:px-4 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-muted-foreground hover:text-foreground transition-colors"
          aria-label="Search movies and series"
          data-testid="search-button"
        >
          <Search size={16} className="shrink-0" />
          <span className="hidden sm:inline text-sm whitespace-nowrap">
            Search movies, series...
          </span>
        </button>

        <NotificationDropdown />

        <Link
          href="/settings"
          aria-label="Settings"
          title="Settings"
          className={cn(
            'w-9 h-9 rounded-full border flex items-center justify-center transition-colors shrink-0',
            pathname === '/settings'
              ? 'bg-white/10 border-primary/50 text-foreground'
              : 'bg-white/5 border-white/10 text-muted-foreground hover:text-foreground hover:bg-white/10'
          )}
        >
          <Settings size={16} />
        </Link>

        <Link
          href="/profile"
          className="w-9 h-9 rounded-full bg-surface-deep border border-white/10 overflow-hidden hover:border-primary/60 transition-colors relative shrink-0"
          aria-label={`Profile: ${displayName}`}
          title={displayName}
        >
          <OptimizedImage
            src={avatarUrl}
            alt={displayName}
            fill
            className="object-cover"
            sizes="36px"
          />
        </Link>
      </div>
    </header>
  );
}
