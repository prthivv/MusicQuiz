import { Track, MCQOption } from '../types';

/** Fisher-Yates shuffle (in-place) */
function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Generates exactly 4 MCQ options: 1 correct + 3 distinct distractors.
 * Throws if fewer than 3 distinct distractors can be found (playlist too small).
 */
export function generateMCQOptions(correctTrack: Track, allTracks: Track[]): MCQOption[] {
  const correctKey = `${correctTrack.title}|||${correctTrack.artist}`;

  // Build distractor pool: all tracks except the correct one, with distinct title+artist
  const seen = new Set<string>([correctKey]);
  const pool: Track[] = [];

  for (const track of allTracks) {
    const key = `${track.title}|||${track.artist}`;
    if (!seen.has(key)) {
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

  const options = shuffle([correctOption, ...distractors]);
  return options;
}
