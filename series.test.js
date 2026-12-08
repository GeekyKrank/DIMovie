import test from 'node:test';
import assert from 'node:assert/strict';
import { showCard, nextEpisode, matchEpisodeSources, fileForEpisode, watchedEpisodes, setWatched, viewingSeasons, parseEpisodeKey } from './site/series.js';

test('TMDB TV result becomes a card that cannot collide with a movie id', () => {
  assert.deepEqual(showCard({ id: 1399, name: 'Игра престолов', first_air_date: '2011-04-17', poster_path: '/p.jpg', vote_average: 8.4 }),
    { id: 'tv-1399', tvId: 1399, title: 'Игра престолов', poster_path: '/p.jpg', release_date: '2011-04-17', vote_average: 8.4 });
});

test('Next episode continues the season, then jumps to the next aired season, skipping specials', () => {
  const seasons = [{ season_number: 0, episode_count: 3 }, { season_number: 1, episode_count: 3 }, { season_number: 2, episode_count: 2, air_date: '2020-01-01' }, { season_number: 3, episode_count: 8, air_date: '2099-01-01' }];
  const episodes = [1, 2, 3].map(n => ({ episode_number: n, air_date: '2019-01-0' + n }));
  assert.deepEqual(nextEpisode(seasons, 1, 1, episodes, '2026-01-01'), { season: 1, episode: 2 });
  assert.deepEqual(nextEpisode(seasons, 1, 3, episodes, '2026-01-01'), { season: 2, episode: 1 });
  assert.equal(nextEpisode(seasons, 2, 2, [{ episode_number: 1 }, { episode_number: 2 }], '2026-01-01'), null, 'season 3 is not aired yet');
  assert.equal(nextEpisode(seasons, 1, 2, [{ episode_number: 2 }, { episode_number: 3, air_date: '2099-01-01' }], '2026-01-01'), null);
  assert.equal(nextEpisode(seasons, 0, 3, [], '2026-01-01'), null);
  assert.deepEqual(viewingSeasons(seasons).map(s => s.season_number), [1, 2, 3, 0]);
});

test('Episode sources keep packs and the exact episode, drop other episodes and seasons', () => {
  const s = (title, seeders = 5) => ({ title, seeders, name: 'Torrentio' });
  const streams = [s('Show S01E03 1080p'), s('Show S01E04 1080p'), s('Show S02E03'), s('Show S01 Complete 1080p\n📁 Show.S01E03.mkv'), s('Show Season 2 pack'),
    s('Сериал / 1 сезон / 1-8 серии'), s('Сериал / сезоны 2-3'), s('Show S01E01-E05'), s('Show 1x03 HDTV'), s('Show complete'), s('Show S01E03 dead', 0)];
  assert.deepEqual(matchEpisodeSources(streams, 1, 3).map(x => x.title),
    ['Show S01E03 1080p', 'Show S01 Complete 1080p\n📁 Show.S01E03.mkv', 'Сериал / 1 сезон / 1-8 серии', 'Show S01E01-E05', 'Show 1x03 HDTV', 'Show complete', 'Show S01E03 dead']);
  const ru = [s('Игра престолов / Сезон: 1 / Серии: 1-10 из 10'), s('Игра престолов / Сезоны: 1-8 из 8 / Серии: 1-73 из 73'), s('Игра престолов [S01-08] BDRip'),
    s('Игра престолов / Сезон: 2 / Серии: 1-10 из 10'), s('Сериал / Сезон: 1 / Серии: 1-2 из 10'), s('Сериал / Сезон: 1 / Серия: 3')];
  assert.deepEqual(matchEpisodeSources(ru, 1, 3).map(x => x.title),
    ['Игра престолов / Сезон: 1 / Серии: 1-10 из 10', 'Игра престолов / Сезоны: 1-8 из 8 / Серии: 1-73 из 73', 'Игра престолов [S01-08] BDRip', 'Сериал / Сезон: 1 / Серия: 3']);
  assert.deepEqual(matchEpisodeSources(ru, 2, 3).map(x => x.title),
    ['Игра престолов / Сезоны: 1-8 из 8 / Серии: 1-73 из 73', 'Игра престолов [S01-08] BDRip', 'Игра престолов / Сезон: 2 / Серии: 1-10 из 10']);
});

test('Episode file is found inside a season pack', () => {
  const files = [{ id: 1, name: 'Show.S01/Show.S01E02.1080p.mkv', size: 9 }, { id: 2, name: 'Show.S01/Show.S01E03.1080p.mkv', size: 9 }, { id: 3, name: 'Show.S01/Show.S01E13.1080p.mkv', size: 9 }];
  assert.equal(fileForEpisode(files, 1, 3).id, 2);
  assert.equal(fileForEpisode(files, 1, 4), null);
  const plain = [{ id: 1, name: 'Сериал 1 сезон/01.mkv', size: 5 }, { id: 2, name: 'Сериал 1 сезон/03.mkv', size: 5 }, { id: 3, name: 'Сериал 1 сезон/13.mkv', size: 5 }];
  assert.equal(fileForEpisode(plain, 1, 3).id, 2);
  assert.equal(fileForEpisode([{ id: 1, name: 'Show.2019.1080p.x264.mkv', size: 1 }], 1, 2), null);
});

test('Watched episodes are stored per profile and per show', () => {
  const old = globalThis.localStorage, data = new Map();
  globalThis.localStorage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  try {
    setWatched(10, '1:1'); setWatched(10, '1:2'); setWatched(11, '2:5'); setWatched(10, 'bad');
    assert.deepEqual([...watchedEpisodes(10)], ['1:1', '1:2']);
    setWatched(10, '1:1', false);
    assert.deepEqual([...watchedEpisodes(10)], ['1:2']);
    data.set('dimovie-profile', 'marin');
    assert.deepEqual([...watchedEpisodes(10)], []);
    assert.deepEqual(parseEpisodeKey('3:12'), { season: 3, episode: 12 });
    assert.equal(parseEpisodeKey('x'), null);
  } finally { globalThis.localStorage = old; }
});
