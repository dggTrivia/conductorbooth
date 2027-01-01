import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createBookings, blindOverlay} from './blind-booking.js';
import {integrations} from './integrations.js';
import {publicMovies} from './public-movies.js';
import {createSession} from './session.js';
import {showcaseSample} from './showcase.js';
import {defaults, evaluate, finalists, parseFrame, parseQuery, rankMovies, summarizeResults, validateRules} from './rules.js';
import {blindClueDefaults, peopleChoiceLimit, runoffReveal, runoffTally, wheelLandingTurn} from './public/shared.js';
import {availableDemoEntries, demoMovies} from './demo.js';

test('showcase uses bounded synthetic rounds and keeps Blind Booking anonymous until its reveal', () => {
  const sample = query => showcaseSample(new URLSearchParams(query),100000);
  const crowded = sample('mode=requests&stage=busy&count=250');
  assert.equal(crowded.requests.length,200);
  assert.ok(crowded.requests.some(request => request.movie.mediaType==='tv'));
  assert.equal(crowded.rules.autoAt,null);
  const wheel = sample('mode=blind&stage=wheel&start=99000');
  assert.ok(wheel.wheel.entries.every(entry => entry.title.startsWith('Booking ')));
  assert.equal(wheel.blindReveal,undefined);
  const revealed = sample('mode=blind&stage=winner&start=99000');
  assert.equal(revealed.blindReveal.entries.length,7);
  assert.equal(revealed.blindReveal.startedAt,99000);
  const signedUp = sample('mode=marbles&stage=signup&count=34');
  assert.equal(signedUp.marbles.recent.length,20);
  assert.equal(signedUp.marbles.count,34);
  assert.equal(sample('mode=marbles&stage=started').marbles.started,true);
  const finalSpin = sample('mode=wheel&stage=eliminate&step=2');
  assert.equal(finalSpin.wheel.entries.length,2);
  assert.equal(finalSpin.wheel.mode,'elimination');
  const waiting = sample('mode=wheel&stage=elimination-ready&step=1');
  assert.equal(waiting.wheel.entries.length,3);
  assert.equal(waiting.wheel.startedAt,undefined);
  assert.equal(waiting.wheel.lastEliminated,demoMovies[3].title);
  const large = sample('mode=runoff&stage=large&start=99000');
  assert.equal(large.winners[0].votes,195);
  assert.equal(runoffReveal(large.polls.at(-1).results,4200,true).duration,6000);
});

test('named chat choices are unique and work as plain text in both poll rounds', async () => {
  let time = 100_000;
  const posts = [];
  const api = integrations(() => ({dink:'stub'}),async (url,init) => {
    if (url.pathname === '/api/history') return Response.json({code:200,data:{results:[],pages:1}});
    if (url.pathname === '/api/create') {
      const fields = Object.fromEntries(init.body);
      posts.push(JSON.parse(fields.options));
      return Response.json({code:200,data:{id:'poll'+posts.length,endTime:time/1000+1}});
    }
    const options = posts.at(-1).map((title,index) => ({type:'basic',id:index+1,option:{title}}));
    return Response.json({code:200,data:{poll:{options},results:[{id:1,votes:3},{id:2,votes:1}]}});
  });
  const session = createSession(api,null,()=>{},()=>time);
  await session.start({...defaults,ballotMode:'people',autoAt:2});
  const signup = parseFrame('MSG {"nick":"Alice","data":"!rqchoice"}');
  assert.equal(signup.choice,true);
  await session.addChoice(signup.user,true,time);
  await session.addChoice('@ALICE');
  await session.addChoice('Bob');
  await session.suggest({user:'Bob',query:'Movie'});
  assert.deepEqual(session.state.choiceIds,['choice:Alice','choice:Bob']);
  assert.equal(session.state.requests.length,0);
  assert.equal(posts.length,0);
  await session.publish();
  for (const phase of ['runoff','complete']) {
    time += 2000;
    await session.tick();
    assert.equal(session.state.phase,phase);
  }
  assert.deepEqual(posts,[['Alice Choice','Bob Choice'],['Alice Choice','Bob Choice']]);
  assert.equal(session.state.winner,'Alice Choice');
});

test('People’s Choice limits live and demo signups and frees slots when names are removed', async () => {
  for (const demo of [false,true]) {
    const session = createSession({check:async () => {}},null,()=>{},()=>1000);
    await session.start({...defaults,ballotMode:'people'},demo);
    for (let i = 0; i < peopleChoiceLimit - 1; i++) await session.addChoice('Viewer' + i);
    await session.addChoice('FinalViewer',true,1000,demo);
    await session.addChoice('FINALVIEWER');
    await session.addChoice('OverTheLimit',true,1000,demo);
    await assert.rejects(session.addChoice('OverTheLimit'),/50 named choices/);
    assert.equal(session.state.choiceIds.length,peopleChoiceLimit);
    assert.equal(session.state.choiceIds.at(-1),'choice:FinalViewer');
    await session.removeChoice('choice:Viewer0');
    if (demo) {
      assert.equal(availableDemoEntries(session.state).length,1);
      await session.addDemo(5);
      assert.equal(availableDemoEntries(session.state).length,0);
    } else {
      await session.addChoice('OverTheLimit',true,1000,false);
      assert.equal(session.state.choiceIds.at(-1),'choice:OverTheLimit');
    }
    assert.equal(session.state.choiceIds.length,peopleChoiceLimit);
  }
});

test('saved over-cap demo ballots keep their names for review before publishing', async () => {
  const choiceIds = Array.from({length:peopleChoiceLimit + 1},(_,index) => 'choice:Viewer' + index);
  const saved = {phase:'collecting',demo:true,rules:validateRules({...defaults,ballotMode:'people'}),
    requests:[],polls:[],choiceIds,startedAt:1000};
  const session = createSession({},saved,()=>{},()=>1000);
  assert.deepEqual(session.state.choiceIds,choiceIds);
  await assert.rejects(session.publish(),/Remove named choices/);
  await session.removeChoice(choiceIds.at(-1));
  await session.publish();
  assert.equal(session.state.polls[0].ids.length,peopleChoiceLimit);
});

for (const wheelAfter of ['first','second']) {
  test(`weighted wheel after the ${wheelAfter} vote saves one winner through restart`, async () => {
    let time = 100_000;
    const session = createSession({},null,()=>{},()=>time);
    await session.start({...defaults,ballotMode:'people',wheelAfter},true);
    for (const username of ['Alice','Bob','Carol','Dave','Eve','Frank','Grace','Hank','Igor']) await session.addChoice(username);
    await session.publish();
    time += 13_000;
    await session.tick();
    if (wheelAfter === 'second') {
      assert.equal(session.state.phase,'runoff');
      assert.equal(session.state.polls[1].type,'ranked_choice');
      assert.match(session.state.polls[1].title,/Ranked Vote$/);
      time += 13_000;
      await session.tick();
    }
    assert.equal(session.state.phase,'wheel');
    assert.equal(session.state.wheel.entries.length,9); // The ranked ballot retains four choices tied at the cutoff.
    assert.deepEqual(session.state.wheel.entries.slice(0,2).map(entry => entry.votes),wheelAfter === 'first' ? [12,10] : [36,32]);
    assert.equal(session.state.wheel.unit,wheelAfter === 'first' ? 'votes' : 'points');
    await session.spinWheel();
    const duration = session.state.wheel.endAt - session.state.wheel.startedAt;
    assert.ok(duration >= 15000 && duration <= 25000);
    const chosen = session.state.wheel.winnerId;
    await assert.rejects(session.spinWheel(),/no wheel ready/);
    const restored = createSession({},JSON.parse(JSON.stringify(session.state)),()=>{},()=>time);
    await restored.tick();
    assert.equal(restored.state.phase,'wheel');
    time = restored.state.wheel.advanceAt;
    await restored.tick();
    assert.equal(restored.state.phase,'complete');
    assert.equal(restored.state.winners[0].id,chosen);
  });
}

test('People’s Choice caps the wheel without capping the poll and spins quickly with six or more choices', async () => {
  for (const requestedLimit of [null,6]) {
    let time = 100_000;
    const session = createSession({},null,()=>{},()=>time);
    await session.start({...defaults,ballotMode:'people',wheelAfter:'first',wheelMode:'elimination',peopleWheelSize:requestedLimit},true);
    await session.addDemo(15);
    await session.publish();
    assert.equal(session.state.polls[0].ids.length,15);
    time += 13_000;
    await session.tick();
    const {wheel,polls} = session.state;
    const limit = requestedLimit ?? 10;
    assert.equal(wheel.entries.length,limit);
    assert.deepEqual(wheel.entries.map(entry => entry.votes),polls[0].results.options.slice(0,limit).map(entry => entry.votes));
    await session.spinWheel();
    const duration = session.state.wheel.endAt - session.state.wheel.startedAt;
    assert.ok(duration >= 2500 && duration <= 3600);
  }
});

test('an elimination wheel drops one choice per spin, retains its mode through restart and completes once', async () => {
  let time = 100_000;
  let session = createSession({},null,()=>{},()=>time);
  await session.start({...defaults,ballotMode:'people',wheelAfter:'second',wheelMode:'elimination',runoffSize:3},true);
  await session.addDemo(30);
  await session.publish(true);
  time += 13_000;
  await session.tick();
  assert.equal(session.state.polls[1].ids.length,3);
  time += 13_000;
  await session.tick();
  let previousLanding = 0;
  for (const count of [3,2]) {
    const entries = session.state.wheel.entries;
    assert.equal(entries.length,count);
    await session.spinWheel();
    assert.equal(session.state.wheel.startTurn ?? 0,previousLanding);
    previousLanding = wheelLandingTurn(session.state.wheel);
    const duration = session.state.wheel.endAt - session.state.wheel.startedAt;
    assert.ok(count === 2 ? duration >= 13000 && duration <= 18000 : duration >= 4500 && duration <= 6500);
    const target = session.state.wheel.targetId;
    await assert.rejects(session.spinWheel(),/no wheel ready/);
    session = createSession({},JSON.parse(JSON.stringify(session.state)),()=>{},()=>time);
    time = session.state.wheel.endAt;
    await session.tick();
    assert.equal(session.state.wheel.entries.length,count);
    time = session.state.wheel.advanceAt;
    await Promise.all([session.tick(),session.tick()]);
    assert.deepEqual(session.state.wheel.entries.map(entry => [entry.id,entry.votes,entry.colorIndex]),
      entries.filter(entry => entry.id !== target).map(entry => [entry.id,entry.votes,entry.colorIndex]));
    assert.equal(session.state.wheel.lastEliminated,entries.find(entry => entry.id === target).title);
    session = createSession({},JSON.parse(JSON.stringify(session.state)),()=>{},()=>time);
    assert.equal(session.state.wheel.startTurn,previousLanding);
  }
  assert.equal(session.state.phase,'complete');
  assert.equal(session.state.winners[0].id,session.state.wheel.entries[0].id);
  assert.equal(session.state.polls.length,2);
});

test('a ranked wheel publishes seven finalists with inherited result visibility and uses ranked points', async () => {
  let time = 100_000;
  const posts = [];
  const api = integrations(() => ({dink:'stub'}),async (url,init) => {
    const response = data => Response.json({code:200,data});
    if (url.pathname === '/api/history') return response({results:[],pages:1});
    if (url.pathname === '/api/create') {
      posts.push(Object.fromEntries(init.body));
      return response({id:'poll'+posts.length,endTime:time/1000+1});
    }
    const options = JSON.parse(posts.at(-1).options).map((title,id) => ({id,type:'basic',option:{title}}));
    const results = options.map(({id}) => posts.length === 1 ? {id,votes:options.length - id} : {id,points:(options.length - id) * 10});
    return response({poll:{options},results});
  });
  const session = createSession(api,null,()=>{},()=>time);
  await session.start({...defaults,ballotMode:'people',wheelAfter:'second',
    pollShared:{resultState:'conductor',broadcast:false,randomize:true}});
  for (const username of ['Alice','Bob','Carol','Dave','Eve','Frank','Grace','Hank','Igor']) await session.addChoice(username);
  await session.publish();
  time += 2000;
  await session.tick();
  assert.equal(posts[1].type,'ranked_choice');
  assert.equal(posts[1].resultState,'conductor');
  assert.equal(posts[1].broadcast,'false');
  assert.equal(JSON.parse(posts[1].options).length,7);
  time += 2000;
  await session.tick();
  assert.equal(session.state.phase,'wheel');
  assert.equal(session.state.wheel.unit,'points');
  assert.deepEqual(session.state.wheel.entries.map(entry => entry.votes),[70,60,50,40,30,20,10]);
  assert.equal(posts.length,2);
});

test('a wheel cap keeps the highest ranked choices and fills an exact cutoff tie without duplicates', async () => {
  const titles = ['Alice','Bob','Carol','Dave','Eve','Frank','Grace'].map(user => ({id:`choice:${user}`,title:`${user} Choice`}));
  const options = titles.map(({title},id) => ({id,type:'basic',option:{title}}));
  const results = [70,60,40,40,40,10,0].map((points,id) => ({id,points}));
  const saved = {phase:'runoff',rules:{...defaults,wheelAfter:'second',wheelSize:3},requests:[],polls:[
    {id:'poll1'},{id:'poll2',endTime:0,type:'ranked_choice',movies:titles}
  ]};
  const session = createSession({poll:async () => ({poll:{options},results})},saved,()=>{});
  await session.tick();
  const entries = session.state.wheel.entries;
  assert.deepEqual(entries.map(entry => entry.votes),[70,60,40]);
  assert.equal(new Set(entries.map(entry => entry.id)).size,3);
  assert.deepEqual(session.state.polls[1].results.advanced,entries.map(entry => entry.id));
  assert.equal(session.state.polls[1].results.options.length,7);
});

test('Blind Booking respects clue choices and uses TMDB original language, US certification and broad keywords', async () => {
  const api = integrations(() => ({tmdb:'stub'}),async url => {
    assert.equal(url.pathname,'/3/movie/42');
    assert.equal(url.searchParams.get('append_to_response'),'keywords,release_dates');
    return Response.json({vote_average:7.7,vote_count:30,original_language:'fr',keywords:{keywords:[{name:'heist'},{name:'identifying character name'}]},
      release_dates:{results:[{iso_3166_1:'GB',release_dates:[{type:3,certification:'15'}]},
        {iso_3166_1:'US',release_dates:[{type:4,certification:'R'},{type:3,certification:'PG-13'}]}]}});
  });
  const movie = {id:42,title:'Hidden title',year:2019,runtime:119,genres:['Comedy','Crime','Drama']};
  const [booking] = await createBookings([movie],{...blindClueDefaults,decade:true},api.bookingClues);
  assert.equal(booking.title,'A | Comedy / Crime | 90–119 min | TMDB 7.5/10 | French | 2010s | US PG-13 | heist');
  assert.equal(booking.alias,'Booking A');
  const [withoutDecade] = await createBookings([movie],blindClueDefaults,api.bookingClues);
  assert.doesNotMatch(withoutDecade.title,/2010s|Hidden title|identifying character/);
  const [languageOnly] = await createBookings([movie],{language:true},api.bookingClues);
  assert.equal(languageOnly.title,'A | French');
  const [noClues] = await createBookings([movie],{},() => assert.fail('A clue-free ballot must skip metadata lookup.'));
  assert.equal(noClues.title,'A');
});

test('Blind Booking chooses five varied keywords and leaves out specific occupations and overlaps', async () => {
  const show = async keywords => (await createBookings([{id:1}],{keywords:true},async () => ({keywords})))[0].clue;
  assert.equal(await show(['husband wife relationship','based on novel or book','slice of life','lumberjack',
    'logger','railroad worker','1900s','pacific northwest','poetic']),
  'slice of life, marriage, based on novel or book, 1900s, poetic');
  assert.equal(await show(['satire','based on fairy tale','beauty standards','cinderella story','independent film',
    'body horror','psychological horror','exuberant','forceful']),
  'satire, beauty standards, fairy tale, body horror, exuberant');
  assert.equal(await show(['friendship','male friendship','psychological horror','body horror','bereavement','grief','spoiler character']),
  'friendship, psychological horror, grief');
  assert.equal(await show([]),'');
});

test('Blind Booking is chosen before opening suggestions and a paused round can edit its clues', async () => {
  const session = createSession({},null,()=>{});
  await session.start({...defaults,blindBooking:true,blindClues:undefined,blindDecade:true},true);
  assert.equal(session.state.rules.blindClues.decade,true);
  await session.pause();
  await assert.rejects(session.resume({...session.state.rules,blindBooking:false}),/before opening suggestions/);
  await assert.rejects(session.resume({...session.state.rules,ballotMode:'people'}),/before opening suggestions/);
  await session.restoreDefaults();
  assert.equal(session.state.rules.blindBooking,true);
  await session.resume({...session.state.rules,blindClues:{...blindClueDefaults,language:false}});
  assert.equal(session.state.rules.blindBooking,true);
  assert.equal(session.state.rules.blindClues.language,false);
});

test('Blind Booking publishes only clue labels and keeps aliases through a ranked wheel until the winner reveal', async () => {
  let time = 100_000;
  const posts = [];
  const titles = ['Hidden Harbor','Hidden Lodge','Hidden Forest','Hidden City'];
  const api = integrations(() => ({dink:'stub'}),async (url,init) => {
    const response = data => Response.json({code:200,data});
    if (url.pathname === '/api/history') return response({results:[],pages:1});
    if (url.pathname === '/api/create') {
      const payload = Object.fromEntries(init.body);
      payload.options = JSON.parse(payload.options);
      posts.push(payload);
      return response({id:'poll'+posts.length,endTime:time/1000+1});
    }
    const {options:labels,type} = posts.at(-1);
    const options = labels.map((title,id) => ({id,type:'basic',option:{title}}));
    const results = options.map(({id}) => ({id,[type === 'ranked_choice' ? 'points' : 'votes']:10-id}));
    return response({poll:{options},results});
  });
  api.bookingClues = async () => ({score:7.4,language:'fr',certification:'PG-13',keywords:['heist','betrayal']});
  const rules = {...defaults,blindBooking:true,wheelAfter:'second',wheelSize:2,mode:'manual',
    blindClues:{...blindClueDefaults,language:false,certification:false},
    pollSettings:defaults.pollSettings.map(poll => ({...poll,title:titles[0]}))};
  const requests = titles.map((title,index) => ({status:'approved',hostOverride:true,query:title,user:'Private viewer',
    movie:{id:index+100,title,runtime:100,year:2019,genres:['Thriller'],poster:'https://private.example/poster'}}));
  const session = createSession(api,{phase:'collecting',rules,requests,polls:[]},()=>{},()=>time);
  assert.deepEqual(blindOverlay(session.state).blindCounts,{submitted:4,approved:4});
  await session.publish();
  assert.match(posts[0].title,/Blind Booking/);
  assert.ok(posts[0].options.every(label => /^[A-D] \| Thriller \| 90–119 min \| TMDB 7\.5\/10 \| heist, betrayal$/.test(label)));
  for (const expectedPhase of ['runoff','wheel']) {
    time += 2000;
    await session.tick();
    assert.equal(session.state.phase,expectedPhase);
    assert.doesNotMatch(JSON.stringify(blindOverlay(session.state)),/Hidden|Private viewer|private\.example|"id":10[0-3]/);
  }
  assert.deepEqual(posts[1].options,posts[0].options);
  await session.spinWheel();
  time = session.state.wheel.advanceAt;
  await session.tick();
  assert.equal(session.state.phase,'complete');
  const overlay = blindOverlay(session.state);
  assert.ok(titles.includes(overlay.winner));
  assert.doesNotMatch(JSON.stringify(overlay.polls),/Hidden|private\.example/);
  assert.equal(overlay.winners[0].title,overlay.winner);
  assert.equal(overlay.blindReveal.startedAt,time);
  assert.equal(overlay.blindReveal.byWheel,true);
  assert.equal(overlay.blindReveal.entries.length,titles.length-1);
  assert.ok(overlay.blindReveal.entries.every(movie => movie.title !== overlay.winner));
});

test('the wheel demo uses a local first vote without changing saved wheel settings', async () => {
  let time = 100_000;
  const session = createSession({},null,()=>{},()=>time);
  await session.start({...defaults,ballotMode:'people'},true);
  await assert.rejects(session.publish(true),/at least two/);
  await session.addDemo(30);
  await session.publish(true);
  assert.equal(session.state.rules.wheelAfter,'off');
  assert.equal(session.state.polls[0].demoWheel,true);
  time += 13_000;
  await session.tick();
  assert.equal(session.state.phase,'wheel');
  assert.equal(session.state.polls.length,1);
});

test('the five-movie demo action walks the 200-film bank in Blind Booking without repeats or publishing', async () => {
  const session = createSession({},null,()=>{});
  await session.start({...defaults,mode:'auto',blindBooking:true,autoAt:null},true);
  for (let batch = 1; batch <= 40; batch++) {
    await session.addDemo(5);
    assert.equal(session.state.requests.length,batch * 5);
    assert.equal(session.state.phase,'collecting');
  }
  await session.addDemo(5);
  assert.equal(demoMovies.length,200);
  assert.equal(new Set(session.state.requests.map(row=>row.movie.id)).size,200);
  assert.deepEqual(session.state.polls,[]);
});

test('simulated demo chat runs the viewer, history and release checks locally', async () => {
  const unexpected = () => assert.fail('A demo must not call an external integration.');
  const time = Date.parse('2026-12-01T16:00:00Z');
  const session = createSession({lookup:unexpected,history:unexpected,rating:unexpected,digitalRelease:unexpected,create:unexpected},null,()=>{},()=>time);
  await session.start({...defaults,mediaMode:'mixed',mode:'auto',months:12,lowVotes:5,perPerson:1},true);
  await session.configureDemo({timing:'quick',outcome:'automatic',sampleHistory:true});
  const send = (user,command) => session.suggest(parseFrame('MSG '+JSON.stringify({nick:user,data:command})),true);
  await send('Early','!rqmovie The Thing');
  assert.match(session.state.requests.at(-1).reason,/40 watched votes/);
  await send('AlienFan','!rqmovie https://www.imdb.com/title/tt0078748/');
  assert.equal(session.state.requests.at(-1).status,'approved');
  await send('alienfan','!rqmovie The Terminator');
  assert.match(session.state.requests.at(-1).reason,/Already 1 approved/);
  await send('New','!rqmovie Demo Digital');
  assert.equal(session.state.requests.at(-1).status,'approved');
  await send('Future','!rqmovie Demo Theatrical');
  assert.match(session.state.requests.at(-1).reason,/US digital release scheduled/);
  await send('Unknown','!rqmovie Demo Unverified');
  assert.match(session.state.requests.at(-1).reason,/could not be verified/);
  await send('TV','!rqshow Demo Upcoming Show');
  assert.match(session.state.requests.at(-1).reason,/First episode airs/);
  await session.suggest({user:'LiveViewer',query:'Pulp Fiction'});
  assert.equal(session.state.requests.length,7);
  await session.configureDemo({timing:'quick',outcome:'automatic',sampleHistory:false});
  assert.equal(session.state.requests.find(item => item.user === 'Early').status,'approved');
});

test('demo can apply configured poll settings, force a close runoff and rehearse a no-vote final', async () => {
  let time = 100_000;
  const session = createSession({},null,()=>{},()=>time);
  const pollSettings = defaults.pollSettings.map((poll,index) => index === 0 ? {...poll,duration:5,type:'point_assignment',maxPoints:7} : poll);
  await session.start({...defaults,pollSettings,pollShared:{resultState:'conductor',broadcast:false,randomize:false},
    ballotMode:'people',tiebreakMargin:.5},true);
  await session.addChoice('Viewer',true,session.state.startedAt,true);
  await session.addDemo(30);
  await session.configureDemo({timing:'configured',outcome:'close',sampleHistory:false});
  await session.publish();
  const first = session.state.polls[0];
  assert.equal(first.endTime,time/1000+300);
  assert.deepEqual(first.demoConfig,{duration:5,resultState:'conductor',broadcast:false,randomize:false,maxOptions:null,maxPoints:7});
  await session.closeDemoVote();
  await session.tick();
  assert.equal(session.state.phase,'runoff');
  assert.equal(session.state.polls[0].results.unit,'points');
  await session.closeDemoVote();
  await session.tick();
  assert.equal(session.state.phase,'tiebreak');
  assert.equal(session.state.polls[1].results.advanced.length,2);
  await session.configureDemo({timing:'configured',outcome:'empty',sampleHistory:false});
  await session.closeDemoVote();
  await session.tick();
  assert.equal(session.state.phase,'complete');
  assert.equal(session.state.winner,null);
});

test('a TV request keeps its catalog when a movie-only round changes to mixed', async () => {
  const lookups = [];
  const api = {check:async () => {},lookup:async (query,mode) => {
    lookups.push([query,mode]);
    return {id:'tv:12',mediaType:'tv',title:'A Show',year:2011,genres:[]};
  }};
  const session = createSession(api,null,()=>{});
  await session.start(defaults);
  const command = parseFrame('MSG {"nick":"Viewer","data":" !RQshow https://www.imdb.com/title/tt1234567/ "}');
  await session.suggest(command);
  assert.match(session.state.requests[0].reason,/movies only.*!rqmovie/);
  assert.deepEqual(lookups,[]);
  await session.pause();
  await session.resume({...defaults,mediaMode:'mixed'});
  assert.deepEqual(lookups,[[command.query,'tv']]);
  assert.equal(session.state.requests[0].movie.id,'tv:12');
  assert.equal(session.state.requests[0].status,'pending');
});

test('a mixed ballot keeps equal movie and TV IDs distinct through publication, runoff and tiebreaker', async () => {
  let now = Date.parse('2026-11-30T19:00:00Z');
  const posts = [];
  const api = integrations(() => ({dink:'stub',tmdb:'stub'}),async (url,init) => {
    const response = data => Response.json({code:200,data});
    if (url.pathname === '/3/configuration') return Response.json({});
    if (url.pathname === '/api/history') return response({results:[],pages:1});
    if (url.pathname === '/api/create') {
      const post = Object.fromEntries(init.body);
      posts.push(post);
      return response({id:'poll' + posts.length,endTime:now/1000 + 60});
    }
    const stage = Number(url.pathname.at(-1));
    const choices = JSON.parse(posts[stage - 1].options);
    const options = choices.map(({type,tmdbId},index) => ({
      id:index + 1,type,option:{tmdbId,title:type === 'tv' ? 'Same Name TV' : 'Same Name Movie'}
    }));
    const scores = stage === 2 ? [9,9] : stage === 3 ? [3,10] : [10,9];
    return response({poll:{options},results:options.map(({id},i) => ({id,votes:scores[i]}))});
  });
  const show = {id:'tv:42',title:'Same Name TV',mediaType:'tv',year:2026,runtime:45,genres:[],firstAirDate:'2026-01-01'};
  const movie = {id:42,title:'Same Name Movie',year:1990,runtime:90,genres:[]};
  api.lookup = async (_query,mode) => mode === 'tv' ? show : movie;
  api.digitalRelease = async () => assert.fail('TV must skip movie digital release lookup');
  const session = createSession(api,null,()=>{},()=>now);
  await session.start({...defaults,mediaMode:'mixed',mode:'auto'});
  await session.suggest(parseFrame('MSG {"nick":"a","data":"!rqmovie Same Name"}'));
  await session.suggest(parseFrame('MSG {"nick":"b","data":"!rqshow Same Name"}'));
  await session.publish();
  for (const phase of ['runoff','tiebreak','complete']) {
    now += 61000;
    await session.tick();
    assert.equal(session.state.phase,phase);
  }
  for (const post of posts) {
    assert.deepEqual(JSON.parse(post.options),[{type:'movie',tmdbId:42},{type:'tv',tmdbId:42}]);
  }
  assert.deepEqual(posts.map(post => post.title),['30 Nov · Conductor’s Booth','30 Nov · Conductor’s Booth Runoff','30 Nov · Conductor’s Booth Tiebreaker']);
  assert.equal(session.state.winners[0].id,'tv:42');
  assert.equal(session.state.winners[0].mediaType,'tv');
});

test('TV-only rounds recheck staged titles and demo a full TV poll without credentials', async () => {
  let now = Date.parse('2026-11-30T19:00:00Z');
  const api = {check:async()=>{},lookup:async()=>({id:42,title:'Movie',genres:[]})};
  const session = createSession(api,null,()=>{},()=>now);
  await session.addHostMovie('Movie',false);
  await session.start({...defaults,mediaMode:'tv'});
  assert.match(session.state.requests[0].reason,/TV shows only/);
  await assert.rejects(session.addHostMovie('Movie',false),/TV shows only/);
  await session.prepareRound();
  await session.start({...defaults,mediaMode:'tv',mode:'auto'},true);
  await session.addDemo(5);
  assert.equal(session.state.requests.length,5);
  assert.ok(session.state.requests.every(row => row.movie.mediaType === 'tv'));
  await session.publish();
  assert.match(session.state.polls[0].title,/Conductor’s Booth$/);
  for (const phase of ['runoff','tiebreak','complete']) {
    now += 13000;
    await session.tick();
    assert.equal(session.state.phase,phase);
  }
  assert.equal(session.state.winners[0].mediaType,'tv');
});

test('host queue submissions check rules, follow approval mode, and bypass viewer limits', async () => {
  for (const mode of ['manual','auto']) {
    const api = {check:async()=>{},lookup:async title=>({id:title,title,year:2000,runtime:title === 'Long' ? 150 : 90,genres:[]})};
    const session = createSession(api,null,()=>{});
    await session.start({...defaults,mode,runtime:120,perPerson:1});
    await assert.rejects(session.addHostMovie('Long',false,undefined,true),/Over 120 min/);
    for (const title of ['First','Second']) await session.addHostMovie(title,true,undefined,true);
    const status = mode === 'auto' ? 'approved' : 'pending';
    assert.ok(session.state.requests.every(row=>row.status === status && row.user === 'Bot' && !row.hostOverride));
    await assert.rejects(session.addHostMovie('First',true,undefined,true),/already in the queue/);
    if (mode === 'manual') {
      for (const row of session.state.requests) await session.decide(row.id,'approve');
      assert.ok(session.state.requests.every(row=>row.status === 'approved'));
    }
  }
});

test('Conductors Choice publishes as text on the first ballot and only an outright win ends voting', async () => {
  for (const choiceVotes of [8,7,2]) {
    let now = Date.parse('2026-11-30T12:00:00Z');
    const posts = [];
    const options = [
      {id:101,type:'movie',option:{tmdbId:1,title:'One'}},
      {id:102,type:'movie',option:{tmdbId:2,title:'Two'}},
      {id:103,type:'basic',option:{title:'Conductors Choice'}}
    ];
    const response = data => Response.json({code:200,data});
    const api = integrations(()=>({dink:'test-key'}),async (url,init)=>{
      if (url.pathname === '/api/create') {
        posts.push(JSON.parse(init.body.get('options')));
        return response({id:'poll'+posts.length,endTime:now/1000+60});
      }
      return response({poll:{options},results:[{id:101,votes:7},{id:102,votes:4},{id:103,votes:choiceVotes}]});
    });
    api.check = async()=>{};
    api.lookup = async title=>({id:title === 'One' ? 1 : 2,title,year:2000,genres:[]});
    const session = createSession(api,null,()=>{},()=>now);
    await session.start({...defaults,mode:'auto',pollShared:{...defaults.pollShared,broadcast:false}});
    for (const title of ['One','Two']) await session.suggest({user:title,query:title});
    await session.setConductorsChoice(true);
    await session.publish();
    assert.equal(posts[0].at(-1),'Conductors Choice');
    assert.equal(session.state.polls[0].movies.at(-1).custom,true);
    now += 61000;
    await session.tick();
    assert.equal(session.state.polls[0].results.options.find(option=>option.custom).votes,choiceVotes);
    if (choiceVotes === 8) {
      assert.equal(session.state.phase,'complete');
      assert.equal(session.state.winner,'Conductors Choice');
      assert.equal(posts.length,1);
    } else {
      assert.equal(session.state.phase,'runoff');
      assert.deepEqual(posts[1],[{type:'movie',tmdbId:1},{type:'movie',tmdbId:2}]);
    }
  }
});

test('a blocked chat lookup does not delay closing suggestions or leak into a new round', async () => {
  const began = Promise.withResolvers();
  const release = Promise.withResolvers();
  const api = {
    lookup:async () => {
      began.resolve();
      await release.promise;
      return demoMovies[0];
    }
  };
  const rules = {...defaults,mode:'manual',months:0,maxShowings:null,autoAt:null};
  const session = createSession(api,{phase:'collecting',rules,requests:[],polls:[]},()=>{});
  const lookup = session.suggest({user:'viewer',query:'The Thing',requestedMedia:'movie'});
  await began.promise;
  await session.closeSuggestions();
  assert.equal(session.state.phase,'reviewing');
  assert.equal(session.state.requests[0].status,'looking');
  await session.prepareRound();
  release.resolve();
  await lookup;
  assert.equal(session.state.phase,'idle');
  assert.deepEqual(session.state.requests,[]);
});

test('parallel requests recheck the auto-approval limit at commit time', async () => {
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  let looking = 0;
  const api = {lookup:async title => {
    if (++looking === 2) started.resolve();
    await release.promise;
    return demoMovies.find(movie => movie.title === title);
  }};
  const rules = {...defaults,mode:'auto',perPerson:1,months:0,maxShowings:null,autoAt:null};
  const session = createSession(api,{phase:'collecting',rules,requests:[],polls:[]},()=>{});
  const requests = ['The Thing','Alien'].map(query => session.suggest({user:'viewer',query,requestedMedia:'movie'}));
  await started.promise;
  release.resolve();
  await Promise.all(requests);
  assert.equal(session.state.requests.filter(item => item.status === 'approved').length,1);
  assert.equal(session.state.requests[0].status,'approved');
  assert.match(session.state.requests.find(item => item.status === 'rejected').reason,/Already 1 approved/);
});

test('closing suggestions cancels a running first-poll preflight before publication', async () => {
  const began = Promise.withResolvers();
  const release = Promise.withResolvers();
  const api = {history:async () => { began.resolve(); await release.promise; return []; },
    create:async () => assert.fail('An invalidated shortlist must not be published')};
  const requests = demoMovies.slice(0,2).map((movie,index) => ({id:String(index),user:String(index),status:'approved',movie}));
  const session = createSession(api,{phase:'collecting',rules:{...defaults,months:1},requests,polls:[]},()=>{});
  const publishing = session.publish();
  await began.promise;
  await session.closeSuggestions();
  assert.equal(session.state.phase,'reviewing');
  assert.equal(session.state.checkingBallot,false);
  release.resolve();
  await publishing;
  assert.equal(session.state.polls.length,0);
});

test('manual approval at one clears pending and in-flight requests without closing intake', async () => {
  const began = Promise.withResolvers();
  const release = Promise.withResolvers();
  const rules = {...defaults,mode:'manual',perPerson:1,autoAt:null};
  const session = createSession({lookup:async query => {
    if (query === 'Checking') { began.resolve(); await release.promise; }
    return {id:query,title:query,year:2000};
  }},{phase:'collecting',rules,requests:[],polls:[]},()=>{});
  const suggest = query => session.suggest({user:'viewer',query});
  await suggest('Chosen');
  await suggest('Pending');
  const checking = suggest('Checking');
  await began.promise;
  await session.decide(session.state.requests[0].id,'approve');
  assert.deepEqual(session.state.requests.map(item=>item.status),['approved','rejected','rejected']);
  release.resolve();
  await checking;
  await suggest('New request');
  assert.equal(session.state.requests.at(-1).status,'pending');
  await session.decide(session.state.requests[0].id,'reject');
  await session.decide(session.state.requests.at(-1).id,'approve');
  assert.equal(session.state.requests.at(-1).status,'approved');
});

test('an inaccessible poll pauses result lookup and can be retried or ended safely', async () => {
  let checks = 0;
  const api = {poll:async () => {
    checks++;
    throw Object.assign(new Error('DinkDonk returned HTTP 404.'),{status:404});
  }};
  const polls = [{id:'abcde',endTime:1,type:'multi_choice'}];
  const session = createSession(api,{phase:'first',rules:defaults,requests:[],polls},()=>{},()=>100000);
  await session.tick();
  assert.equal(session.state.resultsError,true);
  await session.tick();
  assert.equal(checks,1);
  await session.retryResults();
  await session.tick();
  assert.equal(checks,2);
  await session.endWithoutResults();
  assert.equal(session.state.phase,'complete');
  assert.equal(session.state.winner,null);
  assert.deepEqual(session.state.polls,polls);
  await session.prepareRound();
  assert.equal(session.state.phase,'idle');
});

test('manual review allows two extra requests beyond the approval limit and frees space on rejection', async () => {
  const lookedUp = [];
  const api = {check:async()=>{},lookup:async title=>{
    lookedUp.push(title);
    return {id:title,title,year:2000,genres:[]};
  }};
  const session = createSession(api,null,()=>{});
  await session.start({...defaults,mode:'manual',perPerson:3});
  const submit = query => session.suggest({user:'viewer',query});
  for (let i = 0; i < 5; i++) await submit(`Movie ${i}`);
  for (const row of session.state.requests.slice(0,3)) await session.decide(row.id,'approve');
  assert.deepEqual(session.state.requests.slice(3).map(row => row.status),['rejected','rejected']);
  assert.match(session.state.requests[3].reason,/Already 3 approved/);
  await submit('New pending 1');
  await submit('New pending 2');
  await submit('Overflow');
  assert.match(session.state.requests.at(-1).reason,/queue is full \(5/);
  assert.equal(lookedUp.length,7);
  await session.decide(session.state.requests[5].id,'reject');
  await submit('Replacement');
  assert.equal(session.state.requests.at(-1).status,'pending');
  await assert.rejects(session.decide(session.state.requests[5].id,'restore'),/queue is full/);
  await session.setViewerLimit('');
  await submit('Unlimited');
  assert.equal(session.state.requests.at(-1).status,'pending');
});

test('undo restores the last manual decision and requests declined by its approval limit', async () => {
  const api = {check:async()=>{},lookup:async title=>({id:title,title,year:2000,genres:[]})};
  const session = createSession(api,null,()=>{});
  await session.start({...defaults,mode:'manual',perPerson:1,autoAt:null});
  await session.suggest({user:'Viewer',query:'First title'});
  await session.suggest({user:'Viewer',query:'Second title'});
  const [first,second] = session.state.requests;
  await session.decide(first.id,'approve');
  assert.deepEqual(session.state.requests.map(row => row.status),['approved','rejected']);
  assert.deepEqual(session.reviewUndo,{id:first.id,title:'First title'});
  await session.undoReview(first.id);
  assert.deepEqual(session.state.requests,[first,second]);
  assert.equal(session.reviewUndo,null);

  await session.decide(second.id,'reject');
  assert.equal(session.state.requests[1].status,'rejected');
  await session.undoReview(second.id);
  assert.deepEqual(session.state.requests,[first,second]);

  await session.decide(second.id,'reject');
  await session.setViewerLimit('2');
  assert.equal(session.reviewUndo,null);
  await assert.rejects(session.undoReview(second.id),/no longer available/);
});

test('the active viewer limit can be raised to three after the first approval', async () => {
  for (const mode of ['manual','auto']) {
    const api = {check:async()=>{},lookup:async title=>({id:title,title,year:2000,genres:[]})};
    const session = createSession(api,null,()=>{});
    await session.start({...defaults,mode,perPerson:'1'});
    const submit = title => session.suggest(parseFrame('MSG '+JSON.stringify({nick:'Viewer',data:'!rqmovie '+title})));
    await submit('First movie');
    if (mode === 'manual') await session.decide(session.state.requests[0].id,'approve');
    const startedAt = session.state.startedAt;
    await session.setViewerLimit('3');
    assert.equal(session.state.rules.perPerson,3);
    assert.equal(session.state.startedAt,startedAt);
    for (const title of ['Second movie','Third movie']) {
      await submit(title);
      if (mode === 'manual') await session.decide(session.state.requests.at(-1).id,'approve');
    }
    assert.equal(session.state.requests.filter(row => row.status === 'approved').length,3);
    await submit('Fourth movie');
    const fourth = session.state.requests.at(-1);
    if (mode === 'manual') {
      assert.equal(fourth.status,'pending');
      await assert.rejects(session.decide(fourth.id,'approve'),/limit 3/);
    } else assert.match(fourth.reason,/limit 3/);
    await session.setViewerLimit('');
    assert.equal(session.state.rules.perPerson,null);
    await submit('Fifth movie');
    assert.equal(session.state.requests.at(-1).status,mode === 'manual' ? 'pending' : 'approved');
  }
});

test('host additions override eligibility rules and remain on the first ballot without duplicates', async () => {
  const publications = [];
  const api = {
    check:async()=>{},
    lookup:async title=>({id:{Future:1,Second:2,Third:3}[title],title,year:2026,runtime:90,genres:[]}),
    digitalRelease:async()=>({status:'dated',date:'2026-12-01'}),
    create:async publication=>{ publications.push(publication); return {id:'test1',endTime:1800000000}; }
  };
  const session = createSession(api,null,()=>{},()=>Date.parse('2026-11-15T12:00:00Z'));
  await session.start({...defaults,mode:'auto',autoAt:null});
  await session.suggest({user:'viewer',query:'Future'});
  assert.equal(session.state.requests[0].status,'rejected');
  await assert.rejects(session.addHostMovie('Future'),/US digital release scheduled/);
  assert.equal(session.state.requests[0].status,'rejected');
  await session.addHostMovie('Future',false);
  await session.addHostMovie('Future',false);
  await session.addHostMovie('Second',false);
  await session.addHostMovie('Third',false);
  assert.equal(publications.length,0);
  assert.equal(session.state.requests.length,3);
  assert.ok(session.state.requests.every(row=>row.hostOverride && row.status === 'approved'));
  // Use a manual-publish round to exercise both rule rechecks and the preflight.
  await session.pause();
  await session.resume({...session.state.rules,runtime:60,autoAt:null});
  assert.ok(session.state.requests.every(row=>row.status === 'approved'));
  await session.publish();
  assert.deepEqual(publications[0].ids,[1,2,3]);
  await assert.rejects(session.addHostMovie('Future'),/Open suggestions/);
  await assert.rejects(session.prepareRound(),/Finish voting/);
  await session.prepareRound(true);
  await session.tick();
  assert.equal(session.state.phase,'idle');
  assert.deepEqual(session.state.polls,[]);
  assert.equal(publications.length,1);
});

test('setup edits persist across restart and can be reset without starting a round', async () => {
  let saved;
  const commit = state => { saved = structuredClone(state); };
  const session = createSession({},null,commit);
  await session.saveSetup('idle',{...defaults,runoffSize:4});
  const reopened = createSession({},saved,commit);
  assert.equal(reopened.state.rules.runoffSize,4);
  await assert.rejects(reopened.saveSetup('idle',{...defaults,runoffSize:1}),/valid value for runoffSize/);
  assert.equal(saved.rules.runoffSize,4);
  await reopened.restoreDefaults();
  assert.equal(createSession({},saved,commit).state.rules.runoffSize,defaults.runoffSize);
});

test('saving edits from a stale setup preserves fields changed elsewhere', async () => {
  const session = createSession({},null,() => {});
  const baseline = structuredClone(session.state.rules);
  await session.saveSetup('idle',{...baseline,autoAt:28,
    pollSettings:baseline.pollSettings.map((poll,index) => index ? poll : {...poll,duration:5})},baseline);
  await session.saveSetup('idle',{...baseline,runtime:135,
    pollSettings:baseline.pollSettings.map((poll,index) => index === 1 ? {...poll,duration:4} : poll)},baseline);
  assert.equal(session.state.rules.autoAt,28);
  assert.equal(session.state.rules.runtime,135);
  assert.equal(session.state.rules.pollSettings[0].duration,5);
  assert.equal(session.state.rules.pollSettings[1].duration,4);
});

test('settings edited after a poll apply to the next round without changing finished results', async () => {
  const completed = {phase:'complete',rules:{...defaults,runoffSize:6},requests:[],polls:[],winner:'Example'};
  const session = createSession({},completed,()=>{});
  await session.saveSetup('complete',{...defaults,runoffSize:4});
  assert.equal(session.state.rules.runoffSize,6);
  assert.equal(session.state.winner,'Example');
  const reopened = createSession({},structuredClone(session.state),()=>{});
  assert.equal(reopened.state.nextRules.runoffSize,4);
  await reopened.prepareRound();
  assert.equal(reopened.state.rules.runoffSize,4);
  assert.equal(reopened.state.nextRules,null);
  await reopened.start(reopened.state.rules,true);
  await assert.rejects(reopened.saveSetup('idle',defaults),/Return to setup/);
  assert.equal(reopened.state.rules.runoffSize,4);
});

test('checked host additions enforce movie rules without a first-poll cap', async () => {
  const session = createSession({check:async()=>{},lookup:async title=>({id:title,title,year:2000,
    runtime:title === 'Long' ? 160 : 100,genres:[]})},null,()=>{});
  await session.start({...defaults,runtime:120,firstPollMax:2});
  await assert.rejects(session.addHostMovie('Long'),/Over 120 min/);
  assert.deepEqual(session.state.requests,[]);
  await session.addHostMovie('One');
  await session.addHostMovie('Two');
  await session.addHostMovie('Three');
  assert.equal(session.state.requests.length,3);
  assert.ok(session.state.requests.every(row=>row.status === 'approved' && !row.hostOverride));
});

test('closing suggestions preserves the queue and allows review, publication or reopening', async () => {
  const publications = [];
  const api = {
    check:async()=>{},
    lookup:async title=>({id:title,title,year:2000,runtime:100,genres:[]}),
    create:async settings=>{publications.push(settings); return {id:'test1',endTime:1800000000};}
  };
  for (const action of ['publish','reopenSuggestions']) {
    const session = createSession(api,null,()=>{});
    await session.start({...defaults,autoAt:2});
    await session.suggest({user:'first',query:'One'});
    await session.suggest({user:'second',query:'Two'});
    await session.closeSuggestions();
    const restored = createSession(api,structuredClone(session.state),()=>{});
    await restored.suggest({user:'third',query:'Ignored'});
    assert.equal(restored.state.phase,'reviewing');
    assert.equal(restored.state.requests.length,2);
    await assert.rejects(restored.start(defaults),/Finish the current round/);
    for (const {id} of restored.state.requests) await restored.decide(id,'approve');
    assert.equal(restored.state.phase,'reviewing');
    await restored[action]();
    assert.equal(restored.state.phase,'first');
  }
  assert.deepEqual(publications.map(poll=>poll.ids),[['One','Two'],['One','Two']]);
});

test('the host approval at the threshold counts toward auto-publish', async () => {
  const session = createSession({
    check:async()=>{},
    lookup:async title=>({id:title,title,year:2000,runtime:100,genres:[]}),
    create:async()=>({id:'test1',endTime:1800000000})
  },null,()=>{});
  await session.start({...defaults,autoAt:2});
  await session.addHostMovie('One');
  assert.equal(session.state.phase,'collecting');
  await session.addHostMovie('Two');
  assert.equal(session.state.phase,'first');
  assert.deepEqual(session.state.polls[0].ids,['One','Two']);
});

test('setup additions use draft rules and carry into the next live round', async () => {
  const api = {check:async()=>{},lookup:async title=>({id:title,title,year:2000,runtime:100,genres:[]})};
  const session = createSession(api,null,()=>{});
  await assert.rejects(session.addHostMovie('Movie',true,{...defaults,runtime:90}),/Over 90 min/);
  await session.addHostMovie('Movie');
  await session.addHostMovie('Override',false);
  await session.addHostMovie('Remove');
  await session.decide(session.state.requests.at(-1).id,'reject');
  assert.equal(session.state.phase,'idle');
  await session.start({...defaults,runtime:90});
  assert.deepEqual(session.state.requests.map(row=>[row.movie.title,row.status,row.staged]),
    [['Movie','rejected',false],['Override','approved',false]]);
});

test('preparing a round clears completed results but retains settings', async () => {
  const rules = {...defaults,runtime:120};
  const session = createSession({}, {phase:'complete',rules,demo:true,requests:[{status:'approved'}],
    polls:[{id:'demo0',results:{options:[]}}],winner:'Movie',winners:[{title:'Movie'}],includeConductorsChoice:true},()=>{});
  await session.prepareRound();
  assert.equal(session.state.phase,'idle');
  assert.equal(session.state.demo,false);
  assert.equal(session.state.rules,rules);
  assert.deepEqual(session.state.requests,[]);
  assert.deepEqual(session.state.polls,[]);
  assert.deepEqual(session.state.winners,[]);
  assert.equal(session.state.winner,null);
  assert.equal(session.state.includeConductorsChoice,false);
});

test('automatic mode rejects unverified US releases while manual mode allows host verification', async () => {
  const clock = Date.parse('2026-11-15T12:00:00Z');
  const calls = [];
  const api = {
    check:async()=>{},
    lookup:async title=>({id:title,title,year:title === 'Older' ? 2024 : 2025,runtime:90,genres:[]}),
    digitalRelease:async movie=> {
      calls.push(movie.id);
      if (movie.id === 'Unavailable') throw new Error('Offline');
      return movie.id === 'Future' ? {status:'dated',date:'2026-12-01'} :
        movie.id === 'Released' ? {status:'dated',date:'2026-11-15'} : {status:'unknown'};
    },
    create:async()=>{throw new Error('Must not publish')}
  };
  const session = createSession(api,null,()=>{},()=>clock);
  await session.start({...defaults,mode:'auto'});
  for (const title of ['Future','Released','Unknown','Unavailable','Older']) {
    await session.suggest({user:title,query:title});
  }
  const find = title => session.state.requests.find(item => item.movie.title === title);
  assert.equal(find('Future').status,'rejected');
  assert.match(find('Future').reason,/2026-12-01/);
  assert.equal(find('Released').status,'approved');
  assert.equal(find('Unknown').status,'rejected');
  assert.equal(find('Unavailable').status,'rejected');
  assert.match(find('Unknown').reason,/US digital release could not be verified/);
  assert.equal(find('Older').status,'approved');
  assert.ok(!calls.includes('Older'));
  await session.decide(find('Released').id,'reject');
  assert.equal(find('Unknown').status,'rejected');
  await session.pause();
  await session.resume({...defaults,mode:'manual'});
  assert.equal(find('Unknown').status,'pending');
  await session.decide(find('Unknown').id,'approve');
  assert.equal(find('Unknown').movie.digitalReleaseConfirmed,true);
  await session.pause();
  await session.resume({...defaults,mode:'manual'});
  assert.equal(find('Unknown').status,'approved');
  assert.equal(find('Unavailable').status,'pending');
  await session.pause();
  await session.resume({...defaults,mode:'auto'});
  assert.equal(find('Unknown').status,'rejected');
  assert.equal(find('Unavailable').status,'rejected');
});

test('digital release integration uses US digital dates and ignores other regions and release types', async () => {
  const api = integrations(()=>({tmdb:'token'}),async url => {
    assert.match(String(url),/\/movie\/42\/release_dates/);
    return Response.json({results:[{iso_3166_1:'US',release_dates:[
      {type:3,release_date:'2026-01-01T00:00:00.000Z'},
      {type:5,release_date:'2026-02-01T00:00:00.000Z'},
      {type:4,release_date:'2026-12-01T00:00:00.000Z'}
    ]},{iso_3166_1:'GB',release_dates:[{type:4,release_date:'2026-11-01T00:00:00.000Z'}]}]});
  });
  assert.deepEqual(await api.digitalRelease({id:42}),{status:'dated',date:'2026-12-01'});
  assert.deepEqual(await integrations(()=>({})).digitalRelease({id:42}),{status:'unknown'});
  const overseasOnly = integrations(()=>({tmdb:'token'}),async()=>Response.json({results:[
    {iso_3166_1:'GB',release_dates:[{type:4,release_date:'2026-01-01T00:00:00.000Z'}]}
  ]}));
  assert.deepEqual(await overseasOnly.digitalRelease({id:42}),{status:'unknown'});
});

test('saved recent approvals are checked again before publication', async () => {
  const movie = {id:1,title:'Saved film',year:2026,runtime:90,genres:[]};
  let published = false;
  const session = createSession({digitalRelease:async()=>({status:'unknown'}),create:async()=>{published=true;}},
    {phase:'collecting',rules:defaults,polls:[],requests:[1,2].map(id=>({id:String(id),user:String(id),status:'approved',movie:{...movie,id}}))},
    ()=>{},()=>Date.parse('2026-11-15T12:00:00Z'));
  await assert.rejects(session.publish(),/shortlist changed/);
  assert.equal(published,false);
  assert.ok(session.state.requests.every(item=>item.status === 'pending'));
});

test('chat parsing accepts commands and strict IMDb links', () => {
  assert.equal(parseFrame('MSG {"nick":"viewer","data":" !RQmovie The Thing (1982) " }').query, 'The Thing (1982)');
  assert.equal(parseFrame('MSG {"nick":"viewer","data":"hi !rqmovie The Thing"}'), null);
  assert.deepEqual(parseQuery('The Thing (1982)'), {title:'The Thing',year:'1982'});
  assert.deepEqual(parseQuery('(https://www.imdb.com/title/tt0084787/?ref_=test)'), {imdbId:'tt0084787'});
  assert.deepEqual(parseQuery('imdb.com/title/tt0084787/'), {imdbId:'tt0084787'});
  assert.throws(() => parseQuery('https://imdb.com.example.org/title/tt0084787/'), /IMDb/);
});

test('title ranking prefers exact matches and popular remakes unless given a year', () => {
  const movies = [
    {id:1,title:'The Thing',release_date:'1982-06-25',vote_count:8000},
    {id:2,title:'The Thing',release_date:'2011-10-14',vote_count:2500},
    {id:3,title:'The Thin',release_date:'2022-01-01',vote_count:40}
  ];
  assert.equal(rankMovies(movies,{title:'The Thing'})[0].movie.id,1);
  assert.equal(rankMovies(movies,{title:'The Thing',year:'2011'})[0].movie.id,2);
  assert.equal(rankMovies(movies,{title:'The Thnig'})[0].movie.id,1);
  assert.equal(rankMovies(movies,{title:'Titanic'}).length,0);
});

test('a poll with zero votes has no finalists', () => {
  const options = [1,2].map(id => ({id,type:'movie',option:{tmdbId:id}}));
  assert.deepEqual(finalists({poll:{options},results:[{id:1,votes:0},{id:2,votes:0}]}),[]);
});

test('runoff size follows the ballot at 14, 15 and 16 movies and keeps cutoff ties', () => {
  for (const size of [14,15,16]) {
    const options = Array.from({length:size},(_,i) => ({id:i+1,type:'movie',option:{tmdbId:i+1}}));
    const results = options.map(({id}) => ({id,votes:size-id+1}));
    const data = {poll:{options},results};
    const cutoff = size < 15 ? 4 : 5;
    assert.equal(finalists(data).length,cutoff);
    results[cutoff].votes = results[cutoff-1].votes;
    assert.equal(finalists(data).length,cutoff+1);
    results[2].votes = results[1].votes;
    assert.deepEqual(finalists(data,2),[1,2,3]);
  }
});

test('legacy first-poll caps are discarded and auto-publish uses the approval threshold', async () => {
  const rules = {...defaults,mode:'auto',firstPollMax:7,autoAt:20};
  const session = createSession({},{phase:'idle',rules,requests:[],polls:[]},()=>{});
  assert.equal(Object.hasOwn(session.state.rules,'firstPollMax'),false);
  assert.equal(session.state.rules.autoAt,20);
  await session.start(rules,true);
  await session.addDemo(30);
  assert.equal(session.state.requests.filter(row => row.status === 'approved').length,20);
  assert.equal(session.state.phase,'first');
  assert.equal(session.state.polls[0].ids.length,20);
});

test('demo applies the release range and rehearses three rounds without integrations', async () => {
  let now = Date.parse('2026-11-11T14:00:00Z');
  const api = new Proxy({}, {get: (_,name) => { throw new Error('Unexpected integration call: ' + name); }});
  const session = createSession(api,null,()=>{},()=>now);
  await assert.rejects(session.start({...defaults,yearFrom:1990,yearTo:1989},true), /earliest release year/);
  await session.start({...defaults,mode:'auto',yearFrom:1980,yearTo:1989},true);
  await session.suggest({user:'real viewer',query:'Alien'});
  await session.addDemo(25);
  await session.addDemo(5);
  assert.equal(session.state.requests.length,30);
  const approved = session.state.requests.filter(row=>row.status==='approved');
  assert.equal(approved.length,8);
  assert.ok(approved.every(row=>row.movie.year >= 1980 && row.movie.year <= 1989));
  assert.match(session.state.requests.find(row=>row.movie.title==='Alien').reason,/before 1980/);
  await session.publish();
  assert.equal(session.state.phase,'first');
  for (const phase of ['runoff','tiebreak','complete']) {
    now += 13000;
    await session.tick();
    assert.equal(session.state.phase,phase);
  }
  assert.equal(session.state.winner,'The Thing');
  await session.stop();
  assert.deepEqual(session.state.polls,[]);
});

test('watch window, age and linked rating apply separately to each showing', async () => {
  const now = Date.parse('2026-11-11T16:00:00Z');
  const rules = {...defaults, zone:'Europe/Berlin',runtime:120,months:12,from:'22:00',to:'02:00',lowVotes:10,genres:['Horror']};
  const movie = {runtime:110,genres:['Horror']};
  const make = (time,ratingId) => ({watchedAt:Date.parse(time)/1000,ratingId});
  const afternoon = make('2026-10-10T14:00:00Z',null);
  const midnight = make('2026-10-10T22:00:00Z','atLimit');
  const night = make('2026-10-09T21:00:00Z','large');
  const old = make('2025-09-10T22:00:00Z','large');
  const rating = async id => ({
    rating:{endTime:now/1000-1}, results:{scores:Array(id === 'small' ? 4 : id === 'atLimit' ? 10 : 11).fill(8), not_watched:150}
  });
  assert.equal(await evaluate(movie,rules,[afternoon,midnight,old],rating,now),null);
  assert.match(await evaluate(movie,rules,[midnight,night],rating,now),/11 watched votes/);
  assert.equal(await evaluate(movie,{...rules,lowVotes:4},[make('2026-10-10T22:00:00Z','small')],rating,now),null);
  assert.equal(await evaluate(movie,{...rules,maxShowings:2},[midnight,old],rating,now),null);
  assert.equal(await evaluate(movie,{...rules,maxShowings:1},[midnight,old],rating,now),'Shown 2 times total');
  assert.equal(await evaluate(movie,{...rules,months:null,maxShowings:0},[old],rating,now),'Shown 1 times total');
  assert.match(await evaluate(movie,{...rules,from:'',to:''},[afternoon],rating,now),/Shown/);
  assert.match(await evaluate({...movie,runtime:121},rules,[],rating,now),/120 min/);
  assert.match(await evaluate(movie,{...rules,genres:['Horror','Comedy'],genreMatch:'all'},[],rating,now),/Genre/);
  assert.match(await evaluate(movie,{...rules,excludedGenres:['Horror']},[],rating,now),/Excluded genre.*Horror/);
  assert.equal(await evaluate(movie,{...rules,excludedGenres:['Comedy']},[],rating,now),null);
});

test('manual review limits accepted movies and frees a slot when an approval is removed', async () => {
  const api = {
    check:async () => {}, history:async () => [],
    lookup:async query => ({id:query,title:query,runtime:query === 'Long' ? 150 : 100, genres:[]})
  };
  const session = createSession(api,null,() => {});
  await session.start({...defaults,runtime:120,perPerson:2});
  await session.suggest({user:'Viewer',query:'Long'});
  await session.suggest({user:'viewer',query:'Good'});
  await session.suggest({user:'VIEWER',query:'Another'});
  await session.suggest({user:'Viewer',query:'Third'});
  assert.deepEqual(session.state.requests.map(row=>row.status),['rejected','pending','pending','pending']);
  await session.decide(session.state.requests[1].id,'approve');
  await session.decide(session.state.requests[2].id,'approve');
  assert.equal(session.state.requests[3].status,'rejected');
  await session.suggest({user:'Viewer',query:'New title'});
  await assert.rejects(session.decide(session.state.requests[4].id,'approve'),/Already 2 approved movies/);
  await session.decide(session.state.requests[1].id,'reject');
  await session.decide(session.state.requests[4].id,'approve');
  assert.equal(session.state.requests[4].status,'approved');
});

test('multi-choice publication, cutoff tie and runoff use only mocked network', async () => {
  let now = Date.parse('2026-11-11T14:00:00Z');
  const posts = [];
  const choices = [10,20,30,40,50,60];
  const options = choices.map((tmdbId,index)=>({id:100+index,type:'movie',option:{tmdbId}}));
  const results = [22,14,9,5,5,0].map((votes,index)=>({id:100+index,title:'Movie '+choices[index],votes}));
  const reply = data => new Response(JSON.stringify({code:200,data}));
  const api = integrations(() => ({dink:'stub',tmdb:'stub'}), async (url, init) => {
    if (url.pathname === '/api/create') {
      assert.equal(init.method,'POST');
      const fields = Object.fromEntries(init.body);
      posts.push(fields);
      return reply({id:posts.length === 1 ? 'first' : 'round',endTime:now/1000+180});
    }
    if (url.pathname === '/api/poll/first') return reply({poll:{options},results});
    if (url.pathname === '/api/poll/round') return reply({poll:{options},results:[
      {round:1,options:[results[0],results[1]],eliminated:[results[1]]}
    ]});
    if (url.pathname === '/api/history') return reply({results:[],pages:1});
    if (url.pathname === '/3/configuration') return new Response('{}');
    throw new Error('Unexpected request');
  });
  api.lookup = async query => ({id:Number(query),title:query,runtime:100,genres:[]});
  const session = createSession(api,null,() => {},()=>now);
  await session.start({...defaults,mode:'auto',autoAt:6,perPerson:null});
  for (const id of choices) await session.suggest({user:'viewer',query:String(id)});
  assert.equal(session.state.phase,'first');
  assert.equal(posts.length,1);
  assert.equal(posts[0].type,'multi_choice');
  assert.equal(posts[0].maxOptions,'6');
  assert.equal(posts[0].duration,'3');
  assert.equal(posts[0].broadcast,'true');
  assert.equal(posts[0].resultState,'public');
  assert.equal(JSON.parse(posts[0].options).length,6);
  await session.tick();
  assert.equal(posts.length,1);
  now += 181000;
  await session.tick();
  assert.equal(session.state.phase,'runoff');
  assert.equal(posts.length,2);
  assert.equal(posts[1].type,'instant_runoff');
  assert.equal(posts[1].duration,'2');
  assert.equal(posts[1].broadcast,'true');
  assert.deepEqual(JSON.parse(posts[1].options).map(item=>item.tmdbId),[10,20,30,40,50]);
  now += 181000;
  await session.tick();
  assert.equal(session.state.phase,'complete');
  assert.equal(session.state.winner,'Movie 10');
});

test('movie search expands spelling candidates through IMDb and resolves an exact IMDb ID', async () => {
  const detail = {id:157336, imdb_id:'tt0816692',title:'Interstellar',runtime:169,genres:[{name:'Science Fiction'}]};
  const movie = {id:157336,title:'Interstellar',vote_count:40000,release_date:'2014-11-07'};
  const api = integrations(() => ({dink:'stub',tmdb:'stub'}), async url => {
    const data = {
      '/3/search/movie':{results:[]},
      '/suggestion/i/intersteller.json':{d:[{id:'tt0816692',qid:'movie',q:'feature',y:2014}]},
      '/3/find/tt0816692':{movie_results:[movie]},
      '/3/movie/157336':detail
    }[url.pathname ?? new URL(url).pathname];
    return new Response(JSON.stringify(data),{status:data ? 200 : 404});
  });
  assert.equal((await api.lookup('Intersteller 2014')).title,'Interstellar');
  assert.equal((await api.lookup('https://www.imdb.com/title/tt0816692/')).runtime,169);
});

test('public lookup resolves remakes and verifies IMDb IDs without credentials', async () => {
  const ids = [1091,60935];
  const html = `<div id="movie_results">${ids.map(id =>
    `<a href="/movie/${id}-the-thing"><h2><span>The Thing</span></h2></a>`).join('')}
    </div><div id="tv_results"></div>`;
  const catalog = publicMovies(async input => {
    const url = new URL(input);
    if (url.pathname === '/search/movie') return new Response(html);
    if (url.hostname === 'v3.sg.media-imdb.com') return Response.json({
      d:[{id:url.pathname.includes('tt0000001') ? 'tt0000001' : 'tt0905372',l:'The Thing',qid:'movie',y:2011}]
    });
    const id = Number(url.pathname.split('/').at(-1));
    const original = id === 1091;
    const data = {
      '@type':'Movie', name:'The Thing', url:'https://www.themoviedb.org/movie/' + id,
      datePublished: original ? '1982-06-25' : '2011-10-14', duration:'PT1H43M',
      genre:['Horror'], aggregateRating:{ratingCount:original ? 8000 : 2500},
      sameAs:['https://www.imdb.com/title/' + (original ? 'tt0084787' : 'tt0905372')],
      image:'https://image.tmdb.org/t/p/w500/example.jpg'
    };
    return new Response(`<script type="application/ld+json">${JSON.stringify(data)}</script>`);
  });
  assert.equal((await catalog.lookup({title:'The Thing'})).id,1091);
  assert.equal((await catalog.lookup({title:'The Thing',year:'2011'})).id,60935);
  assert.equal((await catalog.lookup({imdbId:'tt0905372'})).runtime,103);
  assert.equal(await catalog.lookup({imdbId:'tt0000001'}),null);
});

test('an ambiguous publish failure is held for operator recovery', async () => {
  let calls = 0;
  const api = {
    check:async () => {}, history:async () => [], lookup:async query => ({id:query,runtime:100,genres:[]}),
    create:async () => { calls++; throw new Error('Connection lost'); }
  };
  const session = createSession(api,null,()=>{});
  await session.start({...defaults,mode:'auto',autoAt:2});
  await session.suggest({user:'a',query:'One'});
  await session.suggest({user:'b',query:'Two'});
  assert.equal(session.state.phase,'publish-error');
  assert.equal(session.state.uncertain,true);
  await assert.rejects(session.recover(''), /poll ID/);
  await session.tick();
  assert.equal(calls,1);
});

test('custom poll fields and a runoff tie publish a third poll with tied films only', async () => {
  let now = Date.parse('2026-11-11T14:00:00Z');
  const posts = [];
  const api = integrations(() => ({dink:'stub',tmdb:'stub'}), async (url, init) => {
    const response = data => Response.json({code:200,data});
    if (url.pathname === '/api/create') {
      posts.push(Object.fromEntries(init.body));
      return response({id:'poll' + posts.length,endTime:now/1000+60});
    }
    if (url.pathname === '/api/history') return response({results:[],pages:1});
    if (url.pathname === '/3/configuration') return Response.json({});
    const stage = Number(url.pathname.at(-1));
    const ids = stage === 3 ? [1,2] : [1,2,3];
    const options = ids.map(id => ({id,type:'movie',option:{tmdbId:id,title:'Movie ' + id}}));
    const results = ids.map((id,index) => ({id,votes:(stage === 1 ? [9,8,6] : stage === 2 ? [5,5,1] : [6,3])[index]}));
    return response({poll:{options},results});
  });
  api.lookup = async query => ({id:Number(query),title:query,runtime:100,genres:[]});
  const session = createSession(api,null,()=>{},()=>now);
  await session.start({...defaults,mode:'auto',pollShared:{broadcast:false,randomize:false,resultState:'conductor'},pollSettings:[
    {title:'Shortlist',duration:5,type:'point_assignment',maxPoints:8},
    {type:'single_choice'},
    {type:'multi_choice',maxOptions:1,duration:20}
  ]});
  for (const id of [1,2,3]) await session.suggest({user:'viewer'+id,query:String(id)});
  await session.decide(session.state.requests[0].id,'review');
  await session.decide(session.state.requests[0].id,'approve');
  await session.publish();
  assert.deepEqual([posts[0].title,posts[0].duration,posts[0].maxPoints,posts[0].broadcast,posts[0].randomize,posts[0].resultState],
    ['Shortlist','5','8','false','false','conductor']);
  for (const phase of ['runoff','tiebreak','complete']) {
    now += 61000;
    await session.tick();
    assert.equal(session.state.phase,phase);
  }
  assert.deepEqual(JSON.parse(posts[2].options).map(option=>option.tmdbId),[1,2]);
  assert.equal(posts[2].type,'multi_choice');
  assert.equal(posts[2].duration,'20');
  assert.equal(posts[2].maxOptions,'1');
  assert.match(posts[1].title,/Conductor’s Booth Runoff$/);
  assert.match(posts[2].title,/Conductor’s Booth Tiebreaker$/);
  for (const post of posts) {
    assert.deepEqual([post.broadcast,post.randomize,post.resultState],['false','false','conductor']);
  }
  assert.equal(session.state.winner,'Movie 1');
});

for (const wheelAfter of ['off','second']) {
  test(`the host can run a single-choice top-two vote after the second poll with wheel set to ${wheelAfter}`, async () => {
    const session = createSession({},null,()=>{},()=>100_000);
    const pollSettings = defaults.pollSettings.map((poll,index) => index === 2 ? {...poll,type:'point_assignment',duration:3,maxPoints:8} : poll);
    await session.start({...defaults,ballotMode:'people',autoTiebreak:false,wheelAfter,pollSettings},true);
    await session.configureDemo({timing:'configured',outcome:'leader',sampleHistory:false});
    await session.addDemo(30);
    await session.publish();
    for (const phase of ['runoff',wheelAfter === 'second' ? 'wheel' : 'complete']) {
      await session.closeDemoVote();
      await session.tick();
      assert.equal(session.state.phase,phase);
    }
    const expected = session.state.polls[1].results.options.slice(0,2).map(option => option.id);
    await session.publishHeadToHead();
    assert.equal(session.state.phase,'tiebreak');
    assert.equal(session.state.wheel,null);
    assert.equal(session.state.winner,null);
    assert.deepEqual(session.state.polls[2].ids,expected);
    assert.equal(session.state.polls[2].type,'single_choice');
    assert.equal(session.state.polls[2].endTime,280);
    assert.equal(session.state.polls[2].headToHead,true);
    await assert.rejects(session.publishHeadToHead(),/finished second poll/);
  });
}

test('runoff tiebreaker margin uses the final tally, excludes eliminated movies and never applies to the final vote', async () => {
  const options = [1,2,3,4].map(id => ({id,type:'movie',option:{tmdbId:id,title:'Movie ' + id}}));
  const tally = options.map(({id},index) => ({id,votes:[50,49,1,49][index]}));
  const runoff = {id:'run01',type:'instant_runoff',ids:options.map(option => option.id),endTime:1};
  const api = {poll:async id => ({poll:{options},results:id === runoff.id ? [
    {options:tally,eliminated:[{id:4}]},
    {options:tally.slice(0,3)}
  ] : tally.slice(0,2)})};
  const legacyRules = {...defaults};
  delete legacyRules.tiebreakMargin;
  for (const margin of [undefined,0,0.99,1]) {
    const publications = [];
    const rules = margin === undefined ? legacyRules : validateRules({...defaults,tiebreakMargin:String(margin)});
    const session = createSession({...api,create:async publication => {
      publications.push(publication);
      return {id:'tie01',endTime:2};
    }},{phase:'runoff',requests:[],rules,polls:[{},runoff]},()=>{},()=>3000);
    await session.tick();
    assert.deepEqual(session.state.polls[1].results.leaders,[1]);
    if (margin === 1) {
      assert.equal(session.state.phase,'tiebreak');
      assert.deepEqual(publications[0].ids,[1,2]);
      assert.deepEqual(session.state.polls[1].results.advanced,[1,2]);
      await session.tick();
    } else {
      assert.equal(publications.length,0);
    }
    assert.equal(session.state.phase,'complete');
    assert.equal(session.state.winner,'Movie 1');
  }
  assert.equal(validateRules(legacyRules).tiebreakMargin,0);
  assert.equal(validateRules({...defaults,tiebreakMargin:'0.5'}).tiebreakMargin,0.5);
  for (const margin of [-1,101,'abc']) {
    assert.throws(() => validateRules({...defaults,tiebreakMargin:margin}),/tiebreaker margin/);
  }
});

test('pause retains queue, reapplies rules atomically, clears movies and restores defaults', async () => {
  const api = {
    check:async()=>{}, history:async()=>[],
    lookup:async title=>({id:title,title,runtime:title==='Long'?150:90,genres:[]})
  };
  const session=createSession(api,null,()=>{});
  await session.start({...defaults,mode:'auto',runtime:100});
  await session.suggest({user:'a',query:'Short'});
  await session.suggest({user:'b',query:'Long'});
  await session.suggest({user:'c',query:'Declined'});
  await session.decide(session.state.requests[2].id,'reject');
  const ids=session.state.requests.map(item=>item.id);
  await session.pause();
  await session.suggest({user:'d',query:'During pause'});
  assert.equal(session.state.requests.length,3);
  await session.resume({...session.state.rules,runtime:180});
  assert.deepEqual(session.state.requests.map(item=>item.id),ids);
  assert.deepEqual(session.state.requests.map(item=>item.status),['approved','approved','rejected']);
  await session.pause();
  api.history=async()=>{throw Error('History failed')};
  await assert.rejects(session.resume({...session.state.rules,months:12}),/History failed/);
  assert.equal(session.state.phase,'paused');
  assert.equal(session.state.rules.months,null);
  await session.restoreDefaults();
  assert.equal(session.state.rules.runtime,null);
  assert.equal(session.state.requests.length,3);
  assert.equal(session.state.requests[2].reason,'Declined by host');
  await session.prepareRound();
  assert.equal(session.state.phase,'idle');
  assert.equal(session.state.requests.length,0);
  await session.start(session.state.rules);
  await session.suggest({user:'a',query:'Short'});
  assert.equal(session.state.requests.length,1);
});


test('rule edits respect the per-viewer limit and auto mode rejects extra requests until a slot opens', async () => {
  for (const mode of ['manual','auto']) {
    const api = {check:async()=>{},history:async()=>[],
      lookup:async title=>({id:title,title,runtime:title==='Long'?150:90,year:2000,genres:[]})};
    const session=createSession(api,null,()=>{});
    await session.start({...defaults,mode,runtime:100,perPerson:1});
    await session.suggest({user:'viewer',query:'Long'});
    await session.suggest({user:'viewer',query:'Short'});
    assert.equal(session.state.requests[0].status,'rejected');
    await session.pause();
    await session.resume({...session.state.rules,runtime:180});
    const status=mode==='auto'?'approved':'pending';
    assert.deepEqual(session.state.requests.map(item=>item.status),[mode==='auto'?'rejected':'pending',status]);
    await session.pause();
    await session.resume({...session.state.rules,yearFrom:1900});
    await session.suggest({user:'viewer',query:'Another'});
    assert.equal(session.state.requests[2].status,mode==='auto'?'rejected':'pending');
    if (mode === 'auto') assert.match(session.state.requests[2].reason,/Already 1 approved movie/);
    await session.decide(session.state.requests[1].id,'reject');
    await session.suggest({user:'viewer',query:'New request'});
    assert.equal(session.state.requests[3].status,status);
  }
});

test('manual rule edits preserve approval-limit rejections and new pending requests at the cap', async () => {
  const api = {check:async () => {},lookup:async title => ({id:title,title,runtime:90,year:2000,genres:[]})};
  const session = createSession(api,null,()=>{});
  await session.start({...defaults,mode:'manual',perPerson:1});
  for (const query of ['Approval','First queued request','Second queued request']) {
    await session.suggest({user:'Viewer',query});
  }
  await session.decide(session.state.requests[0].id,'approve');
  await session.suggest({user:'viewer',query:'New request'});
  await session.pause();
  await session.resume({...session.state.rules,runtime:120});
  assert.deepEqual(session.state.requests.map(item => item.status),['approved','rejected','rejected','pending']);
  for (const item of session.state.requests.slice(1,3)) assert.match(item.reason,/limit 1/);

  await session.pause();
  await session.resume({...session.state.rules,perPerson:2});
  assert.deepEqual(session.state.requests.map(item => item.status),['approved','pending','pending','pending']);
});


test('a host decline can be rechecked without bypassing rules, viewer limits or duplicate checks', async () => {
  const api={check:async()=>{},history:async()=>[],
    lookup:async title=>({id:title,title,year:2000,runtime:title==='Long'?150:90,genres:[]})};
  const session=createSession(api,null,()=>{});
  await session.start({...defaults,runtime:180});
  await session.suggest({user:'a',query:'Long'});
  const first=session.state.requests[0].id;
  await session.decide(first,'reject');
  await session.decide(first,'restore');
  assert.equal(session.state.requests[0].status,'pending');
  assert.equal(session.state.requests[0].reason,null);
  await session.decide(first,'reject');
  await session.pause();
  await session.resume({...session.state.rules,runtime:100});
  await assert.rejects(session.decide(first,'restore'),/still fails the rules/);
  assert.equal(session.state.requests[0].reason,'Declined by host');
  await session.pause();
  await session.resume({...session.state.rules,runtime:180});
  await session.suggest({user:'a',query:'Short'});
  await session.decide(session.state.requests[1].id,'approve');
  await session.decide(first,'restore');
  await assert.rejects(session.decide(first,'approve'),/Already 1 approved movie/);
  await session.decide(first,'reject');
  await session.decide(session.state.requests[1].id,'reject');
  await session.suggest({user:'b',query:'Long'});
  await assert.rejects(session.decide(first,'restore'),/already in the queue/);
});


test('displayed runoff tallies remain real votes, with elimination order and movie metadata', () => {
  const summary=summarizeResults({poll:{type:'instant_runoff',users:20,options:[
    {id:1,type:'movie',option:{tmdbId:10,title:'Winner'}},
    {id:2,type:'movie',option:{tmdbId:20,title:'Eliminated'}}]},results:[
      {round:1,options:[{id:1,votes:8},{id:2,votes:12}],eliminated:[{id:2,votes:12}]},
      {round:2,options:[{id:1,votes:20}],eliminated:null}
    ]},[{id:10,year:1982,poster:'poster.jpg'}]);
  assert.deepEqual(summary.options.map(movie=>[movie.id,movie.votes,movie.eliminatedRound]),[[10,20,null],[20,12,1]]);
  assert.equal(summary.options[0].poster,'poster.jpg');
  assert.equal(summary.voters,20);
  assert.equal(summary.roundCount,2);
  assert.equal(summary.unit,'votes');
  summary.leaders = [10];
  const first = runoffTally(summary,0);
  assert.deepEqual(first.options.map(movie=>[movie.id,movie.votes,movie.eliminatedRound]),[[20,12,1],[10,8,null]]);
  assert.deepEqual(first.leaders,[]);
  const last = runoffTally(summary,1);
  assert.deepEqual(last.options.map(movie=>[movie.id,movie.votes]),[[10,20]]);
  assert.deepEqual(last.leaders,[10]);
  assert.equal(first.voteScale,last.voteScale);
});

test('the overlay reveals runoff counts in order, keeps eliminated bookings in place, and then stops', () => {
  const a = {id:'A',title:'Booking A'};
  const b = {id:'B',title:'Booking B'};
  const c = {id:'C',title:'Booking C'};
  const summary = {unit:'votes',leaders:['B'],options:[b,a,c],tallies:[
    {number:1,options:[{id:'A',votes:8},{id:'B',votes:7},{id:'C',votes:4}],eliminated:['C']},
    {number:2,options:[{id:'A',votes:8},{id:'B',votes:10}],eliminated:[]}
  ]};
  const first = runoffReveal(summary,0);
  const elimination = runoffReveal(summary,3200);
  const final = runoffReveal(summary,6400);
  for (const frame of [first,elimination,final]) assert.deepEqual(frame.options.map(movie => movie.id),['A','B','C']);
  assert.deepEqual(first.options.map(movie => movie.votes),[8,7,4]);
  assert.equal(elimination.detail,'Booking C is out');
  assert.deepEqual(final.options.map(movie => [movie.votes,movie.transfer]),[[8,0],[10,3],[4,0]]);
  assert.equal(final.options[2].eliminatedRound,1);
  assert.equal(final.options[2].draining,true);
  assert.equal(final.options[2].barVotes,0);
  assert.equal(final.options[2].fromVotes,4);
  assert.equal(final.duration,2375);
  assert.equal(final.voteScale,19);
  assert.equal(final.leaders,undefined);
  assert.equal(runoffReveal(summary,9600),null);
});

test('every demo poll retains its ballot, results and winner through restart', async () => {
  let now=Date.parse('2026-11-12T12:00:00Z');
  const api={create:async()=>{throw Error('Demo must not publish externally')}};
  let saved;
  let session=createSession(api,null,next=>saved=structuredClone(next),()=>now);
  await session.start({...defaults,mode:'auto',autoAt:6},true);
  await session.addDemo(30);
  assert.equal(session.state.polls[0].movies.length,6);
  assert.equal(session.state.polls[0].results,undefined);
  for(let index=0;index<3;index++){
    now+=13000;
    await session.tick();
    assert.ok(session.state.polls[index].results.options.length>=2);
    assert.ok(session.state.polls[index].closedAt);
  }
  assert.equal(session.state.phase,'complete');
  assert.equal(session.state.winners.length,1);
  assert.equal(session.state.winners[0].title,session.state.winner);
  assert.equal(session.state.polls.length,3);
  session=createSession(api,saved,()=>{},()=>now);
  assert.equal(session.state.polls.length,3);
  assert.equal(session.state.winners.length,1);
  assert.ok(session.state.polls.every(poll=>poll.results));
});


test('finished first-poll results survive a failed runoff publication', async () => {
  let now=Date.parse('2026-11-12T12:00:00Z');
  let posts=0;
  const api={check:async()=>{},lookup:async title=>({id:Number(title),title:'Movie '+title,year:2000,runtime:100,genres:[]}),
    create:async()=>{if(++posts>1)throw Error('Publication connection failed');return {id:'first',endTime:now/1000+1}},
    poll:async()=>({poll:{options:[1,2].map(id=>({id,type:'movie',option:{tmdbId:id,title:'Movie '+id}})),users:3},
      results:[{id:1,votes:2},{id:2,votes:1}]})};
  const session=createSession(api,null,()=>{},()=>now);
  await session.start({...defaults,mode:'auto',autoAt:2});
  await session.suggest({user:'a',query:'1'});await session.suggest({user:'b',query:'2'});
  now+=2000;await session.tick();
  assert.equal(session.state.phase,'publish-error');
  assert.deepEqual(session.state.polls[0].results.options.map(movie=>movie.votes),[2,1]);
  assert.deepEqual(session.state.polls[0].results.advanced,[1,2]);
  assert.equal(session.state.polls[0].results.voters,3);
});

test('zero-vote completion retains the empty result without inventing a winner', async () => {
  let now=Date.parse('2026-11-12T12:00:00Z');
  const api={check:async()=>{},lookup:async title=>({id:Number(title),title,genres:[]}),
    create:async()=>({id:'first',endTime:now/1000+1}),
    poll:async()=>({poll:{users:0,options:[1,2].map(id=>({id,type:'movie',option:{tmdbId:id,title:'Movie '+id}}))},results:[]})};
  const session=createSession(api,null,()=>{},()=>now);
  await session.start({...defaults,mode:'auto',autoAt:2});
  await session.suggest({user:'a',query:'1'});await session.suggest({user:'b',query:'2'});
  now+=2000;await session.tick();
  assert.equal(session.state.phase,'complete');
  assert.equal(session.state.winner,null);
  assert.deepEqual(session.state.winners,[]);
  assert.equal(session.state.polls[0].results.voters,0);
  assert.ok(session.state.polls[0].results.options.every(movie=>movie.votes===0));
});

test('Marbles title requests apply eligibility and stay open past the poll auto-publish threshold', async () => {
  const titles = new Map([['Alpha',{id:1,title:'Alpha',year:1989,runtime:99,genres:[]}],
    ['Beta',{id:2,title:'Beta, the Sequel',year:1990,runtime:89,genres:[]}],
    ['Long',{id:3,title:'Long',year:1990,runtime:199,genres:[]}]]);
  const api = {
    checkRaceTitles: (mode,history) => assert.deepEqual([mode,history],['movie',false]),
    lookup: query => structuredClone(titles.get(query)),
    create: () => assert.fail('Marbles should never publish to DinkDonk')
  };
  const session = createSession(api,null,()=>{});
  await session.start({...defaults,marblesMode:'titles',mode:'auto',autoAt:2,runtime:100});
  for (const query of titles.keys()) await session.suggest({user:query,query});
  assert.equal(session.state.phase,'collecting');
  assert.deepEqual(session.state.requests.map(row => row.status),['approved','approved','rejected']);
  await assert.rejects(session.publish(),/Marbles/);
  await session.prepareMarbles();
  assert.deepEqual(session.state.race.entries.map(entry => entry.raceName),['Alpha','Beta， the Sequel']);
  assert.equal(session.state.phase,'marbles');
  await session.reopenMarbles();
  assert.equal(session.state.race,null);
  await session.prepareMarbles();
  assert.equal(session.state.race.entries[1].title,'Beta, the Sequel');
  assert.equal(session.state.polls.length,0);
});

for (const marblesMode of ['play','choices']) {
  test('Marbles ' + marblesMode + ' accepts !play once per viewer and persists more than 50 racers', async () => {
    const now = () => 1234567;
    const session = createSession({},null,()=>{},now);
    await session.start({...defaults,marblesMode,autoAt:2});
    const signup = parseFrame('MSG {"nick":"Alice","data":" !PLAY "}');
    assert.equal(signup.play,true);
    await session.addChoice(signup.user,true,now(),false,signup.play);
    await session.addChoice('ALICE',true,now(),false,true);
    await session.addChoice('Old',true,now() - 1,false,true);
    for (let i = 1; i <= 55; i++) await session.addChoice('Racer' + i,true,now(),false,true);
    assert.equal(session.state.choiceIds.length,56);
    await session.prepareMarbles();
    await session.addChoice('Late',true,now(),false,true);
    const restored = createSession({},session.state,()=>{},now);
    assert.deepEqual(restored.state.race.entries.slice(0,2).map(entry => entry.raceName),['Alice','Racer1']);
    assert.equal(restored.state.race.entries.length,56);
    await restored.prepareRound();
    assert.equal(restored.state.race,null);
    assert.equal(restored.state.rules.marblesMode,'play');
  });
}

test('saved People’s Choice races migrate to !play without losing entrants', async () => {
  const saved = {phase:'collecting',rules:{...defaults,marblesMode:'choices'},
    nextRules:{...defaults,marblesMode:'choices'},requests:[],polls:[],choiceIds:['choice:Alice'],startedAt:1000};
  const session = createSession({},saved,()=>{});
  assert.equal(session.state.rules.marblesMode,'play');
  assert.equal(session.state.nextRules.marblesMode,'play');
  await session.addChoice('Bob',true,1000,false,false);
  assert.deepEqual(session.state.choiceIds,['choice:Alice']);
  await session.addChoice('Bob',true,1000,false,true);
  assert.deepEqual(session.state.choiceIds,['choice:Alice','choice:Bob']);
});

test('title ballots allow host-added viewer choices and ignore !rqchoice signups', async () => {
  const session = createSession({},null,()=>{},()=>1000);
  await session.start({...defaults,ballotMode:'movies'},true);
  const signup = parseFrame('MSG {"nick":"Alice","data":"!rqchoice"}');
  await session.addChoice(signup.user,true,session.state.startedAt,true);
  assert.deepEqual(session.state.choiceIds,[]);
  await session.addChoice('Alex');
  assert.deepEqual(session.state.choiceIds,['choice:Alex']);
});

test('demo banks offer distinct entries in batches of one and five within each round limit', async () => {
  for (const settings of [{mediaMode:'movie'},{mediaMode:'tv'},{mediaMode:'mixed'},
    {ballotMode:'people'},{marblesMode:'play'},{marblesMode:'titles'}]) {
    const session = createSession({},null,()=>{});
    await session.start({...defaults,...settings},true);
    const nameMode = settings.ballotMode === 'people' || settings.marblesMode === 'play';
    const limit = settings.ballotMode === 'people' ? peopleChoiceLimit : 200;
    const count = () => nameMode ? session.state.choiceIds.length : session.state.requests.length;
    assert.equal(availableDemoEntries(session.state).length,limit);
    await session.addDemo(1);
    assert.equal(count(),1);
    await session.addDemo(5);
    assert.equal(count(),6);
    while (availableDemoEntries(session.state).length) await session.addDemo(5);
    await session.addDemo(1);
    assert.equal(count(),limit);
    assert.equal(session.state.polls.length,0);
    const ids = nameMode ? session.state.choiceIds : session.state.requests.map(row => row.movie.id);
    assert.equal(new Set(ids).size,limit);
  }
});

test('a demo batch stops accepting requests when it hits the configured auto-publish threshold', async () => {
  const session = createSession({},null,()=>{});
  await session.start({...defaults,mode:'auto',autoAt:3},true);
  await session.addDemo(5);
  assert.equal(session.state.phase,'first');
  assert.equal(session.state.requests.length,3);
  assert.equal(session.state.polls[0].ids.length,3);
});

test('marking a Marbles game started survives restart and clears when editing or resetting', async () => {
  const session = createSession({},null,()=>{});
  await session.start({...defaults,marblesMode:'play'},true);
  await assert.rejects(session.markMarblesStarted(),/Prepare a Marbles lineup/);
  await session.addDemo(5);
  await session.prepareMarbles();
  await session.markMarblesStarted();
  const restored = createSession({},structuredClone(session.state),()=>{});
  assert.equal(restored.state.race.started,true);
  assert.equal(restored.state.race.entries.length,5);
  await restored.reopenMarbles();
  assert.equal(restored.state.race,null);
  assert.equal(restored.state.phase,'reviewing');
  await restored.reopenSuggestions();
  await restored.prepareMarbles();
  assert.notEqual(restored.state.race.started,true);
  await restored.markMarblesStarted();
  await restored.prepareRound();
  assert.equal(restored.state.race,null);
  assert.equal(restored.state.phase,'idle');
});

test('Marbles !play keeps the roster across repeat races and restart', async () => {
  let time = 100_000;
  let session = createSession({},null,()=>{},()=>time);
  await session.start({...defaults,marblesMode:'play'},true);
  const firstSignup = session.state.startedAt;
  await session.addChoice('ReturningRacer',true,firstSignup,true,true);
  await session.prepareMarbles();
  await session.markMarblesStarted();
  time += 10_000;
  await session.repeatMarbles();
  assert.equal(session.state.phase,'collecting');
  assert.equal(session.state.race,null);
  session = createSession({},structuredClone(session.state),()=>{},()=>time);
  assert.equal(session.state.marblesRepeat,true);
  await session.addChoice('LateChat',true,firstSignup,true,true);
  await session.addChoice('returningracer',true,time,true,true);
  assert.deepEqual(session.state.choiceIds,['choice:ReturningRacer']);
  assert.deepEqual(session.state.marblesAlreadyIn,{id:'choice:ReturningRacer',at:time});
  await session.addChoice('SecondRacer',true,time,true,true);
  await session.prepareMarbles();
  assert.deepEqual(session.state.race.entries.map(entry => entry.raceName),['ReturningRacer','SecondRacer']);
  assert.equal(session.state.marblesAlreadyIn,null);
  await session.prepareRound();
  assert.deepEqual(session.state.choiceIds,[]);
  assert.equal(session.state.marblesRepeat,false);
});

test('Marbles last call is optional, cancellable and closes signups at its deadline', async () => {
  let time = 1_800_000_000_000;
  const session = createSession({},null,()=>{},()=>time);
  await session.start({...defaults,marblesMode:'play'},true);
  const signup = username => session.addChoice(username,true,session.state.startedAt,true,true);
  await assert.rejects(session.startLastCall(20),/15 or 30/);
  await signup('First');
  await session.startLastCall(30);
  assert.equal(session.state.lastCallAt,time + 30_000);
  await session.cancelLastCall();
  assert.equal(session.state.lastCallAt,null);
  time += 30_000;
  await session.tick();
  assert.equal(session.state.phase,'collecting');

  await session.startLastCall(15);
  const deadline = session.state.lastCallAt;
  time = deadline - 1;
  await session.tick();
  await signup('OnTime');
  assert.equal(session.state.phase,'collecting');
  time = deadline;
  await signup('Late');
  assert.equal(session.state.phase,'reviewing');
  assert.equal(session.state.lastCallAt,null);
  assert.deepEqual(session.state.choiceIds,['choice:First','choice:OnTime']);

  await session.reopenSuggestions();
  await session.startLastCall(15);
  time = session.state.lastCallAt;
  await session.tick();
  assert.equal(session.state.phase,'reviewing');
  assert.equal(session.state.lastCallAt,null);
  await session.prepareMarbles();
  await session.repeatMarbles();
  assert.equal(session.state.lastCallAt,null);
  await session.startLastCall(30);
  await session.pause();
  assert.equal(session.state.lastCallAt,null);
  await session.resume(session.state.rules);
  await session.startLastCall(15);
  await session.prepareRound();
  assert.equal(session.state.lastCallAt,null);
  await session.start({...defaults,marblesMode:'titles'},true);
  await assert.rejects(session.startLastCall(15),/Marbles !play signups/);
});

test('Marbles remembers recent duplicate signups separately and drops confirmations when names are removed', async () => {
  let time = 100_000;
  const session = createSession({},null,()=>{},()=>time);
  await session.start({...defaults,marblesMode:'play'},true);
  const signup = username => session.addChoice(username,true,session.state.startedAt,true,true);
  await signup('Alice');
  await signup('Bob');
  await signup('ALICE');
  await signup('BOB');
  await signup('alice');
  assert.deepEqual(session.state.marblesConfirmations,[{id:'choice:Alice',at:time},{id:'choice:Bob',at:time}]);
  assert.deepEqual(session.state.marblesAlreadyIn,{id:'choice:Bob',at:time});
  await session.removeChoice('choice:Bob');
  await signup('Bob');
  assert.deepEqual(session.state.marblesConfirmations,[{id:'choice:Alice',at:time}]);
  assert.equal(session.state.marblesAlreadyIn,null);
  time += 10_000;
  await signup('Bob');
  assert.deepEqual(session.state.marblesConfirmations,[{id:'choice:Bob',at:time}]);
});

test('SFB7 draws two distinct wildcards and opens one final when the trailer queue completes', async () => {
  let time = 100000;
  const api = {trailerSources:async () => [
    {source:'tmdb',video:'TmdbVideo01'},
    {source:'youtube',video:'GoodTrailer',definition:'hd'}
  ]};
  const session = createSession(api,null,() => {},() => time);
  await session.start({...defaults,marblesMode:'sfb7',sfb7Wildcards:2,mode:'auto',autoAt:null},true);
  await session.addDemo(5);
  await session.publish();
  time += 15000;
  await session.tick();
  assert.equal(session.state.phase,'trailers');
  assert.equal(session.state.sfb7.chat.length,2);
  await assert.rejects(session.setSfb7Conductor(session.state.sfb7.chat[0]),/remaining title/);
  const pick = session.state.polls[0].movies.find(movie => !session.state.sfb7.chat.includes(movie.id));
  await session.setSfb7Conductor(pick.id);
  await session.drawSfb7();
  assert.equal(session.state.sfb7.wheel.entries.length,2);
  assert.ok(session.state.sfb7.wheel.entries.every(item => item.votes === 1));
  const duration = session.state.sfb7.wheel.endAt - session.state.sfb7.wheel.startedAt;
  assert.ok(duration >= 15000 && duration <= 25000);
  const firstDraw = session.state.sfb7.wheel;
  time = firstDraw.advanceAt;
  await session.tick();
  const secondDraw = session.state.sfb7.wheel;
  assert.equal(secondDraw.startTurn,wheelLandingTurn(firstDraw));
  assert.deepEqual(secondDraw.entries,firstDraw.entries.filter(entry => entry.id !== firstDraw.winnerId));
  time = session.state.sfb7.wheel.advanceAt;
  await session.tick();
  await assert.rejects(session.playSfb7(),/Find the trailers/);
  await session.prepareSfb7Trailers();
  assert.equal(session.state.sfb7.queue,null);
  const reviewed = session.state.sfb7.trailerReview;
  assert.equal(reviewed[0].trailerSource,'youtube');
  await session.selectSfb7ReviewTrailer(reviewed[1].id,'TmdbVideo01');
  assert.equal(session.state.sfb7.trailerReview[1].youtube,'TmdbVideo01');
  await session.playSfb7();
  assert.equal(session.state.sfb7.queue[1].youtube,'TmdbVideo01');
  assert.equal(new Set(session.state.sfb7.queue.map(item => item.id)).size,5);
  assert.deepEqual(session.state.sfb7.queue.map(item => item.role),['Chat','Chat','Conductor','Wildcard','Wildcard']);
  assert.equal(session.state.sfb7.queue[0].trailerSource,'youtube');
  const originalStep = session.state.sfb7.step;
  await session.selectSfb7Trailer(originalStep,'TmdbVideo01');
  assert.equal(session.state.sfb7.queue[0].youtube,'TmdbVideo01');
  const first = session.state.sfb7.step;
  assert.notEqual(first,originalStep);
  await Promise.all([session.seekSfb7(first),session.seekSfb7(first,30)]);
  assert.equal(session.state.sfb7.seekSeconds,40);
  await Promise.all([session.advanceSfb7(first,true),session.advanceSfb7(first)]);
  await session.seekSfb7(first);
  assert.equal(session.state.sfb7.seekSeconds,0);
  assert.equal(session.state.sfb7.index,1);
  while (session.state.phase === 'trailers') await session.advanceSfb7(session.state.sfb7.step);
  assert.equal(session.state.phase,'runoff');
  assert.equal(session.state.polls[1].type,'single_choice');
  assert.equal(session.state.polls[1].demoConfig.duration,2);
  assert.equal(session.state.polls[1].ids.length,5);
  await session.advanceSfb7(first,true);
  assert.equal(session.state.polls.length,2);
});

test('trailer search prefers TMDB and finds a same-year YouTube trailer if its video cannot embed', async () => {
  const requests = [];
  const api = integrations(() => ({tmdb:'test-token',youtube:'test-key'}),async (url,options) => {
    requests.push({url,options});
    if (url.hostname === 'api.themoviedb.org') return Response.json({results:[
      {type:'Trailer',site:'YouTube',official:true,key:'TmdbVideo01'}
    ]});
    if (url.pathname.endsWith('/videos')) return Response.json({items:[
      {id:'TmdbVideo01',status:{embeddable:false}},
      {id:'GoodTrailer',status:{embeddable:true},contentDetails:{duration:'PT2M12S',definition:'hd'}}
    ]});
    return Response.json({items:[
      {id:{videoId:'WrongYear01'},snippet:{title:'The Thing (2011) Official Trailer'}},
      {id:{videoId:'FanTrailer1'},snippet:{title:'The Thing (1982) Fan Made Trailer'}},
      {id:{videoId:'GoodTrailer'},snippet:{title:'The Thing (1982) Official Trailer'}}
    ]});
  });
  const [trailer] = await api.trailerSources({id:1091,title:'The Thing',year:1982});
  assert.equal(trailer.video,'GoodTrailer');
  assert.equal(trailer.durationSeconds,132);
  const search = requests.find(({url}) => url.pathname.endsWith('/search'));
  assert.equal(search.url.searchParams.get('q'),'The Thing 1982 official trailer HD');
  assert.equal(search.url.searchParams.get('videoDefinition'),'high');
  assert.equal(search.url.searchParams.get('videoEmbeddable'),'true');
  assert.equal(search.options.headers['x-goog-api-key'],'test-key');
  assert.equal(search.url.searchParams.has('key'),false);
  const tmdbOnly = integrations(() => ({tmdb:'test-token'}),async () => Response.json({results:[
    {type:'Trailer',site:'YouTube',official:true,key:'TmdbVideo01'}
  ]}));
  assert.equal((await tmdbOnly.trailerSources({id:1091,title:'The Thing',year:1982}))[0].video,'TmdbVideo01');
});

test('API connection checks are read-only and distinguish YouTube quota failures', async () => {
  const calls = [];
  const keys = {dink:'test-dink',tmdb:'test-tmdb',youtube:'test-youtube'};
  const api = integrations(() => keys,async (url,options) => {
    calls.push({url,options});
    if (url.hostname === 'youtube.googleapis.com') {
      return new Response(JSON.stringify({error:{errors:[{reason:'quotaExceeded'}]}}),{status:403});
    }
    return Response.json({code:200,data:[]});
  });
  await api.testConnection('dink');
  await api.testConnection('tmdb');
  await assert.rejects(api.testConnection('youtube'),/quota limit reached/);
  assert.deepEqual(calls.map(({url})=>url.pathname),['/api/history','/3/configuration','/youtube/v3/videos']);
  assert.ok(calls.every(({options}) => !options.method || options.method === 'GET'));
});

test('normal runoff trailers can play before or during voting and skip blocked embeds without dropping ballot choices', async () => {
  for (const timing of ['before','during']) {
    let time = 1000000;
    const api = {trailerSources:async movie => [{source:'youtube',video:'GoodTrailer',title:movie.title,durationSeconds:121}]};
    const session = createSession(api,null,() => {},() => time);
    await session.start({...defaults,mode:'auto',autoAt:null,runoffTrailers:timing},true);
    await session.addDemo(5);
    await session.publish();
    await session.closeDemoVote();
    await session.tick();
    assert.equal(session.state.phase,'trailers');
    assert.deepEqual(session.state.sfb7.ballotIds.length,4);
    await session.prepareSfb7Trailers();
    const draft = session.state.sfb7.trailerReview;
    assert.equal(draft.length,4);
    await session.addTrailerReviewVideo(draft[0].id,'https://www.youtube.com/watch?v=PrivateDemo');
    assert.equal(session.state.sfb7.trailerReview[0].trailerSource,'manual');
    await session.skipTrailerReview(draft[0].id,true);
    await session.playSfb7();
    assert.equal(session.state.sfb7.queue.length,3);
    assert.equal(session.state.polls.length,timing === 'before' ? 1 : 2);
    const firstStep = session.state.sfb7.step;
    await session.reportTrailer(firstStep,'fixture-source','playing',7,121);
    assert.equal(session.state.sfb7.player.position,7);
    await session.seekSfb7(firstStep,undefined,55);
    assert.equal(session.state.sfb7.seekTo.position,55);
    await session.seekSfb7(firstStep,undefined,180);
    assert.equal(session.state.sfb7.seekTo.position,55);
    await session.reportTrailer(firstStep,'other-source','failed');
    assert.equal(session.state.sfb7.index,0);
    await session.reportTrailer(firstStep,'fixture-source','failed');
    assert.equal(session.state.sfb7.index,1);
    assert.equal(session.state.sfb7.seekTo,null);
    assert.match(session.state.sfb7.notice,/was skipped/);
    await session.advanceSfb7(firstStep,true,'fixture-source');
    assert.equal(session.state.sfb7.index,1);
    if (timing === 'during') {
      time = session.state.polls[1].endTime * 1000 - 60000;
      await session.tick();
      assert.equal(session.state.sfb7.finished,true);
      assert.match(session.state.sfb7.notice,/leave time to vote/);
    } else {
      while (!session.state.sfb7.finished) await session.advanceSfb7(session.state.sfb7.step);
    }
    assert.equal(session.state.phase,'runoff');
    assert.equal(session.state.polls.length,2);
    assert.equal(session.state.polls[1].ids.length,4);
    assert.equal(session.state.polls[1].demoConfig.duration,timing === 'before' ? 2 : 8);
  }
});
