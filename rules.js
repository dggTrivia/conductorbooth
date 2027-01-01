import {blindClueSettings, conductorsChoice, defaults, isSfb7, marblesModes, mediaModes, namedChoice, peopleChoiceDefaults, pollDefaults, pollSharedDefaults, runoffCount, sfb7FirstVoteTypes, wheelModes} from './public/shared.js';
export {defaults, pollDefaults, pollSharedDefaults};
const ballotTypes = ['single_choice','multi_choice','ranked_choice','point_assignment','instant_runoff'];
const wheelStages = ['off','first','second'];
export const genres = ['Action','Adventure','Animation','Comedy','Crime','Documentary','Drama','Family','Fantasy','History','Horror','Kids','Music','Mystery','News','Reality','Romance','Science Fiction','Soap','Talk','TV Movie','Thriller','War','Western'];
export const mediaId = (type,id) => type === 'tv' ? 'tv:' + id : id;
export function dinkMediaOption(id) {
  return typeof id === 'string' && id.startsWith('tv:')
    ? {type:'tv',tmdbId:Number(id.slice(3))} : {type:'movie',tmdbId:id};
}
export const mediaAllowed = (mode, title) => mode === 'mixed' || (mode ?? defaults.mediaMode) === (title.mediaType ?? 'movie');
export function validateMediaMode(mode = defaults.mediaMode) {
  if (typeof mode !== 'string' || !Object.hasOwn(mediaModes,mode)) throw new Error('Choose which titles can be requested.');
  return mode;
}
export function pollMediaId(option) {
  return ['movie','tv'].includes(option.type) && option.option?.tmdbId
    ? mediaId(option.type,option.option.tmdbId) : null;
}
export function sharedPollSettings(rules) {
  const {resultState = 'public', broadcast = true, randomize = true} =
    rules.pollShared ?? rules.pollSettings?.[0] ?? pollSharedDefaults;
  return {resultState,broadcast,randomize};
}
export function validateRules(input) {
  function number(name, min, max) {
    const value = input[name];
    if (value === '' || value == null) return null;
    const result = Number(value);
    if (!Number.isInteger(result) || result < min || result > max) {
      throw new Error(`Enter a valid value for ${name} (${min}–${max}).`);
    }
    return result;
  }
  const {mode, genreMatch, from, to, zone} = {...defaults, ...input};
  const mediaMode = validateMediaMode(input.mediaMode);
  const marblesMode = input.marblesMode === 'choices' ? 'play' : input.marblesMode ?? defaults.marblesMode;
  if (!Object.hasOwn(marblesModes,marblesMode)) throw new Error('Choose how to run the round.');
  const sfb7 = isSfb7({marblesMode});
  const sfb7Wildcards = number('sfb7Wildcards',1,2) ?? defaults.sfb7Wildcards;
  const ballotMode = sfb7 ? 'movies' : input.ballotMode ?? defaults.ballotMode;
  const peopleChoice = marblesMode === 'off' && ballotMode === 'people';
  const wheelAfter = sfb7 ? 'off' : input.wheelAfter ?? (peopleChoice ? peopleChoiceDefaults.wheelAfter : defaults.wheelAfter);
  const wheelMode = input.wheelMode ?? defaults.wheelMode;
  if (!['movies','people'].includes(ballotMode) || !wheelStages.includes(wheelAfter) || !Object.hasOwn(wheelModes,wheelMode)) {
    throw new Error('Choose a valid ballot and wheel mode.');
  }
  if (!['manual', 'auto'].includes(mode) || !['any', 'all'].includes(genreMatch)) {
    throw new Error('Choose an approval mode and genre match.');
  }
  const validTime = value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  if ((from || to) && (!validTime(from) || !validTime(to) || from === to)) {
    throw new Error('Enter two different times, or clear both.');
  }
  try {
    new Intl.DateTimeFormat('en', {timeZone: zone});
  } catch {
    throw new Error('Enter a valid timezone, such as UTC.');
  }
  const excludedGenres = input.excludedGenres ?? [];
  for (const selected of [input.genres,excludedGenres]) {
    if (!Array.isArray(selected) || selected.some(genre => !genres.includes(genre))) {
      throw new Error('Choose genres from the list.');
    }
  }
  if (input.genres.length && excludedGenres.length) throw new Error('Choose either included or excluded genres.');
  const yearFrom = number('yearFrom', 1800, 2199);
  const yearTo = number('yearTo', 1800, 2199);
  if (yearFrom && yearTo && yearFrom > yearTo) throw new Error('The earliest release year must come first.');
  const autoAt = number('autoAt', sfb7 ? 3 + sfb7Wildcards : 2, Number.MAX_SAFE_INTEGER);
  const runoffSize = number('runoffSize', 2, Number.MAX_SAFE_INTEGER);
  const runoffTrailers = input.runoffTrailers ?? 'off';
  if (!['off','before','during'].includes(runoffTrailers)) throw new Error('Choose when to play runoff trailers.');
  const {sfb7AutoTiebreak = null,sfb7FirstVoteType = null} = input;
  const sfb7MaxOptions = number('sfb7MaxOptions',1,6);
  if (sfb7AutoTiebreak !== null && typeof sfb7AutoTiebreak !== 'boolean' ||
      sfb7FirstVoteType !== null && !sfb7FirstVoteTypes.includes(sfb7FirstVoteType)) {
    throw new Error('Choose valid SFB7 voting settings.');
  }
  const margin = input.tiebreakMargin ?? defaults.tiebreakMargin;
  const autoTiebreak = input.autoTiebreak ?? defaults.autoTiebreak;
  const tiebreakMargin = typeof margin === 'number' || typeof margin === 'string' ? Number(margin) : NaN;
  if (typeof autoTiebreak !== 'boolean' || !Number.isFinite(tiebreakMargin) || tiebreakMargin < 0 || tiebreakMargin > 100) {
    throw new Error('Enter a tiebreaker margin between 0% and 100%.');
  }
  const pollShared = sharedPollSettings(input);
  if (!['public','conductor','admin'].includes(pollShared.resultState) ||
      typeof pollShared.broadcast !== 'boolean' || typeof pollShared.randomize !== 'boolean') {
    throw new Error('Choose valid shared poll settings.');
  }
  const previous = peopleChoice ? input.peopleChoicePrevious : null;
  const peopleChoicePrevious = wheelStages.includes(previous?.wheelAfter) && ballotTypes.includes(previous?.firstVoteType)
    ? {wheelAfter:previous.wheelAfter,firstVoteType:previous.firstVoteType} : null;
  return {mode, mediaMode, ballotMode, marblesMode, sfb7Wildcards, wheelAfter, wheelMode, peopleChoicePrevious, wheelSize:number('wheelSize',2,Number.MAX_SAFE_INTEGER),
    peopleWheelSize:number('peopleWheelSize',2,50),
    blindBooking:!sfb7 && ballotMode === 'movies' && input.blindBooking === true, blindClues:blindClueSettings(input),
    genreMatch, genres: [...new Set(input.genres)], excludedGenres:[...new Set(excludedGenres)],
    from, to, zone, yearFrom, yearTo, pollShared,
    runtime: number('runtime', 1, 10000), months: number('months', 1, 1200),
    lowVotes: number('lowVotes', 0, 100000), maxShowings: number('maxShowings', 0, 100000),
    perPerson: number('perPerson', 1, 1000),
    autoAt, runoffSize, runoffTrailers, autoTiebreak, tiebreakMargin, sfb7AutoTiebreak, sfb7FirstVoteType, sfb7MaxOptions, pollSettings:pollDefaults.map((preset,index) => {
      const config = {...preset,...input.pollSettings?.[index]};
      const title = String(config.title ?? '').trim().slice(0,150);
      if (!ballotTypes.includes(config.type)) {
        throw new Error('Choose a valid poll type.');
      }
      function integer(value,min,max,label) {
        const n = Number(value);
        if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Enter ${label} between ${min} and ${max}.`);
        return n;
      }
      return {title,type:config.type,
        duration:integer(config.duration,1,10080,'poll duration in minutes'),
        maxOptions:config.type === 'multi_choice' ? integer(config.maxOptions,1,6,'maximum choices') : null,
        maxPoints:config.type === 'point_assignment' && config.maxPoints
          ? integer(config.maxPoints,1,Number.MAX_SAFE_INTEGER,'maximum points') : null};
    })};
}

export function parseFrame(frame) {
  if (typeof frame !== 'string' || !frame.startsWith('MSG ')) return null;
  try {
    const {id, nick, data, timestamp} = JSON.parse(frame.slice(4));
    if (typeof nick === 'string' && nick && typeof data === 'string') {
      const text = data.trim().toLowerCase();
      if (text === '!rqchoice') return {id,user:nick,choice:true,timestamp};
      if (text === '!play') return {id,user:nick,play:true,timestamp};
      if (/^(?:10|[1-9])(?:[ \t]+(?:10|[1-9])){0,9}$/.test(text)) {
        const choices = text.split(/[ \t]+/).map(Number);
        return {id,user:nick,chatVote:choices.length === 1 ? choices[0] : choices,timestamp};
      }
    }
    const command = typeof data === 'string' && /^!(rqmovie|rqshow)\s+(.+?)\s*$/i.exec(data.trim());
    return typeof nick === 'string' && nick && command
      ? {id,user:nick,requestedMedia:command[1].toLowerCase() === 'rqshow' ? 'tv' : 'movie',query:command[2].slice(0,240),timestamp} : null;
  } catch {
    return null;
  }
}

export function parseQuery(raw) {
  const query = raw.trim().replace(/^\((.*)\)$/, '$1').trim();
  const bareImdb = /^(?:www\.|m\.)?imdb\.com\//i.test(query);
  if (bareImdb || /^https?:\/\//i.test(query)) {
    const url = new URL(bareImdb ? 'https://' + query : query);
    const id = /^\/title\/(tt\d+)\/?$/i.exec(url.pathname)?.[1]?.toLowerCase();
    if (!/^(?:www\.|m\.)?imdb\.com$/i.test(url.hostname) || !id) {
      throw new Error('Use an IMDb title link.');
    }
    return {imdbId: id};
  }
  if (/^tt\d+$/i.test(query)) return {imdbId: query.toLowerCase()};
  const match = /^(.*?)\s+\(?(18\d{2}|19\d{2}|20\d{2}|21\d{2})\)?$/.exec(query);
  return match ? {title: match[1], year: match[2]} : {title: query};
}

export const normalize = value => String(value ?? '').normalize('NFKD').toLowerCase()
  .replace(/\p{M}|['’]/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function similarity(left, right) {
  const grid = Array.from({length: left.length + 1}, (_, i) => [i]);
  grid[0] = Array.from({length: right.length + 1}, (_, i) => i);
  for (let i = 1; i <= left.length; i++) {
    for (let j = 1; j <= right.length; j++) {
      grid[i][j] = Math.min(grid[i-1][j]+1, grid[i][j-1]+1, grid[i-1][j-1]+(left[i-1] !== right[j-1]));
      if (i > 1 && j > 1 && left[i-1] === right[j-2] && left[i-2] === right[j-1]) {
        grid[i][j] = Math.min(grid[i][j], grid[i-2][j-2] + 1);
      }
    }
  }
  return 1 - grid[left.length][right.length] / (Math.max(left.length, right.length) || 1);
}

export function rankMovies(movies, query) {
  const title = normalize(query.title);
  return movies.filter(movie => !query.year || movie.release_date?.slice(0,4) === query.year)
    .map(movie => {
      const score = Math.max(...[movie.title, movie.original_title].map(value => similarity(title, normalize(value))));
      return {movie, score};
    }).filter(({score}) => score >= (title.length <= 4 ? 1 : 0.70))
    .sort((a,b) => (b.score === 1) - (a.score === 1)
      || (b.score + Math.min(0.12, Math.log10(1 + (b.movie.vote_count || 0)) * 0.025))
        - (a.score + Math.min(0.12, Math.log10(1 + (a.movie.vote_count || 0)) * 0.025))
      || (b.movie.popularity || 0) - (a.movie.popularity || 0));
}

function subtractMonths(now, months) {
  const cutoff = new Date(now);
  const day = cutoff.getUTCDate();
  cutoff.setUTCDate(1);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
  const end = new Date(cutoff);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  cutoff.setUTCDate(Math.min(day, end.getUTCDate()));
  return cutoff.getTime();
}

function inWindow(timestamp, {from, to, zone}) {
  if (!from) return true;
  const time = new Intl.DateTimeFormat('en-GB', {timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'})
    .format(timestamp);
  return from < to ? time >= from && time < to : time >= from || time < to;
}

export async function evaluate(movie, rules, history, getRating, now = Date.now()) {
  if (rules.yearFrom || rules.yearTo) {
    const year = Number(movie.year);
    if (!year) return 'Release year is unknown';
    if (rules.yearFrom && year < rules.yearFrom) return `Released before ${rules.yearFrom}`;
    if (rules.yearTo && year > rules.yearTo) return `Released after ${rules.yearTo}`;
  }
  if (rules.runtime && !movie.runtime) return 'Runtime is unknown';
  if (rules.runtime && movie.runtime > rules.runtime) return `Over ${rules.runtime} min`;
  const excluded = rules.excludedGenres?.find(genre => movie.genres.includes(genre));
  if (excluded) return `Excluded genre: ${excluded}`;
  if (rules.genres.length) {
    const matches = rules.genres.filter(genre => movie.genres.includes(genre));
    if (!matches.length || (rules.genreMatch === 'all' && matches.length !== rules.genres.length)) {
      return 'Genre rule';
    }
  }
  if (rules.maxShowings != null && history.length > rules.maxShowings) {
    return `Shown ${history.length} times total`;
  }
  if (!rules.months) return null;
  const cutoff = subtractMonths(now, rules.months);
  for (const showing of history) {
    const at = showing.watchedAt * 1000;
    if (at < cutoff || !inWindow(at, rules)) continue;
    let watchedVotes;
    if (rules.lowVotes != null && showing.ratingId) {
      const {rating, results} = await getRating(showing.ratingId);
      if (rating?.endTime > 0 && rating.endTime * 1000 <= now &&
          Array.isArray(results?.scores)) {
        watchedVotes = results.scores.length;
        if (watchedVotes <= rules.lowVotes) continue;
      }
    }
    const date = new Intl.DateTimeFormat('en-GB', {dateStyle: 'medium', timeZone: rules.zone}).format(at);
    return watchedVotes == null ? `Shown ${date}` : `Shown ${date} · ${watchedVotes} watched votes`;
  }
  return null;
}

export function finalists({poll, results}, override, choices = []) {
  if (!Array.isArray(poll?.options) || !Array.isArray(results) || !results.length) return [];
  const counts = resultScores(results);
  const options = poll.options.map(item => ({
    id:pollMediaId(item) ?? (item.type === 'basic' ? choices.find(choice => choice.title === item.option?.title)?.id : null),
    votes: counts.get(String(item.id)) ?? 0
  })).filter(option => option.id != null)
    .sort((a,b) => b.votes-a.votes);
  if (!options[0]?.votes) return [];
  const cutoff = Math.min(options.length, runoffCount(options.length, override));
  return options.filter(item => item.votes >= options[cutoff - 1].votes).map(item => item.id);
}

export function resultScores(results) {
  const rounds = Array.isArray(results[0]?.options);
  const counts = new Map();
  const groups = rounds ? results : [{options:results}];
  const score = option => Number(option.votes ?? option.points ?? option.score) || 0;
  const step = 1 + Math.max(0,...groups.flatMap(round => (round.options ?? []).map(score)));
  if (step === 1) return counts;
  for (const [index,round] of groups.entries()) {
    for (const option of round.options ?? []) {
      const survives = rounds && !round.eliminated?.some(item => String(item.id) === String(option.id));
      counts.set(String(option.id), (index + Number(survives)) * step + score(option));
    }
  }
  return counts;
}

export function summarizeResults({poll,results}, movies = [], type = poll?.type, blindOptions) {
  const rounds = Array.isArray(results?.[0]?.options) ? results : [{options:results ?? []}];
  const latest = new Map();
  const eliminated = new Map();
  for (const [index,round] of rounds.entries()) {
    for (const option of round.options ?? []) latest.set(String(option.id),option);
    for (const option of round.eliminated ?? []) eliminated.set(String(option.id),round.round ?? index + 1);
  }
  const ranks = resultScores(results ?? []);
  const blindIds = blindOptions && new Map(blindOptions.map(option => [option.title,option.id]));
  const optionId = option => blindIds ? (option.type === 'basic' ? blindIds.get(option.option?.title) : null) : pollMediaId(option) ??
    (option.type === 'basic' ? (movies.find(movie => namedChoice(movie.id)?.title === option.option?.title)?.id ??
      (option.option?.title === conductorsChoice.title ? conductorsChoice.id : null)) : null);
  const options = (poll?.options ?? []).filter(option => optionId(option) != null).map(option => {
    const metadata = option.option;
    const movie = movies.find(movie => String(movie.id) === String(optionId(option)));
    const result = latest.get(String(option.id));
    return {id:optionId(option),custom:blindIds ? !!movie?.custom : option.type === 'basic',
      ...(option.type === 'tv' || movie?.mediaType === 'tv' ? {mediaType:'tv'} : {}),
      title:(blindIds ? movie?.title : metadata.title) ?? result?.title ?? movie?.title ?? 'Untitled',
      year:metadata.year ?? movie?.year,poster:metadata.img ?? movie?.poster,
      votes:Number(result?.votes ?? result?.points ?? result?.score) || 0,
      rankScore:ranks.get(String(option.id)) ?? 0,eliminatedRound:eliminated.get(String(option.id)) ?? null};
  }).sort((a,b) => b.rankScore - a.rankScore);
  const instantRunoff = Array.isArray(results?.[0]?.options);
  const byPollId = new Map((poll?.options ?? []).map(option => [String(option.id),optionId(option)]));
  const tallies = instantRunoff ? rounds.map((round,index) => ({
    number:round.round ?? index + 1,
    options:(round.options ?? []).map(option => ({id:byPollId.get(String(option.id)),votes:Number(option.votes) || 0}))
      .filter(option => option.id != null),
    eliminated:(round.eliminated ?? []).map(option => byPollId.get(String(option.id))).filter(id => id != null)
  })) : [];
  return {options,unit:['point_assignment','ranked_choice'].includes(type) ? 'points' : 'votes',
    voters:typeof poll?.users === 'number' ? poll.users : null,
    roundCount:rounds.length,instantRunoff,tallies,advanced:[],leaders:[]};
}
