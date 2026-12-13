import { describe, it, expect, vi } from 'vitest';
import {
  generateMCQOptions,
  generateSmartMCQOptions,
  normalizeTitle,
} from '../mcqGenerator';
import { Track } from '../../types';

const makeTrack = (
  id: string,
  title: string,
  artist: string,
  previewUrl: string | null = 'https://p.scdn.co/mp3'
): Track => ({
  id,
  title,
  artist,
  previewUrl,
});

describe('normalizeTitle', () => {
  it('strips remastered, live, feat., version, years, and punctuation', () => {
    expect(normalizeTitle('Blinding Lights')).toBe('blinding lights');
    expect(normalizeTitle('Blinding Lights - 2020 Remastered')).toBe('blinding lights');
    expect(normalizeTitle('Blinding Lights (Live at Wembley)')).toBe('blinding lights');
    expect(normalizeTitle('Blinding Lights (feat. Rosalía)')).toBe('blinding lights');
    expect(normalizeTitle('Blinding Lights [Acoustic Version]')).toBe('blinding lights');
    expect(normalizeTitle('Blinding Lights!')).toBe('blinding lights');
  });

  it('preserves titles that are literally a year or keyword', () => {
    expect(normalizeTitle('1999')).toBe('1999');
    expect(normalizeTitle('Live')).toBe('live');
  });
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

  it('deduplicates tracks with identical normalized title', () => {
    const tracks = [
      makeTrack('1', 'Song A', 'Artist 1'),
      makeTrack('2', 'Song A - 2011 Remastered', 'Artist 1'),
      makeTrack('3', 'Song B', 'Artist 2'),
      makeTrack('4', 'Song C', 'Artist 3'),
    ];

    expect(() => generateMCQOptions(tracks[0], tracks)).toThrow();
  });
});

describe('generateSmartMCQOptions', () => {
  it('prefers Tier 1 (same artist) and excludes normalized-title duplicates', async () => {
    const correct = makeTrack('1', 'Starboy', 'The Weeknd');
    const playlist = [
      correct,
      makeTrack('2', 'Other Playlist Song 1', 'Random A'),
      makeTrack('3', 'Other Playlist Song 2', 'Random B'),
      makeTrack('4', 'Other Playlist Song 3', 'Random C'),
    ];

    const deps = {
      fetchTracksByArtist: vi.fn(async () => [
        { id: 'ext1', title: 'Starboy - Live', artist: 'The Weeknd' }, // duplicate normalized title -> must be excluded
        { id: 'ext2', title: 'Blinding Lights', artist: 'The Weeknd' },
        { id: 'ext3', title: 'Save Your Tears', artist: 'The Weeknd' },
        { id: 'ext4', title: 'After Hours', artist: 'The Weeknd' },
      ]),
      fetchRelatedArtists: vi.fn(async () => ['Dua Lipa']),
    };

    const options = await generateSmartMCQOptions(correct, playlist, deps);
    expect(options).toHaveLength(4);
    expect(options.filter((o) => o.isCorrect)).toHaveLength(1);
    expect(options.every((o) => o.artist === 'The Weeknd')).toBe(true);
    expect(options.some((o) => o.title.includes('Live'))).toBe(false);
    // Should not need Tier 2 because Tier 1 already provided 3 distractors
    expect(deps.fetchRelatedArtists).not.toHaveBeenCalled();
  });

  it('falls back to Tier 2 (related artists) when Tier 1 has fewer than 3 tracks', async () => {
    const correct = makeTrack('1', 'Cruel Summer', 'Taylor Swift');
    const playlist = [
      correct,
      makeTrack('2', 'Playlist Fallback 1', 'Someone Else'),
      makeTrack('3', 'Playlist Fallback 2', 'Another Artist'),
      makeTrack('4', 'Playlist Fallback 3', 'Third Artist'),
    ];

    const deps = {
      fetchTracksByArtist: vi.fn(async (artist: string) => {
        if (artist.includes('Taylor Swift')) {
          return [{ id: 'ts1', title: 'Blank Space', artist: 'Taylor Swift' }];
        }
        if (artist === 'Sabrina Carpenter') {
          return [
            { id: 'sc1', title: 'Espresso', artist: 'Sabrina Carpenter' },
            { id: 'sc2', title: 'Feather', artist: 'Sabrina Carpenter' },
          ];
        }
        return [];
      }),
      fetchRelatedArtists: vi.fn(async () => ['Sabrina Carpenter']),
    };

    const options = await generateSmartMCQOptions(correct, playlist, deps);
    expect(options).toHaveLength(4);
    const distractorIds = options.filter((o) => !o.isCorrect).map((o) => o.id).sort();
    expect(distractorIds).toEqual(['sc1', 'sc2', 'ts1']);
  });

  it('falls back gracefully to Tier 3 (same playlist) when external APIs fail', async () => {
    const correct = makeTrack('1', 'Song A', 'Artist 1');
    const playlist = [
      correct,
      makeTrack('2', 'Song B', 'Artist 2'),
      makeTrack('3', 'Song C', 'Artist 3'),
      makeTrack('4', 'Song D', 'Artist 4'),
    ];

    const deps = {
      fetchTracksByArtist: vi.fn(async () => {
        throw new Error('Network error');
      }),
      fetchRelatedArtists: vi.fn(async () => {
        throw new Error('Network error');
      }),
    };

    const options = await generateSmartMCQOptions(correct, playlist, deps);
    expect(options).toHaveLength(4);
    expect(options.find((o) => o.isCorrect)?.id).toBe('1');
  });

  it('avoids (feat. X) giveaway when correct track has no feat.', async () => {
    const correct = makeTrack('1', 'Midnight Rain', 'Taylor Swift');
    const playlist = [correct];

    const deps = {
      fetchTracksByArtist: vi.fn(async () => [
        { id: 'f1', title: 'Snow On The Beach (feat. Lana Del Rey)', artist: 'Taylor Swift' },
        { id: 'f2', title: 'Bad Blood (feat. Kendrick Lamar)', artist: 'Taylor Swift' },
        { id: 'n1', title: 'Lavender Haze', artist: 'Taylor Swift' },
        { id: 'n2', title: 'Anti-Hero', artist: 'Taylor Swift' },
        { id: 'n3', title: 'Maroon', artist: 'Taylor Swift' },
      ]),
      fetchRelatedArtists: vi.fn(async () => []),
    };

    const options = await generateSmartMCQOptions(correct, playlist, deps);
    const distractors = options.filter((o) => !o.isCorrect);
    expect(distractors.map((d) => d.id).sort()).toEqual(['n1', 'n2', 'n3']);
  });
});
