import { Track, GameMode } from '../types';

function normalize(s: string): string {
  return s.trim().toLowerCase();
}

/**
 * Scores a free-text guess.
 * Returns points earned: 1000 (both match), 500 (one matches), 0 (neither).
 * Both values are time-weighted: floor(basePoints * remainingTime / timeLimit).
 */
export function scoreFreeText(
  guessTitle: string,
  guessArtist: string,
  correctTitle: string,
  correctArtist: string,
  remainingTime: number,
  timeLimit: number
): number {
  const titleMatch = normalize(guessTitle) === normalize(correctTitle);
  const artistMatch = normalize(guessArtist) === normalize(correctArtist);

  let basePoints = 0;
  if (titleMatch && artistMatch) basePoints = 1000;
  else if (titleMatch || artistMatch) basePoints = 500;
  else return 0;

  return Math.floor(basePoints * (remainingTime / timeLimit));
}

/**
 * Scores an MCQ selection.
 * basePoints: 1000 if correct option selected, 0 if wrong.
 */
export function scoreMCQ(
  isCorrect: boolean,
  remainingTime: number,
  timeLimit: number
): number {
  const basePoints = isCorrect ? 1000 : 0;
  return Math.floor(basePoints * (remainingTime / timeLimit));
}
