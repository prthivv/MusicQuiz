import { describe, it, expect } from 'vitest';
import { generateMCQOptions } from '../mcqGenerator';
import { Track } from '../../types';

const makeTrack = (id: string, title: string, artist: string, previewUrl: string | null = 'https://p.scdn.co/mp3'): Track => ({
  id,
  title,
  artist,
  previewUrl,
});

describe('generateMCQOptions', () => {
  it('returns 4 distinct options with exactly 1 correct track', () => {
    const tracks = [
      makeTrack('1', 'Song A', 'Artist 1'),
      makeTrack('2', 'Song B', 'Artist 2'),
      makeTrack('3', 'Song C', 'Artist 3'),
      makeTrack('4', 'Song D', 'Artist 4', null),
      makeTrack('5', 'Song E', 'Artist 5'),
    ];

    const options = generateMCQOptions(tracks[0], tracks);
    expect(options).toHaveLength(4);
    expect(options.filter((o) => o.isCorrect)).toHaveLength(1);
    expect(options.find((o) => o.isCorrect)?.id).toBe('1');

    const keys = new Set(options.map((o) => `${o.title}|||${o.artist}`));
    expect(keys.size).toBe(4);
  });

  it('deduplicates tracks with identical title and artist', () => {
    const tracks = [
      makeTrack('1', 'Song A', 'Artist 1'),
      makeTrack('2', 'Song A', 'Artist 1'),
      makeTrack('3', 'Song B', 'Artist 2'),
      makeTrack('4', 'Song C', 'Artist 3'),
    ];

    expect(() => generateMCQOptions(tracks[0], tracks)).toThrow();
  });
});
