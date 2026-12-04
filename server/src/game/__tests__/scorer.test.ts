import { describe, it, expect } from 'vitest';
import { scoreFreeText, scoreFreeTextField, scoreMCQ } from '../scorer';

describe('scoreFreeText', () => {
  it('awards full 1000 points at full time and drops off steeply with elapsed time', () => {
    expect(scoreFreeText('  bohemian rhapsody ', 'QUEEN', 'Bohemian Rhapsody', 'Queen', 30, 30)).toBe(1000);
    // At half time (15/30), 0.5^2.5 * 1000 = 176
    expect(scoreFreeText('Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody', 'Queen', 15, 30)).toBe(176);
  });

  it('creates a meaningful score difference between 5.2s and 5.7s elapsed', () => {
    const at5_2 = scoreMCQ(true, 30 - 5.2, 30, 0);
    const at5_7 = scoreMCQ(true, 30 - 5.7, 30, 0);
    expect(at5_2 - at5_7).toBeGreaterThanOrEqual(25);
  });

  it('awards 0 points when neither matches or time is expired', () => {
    expect(scoreFreeText('Nope', 'Nope', 'Bohemian Rhapsody', 'Queen', 20, 30)).toBe(0);
    expect(scoreFreeText('Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody', 'Queen', 0, 30)).toBe(0);
    expect(scoreFreeText('Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody', 'Queen', -1, 30)).toBe(0);
    expect(scoreFreeText('', '', '', '', 20, 30)).toBe(0);
  });
});

describe('scoreMCQ & position decay', () => {
  it('decreases points for later positions even at the same remaining time', () => {
    const first = scoreMCQ(true, 25, 30, 0);
    const second = scoreMCQ(true, 25, 30, 1);
    const third = scoreMCQ(true, 25, 30, 2);

    expect(first).toBeGreaterThan(second);
    expect(second).toBeGreaterThan(third);
    expect(scoreMCQ(false, 30, 30, 0)).toBe(0);
    expect(scoreMCQ(true, 0, 30, 0)).toBe(0);
  });

  it('applies position decay to individual free-text fields as well', () => {
    const first = scoreFreeTextField('Song', 'Song', 24, 30, 0);
    const second = scoreFreeTextField('Song', 'Song', 24, 30, 1);
    expect(first).toBeGreaterThan(second);
  });
});
