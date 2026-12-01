import {normalize, rankMovies} from './rules.js';

const tmdbHost = 'https://www.themoviedb.org';
const imdbHost = 'https://v3.sg.media-imdb.com';
const entities = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};

function text(html) {
  return html.replace(/<[^>]*>/g,'').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi,(entity, code) => {
    if (!code.startsWith('#')) return entities[code] ?? entity;
    const hex = code[1].toLowerCase() === 'x';
    const point = parseInt(code.slice(hex ? 2 : 1),hex ? 16 : 10);
    return point <= 0x10ffff ? String.fromCodePoint(point) : entity;
  }).trim();
}

export function parseMovieSearch(html) {
  const section = /<div\s+id=["']movie_results["'][\s\S]*?(?=<div\s+id=["']tv_results["']|<\/section>)/i.exec(html)?.[0];
  if (!section) throw new Error('TMDB’s public search layout changed.');
  const links = /<a\b(?=[^>]*\bhref=["']\/movie\/(\d+)(?:-[^"'/?]*)?(?:\?[^"']*)?["'])[^>]*>\s*<h2\b[^>]*>([\s\S]*?)<\/h2>/gi;
  const movies = new Map();
  for (const [,id,title] of section.matchAll(links)) {
    movies.set(Number(id),{id:Number(id),title:text(title)});
  }
  if (!movies.size && /href=["']\/movie\/\d+/.test(section)) {
    throw new Error('TMDB’s public search cards could not be read.');
  }
  return [...movies.values()];
}

export function parseMovieDetail(html, id) {
  const scripts = html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  let film;
  for (const [,source] of scripts) {
    try {
      const parsed = JSON.parse(source);
      if (parsed['@type'] === 'Movie') {
        film = parsed;
        break;
      }
    } catch {
      // Other structured data can be malformed independently of the movie metadata.
    }
  }
  if (!film?.name || Number(/\/movie\/(\d+)/.exec(film.url)?.[1]) !== id) {
    throw new Error('TMDB’s public movie metadata could not be read.');
  }
  const imdbLink = (film.sameAs ?? []).find(url => /^https?:\/\/(?:www\.)?imdb\.com\/title\/tt\d+\/?$/.test(url));
  const duration = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(film.duration);
  const runtime = duration ? (Number(duration[1]) || 0) * 60 + (Number(duration[2]) || 0) +
    Math.ceil((Number(duration[3]) || 0) / 60) : null;
  const posterFile = /^https:\/\/(?:image\.tmdb\.org|media\.themoviedb\.org)\/t\/p\/[^/]+\/(\w+\.(?:jpg|png|webp))$/i.exec(film.image)?.[1];
  const original = /<strong>\s*(?:<bdi[^>]*>)?Original Title(?:<\/bdi>)?\s*<\/strong>\s*([^<]+)/i.exec(html)?.[1];
  return {id, title:film.name, originalTitle:original ? text(original) : film.name,
    imdbId:imdbLink?.match(/tt\d+/)?.[0], year:film.datePublished?.slice(0,4),
    runtime, genres:Array.isArray(film.genre) ? film.genre : film.genre ? [film.genre] : [],
    poster:posterFile ? 'https://image.tmdb.org/t/p/w92/' + posterFile : null,
    votes:film.aggregateRating?.ratingCount ?? 0,
    tmdbScore:film.aggregateRating?.ratingCount > 0 ? film.aggregateRating.ratingValue : null,originalLanguage:film.inLanguage};
}

export function publicMovies(fetcher = fetch) {
  const details = new Map();
  async function fetchPage(url) {
    let response;
    try {
      response = await fetcher(url,{headers:{'Accept-Language':'en-US,en;q=0.9'}, signal:AbortSignal.timeout(10000)});
    } catch {
      throw new Error('Public movie lookup could not be reached. Retry from the host page.');
    }
    if (!response.ok) throw new Error(`Public movie lookup returned HTTP ${response.status}.`);
    return response;
  }
  async function search(title) {
    const url = new URL('/search/movie',tmdbHost);
    url.search = new URLSearchParams({query:title,language:'en-US'});
    return parseMovieSearch(await (await fetchPage(url)).text());
  }
  async function detail(id) {
    const cached = details.get(id);
    if (cached && cached.expires > Date.now()) return cached.movie;
    const url = new URL('/movie/' + id,tmdbHost);
    url.searchParams.set('language','en-US');
    const movie = parseMovieDetail(await (await fetchPage(url)).text(),id);
    if (details.size >= 256) details.delete(details.keys().next().value);
    details.set(id,{movie,expires:Date.now()+3600000});
    return movie;
  }
  async function suggestions(query) {
    const value = query.toLowerCase();
    const url = imdbHost + '/suggestion/' + value[0].replace(/[^a-z0-9]/,'x') + '/' + encodeURIComponent(value) + '.json';
    const result = await (await fetchPage(url)).json();
    return (result.d ?? []).filter(item => /^tt\d+$/.test(item.id) && typeof item.l === 'string' &&
      (['movie','tvMovie','video'].includes(item.qid) || ['feature','TV movie','video'].includes(item.q)));
  }
  async function readCandidates(candidates) {
    const unique = [...new Map(candidates.map(movie => [movie.id,movie])).values()];
    return Promise.all(unique.slice(0,10).map(movie => detail(movie.id)));
  }
  function ranked(movies, query) {
    const list = movies.map(movie => ({...movie,release_date:movie.year,original_title:movie.originalTitle,vote_count:movie.votes}));
    return rankMovies(list,query);
  }
  async function lookup(query) {
    if (query.imdbId) {
      const match = (await suggestions(query.imdbId)).find(item => item.id === query.imdbId);
      if (!match) return null;
      const films = await readCandidates(await search(match.l));
      return films.find(movie => movie.imdbId === query.imdbId) ?? null;
    }
    if (!normalize(query.title)) return null;
    const cards = await search(query.title);
    const close = rankMovies(cards,{title:query.title});
    const exact = close.filter(item => item.score === 1);
    const initial = await readCandidates((exact.length ? exact : close).map(item => item.movie));
    const match = ranked(initial,query)[0];
    if (match?.score === 1 || query.exact) return match?.score === 1 ? match.movie : null;

    // The suggestion index supplies alternate spellings and titles before a second TMDB lookup.
    const suggested = await suggestions(query.title).catch(() => []);
    const names = [...new Set(suggested
      .filter(item => !query.year || String(item.y) === query.year)
      .filter(item => normalize(item.l) !== normalize(query.title))
      .map(item => item.l))].slice(0,3);
    const alternatives = await Promise.all(names.map(search));
    const candidates = alternatives.flatMap(group => group.slice(0,4));
    const expanded = await readCandidates(candidates);
    return ranked([...initial,...expanded],query)[0]?.movie ?? null;
  }

  return {lookup, check: () => detail(157336)};
}
