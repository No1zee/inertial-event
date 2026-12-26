export type StreamingSource = {
  id: string;
  codename: string;
  technicalName: string;
  baseUrl: string;
  stability: 'stable' | 'experimental' | 'backup';
  type: 'iframe' | 'native';
  description: string;
};

export const THEME_ACCENT_HEX: Record<string, string> = {
  Nova: '#f01828',
  ocean: '#0ea5e9',
  cyberpunk: '#ff00bb',
  oled: '#ffffff',
  heritage: '#ffb700',
  aurora: '#10b981',
  titanium: '#94a3b8',
  ghost: '#f01828',
};

export function getThemeAccentHex(theme?: string): string {
  return (theme && THEME_ACCENT_HEX[theme]) || THEME_ACCENT_HEX.Nova;
}

export function getVidFastStyleConfig(accentHex: string): {
  variables: Record<string, string>;
  css: string;
} {
  return {
    variables: {
      primary: accentHex,
      accent: accentHex,
      'controls-color': '#f4f4f5',
      'progress-height': '4px',
      'progress-rail': 'rgba(255,255,255,0.2)',
      'menu-background': 'rgba(10,10,12,0.96)',
      'menu-color': '#f4f4f5',
      'menu-radius': '14px',
      'button-radius': '9999px',
      'loader-color': accentHex,
    },
    css: [
      'body, html { background: #000 !important; font-family: Outfit, Inter, system-ui, sans-serif !important; }',
      '.title, .player-title, .brand-logo, [class*="watermark"], [class*="brand"] { display: none !important; }',
    ].join(' '),
  };
}

export const KNOWN_EMBED_ORIGINS = new Set<string>([
  'https://vidlink.pro',
  'https://vidfast.pro',
  'https://vidfast.vc',
  'https://vidsrc.to',
  'https://vidsrc.sh',
  'https://vidsrc.su',
  'https://embed.smashystream.com',
  'https://anyembed.xyz',
]);

export const SOURCES: StreamingSource[] = [
  {
    id: 'vidlink',
    codename: 'Nova Prime',
    technicalName: 'VidLink Pro',
    baseUrl: 'https://vidlink.pro',
    stability: 'stable',
    type: 'iframe',
    description: 'Primary theme-matched stream with progress sync and clean controls.',
  },
  {
    id: 'vidfast',
    codename: 'Nova Fast',
    technicalName: 'VidFast',
    baseUrl: 'https://vidfast.pro',
    stability: 'stable',
    type: 'iframe',
    description: 'Custom-styled HD stream matching your active NovaStream theme.',
  },
  {
    id: 'vidsrc-to',
    codename: 'Nova Stream 1',
    technicalName: 'VidSrc TO',
    baseUrl: 'https://vidsrc.to',
    stability: 'stable',
    type: 'iframe',
    description: 'Low-latency mirror with broad movie and series coverage.',
  },
  {
    id: 'vidsrc-sh',
    codename: 'Nova Stream 2',
    technicalName: 'VidSrc SH',
    baseUrl: 'https://vidsrc.sh',
    stability: 'stable',
    type: 'iframe',
    description: 'Reliable HD backup mirror (canonical VidSrc.me host).',
  },
  {
    id: 'vidsrc-su',
    codename: 'Nova Stream 3',
    technicalName: 'VidSrc SU',
    baseUrl: 'https://vidsrc.su',
    stability: 'backup',
    type: 'iframe',
    description: 'Secondary mirror when primary streams are busy.',
  },
  {
    id: 'smashystream',
    codename: 'Nova Archive',
    technicalName: 'SmashyStream',
    baseUrl: 'https://embed.smashystream.com',
    stability: 'backup',
    type: 'iframe',
    description: 'Multi-host archive fallback for older or niche titles.',
  },
];

export interface EmbedUrlParams {
  tmdbId: string;
  type: 'movie' | 'tv' | 'anime' | 'series';
  season?: string | number;
  episode?: string | number;
  animeEndpoint?: string | null;
  theme?: string;
  startAt?: number;
}

export function buildEmbedUrl(sourceId: string, params: EmbedUrlParams): string {
  const { tmdbId, type, season = 1, episode = 1, animeEndpoint, theme, startAt } = params;
  const cleanId = String(tmdbId).replace(/^(tmdb_|tv_|movie_|series_)/, '');
  const source = SOURCES.find((s) => s.id === sourceId) || SOURCES[0];
  const isMovie = type === 'movie';
  const accentHex = getThemeAccentHex(theme);
  const accentBare = accentHex.replace(/^#/, '');
  const resumeSec = startAt && startAt > 5 ? Math.floor(startAt) : 0;

  switch (source.id) {
    case 'vidlink': {
      let endpoint = '';
      if (isMovie) {
        endpoint = `/movie/${cleanId}`;
      } else if (type === 'anime') {
        endpoint = animeEndpoint || `/tv/${cleanId}/${season}/${episode}`;
      } else {
        endpoint = `/tv/${cleanId}/${season}/${episode}`;
      }
      const query = new URLSearchParams({
        primaryColor: accentBare,
        secondaryColor: '141414',
        iconColor: 'ffffff',
        icons: 'default',
        player: 'default',
        title: 'false',
        poster: 'false',
        autoplay: 'true',
        nextbutton: 'false',
      });
      if (type === 'anime') query.set('fallback', 'true');
      if (resumeSec > 0) query.set('startAt', String(resumeSec));
      return `${source.baseUrl}${endpoint}?${query.toString()}`;
    }
    case 'vidfast': {
      const path = isMovie ? `/movie/${cleanId}` : `/tv/${cleanId}/${season}/${episode}`;
      const style = getVidFastStyleConfig(accentHex);
      const { primary: _primary, ...extraVars } = style.variables;
      const query = new URLSearchParams({
        theme: accentBare,
        autoPlay: 'true',
        title: 'false',
        poster: 'false',
        nextButton: 'false',
        autoNext: 'false',
        hideServer: 'true',
        vars: JSON.stringify(extraVars),
      });
      if (resumeSec > 0) query.set('startAt', String(resumeSec));
      return `${source.baseUrl}${path}?${query.toString()}`;
    }
    case 'vidsrc-to':
    case 'vidsrc-sh':
    case 'vidsrc-su': {
      const path = isMovie ? `/embed/movie/${cleanId}` : `/embed/tv/${cleanId}/${season}/${episode}`;
      const query = new URLSearchParams({
        autoplay: '1',
        color: accentBare,
      });
      return `${source.baseUrl}${path}?${query.toString()}`;
    }
    case 'smashystream': {
      if (isMovie) {
        return `${source.baseUrl}/playere.php?tmdb=${cleanId}`;
      }
      return `${source.baseUrl}/playere.php?tmdb=${cleanId}&season=${season}&episode=${episode}`;
    }
    default: {
      const path = isMovie ? `/movie/${cleanId}` : `/tv/${cleanId}/${season}/${episode}`;
      return `${SOURCES[0].baseUrl}${path}?autoplay=true&primaryColor=${accentBare}`;
    }
  }
}
