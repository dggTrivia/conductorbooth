import {demoBank, demoMovies} from './demo.js';
import {blindOverlay} from './blind-booking.js';
import {marblesConfirmationMs, namedChoice, peopleChoiceDefaults, peopleChoiceLimit, runoffTrailerMinutes, wheelLandingTurn} from './public/shared.js';

const movies = demoMovies.slice(0,4);
const blindMovies = demoMovies.slice(0,8);
const names = ['ProjectorCat','NightOwl','MidnightSnack','PopcornPilot','ReelRunner','IndieScout','MatineeFox','CinemaGhost'];
const clues = ['Horror · 90–119 min · Isolation, paranoia','Science Fiction · 90–119 min · Survival, deep space',
  'Action · 90–119 min · Time travel, pursuit','Crime · 150–179 min · Nonlinear story, redemption'];
const stages = {
  requests:['collecting','busy','idle','paused','reviewing','voting','complete','movies','tv','reconnecting','queue-busy',
    'publishing','publish-error','expired'],
  runoff:['replay','large','ballot'],trailers:['before','during','ballot'],blind:['requests','ballot','ranked','wheel','winner','paused','reviewing'],
  people:['signup','ballot','wheel','winner','paused','reviewing','limit'],matchup:['ballot','winner'],
  wheel:['ready','spin','eliminate','elimination-ready','winner'],
  marbles:['signup','titles','closed','marbles','started','paused','reopened','already-in','title-lineup'],
  sfb7:['setup','collecting','paused','first','single','shortlist','wheel','trailers','final','tiebreak','winner']
};

export function showcaseSample(parameters, now = Date.now()) {
  const requestedMode = parameters.get('mode');
  const mode = Object.hasOwn(stages,requestedMode) ? requestedMode : 'requests';
  const requestedStage = parameters.get('stage');
  const stage = stages[mode].includes(requestedStage) ? requestedStage : stages[mode][0];
  const integer = (name,fallback,min,max) => {
    const value = Number.parseInt(parameters.get(name),10);
    return Number.isFinite(value) ? Math.max(min,Math.min(max,value)) : fallback;
  };
  const count = integer('count',8,0,mode === 'people' ? peopleChoiceLimit : 200);
  const format = parameters.get('format') === 'titles' ? 'titles' : 'play';
  const lastCallAt = integer('lastCallAt',null,0,Number.MAX_SAFE_INTEGER);
  const confirmations = mode === 'marbles' ? parameters.getAll('confirmation').slice(-8).flatMap(value => {
    const match = /^(\d{1,3}):(\d{1,13})$/.exec(value);
    if (!match) return [];
    const racer = Number(match[1]);
    const at = Number(match[2]);
    return racer > 0 && racer <= count && now - at < marblesConfirmationMs ? [{name:'DemoRacer'+racer,at}] : [];
  }) : [];
  return sample({mode,stage,count,format,lastCallAt,confirmations,now,start:integer('start',now,0,now),
    spin:integer('spin',20000,2500,25000),step:integer('step',0,0,mode === 'sfb7' ? 4 : mode === 'trailers' ? 3 : 2),
    timing:parameters.get('timing') === 'during' ? 'during' : 'before'});
}

function sampleRequests(count, mode = 'movie') {
  const statuses = ['approved','approved','pending','approved','rejected','approved','pending','approved'];
  return demoBank(mode).slice(0,count).map((movie,index) => ({
    id:'sample-'+index,movie,status:statuses[index % statuses.length],
    ...(index % statuses.length === 4 ? {reason:'Shown within the rewatch gap'} : {})
  }));
}

function sample({mode,stage,count,start,spin,step,timing,format,lastCallAt,confirmations,now}) {
  const base = {demo:true,tvRequestCommand:true,chat:'connected',requests:[],choices:[],polls:[],phase:'collecting',winners:[],
    rules:{mediaMode:'movie',perPerson:2,autoAt:20,wheelAfter:'off',pollShared:{broadcast:true}}};
  const ballot = (id,title,movies) => ({id,title,movies,endTime:(start+180000)/1000});
  const score = (entries,votes) => entries.map((entry,index) => ({...entry,votes:votes[index]}));
  const results = (entries, votes, leaders=[]) => ({options:score(entries,votes),unit:'votes',advanced:[],leaders,voters:23});
  const wheel = entries => ({mode:'winner',unit:'votes',entries,startedAt:start+1200,endAt:start+1200+spin,winnerId:entries[0].id});
  // Keep the earlier recap clear of the requested ballot, including on Ribbon.
  const earlierRoundClosedAt = start - 21000;
  const [a,b,c,d] = movies;
  if (mode === 'requests') {
    const mediaMode = stage === 'movies' ? 'movie' : stage === 'tv' ? 'tv' : 'mixed';
    Object.assign(base.rules,{mediaMode,runtime:180,months:12,genres:['Drama','Thriller'],
      autoAt:stage==='busy'?null:20});
    const mixed = demoBank('mixed').slice(0,4);
    const round = {...ballot('first','Movie and TV vote',mixed),type:'multi_choice'};
    if (stage === 'voting') return {...base,phase:'first',polls:[round]};
    if (stage === 'complete') return {...base,phase:'complete',winner:mixed[0].title,winners:[{...mixed[0],votes:16}],
      polls:[{...round,closedAt:start,results:results(mixed,[16,9,6,4],[mixed[0].id])}]};
    if (stage === 'expired') return {...base,phase:'first',polls:[{...round,endTime:(start-1000)/1000}]};
    if (['publishing','publish-error','idle'].includes(stage)) return {...base,phase:stage};
    const phase = ['reviewing','paused'].includes(stage) ? stage : 'collecting';
    const chat = stage === 'reconnecting' ? stage : stage === 'queue-busy' ? 'busy' : base.chat;
    return {...base,phase,chat,requests:sampleRequests(count,mediaMode),includeConductorsChoice:true};
  }
  if (mode === 'sfb7') {
    const initial = demoMovies.slice(0,8);
    const finalists = [a,b,c,d,initial[5]];
    const queue = finalists.map((movie,index) => ({
      ...movie,role:index < 2 ? 'Chat' : index === 2 ? 'Conductor' : 'Wildcard'
    }));
    const first = {...ballot('demo0','SFB7 first vote',initial),type:stage === 'single' ? 'single_choice' : 'multi_choice'};
    const vote = {...ballot('demo1','SFB7 final vote',finalists),type:'single_choice',endTime:(start+120000)/1000};
    const tie = {...ballot('demo2','SFB7 tiebreaker',[a,b]),type:'single_choice',endTime:(start+120000)/1000};
    const phase = {setup:'idle',collecting:'collecting',paused:'paused',first:'first',single:'first',shortlist:'trailers',wheel:'trailers',
      trailers:'trailers',final:'runoff',tiebreak:'tiebreak',winner:'complete'}[stage];
    const started = ['trailers','final','tiebreak','winner'].includes(stage);
    const selected = step === 0 ? d : initial[5];
    const remaining = initial.slice(3).filter(movie => step === 0 || movie.id !== d.id);
    const draw = wheel(remaining.map(movie => ({...movie,votes:1})));
    const polls = [];
    if (!['idle','collecting','paused'].includes(phase)) {
      polls.push(phase === 'first' ? first : {...first,closedAt:start,
        results:{...results(initial,[53,47,34,26,19,15,12,8]),advanced:[a.id,b.id],advanceLabel:'Chat finalists'}});
    }
    if (['final','tiebreak','winner'].includes(stage)) {
      polls.push(stage === 'final' ? vote : {...vote,closedAt:start,
        results: stage === 'tiebreak' ? results(finalists,[28,28,13,11,7],[a.id,b.id]) : results(finalists,[32,27,13,11,7],[a.id])});
    }
    if (stage === 'tiebreak') polls.push(tie);
    return {...base,phase,polls,showcase:true,
      rules:{...base.rules,marblesMode:'sfb7',sfb7Wildcards:2,sfb7FirstVoteType:first.type},
      requests:['collecting','paused'].includes(phase) ? sampleRequests(initial.length) : [],
      sfb7:!['idle','collecting','paused','first'].includes(phase) ? {
        chat:[a.id,b.id],conductor:stage === 'shortlist' ? null : c.id,
        wildcards:started ? [d.id,initial[5].id] : stage === 'wheel' && step > 0 ? [d.id] : [],
        wheel:stage === 'wheel' ? {...draw,winnerId:selected.id} : null,
        queue:started ? queue : null,index:step,step:'showcase-'+stage+'-'+step
      } : null,
      winner:stage === 'winner' ? a.title : null,winners:stage === 'winner' ? [{...a,votes:32}] : []};
  }
  if (mode === 'trailers') {
    const trailerTiming = stage === 'ballot' ? timing : stage;
    const queue = movies.map(movie => ({...movie,role:'Finalist'}));
    const timedQueue = queue.map((movie,index) => ({youtube:String(movie.id),
      sources:[{video:String(movie.id),durationSeconds:85 + 10*index}]}));
    const duration = trailerTiming === 'during' ? runoffTrailerMinutes(timedQueue) : 2;
    const first = {...ballot('first','First vote',movies),type:'multi_choice',closedAt:earlierRoundClosedAt,
      results:{...results(movies,[14,12,9,7]),advanced:movies.map(movie => movie.id)}};
    const runoff = {...ballot('runoff','Runoff vote',movies),type:'instant_runoff',endTime:(start + duration * 60000)/1000};
    const voting = stage !== 'before';
    return {...base,phase:voting ? 'runoff' : 'trailers',showcase:true,rules:{...base.rules,runoffTrailers:trailerTiming},
      polls:voting ? [first,runoff] : [first],
      sfb7:{kind:'runoff',timing:trailerTiming,ballotIds:movies.map(movie => movie.id),queue,index:step,
        step:'showcase-runoff-'+stage+'-'+step,finished:stage === 'ballot'}};
  }
  if (mode === 'marbles') {
    const titles = ['titles','title-lineup'].includes(stage) ||
      (format === 'titles' && ['closed','marbles','started','paused'].includes(stage));
    const ready = ['marbles','started','title-lineup'].includes(stage);
    const requests = titles ? sampleRequests(count) : [];
    const approved = requests.filter(item => item.status === 'approved').length;
    const closed = stage === 'closed' || (!titles && lastCallAt !== null && lastCallAt <= now);
    const phase = ready ? 'marbles' : stage === 'paused' ? 'paused' : closed ? 'reviewing' : 'collecting';
    const signup = !titles && phase === 'collecting';
    const recent = titles ? [] : Array.from({length:Math.min(count,20)},(_,index) => 'DemoRacer'+(Math.max(0,count-20)+index+1));
    const notices = signup ? confirmations : [];
    if (signup && stage === 'already-in' && recent.length && !notices.length) notices.push({name:recent.at(-1),at:start});
    return {...base,phase,requests,
      rules:{...base.rules,marblesMode:titles?'titles':'play',autoAt:null},
      marbles:{count:titles ? approved : count,recent,started:stage === 'started',repeat:stage === 'reopened',
        racers:ready ? titles ? approved : count : null,lastCallAt:signup ? lastCallAt : null,
        confirmations:notices,alreadyIn:notices.at(-1) ?? null}};
  }
  if (mode === 'runoff') {
    if (stage === 'ballot') return {...base,phase:'runoff',polls:[
      {...ballot('first','First vote',movies),type:'multi_choice',closedAt:earlierRoundClosedAt,results:results(movies,[14,12,9,7])},
      {...ballot('runoff','Instant runoff',movies),type:'instant_runoff',endTime:(start+120000)/1000}]};
    const scale = stage === 'large' ? 15 : 1;
    const votes = (entries,counts) => score(entries,counts.map(value => value*scale));
    const count = {...results(movies,[10,13,5,3].map(value => value*scale),[b.id]),
      voters:23*scale,instantRunoff:true,roundCount:3,
      tallies:[
        {number:1,options:votes(movies,[8,7,5,3]),eliminated:[d.id]},
        {number:2,options:votes([a,b,c],[9,9,5]),eliminated:[c.id]},
        {number:3,options:votes([a,b],[10,13]),eliminated:[]}
      ]};
    count.options[2].eliminatedRound=2;
    count.options[3].eliminatedRound=1;
    return {...base,phase:'complete',winner:b.title,winners:[{...b,votes:13*scale}],
      polls:[{...ballot('first','First vote',movies),results:results(movies,[14,12,9,7])},
        {...ballot('runoff','Instant runoff',movies),type:'instant_runoff',closedAt:start,results:count}]};
  }
  if (mode === 'blind') {
    const phase = {requests:'collecting',ballot:'first',ranked:'runoff',wheel:'wheel',winner:'complete',paused:'paused',reviewing:'reviewing'}[stage];
    const booking = {...ballot('blind','Blind Booking',blindMovies),type:'multi_choice',
      blindOptions:blindMovies.map((movie,index) => ({id:movie.id,alias:'Booking '+String.fromCharCode(65+index),
        clue:clues[index] ?? movie.genres.join(' · ')+' · '+(movie.runtime<120?'90–119 min':'120–179 min')}))};
    const finalists = blindMovies.slice(0,5);
    const counted = results(finalists,[15,10,8,6,5],[a.id]);
    const firstResults = {...results(blindMovies,[15,10,8,6,5,4,3,2]),advanced:finalists.map(movie => movie.id)};
    const ranked = {...ballot('blind-ranked','Blind Booking · Ranked vote',finalists),type:'ranked_choice',
      blindOptions:booking.blindOptions.slice(0,finalists.length),endTime:(start+120000)/1000};
    const polls = ['collecting','paused','reviewing'].includes(phase) ? [] : phase === 'first' ? [booking] :
      [{...booking,closedAt:earlierRoundClosedAt,results:firstResults},phase === 'runoff' ? ranked : {...ranked,closedAt:start,results:counted}];
    return {...base,phase,rules:{...base.rules,blindBooking:true,wheelAfter:'second',runtime:180,months:12},
      ...blindOverlay({phase,requests:blindMovies.map(movie=>({status:'approved',movie})),
        polls,
        winner:a.title,winners:[a],wheel:stage==='wheel'?wheel(counted.options):null})};
  }
  if (mode === 'people') {
    const choices = Array.from({length:stage === 'limit' ? peopleChoiceLimit : count},(_,index) =>
      namedChoice('choice:'+(names[index] ?? 'Viewer'+(index+1))));
    const phase = {signup:'collecting',ballot:'first',wheel:'wheel',winner:'complete',paused:'paused',reviewing:'reviewing',limit:'collecting'}[stage];
    const rules = {...base.rules,ballotMode:'people',autoAt:null,wheelAfter:peopleChoiceDefaults.wheelAfter};
    const state = {...base,phase,choices,rules,choiceLimit:peopleChoiceLimit};
    if (!choices.length || ['collecting','paused','reviewing'].includes(phase)) return state;
    const poll = {...ballot('people','People’s Choice',choices),type:peopleChoiceDefaults.firstVoteType};
    if (stage === 'ballot') return {...state,polls:[poll]};
    const votes = choices.map((_,index) => [15,10,6,4,3,2,2,1,1,1][index] ?? 0);
    const counted = results(choices,votes,[choices[0].id]);
    const entries = counted.options.filter(option => option.votes > 0).slice(0,peopleChoiceDefaults.wheelSize);
    counted.advanced = entries.map(option => option.id);
    counted.advanceLabel = 'On the wheel';
    const namedWinner = entries[0];
    return {...state,polls:[{...poll,closedAt:start,results:counted}],
      wheel:stage === 'wheel' ? wheel(entries) : {mode:'winner',unit:'votes',entries,winnerId:namedWinner.id},
      winner:stage === 'winner' ? namedWinner.title : null,winners:stage === 'winner' ? [namedWinner] : []};
  }
  if (mode === 'wheel') {
    const eliminating = stage === 'eliminate' || stage === 'elimination-ready';
    const ranked = score(movies,[15,10,6,3]);
    const entries = ranked.slice(0,eliminating ? movies.length - step : movies.length);
    const previous = ranked[movies.length - step];
    const startTurn = eliminating && previous ? wheelLandingTurn({
      mode:'elimination',entries:ranked.slice(0,entries.length + 1),targetId:previous.id
    }) : 0;
    const spinState = {...wheel(entries),startTurn};
    if (stage === 'eliminate') {
      delete spinState.winnerId;
      spinState.mode='elimination';
      spinState.targetId=entries.at(-1).id;
    }
    if (stage === 'elimination-ready') return {...base,phase:'wheel',wheel:{mode:'elimination',unit:'votes',entries,
      lastEliminated:previous?.title,startTurn}};
    if (stage === 'winner') return {...base,phase:'complete',winner:a.title,winners:[a],wheel:spinState,
      polls:[{...ballot('wheel','Wheel finale',movies),results:results(movies,[15,10,6,3],[a.id])}]};
    return {...base,phase:'wheel',wheel:stage==='ready'?{mode:'winner',entries,unit:'votes'}:spinState};
  }
  const prior = results(movies,[10,10,5,3],[a.id,b.id]);
  const final = {...ballot('matchup','Head-to-head',[a,b]),type:'single_choice',headToHead:true};
  if (stage==='winner') final.results=results([a,b],[10,13],[b.id]);
  return {...base,phase:stage==='winner'?'complete':'tiebreak',polls:[
    ballot('first','First vote',movies),{...ballot('second','Runoff',movies),results:prior},final],
    winner:stage==='winner'?b.title:null,winners:stage==='winner'?[{...b,votes:13}]:[]};
}
