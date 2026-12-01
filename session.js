import {randomInt, randomUUID} from 'node:crypto';
import {defaults, evaluate, finalists, mediaAllowed, pollDefaults, pollMediaId, sharedPollSettings, summarizeResults, validateMediaMode, validateRules} from './rules.js';
import {demoBank, demoBookingClues, demoDefaults, demoOutcomes, demoResults, lookupDemo, sampleDemoHistory, sampleDemoRating, sampleDemoRelease, starterDemoCount} from './demo.js';
import {createBookings} from './blind-booking.js';
import {blindClueSettings, brandName, conductorsChoice, headToHeadChoices, namedChoice, textChoice, wheelFinalistDefault, wheelWeight} from './public/shared.js';

const pollPhases = ['first','runoff','tiebreak'];
const publishingPhases = ['publishing','publishing-runoff','publishing-tiebreak'];
const active = new Set(['collecting','reviewing','paused','publish-error','wheel',...pollPhases,...publishingPhases]);
const queueRuleKeys = ['mode','genres','excludedGenres','genreMatch','runtime','months','from','to','zone',
  'lowVotes','maxShowings','perPerson','yearFrom','yearTo','mediaMode'];

const wrongMedia = mode => mode === 'tv' ? 'This round accepts TV shows only.' : 'This round accepts movies only.';
const notFound = mode => `${mode === 'tv' ? 'TV show' : mode === 'mixed' ? 'Title' : 'Movie'} not found. Try adding the year or using an IMDb link.`;
const requestMediaError = (item,mode) => item.requestedMedia && mode !== 'mixed' && item.requestedMedia !== mode
  ? `${wrongMedia(mode)} Use ${mode === 'tv' ? '!rqshow' : '!rqmovie'}.` : null;

function limitWheelEntries(entries, limit) {
  if (limit == null || entries.length <= limit) return entries;
  const cutoff = entries[limit - 1].votes;
  if (entries[limit].votes !== cutoff) return entries.slice(0,limit);
  const selected = entries.filter(entry => entry.votes > cutoff);
  const tied = entries.filter(entry => entry.votes === cutoff);
  while (selected.length < limit) selected.push(tied.splice(randomInt(tied.length),1)[0]);
  return selected;
}

export function createSession(api, saved, commit, now = Date.now) {
  let state = saved ?? {phase:'idle', rules:defaults, requests:[], polls:[]};
  let operation = Promise.resolve();

  function update(changes) {
    const next = {...state, ...changes};
    commit(next);
    state = next;
  }
  if (Object.hasOwn(state.rules,'firstPollMax')) {
    const rules = {...state.rules};
    delete rules.firstPollMax;
    update({rules});
  }
  if (state.phase.startsWith('publishing')) {
    if (state.demo) update({phase:'idle', publication:null});
    else update({phase:'publish-error', uncertain:true, error:'The app stopped during publication. Check DinkDonk before continuing.'});
  }
  if (state.requests.some(item => item.status === 'looking')) {
    update({requests:state.requests.map(item => item.status === 'looking'
      ? {...item, status:'rejected', retryable:true, reason:'Lookup interrupted. Retry from the host page.'} : item)});
  }
  if (state.demo) {
    const posters = new Map(demoBank('mixed').map(movie => [movie.id,movie.poster]));
    const requests = state.requests.map(item => {
      const poster = posters.get(item.movie?.id);
      return poster && poster !== item.movie.poster ? {...item,movie:{...item.movie,poster}} : item;
    });
    if (requests.some((item,index) => item !== state.requests[index])) update({requests});
  }

  function serial(fn) {
    const pending = operation.then(fn);
    operation = pending.catch(() => {});
    return pending;
  }
  const approved = () => state.requests.filter(item => item.status === 'approved');
  const peopleOnly = () => state.rules.ballotMode === 'people';
  const firstBallot = () => [
    ...(peopleOnly() ? [] : approved().map(item => item.movie.id)),
    ...(state.choiceIds ?? [])
  ];
  function viewerLimit(user, rules = state.rules, rows = approved()) {
    const accepted = rows.filter(row => !row.hostAdded && !row.hostOverride && row.user.toLowerCase() === user.toLowerCase());
    if (!rules.perPerson || accepted.length < rules.perPerson) return null;
    return `Already ${accepted.length} approved movie${accepted.length === 1 ? '' : 's'} (limit ${rules.perPerson})`;
  }
  function viewerQueueLimit(user, rules = state.rules, rows = state.requests) {
    if (!rules.perPerson) return null;
    const limit = rules.perPerson + 2;
    const queued = rows.filter(row => !row.hostAdded && !row.hostOverride && row.user.toLowerCase() === user.toLowerCase() &&
      ['approved','pending','looking'].includes(row.status)).length;
    return queued >= limit ? `Viewer queue is full (${limit} approved or pending). Try again after a request is declined or removed.` : null;
  }
  function requestLimit(user) {
    return (state.rules.mode === 'auto' ? viewerLimit(user) : null) ?? viewerQueueLimit(user);
  }
  const running = () => active.has(state.phase);
  const reviewing = () => ['collecting','reviewing'].includes(state.phase);

  function ballotMovies(publication) {
    const movies = publication.ids.map(id => textChoice(id) ?? state.requests.find(item => String(item.movie?.id) === String(id))?.movie ?? {id,title:'Movie'});
    if (publication.includeConductorsChoice) movies.push(conductorsChoice);
    return publication.blindOptions ? publication.blindOptions.map(option => movies.find(movie => movie.id === option.id)) : movies;
  }

  function pollRecord(publication, poll) {
    const {ids,title,type,blindOptions,demoWheel,includeConductorsChoice} = publication;
    const demoConfig = state.demo ? {duration:publication.duration,resultState:publication.resultState,broadcast:publication.broadcast,
      randomize:publication.randomize,maxOptions:type === 'multi_choice' ? Math.min(publication.maxOptions,ids.length + Number(!!includeConductorsChoice)) : null,
      maxPoints:publication.maxPoints} : null;
    return {id:poll.id,endTime:poll.endTime,title,ids,type,includeConductorsChoice:!!includeConductorsChoice,
      movies:ballotMovies(publication),...(demoWheel ? {demoWheel:true} : {}),...(blindOptions ? {blindOptions} : {}),
      ...(publication.headToHead ? {headToHead:true} : {}),...(demoConfig ? {demoConfig} : {})};
  }

  function recordPublishedPoll(publication,poll,index) {
    const polls = [...state.polls];
    polls[index] = pollRecord(publication,poll);
    if (publication.headToHead) polls[1] = {...polls[1],results:{...polls[1].results,advanced:publication.ids,advanceLabel:'In the 1v1'}};
    update({phase:pollPhases[index],polls,publication:null,error:null,uncertain:false,
      ...(publication.headToHead ? {winner:null,winners:[],wheel:null} : {})});
  }

  async function sendPoll(publication) {
    const index = publication.index ?? (state.polls.length ? 1 : 0);
    try {
      const duration = state.demoOptions?.timing === 'configured' ? publication.duration * 60 : 12;
      const poll = state.demo ? {id:'demo' + index,endTime:Math.floor(now()/1000)+duration}
        : await api.create(publication);
      if (!/^[a-z0-9]{5}$/i.test(poll.id) || !Number.isFinite(poll.endTime)) {
        throw new Error('DinkDonk returned an incomplete poll receipt.');
      }
      recordPublishedPoll(publication,poll,index);
    } catch (error) {
      const definitive = [400,401,403,422,429].includes(error.status);
      update({phase:'publish-error', error:error.message, uncertain:!definitive});
    }
  }

  async function publish(ids, index, demoWheel = false, headToHead = false) {
    if (index === 0 && !state.demo && !peopleOnly()) {
      for (const item of approved().filter(row => ids.includes(row.movie.id))) {
        if (item.hostOverride) continue;
        const reason = await checkMovie(item.movie,state.rules);
        if (reason || releaseReview(item.movie)) {
          replace({...item,status:reason ? 'rejected' : 'pending',reason:reason ?? releaseReviewReason});
        }
      }
      if (ids.some(id => !namedChoice(id) && !approved().some(item => item.movie.id === id))) {
        throw new Error('The shortlist changed during the final rules check. Review the affected movies before publishing again.');
      }
    }
    const date = new Intl.DateTimeFormat('en-GB', {day:'numeric', month:'short', timeZone:state.rules.zone}).format(now());
    const settings = state.rules.pollSettings?.[index] ?? pollDefaults[index];
    const rankedFinal = index === 1 && state.rules.wheelAfter === 'second';
    const blind = state.rules.blindBooking;
    const suffix = headToHead ? ' Head-to-Head' : rankedFinal ? ' Ranked Vote' : ['',' Runoff',' Tiebreaker'][index];
    const baseTitle = blind ? `${date} · ${brandName} · Blind Booking${suffix}` : settings.title || `${date} · ${brandName}${suffix}`;
    const title = baseTitle.slice(0,150).trimEnd();
    const publication = {...settings, ...sharedPollSettings(state.rules), ids, title, index,
      includeConductorsChoice:index === 0 && !!state.includeConductorsChoice};
    if (demoWheel) publication.demoWheel = true;
    if (rankedFinal) publication.type = 'ranked_choice';
    if (headToHead) Object.assign(publication,{type:'single_choice',maxPoints:null,maxOptions:null,headToHead:true,returnPhase:state.phase});
    if (blind) publication.blindOptions = index === 0
      ? await createBookings(ballotMovies(publication),blindClueSettings(state.rules),state.demo ? demoBookingClues : api.bookingClues)
      : state.polls[0].blindOptions.filter(option => ids.includes(option.id));
    update({phase:publishingPhases[index], publication, error:null});
    await sendPoll(publication);
  }

  async function maybePublish() {
    if (state.phase === 'collecting' && !peopleOnly() && state.rules.autoAt && approved().length >= state.rules.autoAt) {
      await publish(firstBallot(), 0);
    }
  }

  function replace(item) {
    update({requests:state.requests.map(row => row.id === item.id ? item : row)});
  }

  async function checkMovie(movie, rules, demo = state.demo, useSamples = state.demoOptions?.sampleHistory) {
    if (!mediaAllowed(rules.mediaMode,movie)) return wrongMedia(rules.mediaMode);
    const at = now();
    const needsHistory = rules.months || rules.maxShowings != null;
    const history = !needsHistory ? [] : demo ? (useSamples ? sampleDemoHistory(movie,at) : []) : await api.history(movie);
    const reason = await evaluate(movie,rules,history,demo ? id => sampleDemoRating(id,at) : id => api.rating(id),at);
    if (reason || (demo && !useSamples)) {
      if (demo && !useSamples) delete movie.digitalRelease;
      return reason;
    }
    if (movie.mediaType === 'tv') {
      const today = new Intl.DateTimeFormat('en-CA',{timeZone:rules.zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now());
      return movie.firstAirDate && movie.firstAirDate > today ? `First episode airs ${movie.firstAirDate}` : null;
    }
    const year = Number(movie.year);
    const currentYear = Number(new Intl.DateTimeFormat('en', {year:'numeric',timeZone:rules.zone}).format(now()));
    if (!year || year < currentYear - 1) return null;
    let release;
    try {
      release = demo ? sampleDemoRelease(movie,at) : await api.digitalRelease?.(movie);
    } catch {
      release = {status:'unknown'};
    }
    const today = new Intl.DateTimeFormat('en-CA', {timeZone:rules.zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now());
    movie.digitalRelease = release ?? {status:'unknown'};
    if (release?.status === 'dated') {
      if (release.date > today) return `US digital release scheduled for ${release.date}`;
      return null;
    }
    return rules.mode === 'auto' ? 'US digital release could not be verified' : null;
  }

  const releaseReview = movie => movie?.digitalRelease?.status === 'unknown' && !movie.digitalReleaseConfirmed;
  const releaseReviewReason = 'US digital release unverified. Check US availability before approving.';

  async function recheckQueue(rules, useSamples = state.demoOptions?.sampleHistory) {
    const requests = new Map();
    const movies = new Set();
    const accepted = [];
    const queued = [];
    // Give existing approvals priority when applying new limits.
    const approvals = approved();
    const ordered = [...approvals.filter(item => item.hostOverride), ...approvals.filter(item => !item.hostOverride),
      ...state.requests.filter(item => !['approved','rejected'].includes(item.status)),
      ...state.requests.filter(item => item.status === 'rejected')];
    for (let item of ordered) {
      if (item.reason === 'Declined by host') continue;
      if (item.hostOverride && item.status === 'approved' && mediaAllowed(rules.mediaMode,item.movie)) {
        requests.set(item.id,item);
        movies.add(item.movie.id);
        continue;
      }
      const limitReason = item.hostAdded ? null : viewerLimit(item.user,rules,accepted);
      const admissionReason = (rules.mode === 'auto' ? limitReason : null) ??
        (item.status === 'rejected' && !item.hostAdded ? viewerQueueLimit(item.user,rules,queued) : null);
      if (admissionReason) {
        requests.set(item.id,{...item,status:'rejected',reason:admissionReason,retryable:false});
        continue;
      }
      if (!item.movie) {
        const wrongCommand = requestMediaError(item,rules.mediaMode ?? defaults.mediaMode);
        if (wrongCommand) {
          requests.set(item.id,{...item,status:'rejected',reason:wrongCommand,retryable:false});
          continue;
        }
        try {
          const mode = item.requestedMedia ?? rules.mediaMode;
          const movie = state.demo ? lookupDemo(item.query,mode,now()) : await api.lookup(item.query,mode);
          if (!movie) continue;
          item = {...item,movie};
        } catch (error) {
          requests.set(item.id,{...item,status:'rejected',reason:error.message,retryable:!error.input});
          continue;
        }
      }
      item = {...item,movie:{...item.movie}};
      let reason = null;
      if (movies.has(item.movie.id)) reason = 'Already in the queue';
      else reason = await checkMovie(item.movie,rules,state.demo,useSamples);
      const approve = !reason && !releaseReview(item.movie) && !limitReason &&
        (item.status === 'approved' || rules.mode === 'auto');
      const status = reason ? 'rejected' : approve ? 'approved' : 'pending';
      if (!reason) queued.push({...item,status});
      if (!reason) movies.add(item.movie.id);
      if (approve) accepted.push(item);
      requests.set(item.id,{...item,status,reason:reason ?? (releaseReview(item.movie) ? releaseReviewReason : null),retryable:false});
    }
    return state.requests.map(item => requests.get(item.id) ?? item);
  }

  async function resolve(item, sample) {
    const wrongCommand = requestMediaError(item,state.rules.mediaMode ?? defaults.mediaMode);
    if (wrongCommand) {
      replace({...item,status:'rejected',reason:wrongCommand,retryable:false});
      return;
    }
    const mode = item.requestedMedia ?? state.rules.mediaMode;
    let movie;
    try {
      movie = state.demo ? structuredClone(sample ?? lookupDemo(item.query,mode,now())) : await api.lookup(item.query,mode);
    } catch (error) {
      replace({...item, status:'rejected', retryable:!error.input, reason:error.message});
      return;
    }
    let reason;
    try {
      if (!movie) reason = notFound(mode);
      else if (state.requests.some(row => row.id !== item.id && ['pending','approved'].includes(row.status) &&
          row.movie?.id === movie.id)) reason = 'Already in the queue';
      else reason = await checkMovie(movie,state.rules);
    } catch (error) {
      replace({...item, movie, status:'rejected', retryable:true, reason:error.message});
      return;
    }
    const slot = !sample || !state.rules.autoAt || approved().length < state.rules.autoAt;
    const status = reason ? 'rejected' : state.rules.mode === 'auto' && slot && !releaseReview(movie) ? 'approved' : 'pending';
    replace({...item, movie, status, reason:reason ?? (releaseReview(movie) ? releaseReviewReason : null)});
    if (!sample) await maybePublish();
  }

  return {
    get state() { return state; },
    saveSetup: (phase,rules) => serial(() => {
      if (!['idle','complete'].includes(phase) || state.phase !== phase) {
        throw new Error('Return to setup before saving settings for the next round.');
      }
      const clean = validateRules(rules);
      update(phase === 'complete' ? {nextRules:clean} : {rules:clean});
    }),
    start: (rules, demo = false) => serial(async () => {
      if (running()) throw new Error('Finish the current round first.');
      const clean = validateRules(rules);
      if (!demo) await api.check(clean.ballotMode === 'people' ? 'people' : clean.mediaMode);
      const requests = [];
      if (!demo) {
        for (const item of state.requests.filter(row => row.staged && ['approved','pending'].includes(row.status))) {
          const movie = {...item.movie};
          const approve = item.status === 'approved' || clean.mode === 'auto';
          let reason = mediaAllowed(clean.mediaMode,movie) ? null : wrongMedia(clean.mediaMode);
          if (!reason && !item.hostOverride) {
            reason = await checkMovie(movie,clean,false);
            if (!reason && releaseReview(movie)) reason = releaseReviewReason;
          }
          requests.push({...item,movie,staged:false,status:reason ? 'rejected' : approve ? 'approved' : 'pending',reason});
        }
      }
      update({phase:'collecting',demo,demoOptions:demo ? {...demoDefaults} : null,rules:clean,requests,polls:[],publication:null,error:null,
        startedAt:now(),winner:null,winners:[],includeConductorsChoice:false,choiceIds:[],wheel:null,nextRules:null});
      if (requests.length) await maybePublish();
    }),
    configureDemo: options => serial(async () => {
      if (!state.demo || !['collecting','paused',...pollPhases].includes(state.phase)) throw new Error('Start a demo round first.');
      if (!['quick','configured'].includes(options.timing) || !demoOutcomes.includes(options.outcome) || typeof options.sampleHistory !== 'boolean') {
        throw new Error('Choose valid demo settings.');
      }
      const prior = state.demoOptions ?? demoDefaults;
      const canChangeHistory = ['collecting','paused'].includes(state.phase);
      const demoOptions = {timing:options.timing,outcome:options.outcome,sampleHistory:canChangeHistory ? options.sampleHistory : prior.sampleHistory};
      const requests = demoOptions.sampleHistory !== prior.sampleHistory ? await recheckQueue(state.rules,demoOptions.sampleHistory) : state.requests;
      update({demoOptions,requests});
    }),
    closeDemoVote: () => serial(() => {
      if (!state.demo || !pollPhases.includes(state.phase)) throw new Error('No demo vote is open.');
      const polls = [...state.polls];
      polls[polls.length - 1] = {...polls.at(-1),endTime:Math.floor(now()/1000)};
      update({polls});
    }),
    pause: () => serial(() => {
      if (!reviewing()) throw new Error('This round is unavailable for rule editing.');
      update({phase:'paused'});
    }),
    closeSuggestions: () => serial(() => {
      if (state.phase !== 'collecting') throw new Error('Suggestions are already closed.');
      update({phase:'reviewing'});
    }),
    reopenSuggestions: () => serial(async () => {
      if (state.phase !== 'reviewing') throw new Error('Close suggestions before reopening them.');
      update({phase:'collecting',startedAt:now(),error:null});
      await maybePublish();
    }),
    setViewerLimit: perPerson => serial(() => {
      if (!reviewing()) throw new Error('The request queue is locked.');
      const {perPerson:limit} = validateRules({...state.rules,perPerson});
      update({rules:{...state.rules,perPerson:limit}});
    }),
    setConductorsChoice: enabled => serial(() => {
      if (!reviewing()) throw new Error('The ballot is locked.');
      update({includeConductorsChoice:enabled === true});
    }),
    addChoice: (username, fromChat = false, startedAt, demoInput = false) => serial(() => {
      if (!reviewing() || (fromChat && (state.phase !== 'collecting' || !!state.demo !== demoInput || !peopleOnly() || state.startedAt !== startedAt))) return;
      const name = String(username ?? '').trim().replace(/^@/,'');
      if (!/^[a-z0-9_][a-z0-9_-]{0,31}$/i.test(name) || name.toLowerCase() === 'conductors') {
        if (fromChat) return;
        throw new Error('Enter a chat username. Conductors Choice has its own button.');
      }
      const id = 'choice:' + name;
      const ids = state.choiceIds ?? [];
      if (ids.some(entry => entry.toLowerCase() === id.toLowerCase())) return;
      if (ids.length >= 50) {
        if (fromChat) return;
        throw new Error('This ballot already has 50 named choices.');
      }
      update({choiceIds:[...ids,id]});
    }),
    removeChoice: id => serial(() => {
      if (!reviewing()) throw new Error('The ballot is locked.');
      update({choiceIds:(state.choiceIds ?? []).filter(entry => entry !== id)});
    }),
    resume: rules => serial(async () => {
      if (state.phase !== 'paused') throw new Error('Pause suggestions before editing rules.');
      const clean = validateRules(rules);
      if (clean.blindBooking !== !!state.rules.blindBooking) throw new Error('Choose the ballot format before opening suggestions. Prepare a new round to change it.');
      if (!state.demo && clean.ballotMode !== 'people' && clean.mediaMode !== 'movie' &&
          (clean.mediaMode !== (state.rules.mediaMode ?? defaults.mediaMode) || peopleOnly())) {
        await api.check(clean.mediaMode);
      }
      const changed = queueRuleKeys.some(key => JSON.stringify(clean[key]) !== JSON.stringify(state.rules[key] ?? defaults[key]));
      const requests = changed && clean.ballotMode !== 'people' ? await recheckQueue(clean) : state.requests;
      update({phase:'collecting',rules:clean,requests,startedAt:now(),error:null});
      await maybePublish();
    }),
    prepareRound: () => serial(() => {
      if (!['idle','complete','collecting','reviewing','paused'].includes(state.phase)) throw new Error('Finish voting or resolve publication before preparing a new round.');
      update({phase:'idle',demo:false,demoOptions:null,requests:[],polls:[],winner:null,winners:[],publication:null,error:null,uncertain:false,startedAt:null,
        includeConductorsChoice:false,choiceIds:[],wheel:null,rules:state.nextRules ?? state.rules,nextRules:null});
    }),
    restoreDefaults: () => serial(async () => {
      if (!['idle','complete','paused'].includes(state.phase)) throw new Error('Pause suggestions before restoring defaults.');
      const rules = state.phase === 'paused' && state.rules.blindBooking ? {...defaults,blindBooking:true} : defaults;
      const requests = state.phase === 'paused' ? await recheckQueue(rules) : state.requests;
      update(state.phase === 'complete' ? {nextRules:rules} : {rules,requests});
    }),
    stop: () => serial(() => {
      if (!state.demo) throw new Error('Only a demo can be ended with this action.');
      update(state.demo ? {phase:'idle',demo:false,demoOptions:null,requests:[],polls:[],winner:null,winners:[],error:null,choiceIds:[],wheel:null} : {phase:'idle'});
    }),
    addDemo: (extra = false) => serial(async () => {
      if (!state.demo || state.phase !== 'collecting') throw new Error('Start a demo round first.');
      if (peopleOnly()) {
        const sampleIds = ['choice:Demo_Alex','choice:Demo_Sam','choice:Demo_Jo','choice:Demo_Riley','choice:Demo_Max'];
        const ids = state.choiceIds ?? [];
        update({choiceIds:[...new Set([...ids,...sampleIds])].slice(0,50)});
        return;
      }
      let added = 0;
      const samples = demoBank(state.rules.mediaMode);
      const bank = extra ? samples : samples.slice(0,starterDemoCount);
      for (const [index,movie] of bank.entries()) {
        if (state.phase !== 'collecting' || (extra && added === 5)) break;
        const user = `Demo viewer ${index + 1}`;
        if (state.requests.some(item => item.movie?.id === movie.id)) continue;
        const item = {id:randomUUID(),user,query:movie.title,status:'looking',receivedAt:now()};
        update({requests:[...state.requests,item]});
        await resolve(item,movie);
        added++;
      }
      if (!extra) await maybePublish();
    }),
    addHostMovie: (query, enforceRules = true, draftRules, queue = false) => serial(async () => {
      const staged = state.phase === 'idle';
      if ((staged ? draftRules?.ballotMode ?? state.rules.ballotMode : state.rules.ballotMode) === 'people') {
        throw new Error('Use the named choices form for this ballot.');
      }
      if (!staged && !reviewing()) throw new Error('Open suggestions before adding a movie.');
      if (queue) enforceRules = true;
      const rules = !staged || !draftRules ? state.rules : enforceRules ? validateRules(draftRules)
        : {...state.rules,mediaMode:validateMediaMode(draftRules.mediaMode)};
      const title = typeof query === 'string' ? query.trim() : '';
      if (!title || title.length > 240) throw new Error('Enter a title or IMDb link (up to 240 characters).');
      let movie;
      if (state.demo && !staged) {
        movie = structuredClone(lookupDemo(title,rules.mediaMode,now()));
        if (!movie) throw new Error('In demo mode, enter a title from the sample bank.');
      } else {
        movie = await api.lookup(title,rules.mediaMode);
        if (!movie?.id) throw new Error(notFound(rules.mediaMode));
      }
      if (!mediaAllowed(rules.mediaMode,movie)) throw new Error(wrongMedia(rules.mediaMode));
      const matches = state.requests.filter(row => (!staged || row.staged) && String(row.movie?.id) === String(movie.id));
      const existing = matches.find(row => ['approved','pending'].includes(row.status)) ?? matches[0];
      if (queue && ['approved','pending'].includes(existing?.status)) throw new Error(`${movie.title} is already in the queue.`);
      const approve = !queue || (!staged && rules.mode === 'auto');
      if (enforceRules) {
        movie = {...movie};
        const reason = await checkMovie(movie,rules,staged ? false : state.demo);
        if (reason || releaseReview(movie)) throw new Error(`${movie.title}: ${reason ?? releaseReviewReason}`);
      }
      const item = {id:existing?.id ?? randomUUID(), user:'Bot', query:title, movie,
        receivedAt:existing?.receivedAt ?? now(), status:approve ? 'approved' : 'pending', reason:null, staged,hostAdded:true,hostOverride:!enforceRules};
      if (existing) replace(item);
      else update({requests:[...state.requests,item]});
      if (approve && !staged) await maybePublish();
    }),
    suggest: ({user, query, timestamp, requestedMedia}, demoInput = false) => {
      if (state.phase !== 'collecting' || !!state.demo !== demoInput || peopleOnly()) return;
      const startedAt = state.startedAt;
      return serial(async () => {
        const receivedAt = Number(timestamp);
        const messageTime = receivedAt < 1e12 ? receivedAt * 1000 : receivedAt;
        if (state.phase !== 'collecting' || !!state.demo !== demoInput || peopleOnly() || state.startedAt !== startedAt || (messageTime && messageTime < startedAt)) return;
        const item = {id:randomUUID(),user,query,...(requestedMedia ? {requestedMedia} : {}),status:'looking',receivedAt:now()};
        const limitReason = requestLimit(user);
        if (limitReason) {
          item.status = 'rejected';
          item.reason = limitReason;
        }
        update({requests:[...state.requests, item]});
        if (item.status === 'looking') await resolve(item);
      });
    },
    decide: (id, decision) => serial(async () => {
      if (state.phase === 'idle' && decision === 'reject' && state.requests.some(row => row.id === id && row.staged)) {
        update({requests:state.requests.filter(row => row.id !== id)});
        return;
      }
      if (!reviewing()) throw new Error('The request queue is locked.');
      const item = state.requests.find(row => row.id === id);
      if (!item) throw new Error('Request not found.');
      if (decision === 'retry' && item.retryable && item.status === 'rejected') {
        const limitReason = item.hostAdded ? null : requestLimit(item.user);
        if (limitReason) throw new Error(limitReason);
        await resolve({...item, retryable:false});
      } else if (decision === 'approve' && item.status === 'pending') {
        const limitReason = item.hostAdded ? null : viewerLimit(item.user);
        if (limitReason) throw new Error(limitReason);
        replace({...item, movie:{...item.movie,digitalReleaseConfirmed:releaseReview(item.movie) || item.movie.digitalReleaseConfirmed},status:'approved',reason:null});
        await maybePublish();
      } else if (decision === 'review' && item.status === 'approved') {
        if (item.hostOverride) {
          const reason = await checkMovie(item.movie,state.rules);
          replace({...item, hostOverride:false, status:reason ? 'rejected' : 'pending',
            reason:reason ?? (releaseReview(item.movie) ? releaseReviewReason : null)});
        } else replace({...item, status:'pending'});
      } else if (decision === 'restore' && item.status === 'rejected' && item.reason === 'Declined by host') {
        if (!item.movie) throw new Error('Retry movie lookup before restoring this request.');
        const queued = state.requests.filter(row => ['pending','approved'].includes(row.status));
        if (queued.some(row => row.movie?.id === item.movie.id)) throw new Error('That movie is already in the queue.');
        const limitReason = item.hostAdded ? null : requestLimit(item.user);
        if (limitReason) throw new Error(limitReason);
        const reason = await checkMovie(item.movie,state.rules);
        if (reason) throw new Error(`This request still fails the rules: ${reason}.`);
        replace({...item,status:state.rules.mode === 'auto' && !releaseReview(item.movie) ? 'approved' : 'pending',reason:releaseReview(item.movie) ? releaseReviewReason : null});
        await maybePublish();
      } else if (decision === 'reject' && ['pending','approved'].includes(item.status)) {
        replace({...item, hostOverride:false, status:'rejected', reason:'Declined by host'});
        const next = state.requests.find(row => row.status === 'pending' && !releaseReview(row.movie) && (row.hostAdded || !viewerLimit(row.user)));
        if (next && state.rules.mode === 'auto') {
          replace({...next, status:'approved'});
          await maybePublish();
        }
      } else {
        throw new Error('That action is unavailable.');
      }
    }),
    publish: (demoWheel = false) => serial(async () => {
      if (demoWheel && !state.demo) throw new Error('The wheel demo requires a local demo round.');
      const ids = firstBallot();
      const minimum = ids.some(namedChoice) && state.includeConductorsChoice ? 1 : 2;
      if (!reviewing() || ids.length < minimum) throw new Error('Add at least two eligible ballot choices first.');
      await publish(ids, 0, demoWheel);
    }),
    publishHeadToHead: () => serial(async () => {
      const choices = headToHeadChoices(state);
      if (choices.length !== 2) throw new Error('A head-to-head vote needs two choices from a finished second poll.');
      await publish(choices.map(choice => choice.id),2,false,true);
    }),
    spinWheel: () => serial(() => {
      if (state.phase !== 'wheel' || state.wheel.startedAt != null) throw new Error('There is no wheel ready to spin.');
      const {entries,mode} = state.wheel;
      const weights = entries.map(entry => wheelWeight(entry,mode));
      const total = weights.reduce((sum,weight) => sum + weight,0);
      let ticket = randomInt(2 ** 48 - 1) / (2 ** 48 - 1) * total;
      const target = entries.find((entry,index) => (ticket -= weights[index]) < 0) ?? entries.at(-1);
      const startedAt = now() + 1200;
      const eliminating = mode === 'elimination';
      const endAt = startedAt + (eliminating ? 4700 : 6500);
      update({wheel:{...state.wheel,startedAt,endAt,advanceAt:endAt + 1800,
        ...(eliminating ? {targetId:target.id} : {winnerId:target.id})}});
    }),
    recover: id => serial(async () => {
      if (state.phase !== 'publish-error') throw new Error('There is no failed publication to recover.');
      const publication = state.publication;
      if (!id && !state.uncertain) {
        update({phase:publishingPhases[publication.index ?? state.polls.length],error:null});
        await sendPoll(publication);
        return;
      }
      if (!/^[a-z0-9]{5}$/i.test(id)) throw new Error('Enter the poll ID from DinkDonk.');
      const {poll} = await api.poll(id);
      const ids = poll.options.map(pollMediaId).filter(id => id != null).map(String).sort();
      const textOptions = poll.options.filter(item => pollMediaId(item) == null);
      const expectedText = publication.blindOptions?.map(option => option.title) ?? publication.ids.map(textChoice).filter(Boolean).map(choice => choice.title);
      const expectedIds = publication.blindOptions ? [] : publication.ids.filter(id => !textChoice(id)).map(String).sort();
      if (!publication.blindOptions && publication.includeConductorsChoice) expectedText.push(conductorsChoice.title);
      if (poll.type !== publication.type || poll.title !== publication.title ||
          JSON.stringify(ids) !== JSON.stringify(expectedIds) ||
          JSON.stringify(textOptions.map(item => item.type === 'basic' ? item.option?.title : null).sort()) !== JSON.stringify(expectedText.sort())) {
        throw new Error('That poll does not match the attempted publication.');
      }
      const index = publication.index ?? (state.polls.length ? 1 : 0);
      recordPublishedPoll(publication,{...poll,id},index);
    }),
    abortPublication: () => serial(() => {
      if (state.phase !== 'publish-error') throw new Error('There is no failed publication.');
      update({phase:state.publication?.returnPhase ?? 'idle',publication:null,error:null,uncertain:false});
    }),
    tick: () => {
      if (state.phase === 'wheel' && (state.wheel.advanceAt ?? state.wheel.endAt ?? Infinity) <= now()) {
        return serial(() => {
          if (state.phase !== 'wheel' || (state.wheel.advanceAt ?? state.wheel.endAt ?? Infinity) > now()) return;
          const wheel = state.wheel;
          const eliminated = wheel.entries.find(entry => entry.id === wheel.targetId);
          if (wheel.mode === 'elimination' && eliminated) {
            const entries = wheel.entries.filter(entry => entry.id !== eliminated.id);
            const next = {entries,mode:wheel.mode,unit:wheel.unit,lastEliminated:eliminated.title,lastEliminatedId:eliminated.id};
            if (entries.length > 1) update({wheel:next});
            else update({phase:'complete',winner:entries[0].title,winners:entries,wheel:{...next,winnerId:entries[0].id}});
            return;
          }
          const winner = wheel.entries.find(entry => entry.id === wheel.winnerId);
          update({phase:'complete',winner:winner.title,winners:[winner]});
        });
      }
      if (!pollPhases.includes(state.phase) || state.polls.at(-1).endTime * 1000 > now()) return;
      return serial(async () => {
        const {phase} = state;
        if (!pollPhases.includes(phase)) return;
        const current = state.polls.at(-1);
        if (current.endTime * 1000 > now()) return;
        try {
          const data = state.demo ? demoResults(current,phase,state.demoOptions?.outcome) : await api.poll(current.id);
          if (!Array.isArray(data.results) || (!data.results.length && data.poll?.users !== 0)) {
            throw new Error('Waiting for poll results. Check DinkDonk result visibility if this persists.');
          }
          const index = state.polls.length - 1;
          const summary = summarizeResults(data,current.movies ?? state.requests.map(item => item.movie).filter(Boolean),
            current.type ?? state.rules.pollSettings[index]?.type,current.blindOptions);
          if (current.blindOptions && new Set(summary.options.map(option => option.id)).size !== current.blindOptions.length) {
            throw new Error('The returned ballot does not match the saved Blind Booking choices.');
          }
          function saveResults() {
            const polls = [...state.polls];
            polls[index] = {...current,results:summary,closedAt:now()};
            update({polls,error:null});
          }
          const configuredWheel = state.rules.wheelAfter ?? defaults.wheelAfter;
          const wheelAfter = current.demoWheel && state.demo && configuredWheel === 'off' ? 'first' : configuredWheel;
          if (wheelAfter === (phase === 'first' ? 'first' : phase === 'runoff' ? 'second' : null)) {
            // Opening IRV counts give every choice its actual initial vote weight.
            const weights = summary.tallies[0] && new Map(summary.tallies[0].options.map(option => [option.id,option.votes]));
            const scored = summary.options.map(option => ({...option,votes:weights ? weights.get(option.id) ?? 0 : option.votes}))
              .filter(option => Number.isFinite(option.votes) && option.votes > 0);
            const entries = phase === 'runoff' ? limitWheelEntries(scored,state.rules.wheelSize) : scored;
            summary.advanced = entries.map(entry => entry.id);
            summary.advanceLabel = 'On the wheel';
            const polls = [...state.polls];
            polls[index] = {...current,results:summary,closedAt:now()};
            const mode = state.rules.wheelMode ?? defaults.wheelMode;
            const wheel = {entries:entries.map((entry,index) => ({...entry,colorIndex:index})),unit:summary.unit,mode};
            const winner = mode === 'elimination' && entries.length === 1 ? entries[0] : null;
            update({polls,error:null,...(entries.length && !winner ? {phase:'wheel',wheel} :
              {phase:'complete',winner:winner?.title ?? null,winners:winner ? [winner] : [],
                ...(winner ? {wheel:{...wheel,winnerId:winner.id}} : {})})});
            return;
          }
          if (phase === 'first') {
            const choice = summary.options.find(option => option.id === conductorsChoice.id);
            const secondVoteWheel = state.rules.wheelAfter === 'second';
            if (!secondVoteWheel && current.includeConductorsChoice && choice?.rankScore > 0 &&
                summary.options.every(option => option === choice || option.rankScore < choice.rankScore)) {
              summary.leaders = [choice.id];
              saveResults();
              update({phase:'complete',winner:choice.title,winners:[choice]});
              return;
            }
            const textChoices = current.movies?.filter(movie => secondVoteWheel ? textChoice(movie.id) : namedChoice(movie.id));
            const spots = state.rules.runoffSize ?? (secondVoteWheel ? wheelFinalistDefault : null);
            const options = current.blindOptions && !secondVoteWheel ? current.blindOptions.filter(option => option.id !== conductorsChoice.id) : current.blindOptions;
            const ids = finalists(data,spots,options ?? textChoices);
            summary.advanced = ids;
            saveResults();
            if (ids.length >= 2) {
              await publish(ids, 1);
            } else {
              const winners = ids.length === 1 ? summary.options.filter(option => String(option.id) === String(ids[0])) : [];
              update({phase:'complete', error:null, winner:winners.map(movie => movie.title).join(' / ') || null,winners});
            }
          } else {
            const lastTally = summary.tallies.at(-1);
            const contenders = lastTally
              ? summary.options.filter(option => lastTally.options.some(row => row.id === option.id) && !option.eliminatedRound)
              : summary.options;
            const best = Math.max(0,...contenders.map(option => option.votes));
            const leaders = contenders.filter(option => best > 0 && option.votes === best);
            summary.leaders = leaders.map(option => option.id);
            const margin = state.rules.tiebreakMargin ?? defaults.tiebreakMargin;
            const automatic = state.rules.autoTiebreak ?? defaults.autoTiebreak;
            if (phase === 'runoff' && automatic && margin > 0 && best > 0) {
              const total = (lastTally?.options ?? summary.options).reduce((sum,option) => sum + option.votes,0);
              const qualifiers = contenders.filter(option => option.votes > 0 &&
                (best - option.votes) * 100 / total <= margin);
              if (qualifiers.length > leaders.length) summary.advanced = qualifiers.map(option => option.id);
            }
            saveResults();
            const tiebreakIds = summary.advanced.length ? summary.advanced : summary.leaders;
            if (phase === 'runoff' && automatic && tiebreakIds.length >= 2) {
              await publish(tiebreakIds, 2);
              return;
            }
            update({phase:'complete', error:null, winner:leaders.map(option => option.title).join(' / ') || null,winners:leaders});
          }
        } catch (error) {
          update({error:error.message});
        }
      });
    }
  };
}
