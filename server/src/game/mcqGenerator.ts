import { Track, MCQOption } from '../types';
import {
  DistractorCandidate,
  extractPrimaryArtist,
  fetchRelatedArtists,
  fetchTracksByArtist,
  trackToCandidate,
} from './distractorService';

/** Fisher-Yates shuffle (in-place) */
function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Normalize a track title for duplicate detection so variants like
 * "Song", "Song - 2011 Remastered", "Song (Live)", and "Song (feat. Artist)"
 * are treated as the same song.
 */
export function normalizeTitle(title: string): string {
  const originalLower = title.toLowerCase();

  let cleaned = originalLower
    // Remove "(feat. ...)" / "[ft. ...]" / "(featuring ...)"
    .replace(/[\(\[]\s*(?:feat\.?|ft\.?|featuring)\b[^\)\]]*[\)\]]/gi, ' ')
    // Remove trailing "feat. ..." / "ft. ..." / "featuring ..."
    .replace(/\s+(?:feat\.?|ft\.?|featuring)\b.*$/gi, ' ')
    // Remove parenthetical/bracketed edition/version tags
    .replace(
      /[\(\[][^\)\]]*\b(?:remaster(?:ed)?|live|version|edit|mix|acoustic|demo|deluxe|mono|stereo|explicit|clean|bonus|radio|instrumental|anniversary|edition|\d{4})\b[^\)\]]*[\)\]]/gi,
      ' '
    )
    // Remove dash-separated suffixes like "- 2011 Remastered" or "- Live at Wembley"
    .replace(
      /\s+[-–—]\s+.*\b(?:remaster(?:ed)?|live|version|edit|mix|acoustic|demo|deluxe|mono|stereo|radio|instrumental|anniversary|edition|\d{4})\b.*$/gi,
      ' '
    )
    // Remove standalone edition keywords and years
    .replace(
      /\b(?:remaster(?:ed)?|live|version|edit|acoustic|demo|deluxe|mono|stereo)\b/gi,
      ' '
    )
    .replace(/\b(?:19|20)\d{2}\b/g, ' ')
    // Strip punctuation and collapse whitespace
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Guard against titles that are literally a year or keyword (e.g. "1999", "Live")
  if (!cleaned) {
    cleaned = originalLower
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  return cleaned;
}

interface TitleStyle {
  hasFeat: boolean;
  hasParen: boolean;
  length: number;
}

function getTitleStyle(title: string): TitleStyle {
  return {
    hasFeat: /(?:^|[\s\(\[])(?:feat\.?|ft\.?|featuring)\b/i.test(title),
    hasParen: /[\(\[]/.test(title),
    length: title.length,
  };
}

/**
 * Filter out duplicates / normalized-title matches and rank candidates
 * by how closely their title style & length match the correct track.
 */
function pickFromPool(
  candidates: DistractorCandidate[],
  correctTrack: Track,
  seenNormalized: Set<string>,
  needed: number
): DistractorCandidate[] {
  if (needed <= 0 || candidates.length === 0) return [];

  const correctStyle = getTitleStyle(correctTrack.title);
  const unique: DistractorCandidate[] = [];

  for (const c of candidates) {
    const norm = normalizeTitle(c.title);
    if (!norm || seenNormalized.has(norm)) continue;
    seenNormalized.add(norm);
    unique.push(c);
  }

  const scored = unique.map((c) => {
    const style = getTitleStyle(c.title);
    let penalty = Math.abs(style.length - correctStyle.length);
    if (style.hasFeat !== correctStyle.hasFeat) penalty += 50;
    if (style.hasParen !== correctStyle.hasParen) penalty += 15;
    // Small random jitter so rounds remain varied among equally good distractors
    penalty += Math.random() * 6;
    return { candidate: c, penalty };
  });

  scored.sort((a, b) => a.penalty - b.penalty);
  return scored.slice(0, needed).map((s) => s.candidate);
}

export interface SmartMCQDeps {
  fetchTracksByArtist: (artistName: string) => Promise<DistractorCandidate[]>;
  fetchRelatedArtists: (artistName: string) => Promise<string[]>;
}

const defaultDeps: SmartMCQDeps = {
  fetchTracksByArtist,
  fetchRelatedArtists,
};

/**
 * Tiered smart MCQ distractor generator:
 *  Tier 1: Same artist (from playlist + iTunes/Deezer)
 *  Tier 2: Related artists (Deezer related -> iTunes/Deezer tracks)
 *  Tier 3: Same playlist fallback
 */
export async function generateSmartMCQOptions(
  correctTrack: Track,
  allTracks: Track[],
  deps: SmartMCQDeps = defaultDeps
): Promise<MCQOption[]> {
  const correctNorm = normalizeTitle(correctTrack.title);
  const seenNormalized = new Set<string>(correctNorm ? [correctNorm] : []);
  const chosen: DistractorCandidate[] = [];

  const primaryArtist = extractPrimaryArtist(correctTrack.artist).toLowerCase();

  // --- Tier 1: Same artist ---
  const sameArtistInPlaylist = allTracks
    .filter(
      (t) =>
        t.id !== correctTrack.id &&
        extractPrimaryArtist(t.artist).toLowerCase() === primaryArtist
    )
    .map(trackToCandidate);

  chosen.push(...pickFromPool(sameArtistInPlaylist, correctTrack, seenNormalized, 3 - chosen.length));

  // Only hit external artist API if the playlist didn't already have 3 same-artist distractors
  if (chosen.length < 3) {
    let externalSameArtist: DistractorCandidate[] = [];
    try {
      externalSameArtist = await deps.fetchTracksByArtist(correctTrack.artist);
    } catch {
      externalSameArtist = [];
    }
    chosen.push(...pickFromPool(externalSameArtist, correctTrack, seenNormalized, 3 - chosen.length));
  }

  // --- Tier 2: Related artists (stop early as soon as we have 3 distractors) ---
  if (chosen.length < 3) {
    let relatedNames: string[] = [];
    try {
      relatedNames = await deps.fetchRelatedArtists(correctTrack.artist);
    } catch {
      relatedNames = [];
    }

    for (const name of relatedNames.slice(0, 3)) {
      if (chosen.length >= 3) break;
      try {
        const tracks = await deps.fetchTracksByArtist(name);
        chosen.push(...pickFromPool(tracks, correctTrack, seenNormalized, 3 - chosen.length));
      } catch {
        // Continue to next related artist
      }
    }
  }

  // --- Tier 3: Same playlist fallback ---
  if (chosen.length < 3) {
    const playlistPool = allTracks
      .filter((t) => t.id !== correctTrack.id)
      .map(trackToCandidate);
    chosen.push(...pickFromPool(playlistPool, correctTrack, seenNormalized, 3 - chosen.length));
  }

  if (chosen.length < 3) {
    throw new Error(
      `Not enough distinct tracks to generate MCQ options. Need 3 distractors, have ${chosen.length}.`
    );
  }

  const distractors: MCQOption[] = chosen.slice(0, 3).map((t) => ({
    id: t.id,
    title: t.title,
    artist: t.artist,
    isCorrect: false,
  }));

  const correctOption: MCQOption = {
    id: correctTrack.id,
    title: correctTrack.title,
    artist: correctTrack.artist,
    isCorrect: true,
  };

  return shuffle([correctOption, ...distractors]);
}

/**
 * Synchronous MCQ generator (uses only the provided track list, with normalized-title dedup).
 * Kept for synchronous callers and unit tests.
 */
export function generateMCQOptions(correctTrack: Track, allTracks: Track[]): MCQOption[] {
  const correctKey = normalizeTitle(correctTrack.title);
  const seen = new Set<string>(correctKey ? [correctKey] : []);
  const pool: Track[] = [];

  for (const track of allTracks) {
    if (track.id === correctTrack.id) continue;
    const key = normalizeTitle(track.title);
    if (key && !seen.has(key)) {
      seen.add(key);
      pool.push(track);
    }
  }

  shuffle(pool);

  if (pool.length < 3) {
    throw new Error(
      `Not enough distinct tracks to generate MCQ options. Need 3 distractors, have ${pool.length}.`
    );
  }

  const distractors = pool.slice(0, 3).map((t): MCQOption => ({
    id: t.id,
    title: t.title,
    artist: t.artist,
    isCorrect: false,
  }));

  const correctOption: MCQOption = {
    id: correctTrack.id,
    title: correctTrack.title,
    artist: correctTrack.artist,
    isCorrect: true,
  };

  return shuffle([correctOption, ...distractors]);
}
