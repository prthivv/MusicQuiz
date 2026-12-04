function normalize(s: string): string {
  return s.trim().toLowerCase();
}

export function isFieldMatch(guessValue: string, correctValue: string): boolean {
  const normCorrect = normalize(correctValue);
  return normCorrect.length > 0 && normalize(guessValue) === normCorrect;
}

function positionMultiplier(priorCorrectCount: number): number {
  return Math.max(0.35, Math.pow(0.85, Math.max(0, priorCorrectCount)));
}

function steepTimeFactor(remainingTime: number, timeLimit: number): number {
  const ratio = Math.max(0, Math.min(1, remainingTime / timeLimit));
  return Math.pow(ratio, 2.5);
}

/**
 * Scores a single free-text field (title or artist).
 * Base points = 500, steep time drop-off (ratio^2.5) and position decay (0.85^priorCorrectCount).
 */
export function scoreFreeTextField(
  guessValue: string,
  correctValue: string,
  remainingTime: number,
  timeLimit: number,
  priorCorrectCount = 0
): number {
  if (remainingTime <= 0 || timeLimit <= 0) return 0;
  if (!isFieldMatch(guessValue, correctValue)) return 0;
  const raw = 500 * steepTimeFactor(remainingTime, timeLimit) * positionMultiplier(priorCorrectCount);
  return Math.max(1, Math.floor(raw));
}

/**
 * Scores a free-text guess.
 * Returns points earned: 1000 (both match), 500 (one matches), 0 (neither).
 */
export function scoreFreeText(
  guessTitle: string,
  guessArtist: string,
  correctTitle: string,
  correctArtist: string,
  remainingTime: number,
  timeLimit: number,
  priorCorrectCount = 0
): number {
  if (remainingTime <= 0 || timeLimit <= 0) return 0;

  const titleMatch = isFieldMatch(guessTitle, correctTitle);
  const artistMatch = isFieldMatch(guessArtist, correctArtist);

  let basePoints = 0;
  if (titleMatch && artistMatch) basePoints = 1000;
  else if (titleMatch || artistMatch) basePoints = 500;
  else return 0;

  const raw = basePoints * steepTimeFactor(remainingTime, timeLimit) * positionMultiplier(priorCorrectCount);
  return Math.max(1, Math.floor(raw));
}

/**
 * Scores an MCQ selection.
 * basePoints: 1000 if correct option selected, 0 if wrong.
 */
export function scoreMCQ(
  isCorrect: boolean,
  remainingTime: number,
  timeLimit: number,
  priorCorrectCount = 0
): number {
  if (!isCorrect || remainingTime <= 0 || timeLimit <= 0) return 0;
  const raw = 1000 * steepTimeFactor(remainingTime, timeLimit) * positionMultiplier(priorCorrectCount);
  return Math.max(1, Math.floor(raw));
}
