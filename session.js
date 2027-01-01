import {randomInt, randomUUID} from 'node:crypto';
import {defaults, evaluate, finalists, mediaAllowed, pollDefaults, pollMediaId, sharedPollSettings, summarizeResults, validateMediaMode, validateRules} from './rules.js';
import {availableDemoEntries, demoBank, demoBookingClues, demoDefaults, demoOutcomes, demoResults, lookupDemo, sampleDemoHistory, sampleDemoRating, sampleDemoRelease} from './demo.js';
import {createBookings} from './blind-booking.js';
import {activeTrailerRound, allowsRunoffTrailers, blindClueSettings, brandName, conductorsChoice, headToHeadChoices, isMarbles, isSfb7, marblesConfirmationMs, namedChoice, peopleChoiceDefaults, peopleChoiceLimit, usesNames, textChoice, sfb7ExactTiebreak, sfb7FirstVoteType, sfb7TrailerId, runoffTrailerMinutes, wheelFinalistDefault, wheelLandingTurn, wheelSpinRange, wheelWeight} from './public/shared.js';

const pollPhases = ['first','runoff','tiebreak'];
const publishingPhases = ['publishing','publishing-runoff','publishing-tiebreak'];
const active = new Set(['collecting','reviewing','paused','publish-error','wheel','marbles','trailers',...pollPhases,...publishingPhases]);
const queueRuleKeys = ['mode','genres','excludedGenres','genreMatch','runtime','months','from','to','zone',
  'lowVotes','maxShowings','perPerson','yearFrom','yearTo','mediaMode'];

const wrongMedia = mode => mode === 'tv' ? 'This round accepts TV shows only.' : 'This round accepts movies only.';
const notFound = mode => `${mode === 'tv' ? 'TV show' : mode === 'mixed' ? 'Title' : 'Movie'} not found. Try adding the year or using an IMDb link.`;
const requestMediaError = (item,mode) => item.requestedMedia && mode !== 'mixed' && item.requestedMedia !== mode
  ? `${wrongMedia(mode)} Use ${mode === 'tv' ? '!rqshow' : '!rqmovie'}.` : null;
const rejectedForViewerLimit = item => item.status === 'rejected' && /^Already \d+ approved movies? \(limit \d+\)$/.test(item.reason);

function limitWheelEntries(entries, limit) {
  if (limit == null || entries.length <= limit) return entries;
  const sorted = [...entries].sort((a,b) => b.votes - a.votes);
  const cutoff = sorted[limit - 1].votes;
  if (sorted[limit].votes !== cutoff) return sorted.slice(0,limit);
  const selected = sorted.filter(entry => entry.votes > cutoff);
  const tied = sorted.filter(entry => entry.votes === cutoff);
  while (selected.length < limit) selected.push(tied.splice(randomInt(tied.length),1)[0]);
  return selected;
}

export function createSession(api, saved, commit, now = Date.now, {backgroundPublication = false} = {}) {
  let state = saved ?? {phase:'idle', rules:defaults, requests:[], polls:[]};
  let operation = Promise.resolve();
  const lookupQueue = [];
  const lookupTails = new Map();
  let activeLookups = 0;
  let firstPublication;
  let publicationToken;
  let resultsFailures = 0;
  let reviewUndo;

  function update(changes) {
    const next = {...state, ...changes};
    if (next.phase !== 'collecting' && state.phase === 'collecting') {
      if (next.lastCallAt != null) next.lastCallAt = null;
      if (next.marblesConfirmations?.length) next.marblesConfirmations = [];
      if (next.marblesAlreadyIn) next.marblesAlreadyIn = null;
    }
    if (publicationToken && !publishingPhases.includes(next.phase) &&
        (next.phase !== state.phase || next.rules !== state.rules || next.startedAt !== state.startedAt)) {
      publicationToken = null;
      firstPublication = null;
      next.checkingBallot = false;
    }
    commit(next);
    state = next;
  }
  if (state.rules.marblesMode === 'choices' || state.nextRules?.marblesMode === 'choices') {
    update({
      rules:state.rules.marblesMode === 'choices' ? {...state.rules,marblesMode:'play'} : state.rules,
      nextRules:state.nextRules?.marblesMode === 'choices' ? {...state.nextRules,marblesMode:'play'} : state.nextRules
    });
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
  if (state.sfb7?.loading || state.sfb7?.player) update({sfb7:{...state.sfb7,loading:false,player:null}});
  if (state.checkingBallot) update({checkingBallot:false});
  if (state.requests.some(item => item.status === 'looking')) {
    update({requests:state.requests.map(item => item.status === 'looking'
      ? {...item, status:'rejected', retryable:true, reason:'Lookup interrupted. Retry from the host page.'} : item)});
  }
  if (state.demo) {
    const posters = new Map([...demoBank('movie'),...demoBank('tv')].map(movie => [movie.id,movie.poster]));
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
  function serialWithPublication(fn) {
    return serial(async () => {
      const prior = firstPublication;
      const value = await fn();
      return {value,publication:firstPublication !== prior ? firstPublication : null};
    }).then(async ({value,publication}) => {
      if (!backgroundPublication) await publication?.catch(() => {});
      return value;
    });
  }
  function drainLookups() {
    while (activeLookups < 4 && lookupQueue.length) {
      const run = lookupQueue.shift();
      activeLookups++;
      run().finally(() => {
        activeLookups--;
        drainLookups();
      });
    }
  }

  function queueLookup(task) {
    return new Promise((done,fail) => {
      lookupQueue.push(() => task().then(done,fail));
      drainLookups();
    });
  }
  const approved = () => state.requests.filter(item => item.status === 'approved');
  const peopleOnly = () => usesNames(state.rules);
  const firstBallot = () => [
    ...(peopleOnly() ? [] : approved().map(item => item.movie.id)),
    ...(isSfb7(state.rules) ? [] : state.choiceIds ?? [])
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
  const marblesSignup = () => state.phase === 'collecting' && state.rules.marblesMode === 'play';
  const lastCallExpired = () => marblesSignup() && state.lastCallAt != null && state.lastCallAt <= now();
  function expireLastCall() {
    if (!lastCallExpired()) return false;
    update({phase:'reviewing'});
    return true;
  }

  function recordMarblesConfirmation(id) {
    const at = now();
    const recent = state.marblesConfirmations ?? (state.marblesAlreadyIn ? [state.marblesAlreadyIn] : []);
    if (recent.some(entry => entry.id === id && at - entry.at < 5_000)) return;
    const confirmation = {id,at};
    const confirmations = recent.filter(entry => entry.id !== id && at - entry.at < marblesConfirmationMs);
    update({marblesConfirmations:[...confirmations.slice(-19),confirmation],marblesAlreadyIn:confirmation});
  }

  function rememberReview(item, before) {
    const after = new Map(state.requests.map(row => [row.id,row]));
    reviewUndo = {
      id:item.id,title:item.movie?.title ?? item.query,rules:state.rules,startedAt:state.startedAt,
      changes:before.filter(row => after.get(row.id) !== row).map(row => [row,after.get(row.id)])
    };
  }

  function availableReviewUndo() {
    if (!reviewing() || !reviewUndo || reviewUndo.rules !== state.rules ||
        reviewUndo.startedAt !== state.startedAt ||
        !reviewUndo.changes.every(([,after]) => state.requests.includes(after))) return null;
    return reviewUndo;
  }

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
    resultsFailures = 0;
    update({phase:pollPhases[index],polls,publication:null,error:null,uncertain:false,resultsError:false,
      ...(publication.trailerQueue ? {sfb7:openTrailerQueue(state.sfb7,publication.trailerQueue)} : {}),
      ...(publication.headToHead ? {winner:null,winners:[],wheel:null} : {})});
  }

  async function sendPoll(publication) {
    const index = publication.index ?? (state.polls.length ? 1 : 0);
    try {
      const duration = state.demoOptions?.timing === 'configured' || publication.trailerQueue ? publication.duration * 60 : 12;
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

  async function publish(ids, index, demoWheel = false, headToHead = false, preparedBookings, trailerQueue) {
    const date = new Intl.DateTimeFormat('en-GB', {day:'numeric', month:'short', timeZone:state.rules.zone}).format(now());
    const settings = state.rules.pollSettings?.[index] ?? pollDefaults[index];
    const rankedFinal = index === 1 && state.rules.wheelAfter === 'second';
    const blind = state.rules.blindBooking;
    const sfb7 = isSfb7(state.rules);
    const suffix = sfb7 && index === 1 ? ' Final Vote' : headToHead ? ' Head-to-Head' : rankedFinal ? ' Ranked Vote' : ['',' Runoff',' Tiebreaker'][index];
    const baseTitle = blind ? `${date} · ${brandName} · Blind Booking${suffix}` : settings.title || `${date} · ${brandName}${suffix}`;
    const title = baseTitle.slice(0,150).trimEnd();
    const publication = {...settings, ...sharedPollSettings(state.rules), ids, title, index,
      includeConductorsChoice:!sfb7 && index === 0 && !!state.includeConductorsChoice};
    if (sfb7 && index === 0) {
      const type = sfb7FirstVoteType(state.rules);
      const maxOptions = type === 'multi_choice' ? state.rules.sfb7MaxOptions ?? settings.maxOptions ?? pollDefaults[0].maxOptions : null;
      Object.assign(publication,{type,maxOptions,maxPoints:null});
    }
    if (sfb7 && index === 1) Object.assign(publication,{type:'single_choice',duration:2,maxOptions:null,maxPoints:null});
    if (demoWheel && !sfb7) publication.demoWheel = true;
    if (rankedFinal) publication.type = 'ranked_choice';
    if (headToHead) Object.assign(publication,{type:'single_choice',maxPoints:null,maxOptions:null,headToHead:true,returnPhase:state.phase});
    if ((sfb7 || state.phase === 'trailers') && index === 1) publication.returnPhase = 'trailers';
    if (trailerQueue) {
      publication.trailerQueue = trailerQueue;
      publication.duration = runoffTrailerMinutes(trailerQueue,settings.duration);
    }
    if (blind) publication.blindOptions = preparedBookings ?? (index === 0
      ? await createBookings(ballotMovies(publication),blindClueSettings(state.rules),state.demo ? demoBookingClues : api.bookingClues)
      : state.polls[0].blindOptions.filter(option => ids.includes(option.id)));
    update({phase:publishingPhases[index], publication, error:null,checkingBallot:false});
    await sendPoll(publication);
  }

  function beginFirstPublication(ids, automatic = false) {
    if (firstPublication) return firstPublication;
    const {phase,rules,startedAt,includeConductorsChoice} = state;
    const rows = approved();
    const movies = ballotMovies({ids,includeConductorsChoice});
    const token = Symbol('first poll preflight');
    publicationToken = token;
    const current = () => publicationToken === token && state.phase === phase && state.rules === rules && state.startedAt === startedAt &&
      state.includeConductorsChoice === includeConductorsChoice &&
      approved().length === rows.length && rows.every(row => state.requests.includes(row)) &&
      JSON.stringify(firstBallot()) === JSON.stringify(ids);
    update({checkingBallot:true,error:null});
    firstPublication = (async () => {
      let stale = false;
      try {
        const affected = new Map();
        for (const item of rows) {
          if (!current()) { stale = true; return; }
          if (item.hostOverride) continue;
          const movie = {...item.movie};
          const reason = await checkMovie(movie,rules,false);
          if (reason || releaseReview(movie)) affected.set(item.id,{...item,movie,
            status:reason ? 'rejected' : 'pending',reason:reason ?? releaseReviewReason});
        }
        const bookings = current() && !affected.size && rules.blindBooking
          ? await createBookings(movies,blindClueSettings(rules),api.bookingClues) : undefined;
        await serial(async () => {
          if (!current()) { stale = true; return; }
          if (affected.size) {
            update({requests:state.requests.map(row => affected.get(row.id) ?? row)});
            throw new Error('The shortlist changed during the final rules check. Review the affected movies before publishing again.');
          }
          await publish(ids,0,false,false,bookings);
        });
      } finally {
        await serial(() => {
          if (publicationToken !== token) return;
          publicationToken = null;
          firstPublication = null;
          if (state.checkingBallot) update({checkingBallot:false,
            ...(stale && !automatic ? {error:'The shortlist changed while it was being checked. Review it and publish again.'} : {})});
          if (stale && automatic && state.startedAt === startedAt && state.rules === rules && state.phase === 'collecting') {
            return maybePublish();
          }
        });
      }
    })();
    return firstPublication;
  }

  async function maybePublish() {
    if (state.phase === 'collecting' && !isMarbles(state.rules) && !peopleOnly() && state.rules.autoAt && approved().length >= Math.max(state.rules.autoAt, isSfb7(state.rules) ? 3 + state.rules.sfb7Wildcards : 2)) {
      if (state.demo) await publish(firstBallot(),0);
      else if (!firstPublication) {
        beginFirstPublication(firstBallot(),true).catch(error => serial(() => {
          if (reviewing()) update({error:error.message});
        }));
      }
    }
  }

  function replace(item) {
    const requests = state.requests.map(row => row.id === item.id ? item : row);
    const reason = item.status === 'approved' && !item.hostAdded && !item.hostOverride &&
      viewerLimit(item.user,state.rules,requests.filter(row => row.status === 'approved'));
    update({requests:reason ? requests.map(row => row.user.toLowerCase() === item.user.toLowerCase() &&
      !row.hostAdded && !row.hostOverride && ['pending','looking'].includes(row.status)
      ? {...row,status:'rejected',retryable:false,reason} : row) : requests});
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
      if (item.status === 'looking') continue;
      if (item.reason === 'Declined by host') continue;
      if (item.hostOverride && item.status === 'approved' && mediaAllowed(rules.mediaMode,item.movie)) {
        requests.set(item.id,item);
        movies.add(item.movie.id);
        continue;
      }
      const limitReason = item.hostAdded ? null : viewerLimit(item.user,rules,accepted);
      const admissionReason = (rules.mode === 'auto' || rejectedForViewerLimit(item) ? limitReason : null) ??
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

  async function inspectRequest(item, rules, demo, useSamples, sample) {
    const wrongCommand = requestMediaError(item,rules.mediaMode ?? defaults.mediaMode);
    if (wrongCommand) return {reason:wrongCommand,retryable:false};
    const mode = item.requestedMedia ?? rules.mediaMode;
    let movie;
    try {
      movie = demo ? structuredClone(sample ?? lookupDemo(item.query,mode,now())) : await api.lookup(item.query,mode);
    } catch (error) {
      return {reason:error.message,retryable:!error.input};
    }
    if (!movie) return {reason:notFound(mode)};
    movie = {...movie};
    try {
      return {movie,reason:await checkMovie(movie,rules,demo,useSamples)};
    } catch (error) {
      return {movie,reason:error.message,retryable:true};
    }
  }

  async function finishRequest(item, {movie,reason,retryable = false}) {
    if (movie && state.requests.some(row => row.id !== item.id && ['pending','approved'].includes(row.status) &&
        row.movie?.id === movie.id)) {
      reason = 'Already in the queue';
      retryable = false;
    }
    if (!reason && !item.hostAdded && state.rules.mode === 'auto') reason = viewerLimit(item.user);
    const status = reason ? 'rejected' : state.rules.mode === 'auto' && !releaseReview(movie) ? 'approved' : 'pending';
    replace({...item,movie,status,retryable,reason:reason ?? (releaseReview(movie) ? releaseReviewReason : null)});
    await maybePublish();
  }

  async function resolve(item, sample) {
    await finishRequest(item,await inspectRequest(item,state.rules,state.demo,state.demoOptions?.sampleHistory,sample));
  }

  const currentRequest = item => state.requests.includes(item);
  const canFinishRequest = () => reviewing() || state.phase === 'paused';

  function resolveOutsideQueue(item) {
    if (!item) return;
    const user = item.user.toLowerCase();
    const previous = lookupTails.get(user) ?? Promise.resolve();
    const lookup = (async () => {
      while (currentRequest(item)) {
        const {rules,demo,demoOptions} = state;
        const useSamples = !!demoOptions?.sampleHistory;
        const result = await queueLookup(() => currentRequest(item) && canFinishRequest() && !usesNames(rules)
          ? inspectRequest(item,rules,demo,useSamples) : Promise.resolve(null));
        await previous.catch(() => {});
        const retry = await serial(async () => {
          if (!currentRequest(item)) return false;
          if (!canFinishRequest() || peopleOnly()) {
            replace({...item,status:'rejected',retryable:true,reason:'Suggestions closed before the lookup finished.'});
          } else if (!result || rules !== state.rules || useSamples !== !!state.demoOptions?.sampleHistory) {
            return true;
          } else {
            await finishRequest(item,result);
          }
          return false;
        });
        if (!retry) return;
      }
    })();
    lookupTails.set(user,lookup);
    return lookup.finally(() => {
      if (lookupTails.get(user) === lookup) lookupTails.delete(user);
    });
  }

  function trailerBallotIds(round) {
    return round.kind === 'runoff' ? round.ballotIds : [...round.chat,round.conductor,...round.wildcards];
  }

  function openTrailerQueue(round,queue) {
    return {...round,queue,trailerReview:null,index:0,step:randomUUID(),seekSeconds:0,seekTo:null,stepStartedAt:now(),
      player:null,finished:!queue.length};
  }

  async function advanceTrailer(round,reason) {
    const current = round.queue[round.index];
    const next = round.index + 1;
    const notice = reason ? `${current.title} was skipped. ${reason}` : round.notice;
    if (next < round.queue.length) {
      update({sfb7:{...round,index:next,step:randomUUID(),seekSeconds:0,seekTo:null,stepStartedAt:now(),player:null,notice}});
    } else {
      update({sfb7:{...round,finished:true,notice}});
      if (round.timing !== 'during') await publish(trailerBallotIds(round),1);
    }
  }

  function startWildcardSpin(round,previousWheel) {
    const used = new Set([...round.chat,round.conductor,...round.wildcards]);
    const entries = previousWheel ? previousWheel.entries.filter(entry => !used.has(entry.id)) :
      state.polls[0].movies.filter(movie => !used.has(movie.id))
      .map(({id,title},colorIndex) => ({id,title,votes:1,colorIndex}));
    const winnerId = entries[randomInt(entries.length)].id;
    const pickedAt = round.conductorPickedAt ?? now();
    const startedAt = round.wildcards.length ? now() + 500 : Math.max(now() + 500,pickedAt + 3500);
    const [minimum,maximum] = wheelSpinRange('winner',entries.length);
    const endAt = startedAt + randomInt(minimum,maximum + 1);
    return {...round,wheel:{entries,mode:'winner',winnerId,startedAt,endAt,advanceAt:endAt + 1500,
      startTurn:previousWheel ? wheelLandingTurn(previousWheel) : 0}};
  }

  return {
    get state() { return state; },
    get reviewUndo() {
      const undo = availableReviewUndo();
      return undo ? {id:undo.id,title:undo.title} : null;
    },
    saveSetup: (phase,rules,baseline) => serial(() => {
      if (!['idle','complete'].includes(phase) || state.phase !== phase) {
        throw new Error('Return to setup before saving settings for the next round.');
      }
      let clean = validateRules(rules);
      if (baseline) {
        const previous = validateRules(baseline);
        const current = validateRules(state.nextRules ?? state.rules);
        const merge = (before, draft, saved) => {
          if (JSON.stringify(before) === JSON.stringify(draft)) return saved;
          if (Array.isArray(draft) && draft.length && typeof draft[0] === 'object') {
            return draft.map((item,index) => merge(before[index],item,saved[index]));
          }
          if (draft && typeof draft === 'object' && !Array.isArray(draft)) {
            return Object.fromEntries(Object.keys(draft).map(key => [key,merge(before?.[key],draft[key],saved?.[key])]));
          }
          return draft;
        };
        clean = validateRules(merge(previous,clean,current));
      }
      update(phase === 'complete' ? {nextRules:clean} : {rules:clean});
    }),
    start: (rules, demo = false) => serialWithPublication(async () => {
      if (running()) throw new Error('Finish the current round first.');
      const clean = validateRules(rules);
      if (!demo) {
        if (!isMarbles(clean)) await api.check(clean.ballotMode === 'people' ? 'people' : clean.mediaMode);
        else if (!usesNames(clean)) await api.checkRaceTitles(clean.mediaMode, !!clean.months || clean.maxShowings != null);
      }
      const requests = [];
      if (!demo && !usesNames(clean)) {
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
        startedAt:now(),winner:null,winners:[],includeConductorsChoice:false,choiceIds:[],wheel:null,sfb7:null,race:null,marblesRepeat:false,marblesAlreadyIn:null,marblesConfirmations:[],lastCallAt:null,nextRules:null});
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
    startLastCall: seconds => serial(() => {
      expireLastCall();
      if (!marblesSignup()) throw new Error('Open Marbles !play signups before starting last call.');
      if (state.lastCallAt != null) throw new Error('Marbles last call is already running.');
      if (![15,30].includes(seconds)) throw new Error('Choose a 15 or 30 second last call.');
      update({lastCallAt:now() + seconds * 1000});
    }),
    cancelLastCall: () => serial(() => {
      if (expireLastCall()) return;
      if (!marblesSignup() || state.lastCallAt == null) throw new Error('There is no Marbles last call to cancel.');
      update({lastCallAt:null});
    }),
    reopenSuggestions: () => serialWithPublication(async () => {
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
      if (isMarbles(state.rules) || isSfb7(state.rules)) throw new Error('Conductor’s Choice is available for DinkDonk ballots.');
      update({includeConductorsChoice:enabled === true});
    }),
    addChoice: (username, fromChat = false, startedAt, demoInput = false, play = false, timestamp) => serial(() => {
      expireLastCall();
      const receivedAt = Number(timestamp);
      const messageTime = receivedAt < 1e12 ? receivedAt * 1000 : receivedAt;
      if (!reviewing() || (fromChat && (state.phase !== 'collecting' || !!state.demo !== demoInput || !peopleOnly() ||
          (state.rules.marblesMode === 'play' && !play) ||
          (!isMarbles(state.rules) && play) ||
          state.startedAt !== startedAt || (messageTime && messageTime + (receivedAt < 1e12 ? 999 : 0) < startedAt)))) return;
      if (isSfb7(state.rules)) throw new Error('SFB7 uses title requests for the first poll.');
      if (state.rules.marblesMode === 'titles') throw new Error('Add a title from the request queue for this race.');
      const name = String(username ?? '').trim().replace(/^@/,'');
      if (!/^[a-z0-9_][a-z0-9_-]{0,31}$/i.test(name) || (!isMarbles(state.rules) && name.toLowerCase() === 'conductors')) {
        if (fromChat) return;
        throw new Error('Enter a chat username. Conductors Choice has its own button.');
      }
      const id = 'choice:' + name;
      const ids = state.choiceIds ?? [];
      const existing = ids.find(entry => entry.toLowerCase() === id.toLowerCase());
      if (existing) {
        if (fromChat && play && isMarbles(state.rules)) recordMarblesConfirmation(existing);
        return;
      }
      if (!isMarbles(state.rules) && (!state.demo || peopleOnly()) && ids.length >= peopleChoiceLimit) {
        if (fromChat) return;
        throw new Error(`This ballot already has ${peopleChoiceLimit} named choices.`);
      }
      update({choiceIds:[...ids,id]});
    }),
    removeChoice: id => serial(() => {
      if (!reviewing()) throw new Error('The ballot is locked.');
      update({choiceIds:(state.choiceIds ?? []).filter(entry => entry !== id),
        marblesConfirmations:state.marblesConfirmations?.filter(entry => entry.id !== id),
        marblesAlreadyIn:state.marblesAlreadyIn?.id === id ? null : state.marblesAlreadyIn});
    }),
    resume: rules => serialWithPublication(async () => {
      if (state.phase !== 'paused') throw new Error('Pause suggestions before editing rules.');
      const clean = validateRules(rules);
      if (clean.marblesMode !== (state.rules.marblesMode ?? 'off')) throw new Error('Prepare a new round to change the round format.');
      if (clean.blindBooking !== !!state.rules.blindBooking) throw new Error('Choose the ballot format before opening suggestions. Prepare a new round to change it.');
      if (!state.demo && clean.marblesMode === 'titles' &&
          (clean.mediaMode !== state.rules.mediaMode || ((clean.months || clean.maxShowings != null) && !(state.rules.months || state.rules.maxShowings != null)))) {
        await api.checkRaceTitles(clean.mediaMode, !!clean.months || clean.maxShowings != null);
      } else if (!state.demo && !isMarbles(clean) && clean.ballotMode !== 'people' && clean.mediaMode !== 'movie' &&
          (clean.mediaMode !== (state.rules.mediaMode ?? defaults.mediaMode) || peopleOnly())) {
        await api.check(clean.mediaMode);
      }
      const changed = queueRuleKeys.some(key => JSON.stringify(clean[key]) !== JSON.stringify(state.rules[key] ?? defaults[key]));
      const requests = changed && !usesNames(clean) ? await recheckQueue(clean) : state.requests;
      update({phase:'collecting',rules:clean,requests,startedAt:now(),error:null});
      await maybePublish();
    }),
    prepareRound: (discardActive = false) => serial(() => {
      if (!discardActive && !['idle','complete','collecting','reviewing','paused','marbles','trailers'].includes(state.phase)) throw new Error('Finish voting or resolve publication before preparing a new round.');
      resultsFailures = 0;
      update({phase:'idle',demo:false,demoOptions:null,requests:[],polls:[],winner:null,winners:[],publication:null,error:null,
        uncertain:false,resultsError:false,checkingBallot:false,startedAt:null,
        includeConductorsChoice:false,choiceIds:[],wheel:null,sfb7:null,race:null,marblesRepeat:false,marblesAlreadyIn:null,rules:state.nextRules ?? state.rules,nextRules:null});
    }),
    restoreDefaults: () => serial(async () => {
      if (!['idle','complete','paused'].includes(state.phase)) throw new Error('Pause suggestions before restoring defaults.');
      const rules = state.phase === 'paused'
        ? {...defaults,marblesMode:state.rules.marblesMode ?? 'off',blindBooking:!!state.rules.blindBooking} : defaults;
      const requests = state.phase === 'paused' && !usesNames(rules) ? await recheckQueue(rules) : state.requests;
      update(state.phase === 'complete' ? {nextRules:rules} : {rules,requests});
    }),
    stop: () => serial(() => {
      if (!state.demo) throw new Error('Only a demo can be ended with this action.');
      update(state.demo ? {phase:'idle',demo:false,demoOptions:null,requests:[],polls:[],winner:null,winners:[],error:null,choiceIds:[],wheel:null,sfb7:null,race:null,marblesRepeat:false,marblesAlreadyIn:null} : {phase:'idle'});
    }),
    addDemo: (count = 1) => serial(async () => {
      expireLastCall();
      if (!state.demo || state.phase !== 'collecting') throw new Error('Start a demo round first.');
      const batch = availableDemoEntries(state).slice(0,count);
      if (peopleOnly()) {
        if (batch.length) update({choiceIds:[...(state.choiceIds ?? []),...batch]});
        return;
      }
      for (const movie of batch) {
        if (state.phase !== 'collecting') break;
        const item = {id:randomUUID(),user:'Demo viewer ' + (state.requests.length + 1),query:movie.title,
          status:'looking',receivedAt:now()};
        update({requests:[...state.requests,item]});
        await resolve(item,movie);
      }
    }),
    addHostMovie: (query, enforceRules = true, draftRules, queue = false) => serialWithPublication(async () => {
      const staged = state.phase === 'idle';
      if (usesNames(staged ? draftRules ?? state.rules : state.rules)) {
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
      return serial(() => {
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
        if (item.status === 'looking') return item;
      }).then(resolveOutsideQueue).then(() => backgroundPublication ? undefined : firstPublication?.catch(() => {}));
    },
    decide: (id, decision) => serialWithPublication(async () => {
      if (state.phase === 'idle' && decision === 'reject' && state.requests.some(row => row.id === id && row.staged)) {
        update({requests:state.requests.filter(row => row.id !== id)});
        return;
      }
      if (!reviewing()) throw new Error('The request queue is locked.');
      const item = state.requests.find(row => row.id === id);
      if (!item) throw new Error('Request not found.');
      const before = state.requests;
      if (decision === 'retry' && item.retryable && item.status === 'rejected') {
        const limitReason = item.hostAdded ? null : requestLimit(item.user);
        if (limitReason) throw new Error(limitReason);
        const pending = {...item,status:'looking',reason:null,retryable:false};
        replace(pending);
        return pending;
      } else if (decision === 'approve' && item.status === 'pending') {
        const limitReason = item.hostAdded ? null : viewerLimit(item.user);
        if (limitReason) throw new Error(limitReason);
        replace({...item, movie:{...item.movie,digitalReleaseConfirmed:releaseReview(item.movie) || item.movie.digitalReleaseConfirmed},status:'approved',reason:null});
        rememberReview(item,before);
        await maybePublish();
      } else if (decision === 'review' && item.status === 'approved') {
        if (item.hostOverride) {
          const reason = await checkMovie(item.movie,state.rules);
          replace({...item, hostOverride:false, status:reason ? 'rejected' : 'pending',
            reason:reason ?? (releaseReview(item.movie) ? releaseReviewReason : null)});
        } else replace({...item, status:'pending'});
        rememberReview(item,before);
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
          rememberReview(item,before);
          await maybePublish();
        } else rememberReview(item,before);
      } else {
        throw new Error('That action is unavailable.');
      }
    }).then(resolveOutsideQueue),
    undoReview: id => serial(() => {
      const undo = availableReviewUndo();
      if (!undo || undo.id !== id) throw new Error('That review decision is no longer available to undo.');
      const restored = new Map(undo.changes.map(([before]) => [before.id,{...before}]));
      const requests = state.requests.map(row => restored.get(row.id) ?? row);
      const activeRows = requests.filter(row => ['approved','pending','looking'].includes(row.status));
      const approvedRows = activeRows.filter(row => row.status === 'approved');
      for (const row of restored.values()) {
        if (!activeRows.includes(row)) continue;
        if (row.movie && activeRows.some(other => other !== row && other.movie?.id === row.movie.id)) {
          throw new Error('This title is already in the queue.');
        }
        if (!row.hostAdded && !row.hostOverride) {
          const remaining = activeRows.filter(other => other !== row);
          const limit = viewerQueueLimit(row.user,state.rules,remaining) ||
            (row.status === 'approved' && viewerLimit(row.user,state.rules,approvedRows.filter(other => other !== row)));
          if (limit) throw new Error(limit);
        }
      }
      update({requests,error:null});
      reviewUndo = null;
      return [...restored.values()].filter(row => row.status === 'looking');
    }).then(items => Promise.all(items.map(resolveOutsideQueue))),
    prepareMarbles: () => serial(async () => {
      if (!isMarbles(state.rules) || !reviewing()) throw new Error('Open a Marbles round first.');
      if (!state.demo && !peopleOnly()) {
        const affected = [];
        for (const item of approved()) {
          if (item.hostOverride) continue;
          const movie = {...item.movie};
          const reason = await checkMovie(movie,state.rules);
          if (reason || releaseReview(movie)) affected.push({...item,movie,
            status:reason ? 'rejected' : 'pending',reason:reason ?? releaseReviewReason});
        }
        if (affected.length) {
          const changed = new Map(affected.map(item => [item.id,item]));
          update({requests:state.requests.map(item => changed.get(item.id) ?? item)});
          throw new Error('The lineup changed during the final rules check. Review the affected requests and prepare again.');
        }
      }
      const choices = (state.choiceIds ?? []).map(id => ({id,title:id.slice(7),custom:true}));
      const titles = peopleOnly() ? [] : approved().map(row => row.movie);
      const entries = [...titles,...choices,...(state.includeConductorsChoice ? [conductorsChoice] : [])];
      if (!entries.length) throw new Error('Add at least one racer first.');
      const used = new Set();
      const roster = entries.map(entry => {
        // Marbles expects one name per line without CSV delimiters.
        const base = entry.title.replace(/,/g,'，').replace(/"/g,'”').replace(/[\r\n\t]/g,' ').trim();
        const label = /^[=+\-@]/.test(base) ? '(' + base + ')' : base;
        let name = label;
        let suffix = 2;
        while (used.has(name.toLowerCase())) name = label + ' (' + (entry.year ? entry.year + ' · ' : '') + suffix++ + ')';
        used.add(name.toLowerCase());
        return {...entry,raceName:name};
      });
      update({phase:'marbles',race:{entries:roster},marblesAlreadyIn:null});
    }),
    markMarblesStarted: () => serial(() => {
      if (state.phase !== 'marbles' || !state.race) throw new Error('Prepare a Marbles lineup first.');
      if (!state.race.started) update({race:{...state.race,started:true}});
    }),
    repeatMarbles: () => serial(() => {
      if (state.phase !== 'marbles' || !state.race || !isMarbles(state.rules) || !usesNames(state.rules)) {
        throw new Error('Prepare a Marbles !play lineup before opening another game.');
      }
      update({phase:'collecting',race:null,startedAt:now(),marblesRepeat:true,marblesAlreadyIn:null,error:null});
    }),
    reopenMarbles: () => serial(() => {
      if (state.phase !== 'marbles') throw new Error('Prepare a race first.');
      update({phase:'reviewing',race:null});
    }),
    publish: (demoWheel = false) => serial(async () => {
      if (isMarbles(state.rules)) throw new Error('Prepare the Marbles lineup from the host page.');
      if (demoWheel && !state.demo) throw new Error('The wheel demo requires a local demo round.');
      const ids = firstBallot();
      if (peopleOnly() && ids.length > peopleChoiceLimit) {
        throw new Error(`Remove named choices to bring this ballot down to ${peopleChoiceLimit}.`);
      }
      const minimum = isSfb7(state.rules) ? 3 + (state.rules.sfb7Wildcards ?? 1) : ids.some(namedChoice) && state.includeConductorsChoice ? 1 : 2;
      if (!reviewing() || ids.length < minimum) throw new Error(`Add at least ${minimum === 2 ? 'two' : minimum} eligible ballot choices first.`);
      if (!state.demo) {
        const finished = beginFirstPublication(ids);
        if (!backgroundPublication) return {finished};
        finished.catch(error => serial(() => {
          if (reviewing()) update({error:error.message});
        }));
        return;
      }
      await publish(ids, 0, demoWheel);
    }).then(result => result?.finished),
    publishHeadToHead: () => serial(async () => {
      if (isSfb7(state.rules)) throw new Error('SFB7 uses the automatic exact-tie vote.');
      const choices = headToHeadChoices(state);
      if (choices.length !== 2) throw new Error('A head-to-head vote needs two choices from a finished second poll.');
      await publish(choices.map(choice => choice.id),2,false,true);
    }),
    setSfb7Conductor: id => serial(() => {
      const round = state.sfb7;
      const movie = state.polls[0]?.movies.find(movie => String(movie.id) === String(id));
      if (state.phase !== 'trailers' || !movie || round.chat.includes(movie.id) || round.wheel || round.wildcards.length) {
        throw new Error('Choose a remaining title from the first ballot.');
      }
      update({sfb7:{...round,conductor:movie.id,conductorPickedAt:now()}});
    }),
    drawSfb7: () => serial(() => {
      const round = state.sfb7;
      if (state.phase !== 'trailers' || round.conductor == null || round.wheel || round.wildcards.length) {
        throw new Error('Choose your title before spinning for wildcards.');
      }
      update({sfb7:startWildcardSpin(round)});
    }),
    prepareSfb7Trailers: async () => {
      const pending = await serial(() => {
        const round = state.sfb7;
        if (state.phase !== 'trailers' || !round || round.loading || round.queue || round.trailerReview ||
            (round.kind !== 'runoff' && round.wildcards.length !== state.rules.sfb7Wildcards)) throw new Error('Complete the shortlist first.');
        const movies = trailerBallotIds(round).filter(id => !textChoice(id))
          .map(id => state.polls[0].movies.find(movie => movie.id === id)).filter(Boolean);
        const loading = {...round,loading:true};
        update({sfb7:loading});
        return {loading,movies,demo:state.demo};
      });
      const queue = await Promise.all(pending.movies.map(async (movie,index) => {
        const sample = pending.demo ? sfb7TrailerId(movie,true) : null;
        const lookupIssues = new Set();
        const sources = await api.trailerSources?.(movie,issue => lookupIssues.add(issue)).catch(() => {
          lookupIssues.add('Trailer lookup could not complete.');
          return [];
        }) ?? [];
        if (!sources.length && sample) sources.push({source:'demo',video:sample});
        const preferred = sources.find(option => option.source === 'youtube') ?? sources.find(option => option.definition === 'hd') ?? sources[0];
        return {id:movie.id,title:movie.title,year:movie.year,poster:movie.poster,imdbId:movie.imdbId,
          youtube:preferred?.video ?? null,trailerSource:preferred?.source ?? null,sources,lookupIssues:[...lookupIssues],
          role:pending.loading.kind === 'runoff' ? 'Finalist' : index < 2 ? 'Chat' : index === 2 ? 'Conductor' : 'Wildcard'};
      }));
      await serial(() => {
        if (state.phase === 'trailers' && state.sfb7 === pending.loading) {
          update({sfb7:{...pending.loading,loading:false,trailerReview:queue}});
        }
      });
    },
    playSfb7: () => serial(async () => {
      const round = state.sfb7;
      if (state.phase !== 'trailers' || !round?.trailerReview || round.queue) throw new Error('Find the trailers before playing them.');
      const playable = round.trailerReview.filter(movie => !movie.skipTrailer && (state.demo || movie.youtube));
      const queue = [...playable];
      if (round.kind === 'runoff') {
        for (let index = queue.length - 1; index > 0; index--) {
          const other = randomInt(index + 1);
          [queue[index],queue[other]] = [queue[other],queue[index]];
        }
      }
      if (round.timing === 'during' && queue.length) {
        await publish(trailerBallotIds(round),1,false,false,undefined,queue);
      } else {
        update({sfb7:openTrailerQueue(round,queue)});
        if (!queue.length) await publish(trailerBallotIds(round),1);
      }
    }),
    skipTrailerReview: (movieId,skip) => serial(() => {
      const round = state.sfb7;
      if (state.phase !== 'trailers' || !round?.trailerReview) return;
      update({sfb7:{...round,trailerReview:round.trailerReview.map(movie => String(movie.id) === String(movieId)
        ? {...movie,skipTrailer:skip === true} : movie)}});
    }),
    addTrailerReviewVideo: (movieId,value) => serial(() => {
      const round = state.sfb7;
      if (state.phase !== 'trailers' || !round?.trailerReview) return;
      let video = String(value ?? '').trim();
      if (!/^[a-zA-Z0-9_-]{11}$/.test(video)) {
        const url = URL.parse(video);
        const pathVideo = url?.pathname.split('/').filter(Boolean);
        video = url?.protocol === 'https:' && (
          url.hostname === 'youtu.be' ? pathVideo[0] :
          ['youtube.com','www.youtube.com','m.youtube.com'].includes(url.hostname) ?
            url.pathname === '/watch' ? url.searchParams.get('v') :
              ['embed','shorts'].includes(pathVideo[0]) ? pathVideo[1] : null : null);
      }
      if (!/^[a-zA-Z0-9_-]{11}$/.test(video)) throw new Error('Paste a YouTube link or video ID.');
      const movie = round.trailerReview.find(item => String(item.id) === String(movieId));
      if (!movie) return;
      const previous = movie.sources.find(option => option.video === video);
      const option = previous ?? {source:'manual',video,title:'Pasted YouTube trailer'};
      const replacement = {...movie,youtube:video,trailerSource:option.source,skipTrailer:false,
        sources:previous ? movie.sources : [...movie.sources,option]};
      update({sfb7:{...round,trailerReview:round.trailerReview.map(item => item === movie ? replacement : item)}});
    }),
    selectSfb7ReviewTrailer: (movieId,video) => serial(() => {
      const round = state.sfb7;
      if (state.phase !== 'trailers' || !round?.trailerReview || round.queue) return;
      const movie = round.trailerReview.find(entry => String(entry.id) === String(movieId));
      const option = movie?.sources.find(option => option.video === video);
      if (!option || movie.youtube === video) return;
      update({sfb7:{...round,trailerReview:round.trailerReview.map(entry => entry === movie
        ? {...entry,youtube:option.video,trailerSource:option.source} : entry)}});
    }),
    selectSfb7Trailer: (step,video) => serial(() => {
      const round = state.sfb7;
      if (!activeTrailerRound(state.phase,round) || round?.finished || !step || step !== round?.step) return;
      const current = round.queue?.[round.index];
      const option = current?.sources?.find(option => option.video === video);
      if (!option || current.youtube === video) return;
      const queue = round.queue.map((entry,index) => index === round.index ? {...entry,youtube:option.video,trailerSource:option.source} : entry);
      update({sfb7:{...round,queue,step:randomUUID(),seekSeconds:0,seekTo:null,stepStartedAt:now(),player:null}});
    }),
    seekSfb7: (step,seconds = 10,position) => serial(() => {
      if (position == null && ![10,30].includes(seconds)) throw new Error('Use +10 or +30 seconds.');
      const round = state.sfb7;
      if (!activeTrailerRound(state.phase,round) || round?.finished || !step || step !== round?.step ||
          !sfb7TrailerId(round.queue?.[round.index],state.demo)) return;
      if (position != null) {
        if (!Number.isFinite(position) || position < 0 || position > (round.player?.duration ?? 0)) return;
        update({sfb7:{...round,seekTo:{position,offset:round.seekSeconds ?? 0,id:randomUUID()}}});
      } else update({sfb7:{...round,seekSeconds:(round.seekSeconds ?? 0) + seconds}});
    }),
    advanceSfb7: (step, finished = false,playerId) => serial(async () => {
      const round = state.sfb7;
      if (!activeTrailerRound(state.phase,round) || !round?.queue || round.finished || !step || step !== round.step) return;
      if (finished && ((!state.demo && !round.queue[round.index]?.youtube) ||
          (round.player && round.player.id !== playerId))) return;
      await advanceTrailer(round);
    }),
    finishTrailerStage: () => serial(async () => {
      const round = state.sfb7;
      if (!round || !activeTrailerRound(state.phase,round)) throw new Error('No trailer stage is open.');
      if (round.kind !== 'runoff' && round.wildcards.length !== state.rules.sfb7Wildcards) throw new Error('Complete the shortlist first.');
      update({sfb7:{...round,finished:true,loading:false,notice:'Trailer stage ended by the conductor.'}});
      if (state.phase === 'trailers') await publish(trailerBallotIds(round),1);
    }),
    reportTrailer: (step,id,status,position,duration) => serial(async () => {
      const round = state.sfb7;
      if (!activeTrailerRound(state.phase,round) || !round?.queue || round.finished || step !== round.step ||
          typeof id !== 'string' || !/^[a-z0-9-]{8,60}$/i.test(id) || !['ready','playing','blocked','waiting','failed'].includes(status)) return;
      if (round.player && round.player.id !== id && now() - round.player.seenAt < 12000) return;
      if (status === 'failed') {
        await advanceTrailer(round,'The trailer could not play on the overlay.');
        return;
      }
      update({sfb7:{...round,player:{id,status,seenAt:now(),position:Number.isFinite(position) && position >= 0 ? position : null,
        duration:Number.isFinite(duration) && duration > 0 ? duration : null}}});
    }),
    retryTrailer: step => serial(() => {
      const round = state.sfb7;
      if (!activeTrailerRound(state.phase,round) || round?.finished || !step || step !== round?.step) return;
      update({sfb7:{...round,step:randomUUID(),seekSeconds:0,seekTo:null,stepStartedAt:now(),player:null}});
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
      const [minimum,maximum] = wheelSpinRange(mode,entries.length);
      const endAt = startedAt + randomInt(minimum,maximum + 1);
      const quickElimination = eliminating && entries.length > 2;
      update({wheel:{...state.wheel,startedAt,endAt,advanceAt:endAt + (quickElimination ? 1200 : 1800),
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
    retryResults: () => serial(() => {
      if (!state.resultsError || !pollPhases.includes(state.phase)) throw new Error('There is no result lookup to retry.');
      resultsFailures = 0;
      update({resultsError:false,error:null});
    }),
    endWithoutResults: () => serial(() => {
      if (!state.resultsError || !pollPhases.includes(state.phase)) throw new Error('There is no failed result lookup.');
      update({phase:'complete',resultsError:false,error:null,winner:null,winners:[]});
    }),
    tick: () => {
      if (lastCallExpired()) return serial(expireLastCall);
      if (state.phase === 'trailers' && state.sfb7.wheel?.advanceAt <= now()) {
        return serial(() => {
          const round = state.sfb7;
          if (state.phase !== 'trailers' || !(round.wheel?.advanceAt <= now())) return;
          const next = {...round,wheel:null,wildcards:[...round.wildcards,round.wheel.winnerId]};
          update({sfb7:next.wildcards.length < state.rules.sfb7Wildcards ? startWildcardSpin(next,round.wheel) : next});
        });
      }
      if (state.phase === 'wheel' && (state.wheel.advanceAt ?? state.wheel.endAt ?? Infinity) <= now()) {
        return serial(() => {
          if (state.phase !== 'wheel' || (state.wheel.advanceAt ?? state.wheel.endAt ?? Infinity) > now()) return;
          const wheel = state.wheel;
          const eliminated = wheel.entries.find(entry => entry.id === wheel.targetId);
          if (wheel.mode === 'elimination' && eliminated) {
            const entries = wheel.entries.filter(entry => entry.id !== eliminated.id);
            const next = {entries,mode:wheel.mode,unit:wheel.unit,lastEliminated:eliminated.title,lastEliminatedId:eliminated.id,
              startTurn:wheelLandingTurn(wheel)};
            if (entries.length > 1) update({wheel:next});
            else update({phase:'complete',winner:entries[0].title,winners:entries,wheel:{...next,winnerId:entries[0].id,advanceAt:now()}});
            return;
          }
          const winner = wheel.entries.find(entry => entry.id === wheel.winnerId);
          update({phase:'complete',winner:winner.title,winners:[winner]});
        });
      }
      if (state.phase === 'runoff' && state.sfb7?.timing === 'during' && state.sfb7.queue && !state.sfb7.finished &&
          state.polls[1].endTime * 1000 - now() <= 60000) {
        return serial(() => {
          if (state.phase === 'runoff' && !state.sfb7?.finished && state.sfb7?.timing === 'during') {
            update({sfb7:{...state.sfb7,finished:true,notice:'Trailers ended to leave time to vote.'}});
          }
        });
      }
      if (state.resultsError || !pollPhases.includes(state.phase) || state.polls.at(-1).endTime * 1000 > now()) return;
      return serial(async () => {
        const {phase} = state;
        if (state.resultsError || !pollPhases.includes(phase)) return;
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
          resultsFailures = 0;
          function saveResults() {
            const polls = [...state.polls];
            polls[index] = {...current,results:summary,closedAt:now()};
            update({polls,error:null});
          }
          if (phase === 'first' && isSfb7(state.rules)) {
            const leaders = summary.options.filter(option => option.votes > 0)
              .sort((a,b) => b.votes - a.votes);
            const chat = [];
            while (chat.length < 2 && leaders.length) {
              const tied = leaders.filter(option => option.votes === leaders[0].votes);
              const draw = tied[randomInt(tied.length)];
              chat.push(draw.id);
              leaders.splice(leaders.indexOf(draw),1);
            }
            summary.advanced = chat;
            summary.advanceLabel = 'Chat finalists';
            saveResults();
            update(chat.length === 2 ? {phase:'trailers',sfb7:{chat,conductor:null,wildcards:[],wheel:null,queue:null}}
              : {phase:'complete',error:'SFB7 needs votes for at least two titles to select the chat finalists.',winner:null,winners:[]});
            return;
          }
          const configuredWheel = state.rules.wheelAfter ?? defaults.wheelAfter;
          const wheelAfter = current.demoWheel && state.demo && configuredWheel === 'off' ? 'first' : configuredWheel;
          if (wheelAfter === (phase === 'first' ? 'first' : phase === 'runoff' ? 'second' : null)) {
            // Opening IRV counts give every choice its actual initial vote weight.
            const weights = summary.tallies[0] && new Map(summary.tallies[0].options.map(option => [option.id,option.votes]));
            const scored = summary.options.map(option => ({...option,votes:weights ? weights.get(option.id) ?? 0 : option.votes}))
              .filter(option => Number.isFinite(option.votes) && option.votes > 0);
            const wheelLimit = peopleOnly() ? state.rules.peopleWheelSize ?? (phase === 'runoff' ? state.rules.wheelSize : null) ?? peopleChoiceDefaults.wheelSize :
              phase === 'runoff' ? state.rules.wheelSize : null;
            const entries = limitWheelEntries(scored,wheelLimit);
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
              const timing = allowsRunoffTrailers(state.rules) && state.rules.runoffTrailers;
              if (['before','during'].includes(timing) && ids.some(id => !textChoice(id))) {
                update({phase:'trailers',sfb7:{kind:'runoff',timing,ballotIds:ids,queue:null}});
              } else {
                await publish(ids,1);
              }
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
            const automatic = isSfb7(state.rules) ? sfb7ExactTiebreak(state.rules) : state.rules.autoTiebreak ?? defaults.autoTiebreak;
            if (phase === 'runoff' && !isSfb7(state.rules) && automatic && margin > 0 && best > 0) {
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
          const terminal = [401,403,404,410].includes(error.status) || ++resultsFailures >= 3;
          if (terminal || state.error !== error.message) update({error:error.message,resultsError:terminal});
        }
      });
    }
  };
}
