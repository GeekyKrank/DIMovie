import { normalizeNick, profileLibrary } from './profile.js?v=series-1';
import { animeCatalog, animeRelease, animeImage, animeCard, playableEpisodes, findAnimeMovie } from './anime.js?v=anime-1';
import { api, posterUrl } from './api.js';
import { openPlayer, stopPlayer, setupAnimePlayer, startAnimeStream, selectEpisode, playEpisodeFromLoaded } from './player.js?v=series-1';
import { showCard, episodeKey, parseEpisodeKey, episodeLabel, viewingSeasons, nextEpisode, watchedEpisodes, setWatched } from './series.js?v=series-1';
import {historyItems, historyFor, saveHistory} from './history.js?v=1';
import {playbackTime, playbackDuration} from './transport.js?v=sync-20261112';
const $ = id => document.getElementById(id);
const state = { kind: 'movie', category: 'popular', query: '', page: 1, pages: 1, library: false, anime: false };
let controller, detailController, searchTimer, selectedMovie = null, catalogueScroll = 0;
let series = null, nextTimer = null, watchedMarked = '';
let profileNick = '';
try { profileNick = normalizeNick(localStorage.getItem('dimovie-profile')); } catch {}
let favorites = profileNick ? [] : readFavorites(), libraryRevision = 0, refreshFavorite = () => {};
const restoredProfileNick=profileNick;
let profileReady = profileNick ? profileLibrary(profileNick).then(data => {if(profileNick===restoredProfileNick && libraryRevision===0)favorites=data.movies;}).catch(()=>{}) : Promise.resolve();
function updateAccountButton() { $('account-tab').textContent=profileNick ? '👤 '+profileNick : 'Войти';$('account-tab').title=profileNick ? 'Библиотека профиля '+profileNick : 'Войти по нику'; }
updateAccountButton();
function readFavorites() {
  try {
    const items = JSON.parse(localStorage.getItem('dimovie-favorites') || '[]');
    return Array.isArray(items) ? items.filter(m => (Number.isInteger(m.id) || Number.isInteger(m.animeId) || Number.isInteger(m.tvId)) && typeof m.title === 'string').slice(0, 100) : [];
  } catch { return []; }
}
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function image(path, size, className) {
  const src = posterUrl(path, size);
  if (!src) return el('div', className);
  const img = el('img', className);
  img.src = src; img.alt = ''; img.decoding = 'async'; img.loading = 'lazy';
  img.addEventListener('error', () => img.remove(), { once: true });
  return img;
}
function card(movie) {
  const node = el('button', 'card'); node.type = 'button';
  node.setAttribute('aria-label', movie.title);
  const poster = el('div', 'poster'); poster.append(movie.animeId ? animePoster(movie.poster_path, '') : image(movie.poster_path, 'w342'));
  if (movie.vote_average > 0) poster.append(el('span', 'rating', `★ ${movie.vote_average.toFixed(1)}`));
  const progress = historyFor(movie), code = movie.tvId && parseEpisodeKey(progress?.episode);
  if (code) poster.append(el('span', 'rating', '▶ ' + episodeLabel(code.season, code.episode)));
  else if (progress) poster.append(el('span', 'rating', '▶ ' + Math.floor(progress.position / 60) + ':' + String(Math.floor(progress.position % 60)).padStart(2, '0')));
  const year = (movie.release_date || '').slice(0, 4);
  node.append(poster, el('h3', '', movie.title), el('span', 'year', movie.tvId ? [year, 'Сериал'].filter(Boolean).join(' · ') : year || 'Дата не указана'));
  node.addEventListener('click', () => openMovie(movie)); return node;
}
function skeletons() {
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < 12; i++) { const node = el('div', 'skeleton'); node.setAttribute('aria-hidden', 'true'); node.append(el('div', 'poster'), el('h3')); fragment.append(node); }
  $('grid').replaceChildren(fragment);
}
async function load() {
  controller?.abort(); controller = new AbortController();
  const signal = controller.signal;
  $('retry').hidden = true; $('previous').disabled = true; $('next').disabled = true;
  $('pagination').hidden = state.library;
  $('catalog-tab').classList.toggle('active', !state.library && !state.anime); $('library-tab').classList.toggle('active', state.library);
  $('catalog-tab').setAttribute('aria-pressed', String(!state.library && !state.anime)); $('library-tab').setAttribute('aria-pressed', String(state.library));
  $('anime-tab').classList.toggle('selected', state.anime); $('anime-tab').setAttribute('aria-pressed', String(state.anime));
  const tv = state.kind === 'tv' && !state.anime;
  $('search').placeholder = state.anime ? 'Название аниме…' : tv ? 'Название сериала…' : 'Название фильма…';
  $('search').setAttribute('aria-label', state.anime ? 'Поиск аниме' : tv ? 'Поиск сериалов' : 'Поиск фильмов');
  $('grid').setAttribute('aria-label', state.anime ? 'Аниме' : tv ? 'Сериалы' : 'Фильмы');
  $('categories').hidden = false;
  document.querySelectorAll('.chip[data-category],#anime-tab').forEach(button=>{button.hidden=state.library || (!state.anime && !!state.query);});
  document.querySelector('.kind-switch').hidden = state.library;
  document.querySelectorAll('.chip[data-kind]').forEach(button=>{const selected=!state.anime && button.dataset.kind===state.kind;button.classList.toggle('selected',selected);button.setAttribute('aria-pressed',String(selected));});
  document.querySelectorAll('.chip[data-category]').forEach(button=>{const selected=!state.anime && button.dataset.category===state.category;button.classList.toggle('selected',selected);button.setAttribute('aria-pressed',String(selected));});
  $('status').textContent = '';
  $('status').classList.remove('library-empty');
  if (state.library) {
    if (profileNick) {
      const nick=profileNick, revision=libraryRevision;
      $('status').textContent='Загружаем библиотеку…';
      try {const data=await profileLibrary(nick,'get',{},signal);if(signal.aborted || nick!==profileNick)return;if(revision===libraryRevision)favorites=data.movies;$('status').textContent='';}
      catch(error){if(signal.aborted)return;$('status').textContent='Не удалось обновить библиотеку. '+error.message;}
    }
    const merged = [...historyItems(), ...favorites.filter(movie => !historyFor(movie))];
    const list = merged.filter(m => m.title.toLocaleLowerCase('ru').includes(state.query.toLocaleLowerCase('ru')));
    $('grid').replaceChildren(...list.map(card));
    if (!list.length) {
      $('status').textContent = 'Здесь появятся сохранённые фильмы, сериалы и история просмотра.';
      $('status').classList.add('library-empty');
    }
    return;
  }
  skeletons(); $('grid').setAttribute('aria-busy', 'true');
  try {
    const data = state.anime ? await animeCatalog(state.query, state.page, signal) : await api(state.query ? `search/${state.kind}` : `${state.kind}/${state.category}`, { page: state.page, ...(state.query ? { query: state.query } : {}) }, signal);
    if (signal.aborted) return;
    state.pages = Math.min(data.total_pages || 1, 500);
    const items = (data.results || []).map(item => !state.anime && state.kind === 'tv' ? showCard(item) : item);
    $('grid').replaceChildren(...items.map(card));
    if (!data.results?.length) $('status').textContent = 'Ничего не найдено. Попробуй другое название.';
    $('previous').disabled = state.page <= 1; $('next').disabled = state.page >= state.pages;
  } catch (error) {
    if (signal.aborted) return;
    $('grid').replaceChildren(); $('status').textContent = error.message; $('retry').hidden = false;
  } finally { if (!signal.aborted) $('grid').removeAttribute('aria-busy'); }
}
async function openMovie(movie) {
  if (movie.animeId) return openAnimeMovie(movie);
  if (movie.tvId) return openSeries(movie);
  if (selectedMovie?.id !== movie.id) { checkpoint(); await stopPlayer(); }
  leaveSeries(); playingEpisode = '';
  catalogueScroll = window.scrollY;
  selectedMovie = movie;
  trackMovie(movie);
  $('catalog-page').hidden = true; $('watch-page').hidden = false;
  window.scrollTo({ top: 0, behavior: 'instant' });
  detailController?.abort(); detailController = new AbortController();
  const signal = detailController.signal;
  const content = $('movie-content'); content.replaceChildren(el('p', 'detail-body', 'Загружаем фильм…'));
  try {
    const details = await api(`movie/${movie.id}`, { append_to_response: 'external_ids' }, signal);
    if (signal.aborted) return;
    const body = el('div', 'detail-body'); const title = el('h1', '', details.title); title.id = 'movie-title';
    const meta = el('div', 'metadata');
    [details.vote_average > 0 ? `★ ${details.vote_average.toFixed(1)}` : '', (details.release_date || '').slice(0, 4), details.runtime ? `${details.runtime} мин` : '', 'Фильм'].filter(Boolean).forEach(text => meta.append(el('span', '', text)));
    const genres = el('div', 'genres', (details.genres || []).map(g => g.name).join(' · '));
    const actions = el('div', 'actions');
    const favorite = favoriteButton({id:details.id,title:details.title,poster_path:details.poster_path,release_date:details.release_date,vote_average:details.vote_average});
    const player = el('button', 'secondary', '▶ Смотреть онлайн'); player.addEventListener('click', () => $('inline-player').scrollIntoView({ block: 'start' }));
    actions.append(favorite, player);
    const note = el('p', 'note');
    body.append(title, meta, genres, el('p', 'overview', details.overview || 'Описание пока не добавлено.'), actions, note);
    content.replaceChildren(image(details.poster_path, 'w342', 'movie-poster'), body);
    openPlayer(details.title, posterUrl(details.backdrop_path, 'w1280'), details.external_ids?.imdb_id || details.imdb_id || '', {originalTitle:details.original_title, year:details.release_date?.slice(0,4)});
    document.title = `${details.title} — DIMovie`;
    if ((details.genres || []).some(genre => genre.id === 16)) findAnimeMovie(details.title, details.release_date?.slice(0,4), signal).then(release => {
      if (!release || signal.aborted) return;
      const button=el('button','secondary','▶ Смотреть через AniLiberty');
      button.addEventListener('click',()=>openAnimeMovie(animeCard(release)));actions.prepend(button);
    }).catch(()=>{});

  } catch (error) { if (!signal.aborted) content.replaceChildren(el('p', 'detail-body', error.message)); }
}
async function showCatalogue() {
  checkpoint();
  detailController?.abort();
  $('watch-page').hidden = true; $('catalog-page').hidden = false;
  document.title = 'DIMovie — фильмы и сериалы';
  leaveSeries();
  window.scrollTo({ top: catalogueScroll, behavior: 'instant' });
  await stopPlayer();
}
$('back-catalog').addEventListener('click', showCatalogue);
$('search').addEventListener('input', () => {
  clearTimeout(searchTimer); controller?.abort();
  searchTimer = setTimeout(() => { state.query = $('search').value.trim(); state.page = 1; load(); }, 350);
  if (!$('watch-page').hidden) showCatalogue();
});
document.querySelectorAll('.chip[data-category]').forEach(button => button.addEventListener('click', () => {
  clearTimeout(searchTimer); if (!$('watch-page').hidden) showCatalogue(); state.anime = false; state.library = false; state.category = button.dataset.category; state.page = 1; state.query = ''; $('search').value = '';
  document.querySelectorAll('.chip[data-category]').forEach(b => { b.classList.toggle('selected', b === button); b.setAttribute('aria-pressed', String(b === button)); }); load();
}));
document.querySelectorAll('.chip[data-kind]').forEach(button => button.addEventListener('click', () => {
  clearTimeout(searchTimer); if (!$('watch-page').hidden) showCatalogue(); state.kind = button.dataset.kind; state.anime = false; state.library = false; state.page = 1; state.query = ''; $('search').value = ''; load();
}));
for (const [id, library] of [['catalog-tab', false], ['library-tab', true]]) $(id).addEventListener('click', () => { clearTimeout(searchTimer); showCatalogue(); state.library = library; state.anime = false; state.page = 1; state.query = ''; $('search').value = ''; load(); });
for (const [id, delta] of [['previous', -1], ['next', 1]]) $(id).addEventListener('click', () => { state.page += delta; load(); window.scrollTo({ top: 0, behavior: 'instant' }); });
$('anime-tab').addEventListener('click',()=>{clearTimeout(searchTimer);showCatalogue();state.anime=true;state.library=false;state.page=1;state.query='';$('search').value='';load();});
$('retry').addEventListener('click', load);
document.addEventListener('keydown', event => { if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) { event.preventDefault(); $('search').focus(); } });
load();

function animePoster(path, className) {
  const src=animeImage(path);if (!src)return el('div',className);
  const img=el('img',className);img.src=src;img.alt='';img.loading='lazy';img.decoding='async';return img;
}
let historyMovie=null, lastSaved=0, restoring=false, playingEpisode='';
function checkpoint() {
  if (!historyMovie || restoring || !$('embedded-video').getAttribute('src')) return;
  saveHistory(historyMovie, playbackTime(), playbackDuration(), playingEpisode);
}
const historyVideo=$('embedded-video');
historyVideo.addEventListener('timeupdate',()=>{if(Date.now()-lastSaved>5000){checkpoint();lastSaved=Date.now();}});
for(const name of ['pause','ended'])historyVideo.addEventListener(name,checkpoint);
window.addEventListener('pagehide',checkpoint);
document.addEventListener('visibilitychange',()=>{if(document.hidden)checkpoint();});
historyVideo.addEventListener('loadedmetadata',()=>{restoring=false;});
historyVideo.addEventListener('resume-request',()=>{const saved=historyFor(historyMovie);if(saved?.position && (saved.episode||'')===(playingEpisode||'') && !(saved.duration>0 && saved.position>saved.duration*.95)){restoring=true;historyVideo.addEventListener('loadedmetadata',()=>{historyVideo.currentTime=Math.min(saved.position,Number.isFinite(historyVideo.duration)?Math.max(0,historyVideo.duration-.1):saved.position);},{once:true});}});
function trackMovie(movie) {checkpoint();historyMovie=movie;}
let animeEpisodes=[];
async function openAnimeMovie(movie) {
  leaveSeries();
  detailController?.abort();detailController=new AbortController();const signal=detailController.signal;
  checkpoint();await stopPlayer();if(signal.aborted)return;
  historyMovie=movie;
  catalogueScroll=window.scrollY;selectedMovie=null;
  $('catalog-page').hidden=true;$('watch-page').hidden=false;window.scrollTo({top:0,behavior:'instant'});
  const content=$('movie-content');content.replaceChildren(el('p','detail-body','Загружаем аниме…'));
  setupAnimePlayer(movie.title,animeImage(movie.poster_path));
  $('anime-note').textContent='';
  $('anime-episode').replaceChildren();$('anime-quality').replaceChildren();$('anime-episode').disabled=true;$('anime-quality').disabled=true;
  try {
    const release=await animeRelease(movie.animeId,signal);if(signal.aborted)return;
    setupAnimePlayer(release.name.main,animeImage(release.poster?.optimized?.preview || release.poster?.preview));
    const body=el('div','detail-body');body.append(el('h1','',release.name.main),el('p','metadata',`${release.year} · ${release.type?.description || 'Аниме'} · AniLiberty`),el('p','overview',release.description || ''));
    const animeActions=el('div','actions');animeActions.append(favoriteButton(animeCard(release)));body.append(animeActions);
    content.replaceChildren(animePoster(release.poster?.optimized?.preview || release.poster?.preview,'movie-poster'),body);
    document.title=release.name.main+' — DIMovie';
    animeEpisodes=playableEpisodes(release);
    $('anime-note').textContent=animeEpisodes.length ? '' : release.is_blocked_by_geo || release.is_blocked_by_copyrights ? 'Провайдер ограничил доступ к этому аниме.' : 'В этом релизе пока нет доступных видеосерий.';
    for (const episode of animeEpisodes) {const option=el('option','',`${release.type?.value==='MOVIE'?'Фильм':'Серия '+episode.ordinal}${episode.name?' · '+episode.name:''}`);option.value=String(episode.ordinal);$('anime-episode').append(option);}
    const saved=historyFor(movie);if(saved?.episode && [...$('anime-episode').options].some(option=>option.value===saved.episode))$('anime-episode').value=saved.episode;
    updateAnimeQuality();$('anime-episode').disabled=!animeEpisodes.length;$('anime-quality').disabled=!animeEpisodes.length;
  } catch(error) {if(!signal.aborted)$('anime-note').textContent=error.message;}
}
function updateAnimeQuality() {
  const episode=animeEpisodes.find(episode=>String(episode.ordinal)===$('anime-episode').value);
  const previous=$('anime-quality').value || '720';$('anime-quality').replaceChildren();
  for (const quality of episode?.qualities || []) {const option=el('option','',quality.quality+'p');option.value=String(quality.quality);$('anime-quality').append(option);}
  if ([...$('anime-quality').options].some(option=>option.value===previous))$('anime-quality').value=previous;
}
$('anime-episode').addEventListener('change',()=>{updateAnimeQuality();playSelectedAnime();});
async function playSelectedAnime() {
  const episode=animeEpisodes.find(episode=>String(episode.ordinal)===$('anime-episode').value);
  const quality=episode?.qualities.find(quality=>String(quality.quality)===$('anime-quality').value);
  if(!quality)return;
  checkpoint();playingEpisode=$('anime-episode').value;restoring=true;
  try {await startAnimeStream(quality.url, historyFor(historyMovie)?.episode === $('anime-episode').value ? historyFor(historyMovie).position : 0);$('video-shell').scrollIntoView({block:'center'});}catch(error){restoring=false;$('player-status').textContent=error.message;}
}
$('video-shell').addEventListener('anime-play',playSelectedAnime);

$('anime-quality').addEventListener('change',async()=>{
  const video=$('embedded-video');if(!video.getAttribute('src'))return;
  const episode=animeEpisodes.find(episode=>String(episode.ordinal)===$('anime-episode').value);
  const quality=episode?.qualities.find(quality=>String(quality.quality)===$('anime-quality').value);
  if(quality)try{await startAnimeStream(quality.url,video.currentTime);}catch(error){$('player-status').textContent=error.message;}
});
const linkedAnime=Number(new URLSearchParams(location.search).get('anime'));
if(Number.isSafeInteger(linkedAnime)&&linkedAnime>0){state.anime=true;state.library=false;load();openAnimeMovie({animeId:linkedAnime,title:'Аниме'});}

function favoriteButton(movie) {
  const button=el('button','primary');
  const refresh=()=>{const saved=favorites.some(row=>String(row.id)===String(movie.id));button.textContent=saved?'Убрать из библиотеки':'+ В библиотеку';button.setAttribute('aria-pressed',String(saved));};
  refreshFavorite=refresh;refresh();profileReady.then(refresh);
  button.addEventListener('click',async()=>{
    button.disabled=true;
    try {
      await profileReady;
      const saved=favorites.some(row=>String(row.id)===String(movie.id));
      const record={...movie,title:movie.title.slice(0,200)};
      libraryRevision++;
      if(profileNick){const nick=profileNick;const data=await profileLibrary(nick,saved?'remove':'add',{movie:record});if(nick!==profileNick)return;favorites=data.movies;}
      else {const next=saved?favorites.filter(row=>String(row.id)!==String(movie.id)):[record,...favorites].slice(0,100);localStorage.setItem('dimovie-favorites',JSON.stringify(next));favorites=next;}
      refresh();if(state.library)load();
    } catch(error){button.textContent='Не удалось сохранить — повторить';button.title=error.message;}
    finally {button.disabled=false;}
  });
  return button;
}
$('account-tab').addEventListener('click',()=>{$('account-nick').value=profileNick;$('account-import').checked=false;$('account-status').textContent='';$('account-logout').hidden=!profileNick;$('account-dialog').showModal();});
$('account-close').addEventListener('click',()=>$('account-dialog').close());
$('account-form').addEventListener('submit',async event=>{
  event.preventDefault();$('account-submit').disabled=true;$('account-logout').disabled=true;
  try {
    const nick=normalizeNick($('account-nick').value);
    $('account-status').textContent='Открываем библиотеку…';
    const guest=readFavorites();
    const data=await profileLibrary(nick,$('account-import').checked && guest.length?'import':'get',$('account-import').checked && guest.length?{movies:guest}:{});
    localStorage.setItem('dimovie-profile',data.nick);profileNick=data.nick;libraryRevision++;favorites=data.movies;profileReady=Promise.resolve();
    updateAccountButton();refreshFavorite();$('account-dialog').close();if(state.library)load();
  }catch(error){$('account-status').textContent=error.message;}
  finally{$('account-submit').disabled=false;$('account-logout').disabled=false;}
});
$('account-logout').addEventListener('click',()=>{localStorage.removeItem('dimovie-profile');profileNick='';libraryRevision++;favorites=readFavorites();profileReady=Promise.resolve();updateAccountButton();refreshFavorite();$('account-dialog').close();if(state.library)load();});

// ---- Series: seasons, episodes, continue watching, watched marks and next episode ----
function leaveSeries() {
  cancelNext();
  series = null; watchedMarked = '';
  $('series-panel').hidden = true; $('next-episode').hidden = true;
  $('episode-list').replaceChildren(); $('season-select').replaceChildren(); $('series-status').textContent = '';
}
function dateRu(value) { return /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value.split('-').reverse().join('.') : ''; }
async function openSeries(show) {
  if (selectedMovie?.id !== show.id) { checkpoint(); await stopPlayer(); }
  leaveSeries(); playingEpisode = '';
  catalogueScroll = window.scrollY; selectedMovie = show; trackMovie(show);
  $('catalog-page').hidden = true; $('watch-page').hidden = false;
  window.scrollTo({ top: 0, behavior: 'instant' });
  detailController?.abort(); detailController = new AbortController();
  const signal = detailController.signal;
  const content = $('movie-content'); content.replaceChildren(el('p', 'detail-body', 'Загружаем сериал…'));
  try {
    const details = await api(`tv/${show.tvId}`, { append_to_response: 'external_ids' }, signal);
    if (signal.aborted) return;
    const record = showCard(details);
    selectedMovie = record; historyMovie = record;
    const body = el('div', 'detail-body'); const title = el('h1', '', details.name); title.id = 'movie-title';
    const meta = el('div', 'metadata');
    const first = (details.first_air_date || '').slice(0, 4), last = (details.last_air_date || '').slice(0, 4);
    const years = first ? (details.in_production ? `${first}–н. в.` : last && last !== first ? `${first}–${last}` : first) : '';
    const runtime = details.episode_run_time?.[0];
    [details.vote_average > 0 ? `★ ${details.vote_average.toFixed(1)}` : '', years, details.number_of_seasons ? `Сезонов: ${details.number_of_seasons}` : '', runtime ? `${runtime} мин` : '', 'Сериал'].filter(Boolean).forEach(text => meta.append(el('span', '', text)));
    const genres = el('div', 'genres', (details.genres || []).map(g => g.name).join(' · '));
    const actions = el('div', 'actions');
    const episodesButton = el('button', 'secondary', '▶ Серии'); episodesButton.addEventListener('click', () => $('series-panel').scrollIntoView({ block: 'start' }));
    actions.append(favoriteButton(record), episodesButton);
    body.append(title, meta, genres, el('p', 'overview', details.overview || 'Описание пока не добавлено.'), actions);
    content.replaceChildren(image(details.poster_path, 'w342', 'movie-poster'), body);
    document.title = `${details.name} — DIMovie`;
    const imdb = details.external_ids?.imdb_id || '';
    const seasons = viewingSeasons(details.seasons);
    series = { record, details, imdb, seasons, season: null, episodes: [], current: null, backdrop: posterUrl(details.backdrop_path, 'w1280') };
    openPlayer(details.name, series.backdrop, imdb, { title: details.name, originalTitle: details.original_name, year: first, series: true });
    $('series-panel').hidden = false;
    if (!seasons.length) { $('series-status').textContent = 'TMDB пока не знает серий этого сериала.'; return; }
    if (!imdb) $('series-status').textContent = 'У сериала нет IMDb ID — раздачи не найдутся автоматически. Можно вставить свою ссылку в плеере.';
    $('season-select').replaceChildren(...seasons.map(s => { const option = el('option', '', s.season_number === 0 ? 'Спецвыпуски' : `Сезон ${s.season_number}`); option.value = String(s.season_number); return option; }));
    // Continue where the viewer stopped: the saved episode, or the next one if it was finished.
    const saved = historyFor(record), savedEpisode = parseEpisodeKey(saved?.episode);
    let start = savedEpisode && seasons.some(s => s.season_number === savedEpisode.season) ? savedEpisode : null;
    await showSeason(start ? start.season : seasons[0].season_number, signal);
    if (signal.aborted || series?.record !== record) return;
    if (start && (watchedEpisodes(record.tvId).has(episodeKey(start.season, start.episode)) || (saved.duration > 0 && saved.position > saved.duration * .92))) {
      const next = nextEpisode(details.seasons, start.season, start.episode, series.episodes);
      if (next) { if (next.season !== series.season) await showSeason(next.season, signal); start = next; }
    }
    if (signal.aborted || series?.record !== record) return;
    if (!start) {
      const watched = watchedEpisodes(record.tvId), today = new Date().toISOString().slice(0, 10);
      const firstOpen = series.episodes.find(e => !watched.has(episodeKey(series.season, e.episode_number)) && (!e.air_date || e.air_date <= today)) || series.episodes[0];
      if (firstOpen) start = { season: series.season, episode: firstOpen.episode_number };
    }
    if (start) await chooseEpisode(start);
    if (savedEpisode) $('series-status').textContent ||= `Продолжить: ${episodeLabel(start.season, start.episode)}`;
  } catch (error) { if (!signal.aborted) content.replaceChildren(el('p', 'detail-body', error.message)); }
}
async function showSeason(number, signal = detailController?.signal) {
  if (!series) return;
  const current = series;
  $('season-select').value = String(number);
  $('episode-list').setAttribute('aria-busy', 'true');
  $('episode-list').replaceChildren(el('p', 'note', 'Загружаем серии…'));
  try {
    const data = await api(`tv/${current.record.tvId}/season/${number}`, {}, signal);
    if (signal?.aborted || series !== current) return;
    current.season = number;
    current.episodes = (data.episodes || []).filter(e => Number.isInteger(e.episode_number) && e.episode_number > 0).sort((a, b) => a.episode_number - b.episode_number);
    renderEpisodes();
  } catch (error) {
    if (!signal?.aborted && series === current) $('episode-list').replaceChildren(el('p', 'note', error.message));
  } finally { $('episode-list').removeAttribute('aria-busy'); }
}
function renderEpisodes() {
  if (!series) return;
  const watched = watchedEpisodes(series.record.tvId), saved = historyFor(series.record), today = new Date().toISOString().slice(0, 10);
  const items = series.episodes.map(e => {
    const key = episodeKey(series.season, e.episode_number), isWatched = watched.has(key);
    const current = series.current && series.current.season === series.season && series.current.episode === e.episode_number;
    const node = el('div', 'episode' + (current ? ' current' : '') + (isWatched ? ' watched' : ''));
    const main = el('button', 'episode-main'); main.type = 'button';
    const aired = !e.air_date || e.air_date <= today;
    main.disabled = !aired;
    main.setAttribute('aria-label', `${episodeLabel(series.season, e.episode_number)} ${e.name || ''}${aired ? '' : ', ещё не вышла'}`);
    if (current) main.setAttribute('aria-current', 'true');
    const still = el('div', 'episode-still'); still.append(image(e.still_path || series.details.backdrop_path, 'w300'));
    still.append(el('span', 'episode-code', episodeLabel(series.season, e.episode_number)));
    if (saved?.episode === key && saved.duration > 0 && !isWatched) { const bar = el('div', 'episode-progress'); const fill = el('span'); fill.style.width = Math.min(100, saved.position / saved.duration * 100).toFixed(1) + '%'; bar.append(fill); still.append(bar); }
    const text = el('div', 'episode-text');
    text.append(el('strong', '', `${e.episode_number}. ${e.name || 'Серия ' + e.episode_number}`),
      el('span', '', aired ? [dateRu(e.air_date), e.runtime ? `${e.runtime} мин` : ''].filter(Boolean).join(' · ') : `Выйдет ${dateRu(e.air_date)}`));
    main.append(still, text);
    main.addEventListener('click', () => chooseEpisode({ season: series.season, episode: e.episode_number }, true));
    const mark = el('button', 'episode-watched', '✓'); mark.type = 'button';
    mark.setAttribute('aria-pressed', String(isWatched));
    mark.setAttribute('aria-label', isWatched ? 'Снять отметку «просмотрено»' : 'Отметить как просмотренную');
    mark.title = isWatched ? 'Просмотрено — снять отметку' : 'Отметить как просмотренную';
    mark.hidden = !aired;
    mark.addEventListener('click', () => { setWatched(series.record.tvId, key, !isWatched); renderEpisodes(); });
    node.append(main, mark);
    return node;
  });
  $('episode-list').replaceChildren(...items);
  if (!items.length) $('episode-list').append(el('p', 'note', 'В этом сезоне пока нет серий.'));
}
function episodeTitle(episode) {
  const data = series.season === episode.season ? series.episodes.find(e => e.episode_number === episode.episode) : null;
  return `${series.details.name} · ${episodeLabel(episode.season, episode.episode)}${data?.name ? ' · ' + data.name : ''}`;
}
async function chooseEpisode(episode, scroll = false, autoPlay = false) {
  if (!series) return;
  cancelNext();
  checkpoint();
  series.current = episode; playingEpisode = episodeKey(episode.season, episode.episode); watchedMarked = '';
  renderEpisodes(); updateNextButton();
  const title = episodeTitle(episode);
  if (scroll) $('inline-player').scrollIntoView({ block: 'start' });
  if (autoPlay) { try { if (await playEpisodeFromLoaded(episode)) { selectEpisode(title, episode, false); return; } } catch {} }
  await selectEpisode(title, episode, autoPlay);
}
function upcoming() {
  if (!series?.current) return null;
  const { season, episode } = series.current;
  return nextEpisode(series.details.seasons, season, episode, series.season === season ? series.episodes : []);
}
function updateNextButton(seconds = 0) {
  const next = upcoming();
  $('next-episode').hidden = !next;
  if (!next) return;
  $('next-episode').classList.toggle('counting', seconds > 0);
  $('next-episode').textContent = seconds > 0 ? `${episodeLabel(next.season, next.episode)} через ${seconds} с · сейчас ▶` : `Следующая: ${episodeLabel(next.season, next.episode)} ▶`;
}
function cancelNext() { clearInterval(nextTimer); nextTimer = null; if (series) updateNextButton(); }
async function playNext() {
  cancelNext();
  const next = upcoming();
  if (!next || !series) return;
  markCurrentWatched();
  if (next.season !== series.season) await showSeason(next.season);
  await chooseEpisode(next, false, true);
}
function markCurrentWatched() {
  if (!series?.current) return;
  const key = episodeKey(series.current.season, series.current.episode);
  if (watchedMarked === key) return;
  watchedMarked = key; setWatched(series.record.tvId, key, true); renderEpisodes();
}
$('next-episode').addEventListener('click', playNext);
$('season-select').addEventListener('change', () => showSeason(Number($('season-select').value)));
historyVideo.addEventListener('timeupdate', () => {
  if (series?.current && historyVideo.duration > 0 && Number.isFinite(historyVideo.duration) && historyVideo.currentTime / historyVideo.duration > .92) markCurrentWatched();
});
historyVideo.addEventListener('ended', () => {
  if (!series?.current) return;
  markCurrentWatched();
  if (!upcoming()) return;
  let left = 10; updateNextButton(left);
  nextTimer = setInterval(() => { left--; if (left <= 0) playNext(); else updateNextButton(left); }, 1000);
});
for (const name of ['play', 'seeking']) historyVideo.addEventListener(name, () => { if (nextTimer) cancelNext(); });
