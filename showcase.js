import {demoBank, demoMovies} from './demo.js';
import {blindOverlay} from './blind-booking.js';

const movies = demoMovies.slice(0,4);
const blindMovies = demoMovies.slice(0,8);
const names = ['ProjectorCat','NightOwl','MidnightSnack','PopcornPilot','ReelRunner','IndieScout','MatineeFox','CinemaGhost'];
const clues = ['Horror · 90–119 min · Isolation, paranoia','Science Fiction · 90–119 min · Survival, deep space',
  'Action · 90–119 min · Time travel, pursuit','Crime · 150–179 min · Nonlinear story, redemption'];
const stages = {
  requests:['collecting','busy','idle','paused','reviewing','voting','complete'],
  runoff:['replay','large'],blind:['requests','ballot','wheel','winner'],
  people:['signup','ballot','wheel','winner'],matchup:['ballot','winner'],
  wheel:['ready','spin','eliminate','elimination-ready','winner'],
  marbles:['signup','titles','marbles','started']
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
    spin:integer('spin',14000,9700,16500),step:integer('step',0,0,2)});
}

function sampleRequests(count, mode = 'movie') {
  const statuses = ['approved','approved','pending','approved','rejected','approved','pending','approved'];
  return demoBank(mode).slice(0,count).map((movie,index) => ({
    id:'sample-'+index,movie,status:statuses[index % statuses.length],
    ...(index % statuses.length === 4 ? {reason:'Shown within the rewatch gap'} : {})
  }));
}

function sample({mode,stage,count,start,spin,step}) {
  const base = {demo:true,tvRequestCommand:true,requests:[],choices:[],polls:[],phase:'collecting',winners:[],
    rules:{mediaMode:'movie',perPerson:2,autoAt:20,wheelAfter:'off'}};
  const ballot = (id,title,movies) => ({id,title,movies,endTime:(start+180000)/1000});
  const score = (entries,votes) => entries.map((entry,index) => ({...entry,votes:votes[index]}));
  const results = (entries, votes, leaders=[]) => ({options:score(entries,votes),unit:'votes',advanced:[],leaders,voters:23});
  const wheel = entries => ({mode:'winner',unit:'votes',entries,startedAt:start+1200,endAt:start+1200+spin,winnerId:entries[0].id});
  const [a,b,c,d] = movies;
  if (mode === 'requests') {
    Object.assign(base.rules,{mediaMode:'mixed',runtime:180,months:12,genres:['Drama','Thriller'],
      autoAt:stage==='busy'?null:Math.max(20,count+1)});
    const mixed = demoBank('mixed').slice(0,4);
    const round = ballot('first','Movie and TV vote',mixed);
    if (stage === 'voting') return {...base,phase:'first',polls:[round]};
    if (stage === 'complete') return {...base,phase:'complete',winner:a.title,winners:[{...a,votes:16}],
      polls:[{...round,closedAt:start,results:results(mixed,[16,9,6,4],[a.id])}]};
    return {...base,phase:stage === 'busy' ? 'collecting' : stage,
      requests:stage==='idle'?[]:sampleRequests(count,'mixed'),includeConductorsChoice:stage!=='idle'};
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
    const phase = {requests:'collecting',ballot:'first',wheel:'wheel',winner:'complete'}[stage];
    const booking = {...ballot('blind','Blind Booking',blindMovies),closedAt:start,
      blindOptions:blindMovies.map((movie,index) => ({id:movie.id,alias:'Booking '+String.fromCharCode(65+index),
        clue:clues[index] ?? movie.genres.join(' · ')+' · '+(movie.runtime<120?'90–119 min':'120–179 min')}))};
    const counted = results(blindMovies,[15,10,8,6,5,4,3,2],[a.id]);
    return {...base,phase,rules:{...base.rules,blindBooking:true,wheelAfter:'second',runtime:180,months:12},
      ...blindOverlay({phase,requests:blindMovies.map(movie=>({status:'approved',movie})),
        polls:stage==='requests'?[]:[{...booking,...(stage==='ballot'?{}:{results:counted})}],
        winner:a.title,winners:[a],wheel:stage==='wheel'?wheel(counted.options):null})};
  }
  if (mode === 'people') {
    const choices = Array.from({length:count},(_,index) => {
      const name = names[index] ?? 'Viewer'+(index+1);
      return {id:'choice:'+name,title:name+' Choice',custom:true};
    });
    const picked = choices.slice(0,5);
    const phase = {signup:'collecting',ballot:'first',wheel:'wheel',winner:'complete'}[stage];
    const counted = results(picked,[15,10,6,3,2],[picked[0].id]);
    return {...base,phase,choices,rules:{...base.rules,ballotMode:'people',wheelAfter:'first'},
      polls:stage==='signup'?[]:[{...ballot('people','People’s Choice',picked),...(stage==='ballot'?{}:{results:counted})}],
      wheel:stage==='wheel'?wheel(counted.options):null,
      winner:stage==='winner'?picked[0].title:null,winners:stage==='winner'?[picked[0]]:[]};
  }
  if (mode === 'wheel') {
    const eliminating = stage === 'eliminate' || stage === 'elimination-ready';
    const entries = score(movies,[15,10,6,3]).slice(0,eliminating?movies.length-step:movies.length);
    const spinState = wheel(entries);
    if (stage === 'eliminate') {
      delete spinState.winnerId;
      spinState.mode='elimination';
      spinState.targetId=entries.at(-1).id;
    }
    if (stage === 'elimination-ready') return {...base,phase:'wheel',wheel:{mode:'elimination',unit:'votes',entries,
      lastEliminated:movies[movies.length-step]?.title}};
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
