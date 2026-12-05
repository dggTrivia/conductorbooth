import {demoBank, demoMovies} from './demo.js';
import {blindOverlay} from './blind-booking.js';
import {runoffTrailerMinutes, wheelLandingTurn} from './public/shared.js';

const movies = demoMovies.slice(0,4);
const blindMovies = demoMovies.slice(0,8);
const names = ['ProjectorCat','NightOwl','MidnightSnack','PopcornPilot','ReelRunner','IndieScout','MatineeFox','CinemaGhost'];
const clues = ['Horror · 90–119 min · Isolation, paranoia','Science Fiction · 90–119 min · Survival, deep space',
  'Action · 90–119 min · Time travel, pursuit','Crime · 150–179 min · Nonlinear story, redemption'];
const stages = {
  requests:['collecting','busy','idle','paused','reviewing','voting','complete'],
  runoff:['replay','large','ballot'],trailers:['before','during','ballot'],blind:['requests','ballot','ranked','wheel','winner'],
  people:['signup','ballot','wheel','winner'],matchup:['ballot','winner'],
  wheel:['ready','spin','eliminate','elimination-ready','winner'],
  marbles:['signup','titles','marbles','started'],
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
  return sample({mode,stage,count:integer('count',8,0,200),start:integer('start',now,0,now),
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

function sample({mode,stage,count,start,spin,step,timing}) {
  const base = {demo:true,tvRequestCommand:true,requests:[],choices:[],polls:[],phase:'collecting',winners:[],
    rules:{mediaMode:'movie',perPerson:2,autoAt:20,wheelAfter:'off'}};
  const ballot = (id,title,movies) => ({id,title,movies,endTime:(start+180000)/1000});
  const score = (entries,votes) => entries.map((entry,index) => ({...entry,votes:votes[index]}));
  const results = (entries, votes, leaders=[]) => ({options:score(entries,votes),unit:'votes',advanced:[],leaders,voters:23});
  const wheel = entries => ({mode:'winner',unit:'votes',entries,startedAt:start+1200,endAt:start+1200+spin,winnerId:entries[0].id});
  const [a,b,c,d] = movies;
  if (mode === 'requests') {
    Object.assign(base.rules,{mediaMode:'mixed',runtime:180,months:12,genres:['Drama','Thriller'],
      autoAt:stage==='busy'?null:20});
    const mixed = demoBank('mixed').slice(0,4);
    const round = {...ballot('first','Movie and TV vote',mixed),type:'multi_choice'};
    if (stage === 'voting') return {...base,phase:'first',polls:[round]};
    if (stage === 'complete') return {...base,phase:'complete',winner:mixed[0].title,winners:[{...mixed[0],votes:16}],
      polls:[{...round,closedAt:start,results:results(mixed,[16,9,6,4],[mixed[0].id])}]};
    return {...base,phase:stage === 'busy' ? 'collecting' : stage,
      requests:stage==='idle'?[]:sampleRequests(count,'mixed'),includeConductorsChoice:stage!=='idle'};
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
    const first = {...ballot('first','First vote',movies),type:'multi_choice',closedAt:start,
      results:{...results(movies,[14,12,9,7]),advanced:movies.map(movie => movie.id)}};
    const runoff = {...ballot('runoff','Runoff vote',movies),type:'instant_runoff',endTime:(start + duration * 60000)/1000};
    const voting = stage !== 'before';
    return {...base,phase:voting ? 'runoff' : 'trailers',showcase:true,rules:{...base.rules,runoffTrailers:trailerTiming},
      polls:voting ? [first,runoff] : [first],
      sfb7:{kind:'runoff',timing:trailerTiming,ballotIds:movies.map(movie => movie.id),queue,index:step,
        step:'showcase-runoff-'+stage+'-'+step,finished:stage === 'ballot'}};
  }
  if (mode === 'marbles') {
    const recent = Array.from({length:Math.min(count,20)},(_,index) => 'DemoRacer'+(Math.max(0,count-20)+index+1));
    const titles = stage === 'titles';
    return {...base,phase:stage === 'marbles' || stage === 'started' ? 'marbles' : 'collecting',
      rules:{...base.rules,marblesMode:titles?'titles':'play',autoAt:null},
      requests:titles?sampleRequests(count):[],
      marbles:{count,recent:titles?[]:recent,racers:stage==='marbles'||stage==='started'?count:null,started:stage==='started'}};
  }
  if (mode === 'runoff') {
    if (stage === 'ballot') return {...base,phase:'runoff',polls:[
      {...ballot('first','First vote',movies),type:'multi_choice',closedAt:start,results:results(movies,[14,12,9,7])},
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
    const phase = {requests:'collecting',ballot:'first',ranked:'runoff',wheel:'wheel',winner:'complete'}[stage];
    const booking = {...ballot('blind','Blind Booking',blindMovies),type:'multi_choice',
      blindOptions:blindMovies.map((movie,index) => ({id:movie.id,alias:'Booking '+String.fromCharCode(65+index),
        clue:clues[index] ?? movie.genres.join(' · ')+' · '+(movie.runtime<120?'90–119 min':'120–179 min')}))};
    const finalists = blindMovies.slice(0,5);
    const counted = results(finalists,[15,10,8,6,5],[a.id]);
    const firstResults = {...results(blindMovies,[15,10,8,6,5,4,3,2]),advanced:finalists.map(movie => movie.id)};
    const ranked = {...ballot('blind-ranked','Blind Booking · Ranked vote',finalists),type:'ranked_choice',
      blindOptions:booking.blindOptions.slice(0,finalists.length),endTime:(start+120000)/1000};
    const polls = phase === 'collecting' ? [] : phase === 'first' ? [booking] :
      [{...booking,closedAt:start,results:firstResults},phase === 'runoff' ? ranked : {...ranked,closedAt:start,results:counted}];
    return {...base,phase,rules:{...base.rules,blindBooking:true,wheelAfter:'second',runtime:180,months:12},
      ...blindOverlay({phase,requests:blindMovies.map(movie=>({status:'approved',movie})),
        polls,
        winner:a.title,winners:[a],wheel:stage==='wheel'?wheel(counted.options):null})};
  }
  if (mode === 'people') {
    const choices = Array.from({length:count},(_,index) => {
      const name = names[index] ?? 'Viewer'+(index+1);
      return {id:'choice:'+name,title:name+' Choice',custom:true};
    });
    const picked = choices.slice(0,5);
    const phase = {signup:'collecting',ballot:'first',wheel:'wheel',winner:'complete'}[stage];
    if (!picked.length) return {...base,choices,rules:{...base.rules,ballotMode:'people',wheelAfter:'first'}};
    const counted = results(picked,[15,10,6,3,2],[picked[0].id]);
    return {...base,phase,choices,rules:{...base.rules,ballotMode:'people',wheelAfter:'first'},
      polls:stage==='signup'?[]:[{...ballot('people','People’s Choice',picked),type:'multi_choice',...(stage==='ballot'?{}:{closedAt:start,results:counted})}],
      wheel:stage==='wheel'?wheel(counted.options):null,
      winner:stage==='winner'?picked[0].title:null,winners:stage==='winner'?[picked[0]]:[]};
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
  const final = {...ballot('matchup','Head-to-head',[a,b]),headToHead:true};
  if (stage==='winner') final.results=results([a,b],[10,13],[b.id]);
  return {...base,phase:stage==='winner'?'complete':'tiebreak',polls:[
    ballot('first','First vote',movies),{...ballot('second','Runoff',movies),results:prior},final],
    winner:stage==='winner'?b.title:null,winners:stage==='winner'?[{...b,votes:13}]:[]};
}
