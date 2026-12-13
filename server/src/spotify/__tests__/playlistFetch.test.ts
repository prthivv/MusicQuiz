import { describe, it, expect, vi, afterEach } from 'vitest';

process.env.SPOTIFY_CLIENT_ID = process.env.SPOTIFY_CLIENT_ID || 'test_client_id';
process.env.SPOTIFY_CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET || 'test_client_secret';
process.env.SPOTIFY_REDIRECT_URI = process.env.SPOTIFY_REDIRECT_URI || 'http://localhost:3001/auth/callback';
process.env.FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';

import { fetchPlaylistFromEmbed, resolveTrackPreviewUrl, PlaylistNotFoundError, clearEmbedCaches } from '../embed';
import { getPlaylists } from '../client';

describe('fetchPlaylistFromEmbed', () => {
  afterEach(() => {
    clearEmbedCaches();
    vi.restoreAllMocks();
  });

  it('parses playlist metadata, tracks, and audioPreview URLs from embed HTML', async () => {
    const nextData = {
      props: {
        pageProps: {
          state: {
            data: {
              entity: {
                id: '71bYeeneCyDb811RpQKR1s',
                name: 'Test Public Playlist',
                coverArt: { sources: [{ url: 'https://image-cdn.example/cover.jpg' }] },
                trackList: [
                  {
                    uri: 'spotify:track:t1',
                    title: 'Song One',
                    subtitle: 'Artist One',
                    entityType: 'track',
                    audioPreview: { url: 'https://p.scdn.co/mp3-preview/1' },
                  },
                  {
                    uri: 'spotify:track:t2',
                    title: 'Song Two',
                    subtitle: 'Artist Two',
                    entityType: 'track',
                    audioPreview: null,
                  },
                ],
              },
            },
          },
        },
      },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 200,
        ok: true,
        text: async () =>
          `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script></body></html>`,
      })
    );

    const result = await fetchPlaylistFromEmbed('71bYeeneCyDb811RpQKR1s');
    expect(result.playlist).toEqual({
      id: '71bYeeneCyDb811RpQKR1s',
      name: 'Test Public Playlist',
      trackCount: 2,
      imageUrl: 'https://image-cdn.example/cover.jpg',
    });
    expect(result.tracks).toEqual([
      { id: 't1', title: 'Song One', artist: 'Artist One', previewUrl: 'https://p.scdn.co/mp3-preview/1' },
      { id: 't2', title: 'Song Two', artist: 'Artist Two', previewUrl: null },
    ]);
  });

  it('throws PlaylistNotFoundError on 404', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 404,
        ok: false,
      })
    );

    await expect(fetchPlaylistFromEmbed('37i9dQZF1DX8f6LHxMjnzD')).rejects.toThrow(PlaylistNotFoundError);
  });
});

describe('getPlaylists', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('handles both new `items.total` and legacy `tracks.total` schemas', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 200,
        ok: true,
        json: async () => ({
          items: [
            { id: 'p1', name: 'New Schema', items: { total: 12 }, images: [{ url: 'https://img/1' }] },
            { id: 'p2', name: 'Legacy Schema', tracks: { total: 8 }, images: [] },
            { id: 'p3', name: 'Too Small', items: { total: 2 }, images: [] },
          ],
          next: null,
        }),
      })
    );

    const playlists = await getPlaylists('tok');
    expect(playlists).toEqual([
      { id: 'p1', name: 'New Schema', trackCount: 12, imageUrl: 'https://img/1' },
      { id: 'p2', name: 'Legacy Schema', trackCount: 8, imageUrl: null },
    ]);
  });
});

describe('resolveTrackPreviewUrl', () => {
  afterEach(() => {
    clearEmbedCaches();
    vi.restoreAllMocks();
  });

  it('resolves previewUrl from Spotify track embed when track.previewUrl is null', async () => {
    const trackNextData = {
      props: {
        pageProps: {
          state: {
            data: {
              entity: {
                audioPreview: { url: 'https://p.scdn.co/mp3-preview/abc123' },
              },
            },
          },
        },
      },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 200,
        ok: true,
        text: async () =>
          `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(trackNextData)}</script>`,
      })
    );

    const track = { id: '3frtoHrRMEyK3iOl4GjU3d', title: 'Song', artist: 'Artist', previewUrl: null };
    const url = await resolveTrackPreviewUrl(track);
    expect(url).toBe('https://p.scdn.co/mp3-preview/abc123');
    expect(track.previewUrl).toBe('https://p.scdn.co/mp3-preview/abc123');
  });

  it('falls back to iTunes Search API when Spotify track embed has no preview', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({ status: 404, ok: false })
        .mockResolvedValueOnce({
          status: 200,
          ok: true,
          json: async () => ({
            results: [{ previewUrl: 'https://audio-ssl.itunes.apple.com/sample.m4a' }],
          }),
        })
    );

    const track = { id: '3frtoHrRMEyK3iOl4GjU3d', title: 'Song', artist: 'Artist', previewUrl: null };
    const url = await resolveTrackPreviewUrl(track);
    expect(url).toBe('https://audio-ssl.itunes.apple.com/sample.m4a');
  });
});
