import fs from 'fs';
import path from 'path';

interface CacheItem {
  value: unknown;
  expires: number;
}

class PersistentCache {
  private cache: Map<string, CacheItem> = new Map();
  private cacheDir: string;
  private cacheFile: string;
  private maxEntries: number;
  private dirty = false;
  private saving = false;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(maxEntries = 1000) {
    this.maxEntries = maxEntries;
    this.cacheDir = path.join(process.cwd(), '.cache');
    this.cacheFile = path.join(this.cacheDir, 'app-cache.json');
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.cacheDir)) {
        fs.mkdirSync(this.cacheDir, { recursive: true });
      }
      if (fs.existsSync(this.cacheFile)) {
        const data = fs.readFileSync(this.cacheFile, 'utf-8');
        const parsed = JSON.parse(data);
        const now = Date.now();
        for (const [key, item] of Object.entries(parsed)) {
          const cacheItem = item as CacheItem;
          if (cacheItem.expires > now) {
            this.cache.set(key, cacheItem);
          }
        }
        console.log('[Cache] Loaded', this.cache.size, 'items from disk');
      }
    } catch (err) {
      console.error('[Cache] Load error:', err);
    }
  }

  private pruneExpired(now = Date.now()): void {
    for (const [key, item] of this.cache.entries()) {
      if (now > item.expires) {
        this.cache.delete(key);
        this.dirty = true;
      }
    }
  }

  private enforceMaxEntries(): void {
    if (this.cache.size < this.maxEntries) return;
    this.pruneExpired();
    while (this.cache.size >= this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      this.cache.delete(oldestKey);
    }
  }

  private persist(): void {
    if (!this.dirty) return;

    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
    }

    this.saveTimer = setTimeout(() => {
      void this.flushToDisk();
    }, 5000);
  }

  private async flushToDisk(): Promise<void> {
    if (this.saving || !this.dirty) return;

    this.saving = true;
    this.dirty = false;
    try {
      this.pruneExpired();
      const obj: Record<string, CacheItem> = {};
      this.cache.forEach((value, key) => {
        obj[key] = value;
      });
      await fs.promises.mkdir(this.cacheDir, { recursive: true });
      await fs.promises.writeFile(this.cacheFile, JSON.stringify(obj), 'utf-8');
      console.log('[Cache] Persisted', this.cache.size, 'items to disk');
    } catch (err) {
      this.dirty = true;
      console.error('[Cache] Save error:', err);
    } finally {
      this.saving = false;
      if (this.dirty) {
        this.persist();
      }
    }
  }

  set(key: string, value: unknown, ttlSeconds: number = 3600): void {
    if (!this.cache.has(key)) {
      this.enforceMaxEntries();
    } else {
      // Refresh insertion order on overwrite
      this.cache.delete(key);
    }
    const expires = Date.now() + ttlSeconds * 1000;
    this.cache.set(key, { value, expires });
    this.dirty = true;
    this.persist();
  }

  get(key: string): unknown | null {
    const item = this.cache.get(key);
    if (!item) return null;

    if (Date.now() > item.expires) {
      this.cache.delete(key);
      this.dirty = true;
      this.persist();
      return null;
    }

    return item.value;
  }

  has(key: string): boolean {
    return this.get(key) !== null;
  }

  delete(key: string): void {
    if (this.cache.delete(key)) {
      this.dirty = true;
      this.persist();
    }
  }

  clear(): void {
    this.cache.clear();
    this.dirty = true;
    this.persist();
  }

  getStats(): { size: number; keys: string[] } {
    return {
      size: this.cache.size,
      keys: Array.from(this.cache.keys()),
    };
  }
}

export const cache = new PersistentCache();