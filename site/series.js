// Pure series helpers: TMDB TV cards, episode codes, source/file matching and watched marks.
export function showCard(tv) {
  return { id: 'tv-' + tv.id, tvId: tv.id, title: String(tv.name || tv.title || 'Сериал'), poster_path: tv.poster_path || '',
    release_date: tv.first_air_date || tv.release_date || '', vote_average: Number(tv.vote_average) || 0 };
}
export const episodeKey = (season, episode) => `${season}:${episode}`;
export function parseEpisodeKey(value) {
  const match = /^(\d{1,3}):(\d{1,4})$/.exec(String(value || ''));
  return match ? { season: Number(match[1]), episode: Number(match[2]) } : null;
}
export const episodeLabel = (season, episode) => `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;

// Seasons in viewing order: regular seasons first, specials (season 0) last.
export function viewingSeasons(seasons = []) {
  return seasons.filter(s => Number.isInteger(s?.season_number) && s.season_number >= 0 && s.episode_count > 0)
    .sort((a, b) => (a.season_number === 0) - (b.season_number === 0) || a.season_number - b.season_number);
}
// episodes: the loaded list of the current season (aired ones only matter).
export function nextEpisode(seasons, season, episode, episodes = [], today = new Date().toISOString().slice(0, 10)) {
  const aired = e => !e.air_date || e.air_date <= today;
  const later = episodes.filter(e => e.episode_number > episode && aired(e)).sort((a, b) => a.episode_number - b.episode_number)[0];
  if (later) return { season, episode: later.episode_number };
  if (episodes.length && episodes.some(e => e.episode_number > episode)) return null; // only unaired episodes remain
  const current = seasons.find(s => s.season_number === season);
  if (!episodes.length && current && episode < current.episode_count) return { season, episode: episode + 1 };
  if (season === 0) return null;
  const following = viewingSeasons(seasons).find(s => s.season_number > season);
  if (!following || (following.air_date && following.air_date > today)) return null;
  return { season: following.season_number, episode: 1 };
}

function episodeMarks(text) {
  const marks = [];
  for (const m of text.matchAll(/\bS(\d{1,2})[ ._-]?E(\d{1,3})(?:[ ._-]*-?[ ._-]*E?(\d{1,3}))?(?!\d)/gi))
    marks.push({ season: +m[1], from: +m[2], to: m[3] && +m[3] > +m[2] ? +m[3] : +m[2] });
  for (const m of text.matchAll(/(?:^|[^\dx])(\d{1,2})x(\d{2,3})(?!\d)/gi)) marks.push({ season: +m[1], from: +m[2], to: +m[2] });
  return marks;
}
function seasonMarks(text) {
  const seasons = [];
  const add = (a, b = a) => { for (let n = +a; n <= Math.min(+b, +a + 60); n++) seasons.push(n); };
  for (const m of text.matchAll(/\bS(\d{1,2})(?:\s*-\s*S?(\d{1,2}))?(?![\dE])/gi)) add(m[1], m[2]);
  for (const m of text.matchAll(/(?:\bseasons?|\bsaison|сезон[а-я]*)[\s:.]*(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?/gi)) add(m[1], m[2]);
  for (const m of text.matchAll(/(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\s*(?:-?й\s*)?сезон/gi)) add(m[1], m[2]);
  return seasons;
}
// Keep releases that contain the requested episode or do not say; drop explicit other episodes/seasons.
export function matchEpisodeSources(streams, season, episode) {
  const fits = source => {
    const text = `${source.title || ''}\n${source.filename || ''}\n${source.name || ''}`;
    const marks = episodeMarks(text);
    if (marks.length) return marks.some(m => m.season === season && m.from <= episode && episode <= m.to);
    const seasons = [...new Set(seasonMarks(text))];
    if (seasons.length && !seasons.includes(season)) return false;
    // "Сезон: 1 / Серии: 1-5 из 10" — a partial single-season release.
    const range = seasons.length === 1 && /сери[ияйю][\s:.]*(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?/i.exec(text);
    return !range || (+range[1] <= episode && episode <= +(range[2] || range[1]));
  };
  return streams.filter(fits).sort((a, b) => Number(a.seeders === 0) - Number(b.seeders === 0)
    || Number(Boolean(a.codecWarning)) - Number(Boolean(b.codecWarning))
    || Number(Boolean(b.russian)) - Number(Boolean(a.russian)) || (b.seeders ?? -1) - (a.seeders ?? -1));
}
// Pick the file of one episode inside a season pack.
export function fileForEpisode(files, season, episode) {
  const name = file => String(file.name || '').split('/').pop();
  const exact = files.filter(file => episodeMarks(name(file)).some(m => m.season === season && m.from <= episode && episode <= m.to));
  if (exact.length) return exact.sort((a, b) => b.size - a.size)[0];
  const loose = new RegExp(`(?:^|[^\\d])(?:e|ep|episode|серия|эпизод)?[ ._-]*0*${episode}(?![\\d])`, 'i');
  const numbered = files.filter(file => !episodeMarks(name(file)).length && loose.test(name(file).replace(/\b(?:19|20)\d{2}\b|\b\d{3,4}p\b|\b[xh]\.?26[45]\b/gi, ' ')));
  return numbered.length === 1 ? numbered[0] : null;
}

const watchedKey = () => { let nick = 'guest'; try { nick = localStorage.getItem('dimovie-profile') || 'guest'; } catch {} return 'dimovie-watched:' + nick; };
function watchedAll() {
  try { const value = JSON.parse(localStorage.getItem(watchedKey()) || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
  catch { return {}; }
}
export function watchedEpisodes(tvId) {
  const list = watchedAll()[tvId];
  return new Set(Array.isArray(list) ? list.filter(key => parseEpisodeKey(key)) : []);
}
export function setWatched(tvId, key, watched = true) {
  if (!parseEpisodeKey(key)) return;
  try {
    const all = watchedAll(), set = watchedEpisodes(tvId);
    if (watched) set.add(key); else set.delete(key);
    delete all[tvId];
    const next = set.size ? { [tvId]: [...set].slice(-3000), ...all } : all;
    for (const id of Object.keys(next).slice(200)) delete next[id];
    localStorage.setItem(watchedKey(), JSON.stringify(next));
  } catch {}
}
