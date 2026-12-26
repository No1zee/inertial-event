'use client';

import React from 'react';
import { Menu, Transition } from '@headlessui/react';
import { Server, Check } from 'lucide-react';
import { useUserPreferencesStore } from '@/lib/stores/preferencesStore';
import { SOURCES } from '@/lib/config/sources';
import { cn } from '@/lib/utils';

export function SourceSwitcher() {
  const activeSourceId = useUserPreferencesStore((state) => state.activeSourceId);
  const setActiveSourceId = useUserPreferencesStore((state) => state.setActiveSourceId);
  const activeSource = SOURCES.find((s) => s.id === activeSourceId) || SOURCES[0];

  return (
    <Menu as="div" className="relative inline-block text-left">
      <Menu.Button className="inline-flex items-center gap-2 h-10 px-3.5 rounded-full bg-black/70 hover:bg-white/15 border border-white/15 backdrop-blur-md text-white transition-colors">
        <Server size={14} className="text-primary shrink-0" />
        <span className="text-xs font-semibold whitespace-nowrap max-w-[130px] truncate">
          {activeSource.codename}
        </span>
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
        <Menu.Items className="absolute right-0 mt-2 w-72 origin-top-right rounded-2xl bg-zinc-950/95 backdrop-blur-xl border border-white/15 shadow-2xl focus:outline-none p-2 z-[300]">
          <div className="px-3 py-2 border-b border-white/10 mb-1">
            <h3 className="text-xs font-bold text-white">Streaming Servers</h3>
            <p className="text-[11px] text-zinc-400">
              Switch seamlessly anytime (shortcut: S)
            </p>
          </div>

          <div className="space-y-1">
            {SOURCES.map((source) => {
              const isSelected = activeSource.id === source.id;
              return (
                <Menu.Item key={source.id}>
                  {({ active }) => (
                    <button
                      type="button"
                      onClick={() => setActiveSourceId(source.id)}
                      className={cn(
                        'w-full rounded-xl p-2.5 flex items-center gap-3 transition-colors text-left',
                        isSelected
                          ? 'bg-primary/15 border border-primary/40'
                          : active
                            ? 'bg-white/10 border border-transparent'
                            : 'border border-transparent'
                      )}
                    >
                      <span
                        className={cn(
                          'w-2 h-2 rounded-full shrink-0',
                          isSelected ? 'bg-primary' : 'bg-zinc-600'
                        )}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={cn(
                              'text-xs font-semibold truncate',
                              isSelected ? 'text-primary' : 'text-white'
                            )}
                          >
                            {source.codename}
                          </span>
                          {isSelected && <Check size={14} className="text-primary shrink-0" />}
                        </div>
                        <p className="text-[11px] text-zinc-400 mt-0.5 line-clamp-1">
                          {source.description}
                        </p>
                      </div>
                    </button>
                  )}
                </Menu.Item>
              );
            })}
          </div>
        </Menu.Items>
      </Transition>
    </Menu>
  );
}
