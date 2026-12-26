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
    <header className="sticky top-0 z-40 w-full h-14 bg-background/95 backdrop-blur-sm border-b border-border swiss-hairline px-4 sm:px-6 lg:px-10 flex items-center justify-between gap-4">
      <div className="flex items-center gap-7 h-full min-w-0">
        <Link href="/" className="shrink-0 flex items-center" aria-label="NovaStream Home">
          <Logo size="sm" showText animated={false} />
        </Link>

        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1 h-full">
          {NAV_LINKS.map((link) => {
            const isActive =
              link.href === '/' ? pathname === '/' : pathname?.startsWith(link.href);

            return (
              <Link
                key={link.href}
                href={link.href}
                className={cn(
                  'h-full px-3 flex items-center text-[13px] font-medium transition-colors whitespace-nowrap border-b-2',
                  isActive
                    ? 'border-primary text-foreground font-semibold'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                )}
              >
                {link.label}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => setSearchOpen(true)}
          className="flex items-center gap-2 h-8 px-3 rounded-sm bg-card hover:border-foreground/40 border border-border text-muted-foreground hover:text-foreground transition-colors"
          aria-label="Search movies and series"
          data-testid="search-button"
        >
          <Search size={14} className="shrink-0" />
          <span className="hidden sm:inline text-xs whitespace-nowrap">Search titles...</span>
        </button>

        <NotificationDropdown />

        <Link
          href="/settings"
          aria-label="Settings"
          title="Settings"
          className={cn(
            'w-8 h-8 rounded-sm border flex items-center justify-center transition-colors shrink-0',
            pathname === '/settings'
              ? 'bg-card border-primary text-primary'
              : 'bg-card border-border text-muted-foreground hover:text-foreground hover:border-foreground/40'
          )}
        >
          <Settings size={15} />
        </Link>

        <Link
          href="/profile"
          className="w-8 h-8 rounded-sm bg-card border border-border overflow-hidden hover:border-foreground/40 transition-colors relative shrink-0"
          aria-label={`Profile: ${displayName}`}
          title={displayName}
        >
          <OptimizedImage
            src={avatarUrl}
            alt={displayName}
            fill
            className="object-cover"
            sizes="32px"
          />
        </Link>
      </div>
    </header>
  );
}
