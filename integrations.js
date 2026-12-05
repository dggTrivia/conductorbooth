import {dinkMediaOption, mediaId, normalize, parseQuery, rankMovies} from './rules.js';
import {publicMovies} from './public-movies.js';

export function integrations(credentials, fetcher = fetch) {
  const publicCatalog = publicMovies(fetcher);
  async function request(url, service, options = {}) {
    let response;
    try {
      response = await fetcher(url, {...options, redirect: 'error', signal: AbortSignal.timeout(12000)});
    } catch {
      throw new Error(`${service} could not be reached.`);
    }
    if (!response.ok) {
      const error = new Error(`${service} returned HTTP ${response.status}.`);
      error.status = response.status;
      if (service === 'YouTube' && response.status === 403) {
        const payload = await response.json().catch(() => null);
        if (payload?.error?.errors?.some(item => ['quotaExceeded','dailyLimitExceeded','rateLimitExceeded'].includes(item.reason))) error.status = 429;
      }
      throw error;
    }
    try {
      return await response.json();
    } catch {
      throw new Error(`${service} returned an unreadable response.`);
    }
  }

  async function dink(path, parameters = {}, create = false) {
    const key = credentials().dink;
    if (!key) throw new Error('Add a DinkDonk API key under API connections.');
    const url = new URL(path, 'https://dinkdonk.mov');
    const fields = new URLSearchParams({...parameters, apiKey: key});
    if (!create) url.search = fields.toString();
    const payload = await request(url, 'DinkDonk', create ? {method: 'POST', body: fields} : {});
    if (payload.code !== 200 || !payload.data) {
      const error = new Error('DinkDonk rejected the API request.');
      error.status = Number(payload.code);
      throw error;
    }
    return payload.data;
  }

  function tmdb(path, parameters = {}) {
    const token = credentials().tmdb;
    if (!token) throw new Error('Add a TMDB API Read Access Token under API connections.');
    const url = new URL('/3' + path, 'https://api.themoviedb.org');
    const v3 = /^[a-f0-9]{32}$/i.test(token);
    url.search = new URLSearchParams(v3 ? {...parameters, api_key: token} : parameters);
    return request(url, 'TMDB', v3 ? {} : {headers: {Authorization: `Bearer ${token}`}});
  }

  const byImdb = id => tmdb('/find/' + id,{external_source:'imdb_id'});
  function checkTvAccess(mode) {
    if (mode !== 'movie' && !credentials().tmdb) {
      throw new Error('Add a TMDB token or key under API connections to accept TV shows.');
    }
  }

  async function lookup(raw, mode = 'movie') {
    const prefix = /^(tv|movie):\s*/i.exec(raw.trim());
    const requested = prefix?.[1].toLowerCase();
    if (requested && mode !== 'mixed' && requested !== mode) return null;
    raw = raw.trim().slice(prefix?.[0].length ?? 0);
    let query;
    try {
      query = parseQuery(raw);
    } catch (error) {
      error.input = true;
      throw error;
    }
    const kind = requested ?? mode;
    checkTvAccess(kind);
    const match = query.imdbId && credentials().tmdb ? await byImdb(query.imdbId) : null;
    if (kind === 'movie') return lookupMovie(raw,query,match);
    if (kind === 'tv') return lookupTv(raw,query,match);
    const candidates = (await Promise.all([lookupMovie(raw,query,match),lookupTv(raw,query,match)])).filter(Boolean);
    if (candidates.length < 2 || query.imdbId) return candidates[0] ?? null;
    return rankMovies(candidates.map(entry => ({title:entry.title,original_title:entry.originalTitle,
      release_date:entry.year,entry})),query)[0]?.movie.entry ?? candidates[0];
  }

  async function lookupMovie(raw, query, match) {
    if (!credentials().tmdb) {
      const movie = await publicCatalog.lookup(query);
      if (movie || !query.year || raw.trim().endsWith(')')) return movie;
      return publicCatalog.lookup({title:raw.trim(), exact:true});
    }
    const find = async id => (await byImdb(id)).movie_results ?? [];
    let choice;
    if (query.imdbId) {
      choice = match?.movie_results?.[0];
    } else {
      const params = {query: query.title, include_adult: 'false'};
      if (query.year) params.primary_release_year = query.year;
      const results = (await tmdb('/search/movie', params)).results ?? [];
      let ranked = rankMovies(results, query);
      if (ranked[0]?.score !== 1) {
        // IMDb suggestions can supply candidates when the misspelling yields no TMDB hits.
        const url = 'https://v3.sg.media-imdb.com/suggestion/i/' + encodeURIComponent(query.title.toLowerCase()) + '.json';
        const suggestions = await request(url, 'IMDb').catch(() => ({}));
        const candidates = (suggestions.d ?? []).filter(item => /^tt\d+$/.test(item.id) &&
          (['movie','tvMovie','video'].includes(item.qid) || ['feature','TV movie','video'].includes(item.q)) &&
          (!query.year || String(item.y) === query.year)).slice(0, 5);
        const extras = await Promise.all(candidates.map(item => find(item.id)));
        ranked = rankMovies([...results, ...extras.flat()], query);
      }
      choice = ranked[0]?.movie;
      // A title ending in four digits can itself be the title, e.g. Blade Runner 2049.
      if (!choice && query.year && !raw.trim().endsWith(')')) {
        const literal = raw.trim();
        const alternatives = (await tmdb('/search/movie', {query: literal, include_adult: 'false'})).results ?? [];
        choice = rankMovies(alternatives, {title: literal}).find(result => result.score === 1)?.movie;
      }
    }
    if (!choice?.id) return null;
    const detail = await tmdb('/movie/' + choice.id);
    return {id: detail.id, imdbId: detail.imdb_id, title: detail.title,
      originalTitle: detail.original_title, year: detail.release_date?.slice(0,4),
      runtime: detail.runtime, genres: detail.genres.map(item => item.name),
      tmdbScore:detail.vote_count > 0 ? detail.vote_average : null,originalLanguage:detail.original_language,
      poster: detail.poster_path ? 'https://image.tmdb.org/t/p/w92' + detail.poster_path : null};
  }

  async function lookupTv(raw, query, match) {
    let choice = match?.tv_results?.[0];
    if (!query.imdbId) {
      async function search(title, year) {
        const results = (await tmdb('/search/tv',{query:title,include_adult:'false',...(year ? {first_air_date_year:year} : {})})).results ?? [];
        return rankMovies(results.map(show => ({...show,title:show.name,original_title:show.original_name,
          release_date:show.first_air_date})),{title,year});
      }
      choice = (await search(query.title,query.year))[0]?.movie;
      if (!choice && query.year && !raw.endsWith(')')) {
        choice = (await search(raw)).find(result => result.score === 1)?.movie;
      }
    }
    if (!choice?.id) return null;
    const detail = await tmdb('/tv/' + choice.id,{append_to_response:'external_ids'});
    const aliases = {'Action & Adventure':['Action','Adventure'],'Sci-Fi & Fantasy':['Science Fiction','Fantasy'],'War & Politics':['War']};
    return {id:mediaId('tv',detail.id),mediaType:'tv',imdbId:detail.external_ids?.imdb_id,
      title:detail.name,originalTitle:detail.original_name,firstAirDate:detail.first_air_date,
      year:detail.first_air_date?.slice(0,4),
      runtime:detail.episode_run_time?.find(minutes => minutes > 0) || detail.last_episode_to_air?.runtime,
      tmdbScore:detail.vote_count > 0 ? detail.vote_average : null,originalLanguage:detail.original_language,
      genres: [...new Set((detail.genres ?? []).flatMap(genre => aliases[genre.name] ?? [genre.name]))],
      poster:detail.poster_path ? 'https://image.tmdb.org/t/p/w92' + detail.poster_path : null};
  }

  async function bookingClues(movie) {
    if (!credentials().tmdb) return {};
    const {type,tmdbId} = dinkMediaOption(movie.id);
    const movieTypes = new Set(['G','PG','PG-13','R','NC-17']);
    const tvTypes = new Set(['TV-Y','TV-Y7','TV-G','TV-PG','TV-14','TV-MA']);
    const detail = await tmdb(`/${type}/${tmdbId}`,{append_to_response:type === 'tv' ? 'keywords,content_ratings' : 'keywords,release_dates'});
    const usReleases = detail.release_dates?.results?.find(row => row.iso_3166_1 === 'US')?.release_dates ?? [];
    const certification = type === 'tv'
      ? detail.content_ratings?.results?.find(row => row.iso_3166_1 === 'US' && tvTypes.has(row.rating))?.rating
      : [3,2,4,5,6,1].map(kind => usReleases.find(row => row.type === kind && movieTypes.has(row.certification))?.certification).find(Boolean);
    return {score:detail.vote_count > 0 ? detail.vote_average : null,certification,language:detail.original_language,
      keywords:(detail.keywords?.keywords ?? detail.keywords?.results ?? []).map(keyword => keyword.name).filter(name => typeof name === 'string')};
  }

  async function history(movie) {
    const records = new Map();
    const titles = new Set([movie.title, movie.originalTitle].filter(Boolean));
    const type = movie.mediaType ?? 'movie';
    for (const title of titles) {
      let page = 1;
      let data;
      do {
        data = await dink('/api/history', {type, search: title, page});
        if (!Array.isArray(data.results)) throw new Error('DinkDonk watch history is unavailable.');
        for (const entry of data.results) {
          const episodeSuffix = type === 'tv' && /\s+-\s+S\d+(?:E\d+(?:-E?\d+)?)?$/i.exec(entry.title);
          const seriesTitle = episodeSuffix ? entry.title.slice(0,episodeSuffix.index) : entry.title;
          const sameTitle = [...titles].some(name => normalize(name) === normalize(seriesTitle));
          if ((movie.imdbId && movie.imdbId === entry.imdbId) || ((!entry.imdbId || episodeSuffix) && sameTitle)) {
            records.set(entry.id, entry);
          }
        }
      } while (page++ < data.pages);
    }
    return [...records.values()].sort((a,b) => b.watchedAt - a.watchedAt);
  }

  async function tmdbTrailers(movie) {
    if (!credentials().tmdb) return [];
    const {type,tmdbId} = dinkMediaOption(movie.id);
    const {results = []} = await tmdb(`/${type}/${tmdbId}/videos`);
    const trailers = results.filter(video => video.site === 'YouTube' && video.type === 'Trailer' &&
      /^[a-zA-Z0-9_-]{11}$/.test(video.key));
    return trailers.sort((a,b) => Number(!!b.official) - Number(!!a.official))
      .map(video => ({source:'tmdb',video:video.key,title:video.name}));
  }

  async function searchTrailers(movie,hd = true) {
    const key = credentials().youtube;
    const title = normalize(movie.title);
    if (!key || !title) return [];
    const url = new URL('/youtube/v3/search','https://youtube.googleapis.com');
    url.search = new URLSearchParams({part:'snippet',type:'video',maxResults:'8',videoEmbeddable:'true',
      ...(hd ? {videoDefinition:'high'} : {}),
      q:[movie.title,movie.year,'official trailer',hd ? 'HD' : null].filter(Boolean).join(' ')});
    const data = await request(url,'YouTube',{headers:{'x-goog-api-key':key}});
    const year = String(movie.year ?? '');
    const matches = (data.items ?? []).filter(item => /^[a-zA-Z0-9_-]{11}$/.test(item.id?.videoId))
      .map(item => {
        const text = normalize(item.snippet?.title?.replace(/&(?:amp|quot|apos|#39);/g, entity => entity === '&amp;' ? ' ' : ''));
        return {id:item.id.videoId,title:item.snippet?.title,text,words:text.split(' ')};
      })
      .filter(({text,words}) => (' ' + text + ' ').includes(' ' + title + ' ') && words.includes('trailer') &&
        !/\b(?:fan made|fanmade|concept|reaction|breakdown|explained|parody|fake)\b/.test(text))
      .filter(({text}) => {
        const years = text.replace(title,'').match(/\b(?:18|19|20)\d{2}\b/g);
        return !year || !years || years.includes(year);
      });
    const rank = item => Number(item.words.includes(year)) * 2 + Number(item.words.includes('official'));
    const ranked = matches.filter(item => rank(item) > 0).sort((a,b) => rank(b) - rank(a));
    if (!ranked.length && hd) return searchTrailers(movie,false);
    return ranked.map(item => ({source:'youtube',video:item.id,title:item.title,definition:hd ? 'hd' : null}));
  }

  function providerIssue(service,error) {
    if (error.status === 429) return service + ' rate or quota limit reached.';
    if ([400,401,403].includes(error.status)) return service + ' refused access. Check API connections.';
    return service + ' could not complete the request.';
  }

  return {lookup, history,
    async testConnection(service) {
      if (!credentials()[service]) throw new Error('Save a key before testing the connection.');
      const checks = {
        dink:() => dink('/api/history',{type:'movie',page:1}),
        tmdb:() => tmdb('/configuration'),
        youtube:() => request(new URL('https://youtube.googleapis.com/youtube/v3/videos?part=status&id=m8e-FF8MsqU'),
          'YouTube',{headers:{'x-goog-api-key':credentials().youtube}})
      };
      try {
        await checks[service]();
      } catch (error) {
        throw new Error(providerIssue({dink:'DinkDonk',tmdb:'TMDB',youtube:'YouTube'}[service],error));
      }
    },
    async trailerSources(movie, issue = () => {}) {
      const [tmdbOptions,youtubeOptions] = await Promise.all([
        tmdbTrailers(movie).catch(error => { issue(providerIssue('TMDB',error)); return []; }),
        searchTrailers(movie).catch(error => { issue(providerIssue('YouTube',error)); return []; })
      ]);
      const unique = new Map();
      for (const option of [...youtubeOptions,...tmdbOptions]) {
        const previous = unique.get(option.video);
        if (previous) {
          if (previous.source !== option.source) previous.alsoListedOn = option.source;
        } else unique.set(option.video,option);
      }
      const options = [...unique.values()];
      const key = credentials().youtube;
      if (!key) return options;
      const enriched = [];
      for (let index = 0; index < options.length; index += 50) {
        const batch = options.slice(index,index+50);
        const url = new URL('/youtube/v3/videos','https://youtube.googleapis.com');
        url.search = new URLSearchParams({part:'status,contentDetails,snippet',id:batch.map(option => option.video).join(',')});
        const details = await request(url,'YouTube',{headers:{'x-goog-api-key':key}}).catch(error => {
          issue(providerIssue('YouTube',error));
          return null;
        });
        if (!details) {
          enriched.push(...batch);
          continue;
        }
        const byId = new Map((details.items ?? []).map(video => [video.id,video]));
        for (const option of batch) {
          const item = byId.get(option.video);
          if (!item?.status?.embeddable) continue;
          const duration = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(item.contentDetails?.duration);
          const seconds = duration && Number(duration[1] ?? 0) * 3600 +
            Number(duration[2] ?? 0) * 60 + Number(duration[3] ?? 0);
          enriched.push({...option,title:item.snippet?.title ?? option.title,channel:item.snippet?.channelTitle,
            definition:item.contentDetails?.definition ?? option.definition,durationSeconds:seconds || null});
        }
      }
      return enriched;
    },
    digitalRelease: async movie => {
      if (!credentials().tmdb) return {status:'unknown'};
      const data = await tmdb('/movie/' + movie.id + '/release_dates');
      if (!Array.isArray(data.results)) throw new Error('Digital release dates could not be read.');
      const dates = data.results.filter(region => region.iso_3166_1 === 'US')
        .flatMap(region => region.release_dates ?? [])
        .filter(release => release.type === 4 && /^\d{4}-\d{2}-\d{2}T/.test(release.release_date))
        .map(release => release.release_date.slice(0,10)).sort();
      return dates.length ? {status:'dated',date:dates[0]} : {status:'unknown'};
    },
    rating: id => dink('/api/rating/' + encodeURIComponent(id)),
    poll: id => dink('/api/poll/' + encodeURIComponent(id)),
    checkRaceTitles: (mode, history) => {
      checkTvAccess(mode);
      return Promise.all([
        ...(history ? [dink('/api/history',{type:mode === 'tv' ? 'tv' : 'movie',page:1})] : []),
        credentials().tmdb ? tmdb('/configuration') : publicCatalog.check()
      ]);
    },
    check: (mode = 'movie') => {
      if (mode === 'people') return dink('/api/history',{type:'movie',page:1});
      checkTvAccess(mode);
      return Promise.all([dink('/api/history', {type:mode === 'tv' ? 'tv' : 'movie',page:1}),
        credentials().tmdb ? tmdb('/configuration') : publicCatalog.check()]);
    },
    bookingClues,
    create: ({title, type, ids, includeConductorsChoice, blindOptions, duration=3, resultState='public', broadcast=true, randomize=true, maxOptions=6, maxPoints}) => dink('/api/create', {
      title, type, duration, resultState, broadcast: String(broadcast), randomize: String(randomize),
      options: JSON.stringify(blindOptions ? blindOptions.map(option => option.title) :
        [...ids.map(id => textChoice(id)?.title ?? dinkMediaOption(id)), ...(includeConductorsChoice ? [conductorsChoice.title] : [])]),
      ...(type === 'multi_choice' ? {maxOptions: Math.min(maxOptions, ids.length + Number(!!includeConductorsChoice))} : {}),
      ...(type === 'point_assignment' && maxPoints ? {maxPoints} : {})
    }, true)
  };
}
import {conductorsChoice, textChoice} from './public/shared.js';
