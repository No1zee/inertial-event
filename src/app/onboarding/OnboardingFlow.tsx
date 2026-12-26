'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Check, Sparkles } from 'lucide-react';
import { usePreferencesActions } from '@/lib/stores/preferencesStore';
import { useProfileActions } from '@/lib/stores/localDataStore';
import { Button } from '@/components/ui/button';
import { OptimizedImage } from '@/components/ui/OptimizedImage';
import { cn } from '@/lib/utils';

const GENRES = [
  { id: 'action', name: 'Action', icon: '💥' },
  { id: 'sci-fi', name: 'Sci-Fi', icon: '🛸' },
  { id: 'thriller', name: 'Thriller', icon: '🔪' },
  { id: 'drama', name: 'Drama', icon: '🎭' },
  { id: 'comedy', name: 'Comedy', icon: '😂' },
  { id: 'anime', name: 'Anime', icon: '🗾' },
  { id: 'horror', name: 'Horror', icon: '👻' },
  { id: 'documentary', name: 'Docs', icon: '📽️' },
  { id: 'fantasy', name: 'Fantasy', icon: '🧙' },
  { id: 'crime', name: 'Crime', icon: '🕵️' },
  { id: 'k-drama', name: 'K-Drama', icon: '🇰🇷' },
  { id: 'romance', name: 'Romance', icon: '❤️' },
];

const VIBES = [
  { id: 'high-energy', name: 'High Energy' },
  { id: 'chilled', name: 'Chilled Out' },
  { id: 'thought-provoking', name: 'Thought-Provoking' },
  { id: 'dark-gritty', name: 'Dark & Gritty' },
  { id: 'lighthearted', name: 'Lighthearted' },
  { id: 'epic', name: 'Epic & Grand' },
];

const AVATARS = [
  { seed: 'Felix', color: 'b6e3f4' },
  { seed: 'Aneka', color: 'c0aede' },
  { seed: 'Caleb', color: 'd1d4f9' },
  { seed: 'Buddy', color: 'ffd5dc' },
  { seed: 'Jasper', color: 'ffebae' },
  { seed: 'Lucky', color: 'c1f4e5' },
].map((a) => `https://api.dicebear.com/7.x/bottts-neutral/svg?seed=${a.seed}&backgroundColor=${a.color}`);

export function OnboardingFlow() {
  const router = useRouter();
  const [profileName, setProfileName] = useState('');
  const [selectedAvatar, setSelectedAvatar] = useState(AVATARS[0]);
  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);
  const [selectedVibes, setSelectedVibes] = useState<string[]>([]);

  const {
    setHasCompletedOnboarding,
    setPreferredGenres,
    setGenreWeights,
    setPreferredVibes,
  } = usePreferencesActions();
  const { setActiveProfile, updateProfile } = useProfileActions();

  const toggleGenre = (id: string) => {
    setSelectedGenres((prev) =>
      prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id]
    );
  };

  const toggleVibe = (id: string) => {
    setSelectedVibes((prev) =>
      prev.includes(id) ? prev.filter((v) => v !== id) : [...prev, id]
    );
  };

  const handleSkip = () => {
    setHasCompletedOnboarding(true);
    router.push('/');
  };

  const handleStartWatching = () => {
    const genreWeights: Record<string, number> = {};
    selectedGenres.forEach((id) => {
      genreWeights[id] = 1;
    });

    const trimmedName = profileName.trim();
    updateProfile('primary', {
      ...(trimmedName ? { name: trimmedName } : {}),
      avatar: selectedAvatar,
      preferences: {
        genres: selectedGenres,
        genreWeights,
        vibes: selectedVibes,
      },
    });
    setActiveProfile('primary');
    setPreferredGenres(selectedGenres);
    setGenreWeights(genreWeights);
    setPreferredVibes(selectedVibes);
    setHasCompletedOnboarding(true);
    router.push('/');
  };

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-background p-4 sm:p-6">
      <div className="w-full max-w-2xl rounded-3xl bg-zinc-950/90 border border-white/10 p-6 sm:p-10 shadow-2xl space-y-8">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
              <Sparkles size={14} />
              <span>Quick Setup · All Optional</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
              Personalize NovaStream
            </h1>
            <p className="text-sm text-zinc-400">
              Pick a few favorites to sharpen your feed, or jump straight in.
            </p>
          </div>
          <button
            type="button"
            onClick={handleSkip}
            className="text-xs font-semibold text-zinc-400 hover:text-white transition-colors shrink-0 px-3 py-1.5 rounded-full hover:bg-white/5"
          >
            Skip
          </button>
        </div>

        {/* Name & Avatar */}
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-4 sm:items-center">
            <div className="flex-1 space-y-1.5">
              <label htmlFor="onboarding-name" className="text-xs font-semibold text-zinc-400">
                Display Name
              </label>
              <input
                id="onboarding-name"
                type="text"
                maxLength={24}
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="Your name (optional)"
                className="w-full h-11 rounded-xl bg-white/5 border border-white/10 px-4 text-sm font-medium text-white placeholder:text-zinc-500 focus:outline-none focus:border-primary/60 transition-colors"
              />
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-zinc-400 block">Avatar</span>
              <div className="flex items-center gap-2">
                {AVATARS.map((avatar, i) => {
                  const isSelected = selectedAvatar === avatar;
                  return (
                    <button
                      key={avatar}
                      type="button"
                      onClick={() => setSelectedAvatar(avatar)}
                      aria-label={`Select avatar ${i + 1}`}
                      className={cn(
                        'relative w-10 h-10 rounded-full overflow-hidden border-2 transition-all shrink-0',
                        isSelected
                          ? 'border-primary scale-105'
                          : 'border-white/10 opacity-75 hover:opacity-100 hover:border-white/30'
                      )}
                    >
                      <OptimizedImage
                        src={avatar}
                        alt={`Avatar ${i + 1}`}
                        fill
                        className="object-cover"
                        sizes="40px"
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Favorite Genres */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-300">Favorite Genres</span>
            {selectedGenres.length > 0 && (
              <span className="text-xs text-primary font-medium">
                {selectedGenres.length} selected
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {GENRES.map((genre) => {
              const isSelected = selectedGenres.includes(genre.id);
              return (
                <button
                  key={genre.id}
                  type="button"
                  onClick={() => toggleGenre(genre.id)}
                  className={cn(
                    'h-10 px-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 transition-colors',
                    isSelected
                      ? 'bg-primary text-black border-primary'
                      : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10 hover:text-white'
                  )}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <span>{genre.icon}</span>
                    <span>{genre.name}</span>
                  </span>
                  {isSelected && <Check size={13} strokeWidth={3} className="shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Mood / Vibe */}
        <div className="space-y-3">
          <span className="text-xs font-semibold text-zinc-300 block">Mood</span>
          <div className="flex flex-wrap gap-2">
            {VIBES.map((vibe) => {
              const isSelected = selectedVibes.includes(vibe.id);
              return (
                <button
                  key={vibe.id}
                  type="button"
                  onClick={() => toggleVibe(vibe.id)}
                  className={cn(
                    'px-3.5 py-2 rounded-full border text-xs font-semibold flex items-center gap-1.5 transition-colors',
                    isSelected
                      ? 'bg-white text-black border-white'
                      : 'bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10 hover:text-white'
                  )}
                >
                  {isSelected && <Check size={12} strokeWidth={3} />}
                  <span>{vibe.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-3 pt-2 border-t border-white/10">
          <Button
            type="button"
            variant="outline"
            onClick={handleSkip}
            className="h-11 px-5 rounded-xl border-white/15 bg-transparent text-zinc-300 hover:bg-white/5 hover:text-white font-semibold"
          >
            Skip for now
          </Button>
          <Button
            type="button"
            onClick={handleStartWatching}
            className="h-11 px-6 rounded-xl bg-white hover:bg-zinc-200 text-black font-bold flex items-center justify-center gap-2"
          >
            <span>Start Watching</span>
            <ArrowRight size={16} />
          </Button>
        </div>
      </div>
    </div>
  );
}
