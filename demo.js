import {extraDemoMovies} from './demo-bank.js';
import {conductorsChoice, isMarbles, peopleChoiceLimit, textChoice, usesNames} from './public/shared.js';
import {dinkMediaOption, normalize, parseQuery} from './rules.js';

const demoBankSize = 200;
const demoNames = Array.from({length:demoBankSize},(_,index) =>
  'choice:DemoRacer' + String(index + 1).padStart(3,'0'));

export const demoMovies = [
  [1091,'The Thing',1982,109,['Horror','Mystery','Science Fiction'],'tzGY49kseSE9QAKk47uuDGwnSCu.jpg'],
  [348,'Alien',1979,117,['Horror','Science Fiction'],'vfrQk5IPloGg1v9Rzbh2Eg3VGyM.jpg'],
  [218,'The Terminator',1984,108,['Action','Thriller','Science Fiction'],'hzXSE66v6KthZ8nPoLZmsi2G05j.jpg'],
  [680,'Pulp Fiction',1994,154,['Thriller','Crime','Comedy'],'d5iIlFn5s0ImszYzBPb8JPIfbXD.jpg'],
  [550,'Fight Club',1999,139,['Drama'],'pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg'],
  [27205,'Inception',2010,148,['Action','Science Fiction','Adventure'],'oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg'],
  [157336,'Interstellar',2014,169,['Adventure','Drama','Science Fiction'],'gEU2QniE6E77NI6lCU6MxlNBvIx.jpg'],
  [603,'The Matrix',1999,136,['Action','Science Fiction'],'f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg'],
  [155,'The Dark Knight',2008,152,['Drama','Action','Crime'],'qJ2tW6WMUDux911r6m7haRef0WH.jpg'],
  [5503,'The Fugitive',1993,131,['Action','Thriller','Mystery'],'b3rEtLKyOnF89mcK75GXDXdmOEf.jpg'],
  [13,'Forrest Gump',1994,142,['Comedy','Drama','Romance'],'arw2vcBveWOVZr6pxd9XTd1TdQa.jpg'],
  [807,'Se7en',1995,127,['Crime','Mystery','Thriller'],'6yoghtyTpznpBik8EngEmJskVUO.jpg'],
  [629,'The Usual Suspects',1995,106,['Drama','Crime','Thriller'],'99X2SgyFunJFXGAYnDv3sb9pnUD.jpg'],
  [275,'Fargo',1996,98,['Crime','Drama','Thriller'],'rt7cpEr1uP6RTZykBFhBTcRaKvG.jpg'],
  [103,'Taxi Driver',1976,114,['Crime','Drama'],'ekstpH614fwDX8DUln1a2Opz0N8.jpg'],
  [578,'Jaws',1975,124,['Horror','Thriller','Adventure'],'lxM6kqilAdpdhqUl2biYp5frUxE.jpg'],
  [240,'The Godfather Part II',1974,202,['Drama','Crime'],'8a1lJs7mFyGhGhZZDT1azJUoQiZ.jpg'],
  [105,'Back to the Future',1985,116,['Adventure','Comedy','Science Fiction'],'fNOH9f1aA7XRTzl1sAOx9iF553Q.jpg'],
  [78,'Blade Runner',1982,117,['Science Fiction','Drama','Thriller'],'63N9uy8nd9j7Eog2axPQ8lbr3Wj.jpg'],
  [85,'Raiders of the Lost Ark',1981,115,['Adventure','Action'],'ceG9VzoRAVGwivFU403Wc3AHRys.jpg'],
  [620,'Ghostbusters',1984,107,['Comedy','Fantasy'],'7E8nLijS9AwwUEPu2oFYOVKhdFA.jpg'],
  [9377,'Ferris Bueller’s Day Off',1986,103,['Comedy'],'9LTQNCvoLsKXP0LtaKAaYVtRaQL.jpg'],
  [562,'Die Hard',1988,132,['Action','Thriller'],'7Bjd8kfmDSOzpmhySpEhkUyK2oH.jpg'],
  [101,'Léon: The Professional',1994,111,['Crime','Drama','Action'],'bxB2q91nKYp8JNzqE7t7TWBVupB.jpg'],
  [194,'Amélie',2001,122,['Comedy','Romance'],'nSxDa3M9aMvGVLoItzWTepQ5h5d.jpg'],
  [129,'Spirited Away',2001,125,['Animation','Family','Fantasy'],'39wmItIWsg5sZMyRUHLkWBcuVCM.jpg'],
  [10681,'WALL·E',2008,98,['Animation','Family','Science Fiction'],'hbhFnRzzg6ZDmm8YAmxBnQpQIPh.jpg'],
  [76341,'Mad Max: Fury Road',2015,121,['Action','Adventure','Science Fiction'],'ulcAi4dKpAjHwYGS08vNyx9H6I9.jpg'],
  [496243,'Parasite',2019,132,['Comedy','Thriller','Drama'],'7IiTTgloJzvGI1TAYymCfbfl3vT.jpg'],
  [545611,'Everything Everywhere All at Once',2022,140,['Action','Adventure','Science Fiction'],'u68AjlvlutfEIcpmbYpKcdi09ut.jpg'],
  ...extraDemoMovies
].map(([id,title,year,runtime,genres,poster]) => ({
  id,title,year,runtime,genres,poster:poster ? 'https://image.tmdb.org/t/p/w92/' + poster : null
}));

const demoShows = [
  [1396,'Breaking Bad',2008,56,['Crime','Drama'],'anFx9aTOOYqgS3v7x3R84Kz67ly.jpg'],
  [60059,'Better Call Saul',2015,70,['Crime','Drama'],'fC2HDm5t0kHl7mTm7jxMR31b7by.jpg'],
  [1438,'The Wire',2002,94,['Crime','Drama'],'4lbclFySvugI51fwsyxBTOm4DqK.jpg'],
  [1398,'The Sopranos',1999,61,['Crime','Drama'],'rTc7ZXdroqjkKivFPvCPX0Ru7uw.jpg'],
  [95396,'Severance',2022,80,['Drama','Mystery','Science Fiction'],'pPHpeI2X1qEd1CS1SeyrdhZ4qnT.jpg'],
  [60622,'Fargo',2014,49,['Crime','Drama'],'a3VW6khsyUVKrG0GBCWFG3NzWPX.jpg'],
  [76331,'Succession',2018,89,['Comedy','Drama'],'z0XiwdrCQ9yVIr4O0pxzaAYRxdW.jpg'],
  [87108,'Chernobyl',2019,73,['Drama','History'],'hlLXt2tOPT6RRnjiUmoxyG1LTFi.jpg']
].map(([tmdbId,title,year,runtime,genres,poster]) => ({
  id:'tv:' + tmdbId,mediaType:'tv',title,year,runtime,genres,
  poster:poster ? 'https://image.tmdb.org/t/p/w92/' + poster : null
}));

// Fictional TV fixtures extend the real sample shows without external lookups.
const settings = ['Harbor','Mountain','Station','Library','Island','Hotel','Garden','Market','Valley','Museum','Abbey','Frontier'];
const series = ['After Hours','Archives','Chronicles','Dispatch','Files','Lights','Mysteries','Outpost',
  'Patrol','Return','Secrets','Signal','Stories','Tales','Watch','Weekend'];
const demoTvGenres = ['Drama','Mystery','Comedy','Adventure','Documentary','Crime'];
for (const [seriesIndex,subtitle] of series.entries()) {
  for (const [settingIndex,setting] of settings.entries()) {
    const index = seriesIndex * settings.length + settingIndex;
    demoShows.push({id:'tv:' + (950000 + index),mediaType:'tv',title:setting + ' ' + subtitle,
      year:1985 + index % 38,runtime:24 + index % 49,genres:[demoTvGenres[index % demoTvGenres.length]],poster:null});
  }
}
const demoMixed = demoMovies.flatMap((movie,index) => [movie,demoShows[index]]);
export function demoBank(mode) {
  return mode === 'tv' ? demoShows : mode === 'mixed' ? demoMixed.slice(0,demoBankSize) : demoMovies;
}

export function availableDemoEntries({rules,requests,choiceIds = []}) {
  if (usesNames(rules)) {
    const used = new Set(choiceIds.map(id => id.toLowerCase()));
    const remaining = isMarbles(rules) ? demoNames.length : Math.max(0,peopleChoiceLimit - choiceIds.length);
    return demoNames.filter(id => !used.has(id.toLowerCase())).slice(0,remaining);
  }
  const used = new Set(requests.map(row => row.movie?.id));
  return demoBank(rules.mediaMode).filter(movie => !used.has(movie.id));
}

export const demoDefaults = {timing:'quick',outcome:'automatic',sampleHistory:false};
export const demoOutcomes = ['automatic','leader','tie','close','shared','empty'];
const day = 86_400_000;
const releaseSamples = {900001:'Demo Digital',900002:'Demo Theatrical',900003:'Demo Unverified'};
const demoImdb = new Map([[1091,'tt0084787'],[348,'tt0078748'],[218,'tt0088247'],['tv:60622','tt2802850']]);

export function lookupDemo(raw,mode,now) {
  const prefix = /^(tv|movie):\s*/i.exec(raw.trim());
  const type = prefix?.[1].toLowerCase() ?? mode;
  if (mode !== 'mixed' && type !== mode) return null;
  const query = parseQuery(raw.trim().slice(prefix?.[0].length ?? 0));
  const year = new Date(now).getUTCFullYear();
  const recent = Object.entries(releaseSamples).map(([id,title]) => ({id:Number(id),title,year,runtime:100,genres:['Drama']}));
  const mockShow = {id:'tv:900004',mediaType:'tv',title:'Demo Upcoming Show',year,runtime:45,genres:['Drama'],
    firstAirDate:new Date(now + 30 * day).toISOString().slice(0,10)};
  const extras = type === 'tv' ? [mockShow] : type === 'movie' ? recent : [...recent,mockShow];
  return [...(type === 'mixed' ? demoMixed : demoBank(type)),...extras].find(movie => query.imdbId ? demoImdb.get(movie.id) === query.imdbId :
    normalize(movie.title) === normalize(query.title) && (!query.year || String(movie.year) === query.year)) ?? null;
}

export function sampleDemoHistory(movie,now) {
  const date = new Date(now - 7 * day);
  const watching = [1091,348,'tv:60622'].includes(movie.id);
  date.setUTCHours(movie.id === 348 ? 23 : 19,30,0,0);
  const recent = {watchedAt:date.getTime()/1000,ratingId:movie.id === 348 ? 'low' : 'high'};
  const older = {watchedAt:(date.getTime() - 3 * 365 * day)/1000};
  return movie.id === 680 ? [older] : watching ? [recent,older] : [];
}

export function sampleDemoRating(id,now) {
  return {rating:{endTime:Math.floor(now/1000)-1},results:{scores:Array(id === 'low' ? 3 : 40).fill(1)}};
}

export function sampleDemoRelease(movie,now) {
  if (movie.id === 900003) return {status:'unknown'};
  return {status:'dated',date:new Date(now + (movie.id === 900002 ? 30 : -30) * day).toISOString().slice(0,10)};
}

const demoClues = new Map([
  [1091,[8.2,'R',['survival']]],
  [348,[8.2,'R',['space travel','survival']]],
  [218,[7.7,'R',['time travel']]],
  [680,[8.5,'R',['black comedy']]]
]);
const demoLanguages = new Map([[194,'fr'],[129,'ja'],[496243,'ko']]);

export async function demoBookingClues(movie) {
  const [score,certification,keywords] = demoClues.get(movie.id) ?? [];
  return {score,certification,keywords,language:demoLanguages.get(movie.id) ?? (demoClues.has(movie.id) ? 'en' : null)};
}

export function demoResults(poll, stage, outcome = 'automatic') {
  const options = poll.blindOptions?.map(({id,title}) => ({id,type:'basic',option:{title}})) ?? poll.ids.map(id => {
    const choice = textChoice(id);
    if (choice) return {id,type:'basic',option:{title:choice.title}};
    const movie = poll.movies?.find(movie => movie.id === id) ?? demoMixed.find(movie => movie.id === id);
    const {type,tmdbId} = dinkMediaOption(id);
    return {id,type,option:{tmdbId,title:movie?.title ?? 'Untitled'}};
  });
  if (!poll.blindOptions && poll.includeConductorsChoice) options.push({id:conductorsChoice.id,type:'basic',option:{title:conductorsChoice.title}});
  if (outcome === 'empty') return {poll:{options,users:0},results:[]};
  const deciding = stage !== 'first';
  const close = deciding && outcome === 'close' && stage === 'runoff';
  const tie = deciding && (outcome === 'shared' || (stage === 'runoff' && outcome === 'tie'));
  const automatic = outcome === 'automatic' && stage === 'runoff';
  const results = options.map(({id,option}, index) => ({
    id,title:option.title,votes:index < 2 && close ? 1000 - index * 5 : index < 2 && (tie || automatic) ? 12 : Math.max(1,12 - index * 2)
  }));
  if (poll.type === 'ranked_choice' || poll.type === 'point_assignment') {
    const points = poll.demoConfig?.maxPoints ?? 4;
    return {poll:{options},results:results.map(({id,title,votes},index) => ({id,title,
      points:tie || close ? votes * points : (results.length - index) * points}))};
  }
  if (poll.type === 'instant_runoff') {
    const rounds = [];
    const remaining = results.map((entry,index) => automatic && index < 2 ? {...entry,votes:10} : entry);
    while (remaining.length > 2) {
      const eliminated = remaining.at(-1);
      rounds.push({round:rounds.length + 1,options:remaining.map(entry => ({...entry})),eliminated:[eliminated]});
      remaining.pop();
      // Simulate equal transfers to both finalists, with an exhausted ballot on odd totals.
      const transfers = Math.floor(eliminated.votes / 2);
      remaining[0].votes += transfers;
      remaining[1].votes += transfers;
    }
    rounds.push({round:rounds.length + 1,options:remaining,eliminated:[]});
    return {poll:{options},results:rounds};
  }
  return {poll:{options},results};
}
