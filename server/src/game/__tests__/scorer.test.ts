import { describe, it, expect } from 'vitest';
import { scoreFreeText, scoreMCQ } from '../scorer';

describe('scoreFreeText', () => {
  it('awards time-weighted 1000 points when both title and artist match (case/whitespace insensitive)', () => {
    expect(scoreFreeText('  bohemian rhapsody ', 'QUEEN', 'Bohemian Rhapsody', 'Queen', 15, 30)).toBe(500);
    expect(scoreFreeText('Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody', 'Queen', 30, 30)).toBe(1000);
  });

  it('awards time-weighted 500 points when only title or only artist matches', () => {
    expect(scoreFreeText('Bohemian Rhapsody', 'Wrong Artist', 'Bohemian Rhapsody', 'Queen', 30, 30)).toBe(500);
    expect(scoreFreeText('Wrong Title', 'queen', 'Bohemian Rhapsody', 'Queen', 15, 30)).toBe(250);
  });

  it('awards 0 points when neither matches or time is expired', () => {
    expect(scoreFreeText('Nope', 'Nope', 'Bohemian Rhapsody', 'Queen', 20, 30)).toBe(0);
    expect(scoreFreeText('Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody', 'Queen', 0, 30)).toBe(0);
    expect(scoreFreeText('Bohemian Rhapsody', 'Queen', 'Bohemian Rhapsody', 'Queen', -1, 30)).toBe(0);
    expect(scoreFreeText('', '', '', '', 20, 30)).toBe(0);
  });
});

describe('scoreMCQ', () => {
  it('awards time-weighted 1000 points for correct option and 0 for wrong or expired', () => {
    expect(scoreMCQ(true, 30, 30)).toBe(1000);
    expect(scoreMCQ(true, 10, 30)).toBe(333);
    expect(scoreMCQ(false, 30, 30)).toBe(0);
    expect(scoreMCQ(true, 0, 30)).toBe(0);
  });
});
