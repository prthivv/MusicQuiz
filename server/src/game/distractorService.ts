import { Track } from '../types';

export interface DistractorCandidate {
  id: string;
  title: string;
  artist: string;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_CACHE_ENTRIES = 500;
const FETCH_TIMEOUT_MS = 2500;

const artistTracksCache = new Map<string, CacheEntry<DistractorCandidate[]>>();
const relatedArtistsCache = new Map<string, CacheEntry<string[]>>();
const deezerArtistIdCache = new Map<string, CacheEntry<{ id: number; name: string } | null>>();
const inFlightArtistTracks = new Map<string, Promise<DistractorCandidate[]>>();
const inFlightRelatedArtists = new Map<string, Promise<string[]>>();
const inFlightDeezerArtistId = new Map<string, Promise<{ id: number; name: string } | null>>();

/**
 * Extract the primary artist name from a Spotify-style artist string
 * (e.g. "Drake, 21 Savage" -> "Drake", "Artist feat. Other" -> "Artist").
 */
export function extractPrimaryArtist(artist: string): string {
  const first = artist.split(/,|&|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\bx\b/i)[0] ?? artist;
  return first.trim();
}

function getCached<T>(cache: Map<string, CacheEntry<T>>, key: string): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached<T>(cache: Map<string, CacheEntry<T>>, key: string, value: T): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = FETCH_TIMEOUT_MS): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface ITunesSearchResponse {
  results?: Array<{
    trackId?: number;
    trackName?: string;
    artistName?: string;
  }>;
}

interface DeezerArtistSearchResponse {
  data?: Array<{
    id?: number;
    name?: string;
  }>;
}

interface DeezerTopTracksResponse {
  data?: Array<{
    id?: number;
    title?: string;
    artist?: { name?: string };
  }>;
}

interface DeezerRelatedArtistsResponse {
  data?: Array<{
    id?: number;
    name?: string;
  }>;
}

/**
 * Fetch top/popular tracks for an artist using iTunes Search API (reliable globally, no key)
 * and optionally Deezer /artist/{id}/top if available in the server's region.
 */
export async function fetchTracksByArtist(artistName: string): Promise<DistractorCandidate[]> {
  const primary = extractPrimaryArtist(artistName);
  const key = primary.toLowerCase();
  if (!key || key === 'unknown artist') return [];

  const cached = getCached(artistTracksCache, key);
  if (cached) return cached;

  const existing = inFlightArtistTracks.get(key);
  if (existing) return existing;

  const promise = (async () => {
    const candidates: DistractorCandidate[] = [];

    // 1. iTunes Search API (attribute=artistTerm)
    const itunesUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(primary)}&attribute=artistTerm&entity=song&limit=15`;
    const itunesData = await fetchJsonWithTimeout<ITunesSearchResponse>(itunesUrl);
    if (itunesData?.results) {
      for (const item of itunesData.results) {
        if (!item.trackName || !item.artistName) continue;
        // Ensure the returned track actually belongs to the requested artist
        const itemArtistLower = item.artistName.toLowerCase();
        if (!itemArtistLower.includes(key) && !key.includes(extractPrimaryArtist(item.artistName).toLowerCase())) {
          continue;
        }
        candidates.push({
          id: `itunes:${item.trackId ?? item.trackName}`,
          title: item.trackName,
          artist: item.artistName,
        });
      }
    }

    // 2. If iTunes returned few results, also try Deezer artist top tracks
    if (candidates.length < 6) {
      const dzArtist = await fetchDeezerArtistId(primary);
      if (dzArtist) {
        const dzTop = await fetchJsonWithTimeout<DeezerTopTracksResponse>(
          `https://api.deezer.com/artist/${dzArtist.id}/top?limit=15`
        );
        if (dzTop?.data) {
          for (const t of dzTop.data) {
            if (!t.title) continue;
            candidates.push({
              id: `deezer:${t.id ?? t.title}`,
              title: t.title,
              artist: t.artist?.name ?? dzArtist.name,
            });
          }
        }
      }
    }

    setCached(artistTracksCache, key, candidates);
    return candidates;
  })();

  inFlightArtistTracks.set(key, promise);
  try {
    return await promise;
  } finally {
    inFlightArtistTracks.delete(key);
  }
}

async function fetchDeezerArtistId(artistName: string): Promise<{ id: number; name: string } | null> {
  const key = artistName.trim().toLowerCase();
  const cached = getCached(deezerArtistIdCache, key);
  if (cached !== null) return cached;
  // Also check if cached explicitly as null (not found)
  const rawEntry = deezerArtistIdCache.get(key);
  if (rawEntry && Date.now() <= rawEntry.expiresAt) return rawEntry.value;

  const existing = inFlightDeezerArtistId.get(key);
  if (existing) return existing;

  const promise = (async () => {
    const data = await fetchJsonWithTimeout<DeezerArtistSearchResponse>(
      `https://api.deezer.com/search/artist?q=${encodeURIComponent(artistName)}&limit=3`
    );
    const first = data?.data?.[0];
    const result = first?.id && first.name ? { id: first.id, name: first.name } : null;
    setCached(deezerArtistIdCache, key, result);
    return result;
  })();

  inFlightDeezerArtistId.set(key, promise);
  try {
    return await promise;
  } finally {
    inFlightDeezerArtistId.delete(key);
  }
}

/**
 * Fetch similar/related artist names via Deezer's public /search/artist + /artist/{id}/related endpoints.
 */
export async function fetchRelatedArtists(artistName: string): Promise<string[]> {
  const primary = extractPrimaryArtist(artistName);
  const key = primary.toLowerCase();
  if (!key || key === 'unknown artist') return [];

  const cached = getCached(relatedArtistsCache, key);
  if (cached) return cached;

  const existing = inFlightRelatedArtists.get(key);
  if (existing) return existing;

  const promise = (async () => {
    const dzArtist = await fetchDeezerArtistId(primary);
    if (!dzArtist) {
      setCached(relatedArtistsCache, key, []);
      return [];
    }

    const related = await fetchJsonWithTimeout<DeezerRelatedArtistsResponse>(
      `https://api.deezer.com/artist/${dzArtist.id}/related?limit=6`
    );

    const names = (related?.data ?? [])
      .map((a) => a.name?.trim())
      .filter((n): n is string => Boolean(n && n.toLowerCase() !== key));

    setCached(relatedArtistsCache, key, names);
    return names;
  })();

  inFlightRelatedArtists.set(key, promise);
  try {
    return await promise;
  } finally {
    inFlightRelatedArtists.delete(key);
  }
}

/** Helper to convert a playlist Track into a DistractorCandidate */
export function trackToCandidate(track: Track): DistractorCandidate {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
  };
}

/** Exposed for testing */
export function clearDistractorCache(): void {
  artistTracksCache.clear();
  relatedArtistsCache.clear();
  deezerArtistIdCache.clear();
}
