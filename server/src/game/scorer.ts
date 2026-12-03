function normalize(s: string): string {
  return s.trim().toLowerCase();
}

export function isFieldMatch(guessValue: string, correctValue: string): boolean {
  const normCorrect = normalize(correctValue);
  return normCorrect.length > 0 && normalize(guessValue) === normCorrect;
}

/**
 * Scores a single free-text field (title or artist).
 * Base points = 500, time-weighted: floor(500 * remainingTime / timeLimit).
 */
export function scoreFreeTextField(
  guessValue: string,
  correctValue: string,
  remainingTime: number,
  timeLimit: number
): number {
  if (remainingTime <= 0 || timeLimit <= 0) return 0;
  if (!isFieldMatch(guessValue, correctValue)) return 0;
  return Math.floor(500 * (remainingTime / timeLimit));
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
  if (remainingTime <= 0 || timeLimit <= 0) return 0;

  const titleMatch = isFieldMatch(guessTitle, correctTitle);
  const artistMatch = isFieldMatch(guessArtist, correctArtist);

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
  if (remainingTime <= 0 || timeLimit <= 0) return 0;
  const basePoints = isCorrect ? 1000 : 0;
  return Math.floor(basePoints * (remainingTime / timeLimit));
}
