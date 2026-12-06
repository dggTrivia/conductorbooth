import {$, element, phases, pollTime, poster, renderResultRows, renderRoundRules, request, runoffReveal, statuses} from './shared.js';
import {movieFrameRate, stateReader} from './shared.js';
import {conductorsChoice, createWheelAudio, mediaModes, renderApprovalProgress, renderWeightedWheel, requestCommands, sfb7UsesMainLayout, showConductorsChoice, usesNames} from './shared.js';

const params = new URLSearchParams(location.search);
const sfb7Main = location.pathname === '/sfb7/requests';
const showcase = location.pathname === '/showcase/overlay' || (sfb7Main && params.has('preview'));
const readOverlayState = stateReader('/api/overlay');
const ribbonRules = params.has('ribbon_rules');
const style = params.get('style') || (ribbonRules ? 'ribbon' : null);
const wheelOnly = style === 'wheel';
const inlineWheel = params.get('wheel') === 'inline';
const wheelSound = createWheelAudio(() => wheelOnly && !showcase && !params.has('preview') && !params.has('silent'));
const enableWheelSound = $('#overlay-wheel-audio');
enableWheelSound?.addEventListener('click',async () => {
  await wheelSound.enable();
  enableWheelSound.hidden = wheelSound.isPlaying();
});
if (wheelOnly) void wheelSound.enable();
const alwaysOn = params.has('always_on');
const staticMarbles = params.has('static_marbles');
const wideGlass = style === 'wide_glass';
const wide = style === '1080p' || wideGlass;
const standardPanel = style === null || style === 'default' || style === 'glass';
const ribbon = style === 'ribbon' || style === 'ticker';

document.body.classList.toggle('overlay-ribbon',ribbon);
document.body.classList.toggle('overlay-ribbon-rules',ribbon && ribbonRules);
document.body.classList.toggle('overlay-glass',style === 'glass' || wideGlass);
document.body.classList.toggle('overlay-wide-glass',wideGlass);
document.body.classList.toggle('overlay-wide',wide);
document.body.classList.toggle('overlay-sfb7-main',sfb7Main);
document.body.classList.toggle('overlay-expanded',style === 'expanded');
document.body.classList.toggle('overlay-wheel-only',wheelOnly);
const columns = $('.overlay-columns');
const groups = [
  {list:$('#overlay-list'),heading:$('#approved-heading'),empty:'Waiting for approvals'},
  {list:$('#overlay-review'),heading:$('#review-heading'),empty:'Nothing in review'},
  {list:$('#overlay-rejected'),heading:$('#rejected-heading'),empty:'No rejections'}
];
let previous = '';
let requestPageStarted = 0;
let ribbonItems = [];
let ribbonIndex = 0;
let ribbonKey = '';
let ribbonChangedAt = 0;
let ribbonSeen = new Map();
let ribbonUpdated = new Set();
let ribbonMotion;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let votingKey = '';
let marblesData;
const roundNames = ['First vote','Runoff','Tiebreaker'];
const recapDuration = 20_000;
const demoRecapDuration = 4_000;
const contextLists = [...document.querySelectorAll('[data-round-context]')];
const commandLists = [$('#overlay-request-commands'),$('#ribbon-command'),$('#blind-request-commands')];

function renderRequestCommands(commands) {
  const key = JSON.stringify(commands);
  for (const list of commandLists) {
    if (list.dataset.commands === key) continue;
    list.dataset.commands = key;
    list.replaceChildren(...commands.map(({name,hint}) => {
      const code = element('code');
      code.append(element('strong',null,name));
      if (hint && list.id !== 'ribbon-command') code.append(document.createTextNode(' ' + hint));
      return code;
    }));
  }
}

function wheelFinishLabel(data) {
  if (data.marbles || data.phase === 'complete' || data.polls?.some(poll => poll.headToHead)) return '';
  if (data.rules?.wheelAfter === 'second') return 'Wheel after ranked vote';
  if (data.rules?.wheelAfter === 'first' || data.polls?.[0]?.demoWheel) return 'Wheel after first vote';
  return '';
}

function renderRoundContext(data, peopleOnly, mediaMode) {
  const media = peopleOnly ? 'People’s choices' : mediaModes[mediaMode] ?? mediaModes.movie;
  const wheelLabel = wheelFinishLabel(data);
  for (const list of contextLists) {
    const placement = list.dataset.roundContext;
    const mediaAlreadyShown = placement === 'heading' || (!peopleOnly && mediaMode === 'mixed' && (
      (placement === 'standby' && data.tvRequestCommand) || (placement === 'blind' && data.phase === 'collecting')
    ));
    const label = mediaAlreadyShown ? '' : media;
    const finishLabel = data.marbles ? 'Marbles on Stream' : wheelLabel;
    const key = label + '|' + finishLabel;
    list.hidden = key === '|';
    if (list.dataset.context === key) continue;
    list.dataset.context = key;
    list.replaceChildren(...[label && element('li',null,label),
      finishLabel && element('li','round-context-wheel',finishLabel)].filter(Boolean));
  }
}

function fitVoting() {
  const winnerPosters = $('#vote-winner-posters');
  const winnerCount = winnerPosters.children.length;
  if (winnerCount && !$('#vote-winner').hidden) {
    const maximum = ribbon ? 96 : wide ? 260 : 200;
    const columns = Math.min(winnerCount,ribbon ? 6 : wide || winnerCount > 6 ? 4 : 3);
    const available = $('#vote-winner').clientWidth - (ribbon && winnerCount === 1 ? 300 : 48);
    const height = ribbon ? 240 : $('#vote-winner').clientHeight - 150;
    const rows = Math.ceil(winnerCount / columns);
    const size = Math.min(maximum,available / columns - 12,(height / rows - (winnerCount > 1 ? 60 : 0)) / 1.5);
    winnerPosters.style.setProperty('--winner-columns',columns);
    winnerPosters.style.setProperty('--winner-poster-width',Math.max(32,size) + 'px');
  }
  const results = $('#vote-results');
  const resultList = $('#vote-results-list');
  if (document.body.classList.contains('vote-runoff-tally') && !results.hidden) {
    const count = resultList.children.length;
    const lanes = ribbon ? Math.min(6,count) : wide ? Math.min(3,Math.max(1,Math.ceil(count/4))) : count > 7 ? 2 : 1;
    const rows = Math.ceil(count / Math.max(1,lanes));
    const room = (results.clientHeight - 56 - (rows - 1) * 10) / Math.max(1,rows);
    resultList.style.setProperty('--runoff-lanes',Math.max(1,lanes));
    resultList.style.setProperty('--runoff-poster',ribbon ? (count > 6 ? '56px' : '70px') :
      Math.max(36,Math.min(wide ? 140 : 98,(room-26)/1.5))+'px');
  } else if (ribbon && !results.hidden) {
    const count = resultList.children.length;
    resultList.style.setProperty('--result-count',Math.max(1,count));
    resultList.style.setProperty('--recap-poster-width',count <= 4 ? '64px' : count <= 6 ? '48px' : '32px');
  } else if (!results.hidden && !$('#voting-overlay').hidden) {
    const count = resultList.children.length;
    const columns = !sfb7Main && count > 6 && results.clientWidth >= 480 ? 2 : 1;
    const height = Math.max(40,results.clientHeight - 90);
    const rowHeight = height / Math.max(1,Math.ceil(count / columns));
    resultList.style.setProperty('--result-columns',columns);
    resultList.style.setProperty('--result-poster-size',Math.max(16,Math.min(wide ? 44 : 28,(rowHeight - 20) / 1.5)) + 'px');
    resultList.style.setProperty('--result-font',Math.max(12,Math.min(wide ? 23 : 16,rowHeight * .3)) + 'px');
  }
  const ballot = $('#vote-options');
  if ($('#voting-overlay').hidden || $('#vote-current').hidden || !ballot.children.length) return;
  if (document.body.classList.contains('vote-blind-ballot')) {
    document.body.classList.remove('vote-poster-ballot');
    return;
  }
  const count = ballot.children.length;
  const posters = count <= 8 && !ribbon;
  document.body.classList.toggle('vote-poster-ballot',posters);
  if (ribbon) {
    ballot.style.setProperty('--ballot-poster-width',count <= 4 ? '64px' : count <= 8 ? '44px' : '32px');
    return;
  }
  const dense = count > 36;
  const gap = dense ? 6 : wide ? 16 : 10;
  const padding = dense ? 6 : wide ? 16 : 10;
  ballot.style.setProperty('--ballot-gap',gap + 'px');
  ballot.style.setProperty('--ballot-padding',padding + 'px');
  ballot.style.setProperty('--ballot-year-size',dense ? '12px' : '.75em');
  const width = ballot.clientWidth;
  const height = ballot.clientHeight;
  let best = {size:0,columns:1};
  for (let columns = 1; columns <= Math.min(count,wide ? 6 : 3); columns++) {
    const rows = Math.ceil(count / columns);
    const cellWidth = (width - gap * (columns - 1)) / columns - padding * 2;
    const cellHeight = (height - gap * (rows - 1)) / rows - padding * 2;
    const size = posters ? Math.min(cellWidth,(cellHeight - (wide ? 100 : 86)) / 1.5)
      : Math.min(cellWidth * .24,(cellHeight - 4) / 1.5);
    if (size > best.size) best = {size,columns};
  }
  ballot.style.setProperty('--ballot-columns',best.columns);
  ballot.style.setProperty('--ballot-poster-width',Math.max(16,Math.floor(best.size)) + 'px');
  ballot.style.setProperty('--ballot-title-size',Math.max(wide && !dense ? 16 : 13,Math.min(wide ? 32 : 23,best.size * .16)) + 'px');
}

function blindRevealFrame(reveal, now, winnerCount) {
  if (!reveal?.entries.length || !Number.isFinite(reveal.startedAt)) return null;
  let elapsed = Math.max(0,now - reveal.startedAt);
  const lowerCount = Math.max(0,reveal.entries.length - Math.max(0,5-winnerCount));
  const batchSize = Math.max(1,Math.min(6,Math.ceil(lowerCount / 4)));
  for (let offset=0; offset<lowerCount; offset+=batchSize) {
    if (elapsed<1500) return {key:offset,entries:reveal.entries.slice(offset,Math.min(lowerCount,offset+batchSize)),heading:'The ballot, revealed'};
    elapsed-=1500;
  }
  const finalists = reveal.entries.slice(lowerCount);
  for (const [index,movie] of finalists.entries()) {
    if (elapsed<3000) return {key:lowerCount+index,entries:[movie],
      heading:reveal.byWheel ? 'Finalists' : 'Number ' + (finalists.length-index+winnerCount)};
    elapsed-=3000;
  }
  const suspense = reveal.byWheel ? 'The wheel picked…' : winnerCount > 1 ? 'And the winners are…' : 'And the winner is…';
  return elapsed<4200 ? {key:'hold',entries:[],heading:suspense} : null;
}

function renderBlindCountdown(frame) {
  $('#blind-countdown').hidden = !frame;
  if (!frame) return;
  $('#blind-countdown').classList.toggle('blind-countdown-hold',frame.entries.length === 0);
  $('#blind-countdown-title').textContent = frame.heading;
  $('#blind-countdown-cards').replaceChildren(...frame.entries.map(movie => {
    const row = element('li','blind-ticket');
    const art = poster(movie);
    const image = art.querySelector('img');
    if (image) image.src = image.src.replace('image.tmdb.org/t/p/w92/','image.tmdb.org/t/p/w342/');
    const info = element('div','blind-countdown-info');
    info.append(element('span',null,movie.alias),element('strong',null,movie.title));
    if (movie.year) info.append(element('span',null,movie.year));
    row.append(art,info);
    return row;
  }));
}

function renderRunoffFlow(reveal) {
  const art = $('#runoff-flow');
  art.replaceChildren();
  if (!reveal || reducedMotion.matches) return;
  const donors = [...art.parentElement.querySelectorAll('.runoff-drain')];
  const recipients = [...art.parentElement.querySelectorAll('.runoff-transfer')];
  if (donors.length !== 1 || !recipients.length) return;
  const origin = art.getBoundingClientRect();
  const point = (row, share) => {
    const rect = row.getBoundingClientRect();
    return {x:rect.left-origin.left+Math.max(12,rect.width*share),y:rect.bottom-origin.top-4};
  };
  const from = point(donors[0],Number(donors[0].style.getPropertyValue('--runoff-from')));
  for (const row of recipients) {
    const to = point(row,Number(row.style.getPropertyValue('--runoff-share')));
    const bend = Math.max(from.x,to.x) + 32;
    const path = document.createElementNS(art.namespaceURI,'path');
    path.setAttribute('d',`M ${from.x} ${from.y} C ${bend} ${from.y}, ${bend} ${to.y}, ${to.x} ${to.y}`);
    path.setAttribute('pathLength','100');
    path.style.setProperty('--flow-duration',reveal.duration+'ms');
    path.style.setProperty('--flow-delay',-reveal.offset+'ms');
    path.style.setProperty('--flow-frames',Math.ceil(reveal.duration * movieFrameRate / 1000));
    art.append(path);
  }
}

function renderVoting(data) {
  const roundName = index => sfb7Main && index > 0 ? ['','SFB7 final vote','SFB7 tiebreaker'][index] :
    data.polls[index]?.headToHead ? 'Head-to-head' : index === 1 && data.polls[index]?.type === 'ranked_choice' ? 'Ranked vote' : roundNames[index];
  const poll = data.polls.at(-1);
  const ballotMovies = poll?.movies ?? poll?.ids.map(id => data.requests.find(item => String(item.movie?.id) === String(id))?.movie ?? {id,title:'Movie'}) ?? [];
  const complete = data.phase === 'complete';
  const waiting = data.phase.startsWith('publishing') || data.phase === 'publish-error';
  const activePoll = !complete && !waiting && !poll?.results ? poll : null;
  const finished = data.polls.findLast(poll => poll.results);
  const index = Math.max(0,data.polls.length - 1);
  const now = Date.now();
  const ticketPages = ribbon && data.rules?.blindBooking ? Math.max(1,Math.ceil(ballotMovies.length / 12)) : 1;
  const ticketPage = Math.floor(now / 7500) % ticketPages;
  const remaining = activePoll ? Math.max(0,activePoll.endTime * 1000 - now) : 0;
  const recapUntil = finished ? (finished.closedAt ?? finished.endTime * 1000) +
    (data.demo ? demoRecapDuration : recapDuration) : 0;
  const summary = finished?.results;
  const headToHeadBallot = !!activePoll && (poll.movies?.length ?? poll.ids?.length) === 2 && (poll.headToHead || index === 2);
  const showRecap = ribbon && !complete && now < recapUntil && !summary?.instantRunoff && !headToHeadBallot;
  const resultRound = data.polls.indexOf(finished);
  const resultPageSize = ribbon ? Infinity : wide && !sfb7Main ? 12 : 8;
  const resultAge = finished ? Math.max(0,now - (finished.closedAt ?? finished.endTime * 1000)) : 0;
  const blindCountdown = complete && blindRevealFrame(data.blindReveal,now,data.winners?.length || 1);
  const reveal = !(complete && data.blindReveal) && !data.wheel && runoffReveal(summary,resultAge,data.demo);
  const resultPages = Math.max(1,Math.ceil((summary?.options.length ?? 0) / resultPageSize));
  const resultPage = Math.floor(resultAge / 8000) % resultPages;
  const resultHeading = roundName(resultRound) + ' results';
  $('#vote-clock-wrap').hidden = !activePoll;
  $('#vote-clock').textContent = remaining ? pollTime(activePoll.endTime) : '0:00';
  $('#vote-clock-label').textContent = remaining ? reveal || showRecap ? `${roundName(index)} open` : 'Voting closes in' : 'Counting votes';
  $('#vote-clock-wrap').classList.toggle('vote-clock-ending',remaining > 0 && remaining <= 30000);
  const status = data.phase === 'publish-error' ? 'Waiting for the host to resume voting.' :
    activePoll && !remaining ? 'Waiting for final results…' :
    (reveal || showRecap) && waiting ? 'Opening the next vote…' : '';
  $('#vote-status').textContent = status;
  $('#vote-status').hidden = !status;
  const key = JSON.stringify([data.phase,data.demo,data.polls,data.winner,data.winners,showRecap,
    blindCountdown?.key ?? reveal?.stage ?? resultPage,!!reveal,!!blindCountdown,ticketPage]);
  if (key === votingKey) return;
  votingKey = key;
  const outcomeVisible = complete && !reveal && !blindCountdown;
  const winners = outcomeVisible ? data.winners?.length ? data.winners : data.winner ? [{title:data.winner}] : [] : [];
  const blind = !!data.rules?.blindBooking;
  const priorReveal = document.body.classList.contains('vote-runoff-tally');
  document.body.classList.toggle('vote-blind-ballot',blind && !outcomeVisible);
  document.body.classList.toggle('vote-blind-countdown',!!blindCountdown);
  document.body.classList.toggle('vote-blind-revealed',blind && winners.length > 0);
  document.body.classList.toggle('vote-people-ballot',usesNames(data.rules) && !blind && !!activePoll);
  document.body.classList.toggle('vote-many-winners',winners.length > 2);
  document.body.classList.toggle('vote-shared-winner',winners.length > 1);
  document.body.classList.toggle('vote-has-winner',winners.length > 0);
  document.body.classList.toggle('vote-complete',outcomeVisible);
  document.body.classList.toggle('vote-has-results',!!finished && !blindCountdown);
  document.body.classList.toggle('vote-large-results',(finished?.results.options.length ?? 0) > 8);
  document.body.classList.toggle('vote-recap',!!reveal || showRecap);
  document.body.classList.toggle('vote-runoff-tally',!!reveal);
  document.body.classList.toggle('vote-runoff-winner',outcomeVisible && !!summary?.instantRunoff && !blind);
  $('#vote-phase').textContent = [data.demo ? 'Demo' : '',blindCountdown ? 'Blind Booking reveal' : reveal ? roundName(resultRound) + ' reveal' : showRecap ? resultHeading :
    outcomeVisible ? winners.length > 1 ? 'Shared result' : winners.length ? 'Winner announced' : 'Voting complete' :
    data.phase === 'publish-error' ? 'Vote paused' : waiting ? 'Opening the vote…' : roundName(index)].filter(Boolean).join(' · ');
  $('#vote-title').hidden = !!blindCountdown || !!reveal || showRecap || winners.length > 0 || (waiting && !poll) ||
    (sfb7Main && !!activePoll && poll.title?.toLowerCase() === roundName(index).toLowerCase());
  $('#vote-title').textContent = outcomeVisible ? 'No winner this round' : poll?.title ?? '';
  $('#runoff-update').hidden = !reveal;
  $('#runoff-step').textContent = reveal ? `Round ${reveal.round} of ${reveal.rounds} · ${reveal.heading}` : '';
  $('#runoff-detail').textContent = reveal?.detail ?? '';
  renderBlindCountdown(blindCountdown);
  $('#vote-link').hidden = !activePoll || data.demo;
  if (activePoll && !data.demo) {
    $('#vote-link').href = 'https://dinkdonk.mov/poll/'+activePoll.id;
    $('#vote-link').textContent = 'dinkdonk.mov/poll/'+activePoll.id;
  }
  $('#vote-winner').hidden = !winners.length;
  $('#vote-winner-posters').replaceChildren(...winners.map(movie => {
    const card = element('figure','vote-winner-movie');
    const artwork = poster(movie);
    const image = artwork.querySelector('img');
    if (image) image.src = image.src.replace('image.tmdb.org/t/p/w92/','image.tmdb.org/t/p/w342/');
    card.append(artwork);
    if (winners.length > 1) {
      card.title = [movie.title,movie.year].filter(Boolean).join(' · ');
      card.append(element('figcaption',null,card.title));
    }
    return card;
  }));
  $('#vote-winner-title').textContent = winners.map(movie => [movie.title,movie.year].filter(Boolean).join(' · ')).join(' / ');
  $('#vote-winner-note').textContent = winners.length === 1 && winners[0]?.custom
    ? winners[0].id === conductorsChoice.id ? 'The conductor picks what to watch.' : 'The winning viewer picks what to watch.' :
    data.wheel?.winnerId ? 'Selected by the weighted wheel' :
    winners.length > 1 ? 'A shared result — the host makes the final pick.' :
    winners[0]?.votes != null ? `${winners[0].votes} ${finished?.results.unit ?? 'votes'} in the final tally` : 'Chosen by chat';
  $('#vote-current').hidden = !!reveal || showRecap || complete || !poll || !!poll.results;
  const movies = ticketPages > 1 ? ballotMovies.slice(ticketPage*12,(ticketPage+1)*12) : ballotMovies;
  const headToHead = headToHeadBallot && !reveal;
  document.body.classList.toggle('vote-head-to-head',headToHead);
  $('#vote-options-heading').textContent = headToHead ? 'Head-to-head ballot' : 'On the ballot';
  $('#vote-options').style.setProperty('--ballot-count',Math.max(1,movies.length));
  $('#vote-options').style.setProperty('--ticket-columns',Math.max(1,Math.ceil(movies.length / 2)));
  document.body.classList.toggle('vote-large-ballot',movies.length > 8);
  $('#vote-options').replaceChildren(...movies.map(movie => {
    const node = element('div','vote-option');
    if (blind) {
      const letter = movie.title.replace(/^Booking\s+/,'');
      const stub = element('strong','blind-ticket-stub',letter);
      stub.setAttribute('aria-label',movie.title);
      const clues = movie.clue ? movie.clue.split(' · ') : ['No clues listed'];
      const list = element('ul','blind-ticket-clues');
      list.append(...clues.map(clue => element('li',null,clue)));
      node.classList.add('blind-booking-option','blind-ticket');
      node.append(stub,list);
      return node;
    }
    const info = element('div');
    info.append(element('strong',null,movie.title),element('span',null,movie.clue ?? movie.year ?? ''));
    if (sfb7Main && data.sfb7) {
      const id = String(movie.id);
      const role = data.sfb7.chat?.some(choice => String(choice) === id) ? 'Chat finalist' :
        String(data.sfb7.conductor) === id ? 'Conductor’s pick' :
        data.sfb7.wildcards?.some(choice => String(choice) === id) ? 'Wildcard' : '';
      if (role) info.append(element('small','vote-sfb7-role',role));
    }
    const artwork = poster(movie);
    const image = artwork.querySelector('img');
    if (image) image.src = image.src.replace('image.tmdb.org/t/p/w92/','image.tmdb.org/t/p/w342/');
    node.append(artwork,info);
    node.title = [movie.title,movie.year].filter(Boolean).join(' · ');
    return node;
  }));
  $('#vote-results').hidden = !!blindCountdown || headToHead || (ribbon ? !reveal && !showRecap && !(outcomeVisible && finished) : !finished);
  if (reveal) {
    $('#vote-results-heading').textContent = 'Runoff count';
    $('#vote-results-note').textContent = '';
    renderResultRows($('#vote-results-list'),reveal);
  } else if (showRecap) {
    const advancingIds = resultRound === 0 || summary.advanced?.length ? summary.advanced : summary.leaders;
    const advances = new Set((advancingIds ?? []).map(String));
    const finalists = summary.options.filter(movie => advances.has(String(movie.id)));
    const runnersUp = resultRound === 0
      ? summary.options.filter(movie => !advances.has(String(movie.id))).slice(0,2) : [];
    const options = [...finalists,...runnersUp];
    $('#vote-results-heading').textContent = resultHeading;
    $('#vote-results-list').style.setProperty('--result-count',Math.max(1,options.length));
    renderResultRows($('#vote-results-list'),{...summary,options},'Didn’t advance');
  } else if (finished && (!ribbon || complete)) {
    const round = resultRound;
    $('#vote-results-heading').textContent = resultHeading;
    const options = resultPages > 1 ? summary.options.slice(resultPage * resultPageSize,(resultPage + 1) * resultPageSize) : summary.options;
    renderResultRows($('#vote-results-list'),{...summary,options});
    const details = [];
    if (finished.results.voters != null) details.push(`${finished.results.voters} voters`);
    if (summary.instantRunoff) details.push('Last recorded tally per movie');
    if (round === 0 && finished.results.advanced.length) details.push(sfb7Main
      ? `${finished.results.advanced.length} chat picks` : `${finished.results.advanced.length} advance`);
    if (!finished.results.options.some(movie => movie.votes > 0)) details.push('No votes were cast');
    if (resultPages > 1) {
      details.push(`Results ${resultPage * resultPageSize + 1}–${resultPage * resultPageSize + options.length} of ${summary.options.length}`);
      $('#vote-results-list').querySelectorAll('.vote-rank').forEach((rank,index) => { rank.textContent = resultPage * resultPageSize + index + 1; });
    }
    $('#vote-results-note').textContent = details.join(' · ');
  }
  if (!reveal || !priorReveal) fitVoting();
  renderRunoffFlow(reveal);
}

function renderChoiceBoard(choices, peopleOnly, showingQueue) {
  const list = $(ribbon ? '#ribbon-named-choices' : '#overlay-named-choices');
  const board = list.parentElement;
  board.hidden = !showingQueue || (!peopleOnly && !choices.length);
  board.classList.toggle('people-board',peopleOnly);
  board.querySelector('.people-board-header').hidden = !peopleOnly;
  board.querySelector('.people-board-total').textContent = choices.length.toLocaleString();
  board.querySelector('.people-board-empty').hidden = !peopleOnly || choices.length > 0;
  list.hidden = choices.length === 0;
  const key = JSON.stringify([peopleOnly,choices]);
  if (list.dataset.choices === key) return;
  const motion = peopleOnly && !!list.dataset.choices && !reducedMotion.matches && !board.hidden;
  const existing = new Map([...list.children].map(row => [row.textContent,row]));
  const positions = new Map(motion ? [...existing.values()].map(row => [row,row.getBoundingClientRect()]) : []);
  const recent = peopleOnly ? choices.slice(-(ribbon ? 10 : wide ? 16 : 12)).reverse() : choices.slice(0,12);
  const rows = recent.map(choice => {
    const title = peopleOnly && choice.id?.startsWith('choice:') ? choice.id.slice(7) : choice.title;
    return (peopleOnly && existing.get(title)) || element('li',motion ? 'people-board-arrival' : null,title);
  });
  for (const [index,row] of rows.entries()) {
    if (row !== list.children[index]) list.insertBefore(row,list.children[index] ?? null);
  }
  while (list.children.length > rows.length) list.lastElementChild.remove();
  for (const row of rows) {
    const old = positions.get(row);
    if (!old) continue;
    row.getAnimations().find(animation => animation.id === 'people-shift')?.cancel();
    const next = row.getBoundingClientRect();
    if (old.x !== next.x || old.y !== next.y) row.animate([
      {translate:`${old.x-next.x}px ${old.y-next.y}px`},{translate:'0 0'}
    ],{id:'people-shift',duration:420,easing:'cubic-bezier(.16,1,.3,1)'});
  }
  if (!peopleOnly && choices.length > 12) list.append(element('li',null,`+${choices.length - 12} more`));
  list.dataset.choices = key;
}

function ribbonCard(item, fresh = false) {
  const card = element('div','ribbon-card ' + item.status);
  card.dataset.requestId = item.id;
  card.classList.toggle('ribbon-fresh',fresh && ribbonUpdated.has(item.id));
  const info = element('div','ribbon-info');
  info.append(element('strong',null,[item.movie?.title ?? item.query,item.movie?.year].filter(Boolean).join(' · ')),
    element('span','ribbon-status',statuses[item.status] ?? 'Checking'));
  if (item.reason) info.append(element('span','ribbon-reason',item.reason));
  card.title = info.textContent;
  card.append(poster(item.movie),info);
  return card;
}

function showRibbon(fresh = false) {
  ribbonMotion?.cancel();
  const viewport = $('.ribbon-viewport');
  if (viewport.hidden) return;
  const track = $('#ribbon-track');
  const group = element('div','ribbon-group');
  track.replaceChildren(group);
  const length = ribbonItems.length;
  if (!length) {
    group.append(element('p','ribbon-empty','Waiting for movie requests'));
    return;
  }
  const itemAt = offset => ribbonItems[(ribbonIndex + offset) % length];
  const first = ribbonCard(itemAt(0),fresh);
  group.append(first);
  const distance = first.offsetWidth + parseFloat(getComputedStyle(group).columnGap);
  const reduced = reducedMotion.matches;
  const scrolling = !reduced && length * distance - (distance - first.offsetWidth) > viewport.clientWidth;
  const windowSize = reduced ? Math.min(3,length) : scrolling ? Math.ceil(viewport.clientWidth / distance) + 2 : length;
  for (let index = 1; index < windowSize; index++) group.append(ribbonCard(itemAt(index),fresh && index < length));
  if (!scrolling) return;
  const speed = 34.5 * (1 + .4 * Math.min(1,Math.max(0,(length - 10) / 30)));
  const frames = Math.ceil(distance / speed * movieFrameRate);
  function scrollOne() {
    const motion = track.animate([{transform:'translateX(0)'},{transform:`translateX(-${distance}px)`}],
      {duration:frames / movieFrameRate * 1000,easing:`steps(${frames}, end)`,fill:'forwards'});
    ribbonMotion = motion;
    motion.onfinish = () => {
      if (ribbonMotion !== motion || motion.playState === 'idle') return;
      group.firstElementChild.remove();
      ribbonIndex = (ribbonIndex + 1) % length;
      group.append(ribbonCard(itemAt(windowSize - 1)));
      motion.cancel();
      scrollOne();
    };
  }
  scrollOne();
}

function renderRibbon(data) {
  $('#ribbon').hidden = data.phase === 'idle';
  if (data.phase === 'idle') {
    ribbonSeen.clear();
    ribbonUpdated.clear();
    ribbonKey = '';
    ribbonItems = [];
    ribbonIndex = 0;
    ribbonMotion?.cancel();
    return;
  }
  const poll = data.polls.at(-1);
  const peopleOnly = usesNames(data.rules);
  const stage = ['first','runoff','tiebreak'].includes(data.phase) && poll
    ? `${phases[data.phase]} · ${pollTime(poll.endTime)}` : peopleOnly && data.phase === 'collecting'
      ? 'Signups open' : phases[data.phase];
  $('#ribbon-stage').textContent = [data.demo ? 'Demo' : '',data.winner ? `Winner · ${data.winner}` : stage].filter(Boolean).join(' · ');
  if (peopleOnly) $('#ribbon-rules').hidden = true;
  else if (ribbonRules) renderRoundRules($('#ribbon-rules dl'),data.rules ?? {},data.demo);
  const items = [...data.requests].reverse();
  const key = JSON.stringify(items);
  if (key !== ribbonKey) {
    const changed = items.filter(item => ribbonSeen.size && ribbonSeen.get(item.id) !== JSON.stringify(item));
    const current = ribbonItems[ribbonIndex]?.id;
    const byId = new Map(items.map(item => [item.id,item]));
    ribbonUpdated = new Set(changed.map(item => item.id));
    // Bring every update to the front; retain the remaining rotation order through bursts.
    const orderedIds = [...new Set([...changed.map(item => item.id),...ribbonItems.map(item => item.id),...byId.keys()])];
    ribbonItems = orderedIds.filter(id => byId.has(id)).map(id => byId.get(id));
    ribbonIndex = changed.length ? 0 : Math.max(0,ribbonItems.findIndex(item => item.id === current));
    ribbonSeen = new Map(items.map(item => [item.id,JSON.stringify(item)]));
    ribbonKey = key;
    ribbonChangedAt = Date.now();
    showRibbon(changed.length > 0);
  } else if (reducedMotion.matches && Date.now() - ribbonChangedAt >= 6000 && items.length) {
    ribbonIndex = (ribbonIndex + Math.min(3,items.length)) % items.length;
    ribbonChangedAt = Date.now();
    showRibbon();
  }
}

function row(item) {
  const node = element('div','overlay-row ' + item.status);
  node.dataset.requestId = item.id;
  const info = element('div','overlay-info');
  const movie = item.movie;
  const title = [movie?.title ?? item.query,movie?.year,movie?.mediaType === 'tv' ? 'TV' : null].filter(Boolean).join(' · ');
  info.append(element('strong',null,title));
  if (item.reason) info.append(element('span','overlay-reason',item.reason));
  else if (item.status === 'looking') info.append(element('span',null,'Checking movie…'));
  node.title = [title,item.reason].filter(Boolean).join(' · ');
  node.append(poster(movie),info);
  return node;
}

function setColumns(lanes) {
  groups.forEach((group,index) => {
    group.list.style.setProperty('--list-columns',lanes[index]);
    group.list.classList.toggle('overlay-dense',lanes[index] >= 4);
    group.list.classList.toggle('overlay-compact',standardPanel && lanes[index] === 3);
    group.list.closest('section').style.setProperty('--section-span',wide ? lanes[index] : 1);
  });
  if (wide) columns.style.setProperty('--movie-columns',Math.max(1,lanes.reduce((sum,count)=>sum+count,0)));
}

function fitRequests() {
  if (ribbon) return;
  const shell = $('#overlay');
  if (shell.hidden) return;
  const bottomInset = parseFloat(getComputedStyle(document.body).paddingBottom) +
    parseFloat(getComputedStyle(shell).borderBottomWidth);
  const availableHeight = () => Math.max(60,innerHeight - columns.getBoundingClientRect().top - bottomInset);
  const height = availableHeight();
  columns.classList.remove('overlay-paged');
  const counts = groups.map(group => {
    group.stopPageMotion?.();
    group.pages = 0;
    group.page = undefined;
    group.list.style.minBlockSize = '';
    group.heading.dataset.page = '';
    for (const row of group.list.children) row.hidden = false;
    return group.list.closest('section').hidden ? 0 : group.list.children.length;
  });
  const minFont = 18;
  const base = wide ? Math.max(minFont,Math.min(30,columns.clientWidth / 65)) : minFont;
  const availableWidth = columns.clientWidth - 32;
  const standardLanes = Math.max(1,Math.min(3,Math.floor(availableWidth / 180)));
  const maxLanes = standardPanel ? standardLanes : Math.max(wide ? 3 : 1,Math.floor(availableWidth / 230));
  const candidates = Array.from({length:maxLanes},(_,i) => standardPanel ? maxLanes - i : i + 1);
  let best = null;
  for (const candidate of candidates) {
    const lanes = counts.map(count => count ? 1 : 0);
    if (wide) {
      for (let extra = lanes.filter(Boolean).length; extra < candidate; extra++) {
        const loads = counts.map((count,index) => count ? count / lanes[index] : 0);
        const largest = loads.indexOf(Math.max(...loads));
        lanes[largest]++;
      }
    } else {
      counts.forEach((count,index) => {
        lanes[index] = Math.max(1,Math.min(count,candidate));
      });
    }
    setColumns(lanes);
    let font = base;
    while (true) {
      columns.style.setProperty('--row-font',font + 'px');
      const measured = columns.getBoundingClientRect().height;
      if (measured <= height) {
        if (!best || font > best.font) best = {lanes,font};
        break;
      }
      if (font === minFont) break;
      font = Math.max(minFont,font * Math.min(.94,height / measured));
    }
    if (best?.font === base) break;
  }
  if (best) {
    setColumns(best.lanes);
    columns.style.setProperty('--row-font',best.font + 'px');
    return;
  }

  columns.classList.add('overlay-paged');
  const lanes = standardPanel ? standardLanes : Math.max(1,Math.floor(availableWidth / 250));
  setColumns(counts.map(count => Math.max(1,Math.min(count,lanes))));
  columns.style.setProperty('--row-font',minFont + 'px');
  const pagedGroups = groups.filter(group => !group.list.closest('section').hidden && group.list.firstElementChild?.matches('.overlay-row'));
  for (const group of pagedGroups) {
    group.lanes = lanes;
    group.totalRows = Math.ceil(group.list.children.length / lanes);
    Array.from(group.list.children).forEach((row,index) => { row.hidden = index >= lanes; });
  }
  const spareHeight = availableHeight() - columns.getBoundingClientRect().height;
  for (const group of pagedGroups) {
    group.rowHeight = group.list.firstElementChild.getBoundingClientRect().height;
    group.rowGap = parseFloat(getComputedStyle(group.list).rowGap);
  }
  allocateRequestPages(pagedGroups,spareHeight);
  showRequestPages();
}

function allocateRequestPages(groups,spareHeight) {
  // The first row of each section is already included in the measured height.
  // Find the smallest page limit that can fit every section at the same time.
  const extraHeight = (group, pages) =>
    (Math.ceil(group.totalRows / pages) - 1) * (group.rowHeight + group.rowGap);
  let maxPages = 1;
  while (groups.reduce((sum,group) => sum + extraHeight(group,maxPages),0) > Math.max(0,spareHeight)) maxPages++;
  for (const group of groups) {
    group.pages = Math.ceil(group.totalRows / Math.ceil(group.totalRows / maxPages));
    spareHeight -= extraHeight(group,group.pages);
  }
  for (const group of groups) {
    // Give sections room to use fewer pages whenever this does not displace another section.
    while (group.pages > 1) {
      const cost = extraHeight(group,group.pages - 1) - extraHeight(group,group.pages);
      if (cost > spareHeight) break;
      spareHeight -= cost;
      group.pages--;
    }
    const rows = Math.ceil(group.totalRows / group.pages);
    group.list.style.minBlockSize = rows * group.rowHeight + (rows - 1) * group.rowGap + 'px';
  }
}

function slideRequestPage(group) {
  const visibleRows = [...group.list.children].filter(row => !row.hidden);
  // Start below the entire viewing window, even when the outgoing page has fewer rows.
  const distance = group.list.parentElement.getBoundingClientRect().height + group.rowGap;
  const outgoing = group.list.cloneNode(false);
  outgoing.removeAttribute('id');
  outgoing.classList.add('overlay-page-outgoing');
  outgoing.setAttribute('aria-hidden','true');
  outgoing.append(...visibleRows.map(row => row.cloneNode(true)));
  group.list.after(outgoing);
  const fade = reducedMotion.matches;
  const timing = {duration:fade ? 160 : 1550,easing:'cubic-bezier(.45,0,.3,1)'};
  const still = {transform:'translateY(0)'};
  const exit = outgoing.animate(fade ? [{opacity:1},{opacity:0}] :
    [still,{transform:`translateY(-${distance}px)`}],timing);
  const enter = group.list.animate(fade ? [{opacity:0},{opacity:1}] :
    [{transform:`translateY(${distance}px)`},still],timing);
  group.stopPageMotion = () => {
    enter.cancel();
    exit.cancel();
    outgoing.remove();
    group.stopPageMotion = undefined;
  };
  exit.onfinish = group.stopPageMotion;
}

function showRequestPages() {
  const step = Math.floor((Date.now() - requestPageStarted) / 7000);
  for (const group of groups) {
    const {pages,totalRows,lanes} = group;
    if (!pages) continue;
    const page = step % pages;
    if (group.page === page) continue;
    if (group.page !== undefined && !document.hidden && group.list.animate) {
      group.stopPageMotion?.();
      slideRequestPage(group);
    }
    group.page = page;
    group.heading.dataset.page = pages > 1 ? `${page + 1} / ${pages}` : '';
    // Balance full rows across pages so the final page is not left with one row.
    const start = Math.ceil(page * totalRows / pages) * lanes;
    const end = Math.ceil((page + 1) * totalRows / pages) * lanes;
    Array.from(group.list.children).forEach((row,index) => { row.hidden = index < start || index >= end; });
  }
}

function renderMarbles(data) {
  const panel = $('#marbles-overlay');
  const names = data.marbles && usesNames(data.rules);
  const wasShowing = !panel.hidden;
  const active = data.marbles && !data.marbles.started && (data.phase === 'marbles' ||
    (names && (['collecting','reviewing'].includes(data.phase) || (data.phase === 'idle' && alwaysOn))));
  panel.hidden = !active;
  if (!active && !(data.marbles?.started || (data.marbles && data.phase === 'complete'))) return false;
  for (const selector of ['#standby','#overlay','#ribbon','#voting-overlay','#blind-booking-overlay']) $(selector).hidden = true;
  document.body.classList.remove('vote-active');
  ribbonMotion?.cancel();
  previous = ribbonKey = votingKey = '';
  if (!active) return true;
  const preceding = wasShowing ? marblesData : null;
  marblesData = data;
  const signup = data.phase === 'collecting';
  $('#marbles-overlay-title').textContent = data.demo ? 'Demo · Marbles on Stream' : 'Marbles on Stream';
  $('#marbles-overlay-stage').textContent = ({
    idle:'Signups opening soon', collecting:data.marbles.repeat ? 'Signups reopened · Existing racers stay in' : 'Signups open', reviewing:'Signups closed',
    marbles:'Race lineup ready'
  })[data.phase];
  $('#marbles-overlay-command').hidden = !signup;
  const count = data.marbles.racers ?? data.marbles.count;
  $('#marbles-overlay-count').textContent = count.toLocaleString();
  $('#marbles-count-label').textContent = names ? 'Signed up' : 'In the lineup';
  $('#marbles-overlay-lineup').hidden = !names || data.phase === 'idle';
  $('#marbles-empty').hidden = count > 0 || !signup;
  const confirmation = $('#marbles-already-in');
  const alreadyIn = names && signup && data.marbles.alreadyIn;
  const showConfirmation = alreadyIn && Date.now() - alreadyIn.at < 5500;
  confirmation.hidden = !showConfirmation;
  const copy = showConfirmation ? alreadyIn.name + ' is already in the race' : '';
  if (confirmation.textContent !== copy) confirmation.textContent = copy;
  const recent = $('#marbles-recent');
  if (!names || data.phase === 'idle') {
    recent.replaceChildren();
    return true;
  }
  const layout = getComputedStyle(recent);
  const columns = Number(layout.getPropertyValue('--marbles-columns'));
  const rowHeight = parseFloat(layout.gridAutoRows);
  const gap = parseFloat(layout.rowGap);
  const lineup = getComputedStyle($('#marbles-overlay-lineup'));
  const footer = parseFloat(lineup.paddingBottom) + parseFloat(lineup.borderBottomWidth) + 12;
  const available = innerHeight - recent.getBoundingClientRect().top - footer;
  const rows = ribbon ? 1 : Math.max(1,Math.floor((available + gap) / (rowHeight + gap)));
  const limit = rows * columns;
  const latest = data.marbles.recent.slice(-limit).reverse();
  const existing = [...recent.children];
  if (latest.length === existing.length && latest.every((name,index) => name === existing[index].textContent)) return true;
  const previousNames = new Set(preceding?.marbles.recent);
  const arrivals = new Set(preceding?.phase === 'collecting' && signup
    ? latest.filter(name => !previousNames.has(name)) : []);
  const animateMovement = arrivals.size > 0 && !reducedMotion.matches;
  const positions = new Map(animateMovement ? existing.map(item => [item,item.getBoundingClientRect()]) : []);
  const byName = new Map(existing.map(item => [item.textContent,item]));
  const elements = latest.map(name => byName.get(name) ?? element('li',null,name));
  for (const [index,item] of elements.entries()) {
    if (recent.children[index] !== item) recent.insertBefore(item,recent.children[index] ?? null);
  }
  while (recent.children.length > elements.length) recent.lastElementChild.remove();

  if (animateMovement) {
    for (const item of elements) item.getAnimations().find(animation => animation.id === 'marbles-shift')?.cancel();
    const moves = elements.map(item => {
      const previous = positions.get(item);
      const current = item.getBoundingClientRect();
      // Keep row changes vertical so names never slide across other columns.
      return {item, x:previous && previous.top === current.top ? previous.left - current.left : ribbon && !previous ? -14 : 0,
        y:previous ? previous.top - current.top : ribbon ? 0 : -10};
    });
    for (const {item,x,y} of moves) {
      if (!x && !y) continue;
      item.animate([{transform:'translate(' + x + 'px,' + y + 'px)'},{transform:'none'}],
        {id:'marbles-shift',duration:ribbon ? 300 : 420,easing:'cubic-bezier(.16,1,.3,1)'});
    }
  }
  for (const item of elements) {
    if (arrivals.has(item.textContent)) item.classList.add('recent-racer');
  }
  return true;
}

const marbleArtwork = element('div','marble-artwork');
marbleArtwork.setAttribute('aria-hidden','true');

function buildMarbleArtwork() {
  // Stable artwork keeps all OBS sources visually consistent after a refresh.
  let seed = 139;
  const random = () => {
    seed = (Math.imul(1664525,seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const glassColors = ['#3984fa','#25c1bb','#56b567','#bf72e8','#ee5444','#f5ac28','#dbe7ee','#ef802f'];
  const groups = ribbon ? [{kind:'track',count:22,minSize:9,maxSize:21}] : [
    {kind:'rim',count:38,minSize:33,maxSize:54,depth:-27},
    {kind:'rim',count:26,minSize:26,maxSize:46,depth:8},
    {kind:'rim',count:15,minSize:22,maxSize:38,depth:36},
    {kind:'fall',count:38,minSize:27,maxSize:56}
  ];
  for (const {kind,count,minSize,maxSize,depth} of groups) {
    if (staticMarbles && kind === 'fall') continue;
    for (let i = 0; i < count; i++) {
      const marble = element('span','art-marble art-marble-' + kind);
      const size = minSize + random() * (maxSize - minSize);
      const across = (i + random()) / count * 100;
      marble.style.setProperty('--glass',glassColors[Math.floor(random() * glassColors.length)]);
      marble.style.setProperty('--x',across + '%');
      marble.style.setProperty('--size',size.toFixed(1) + 'px');
      marble.style.setProperty('--angle',Math.round(random() * 300) + 'deg');
      if (depth !== undefined) marble.style.setProperty('--rim-depth',Math.round(depth + random() * 25) + 'px');
      if (kind === 'fall') {
        const duration = 7 + random() * 9;
        marble.style.setProperty('--duration',duration.toFixed(2) + 's');
        marble.style.setProperty('--delay',(-random() * duration).toFixed(2) + 's');
        marble.style.setProperty('--drift',Math.round(random() * 95 - 47) + 'px');
        marble.style.setProperty('--rest',Math.round(random() * 90 + 4) + '%');
      }
      marbleArtwork.append(marble);
    }
  }
}

function updateMarbleArtwork(data) {
  const active = !!data.marbles && !data.marbles.started && !wheelOnly &&
    (['collecting','reviewing','paused','marbles'].includes(data.phase) || (data.phase === 'idle' && alwaysOn));
  document.body.classList.toggle('overlay-marbles-theme',active);
  if (!active) {
    marbleArtwork.remove();
    return;
  }
  if (!marbleArtwork.childElementCount) buildMarbleArtwork();
  const compact = data.phase === 'marbles' || (usesNames(data.rules) && data.phase !== 'paused');
  const target = !ribbon ? document.body : data.phase === 'paused' ? $('#editing-overlay') : compact ? $('#marbles-overlay')
    : data.phase === 'idle' ? $('#standby') : $('#ribbon');
  if (marbleArtwork.parentElement !== target) target.prepend(marbleArtwork);
}

function alignMarbleArtwork() {
  if (ribbon || !marbleArtwork.isConnected) return;
  const panel = $('#marbles-overlay').hidden
    ? $('#editing-overlay:not([hidden]), #overlay:not([hidden]), #standby:not([hidden])')
    : $('.marbles-hero');
  if (!panel) return;
  const bounds = panel.getBoundingClientRect();
  const left = Math.max(0,bounds.left);
  const right = Math.min(document.documentElement.clientWidth,bounds.right);
  marbleArtwork.style.setProperty('--marble-left',left + 'px');
  marbleArtwork.style.setProperty('--marble-width',Math.max(0,right - left) + 'px');
}

const wheelBackdrop = element('div','wheel-backdrop');
wheelBackdrop.setAttribute('aria-hidden','true');
let wheelBackdropStarted = 0;

function alignRibbonWheelBackdrop() {
  if (!ribbon || !ribbonRules || !wheelBackdrop.isConnected) return;
  const panel = wheelBackdrop.parentElement;
  const rules = panel.querySelector('.ribbon-rules:not([hidden]), .standby-rules:not([hidden])');
  if (!rules?.offsetHeight) {
    wheelBackdrop.classList.remove('wheel-above-rules');
    return;
  }
  wheelBackdrop.style.setProperty('--wheel-rules-height',rules.offsetHeight + 'px');
  wheelBackdrop.style.setProperty('--wheel-rules-center',rules.offsetLeft + rules.offsetWidth / 2 + 'px');
  wheelBackdrop.classList.add('wheel-above-rules');
}

function updateWheelBackdrop(data) {
  const panel = !wheelOnly && data.phase !== 'paused' && wheelFinishLabel(data)
    ? $('#overlay:not([hidden]), #standby:not([hidden]), #ribbon:not([hidden]), #voting-overlay:not([hidden]), #blind-booking-overlay:not([hidden])')
    : null;
  if (panel === wheelBackdrop.parentElement) return;
  wheelBackdrop.parentElement?.classList.remove('has-wheel-backdrop');
  if (!panel) {
    wheelBackdrop.remove();
    wheelBackdropStarted = 0;
    return;
  }
  const now = performance.now();
  wheelBackdropStarted ||= now;
  wheelBackdrop.style.setProperty('--wheel-elapsed',Math.min(0,wheelBackdropStarted - now) + 'ms');
  panel.classList.add('has-wheel-backdrop');
  panel.prepend(wheelBackdrop);
}

function render(data) {
  updateMarbleArtwork(data);
  if (wheelOnly || inlineWheel) renderWeightedWheel($('#overlay-wheel'),data,wheelOnly ? wheelSound : undefined);
  if (enableWheelSound) enableWheelSound.hidden = !wheelOnly || showcase || params.has('preview') ||
    params.has('silent') || data.phase !== 'wheel' || wheelSound.isPlaying();
  if (wheelOnly) {
    $('#overlay-wheel-standby').hidden = !!data.marbles?.started || !alwaysOn || !$('#overlay-wheel').hidden;
    return;
  }
  const trailerBreak = data.phase === 'trailers';
  const editing = data.phase === 'paused' || trailerBreak;
  $('#editing-overlay').hidden = !editing;
  if (editing) {
    const [title,detail] = $('#editing-overlay h1').querySelectorAll('span');
    title.textContent = trailerBreak ? data.sfb7?.kind === 'runoff' ? 'Runoff trailer break' : 'SFB7 trailer break' : 'Pause your suggestions,';
    detail.textContent = trailerBreak ? data.sfb7?.kind === 'runoff' ? 'Runoff starts after trailer review or playback' : 'Final vote after the trailers' : 'editing rules!';
    $('#editing-overlay').classList.toggle('sfb7-break',trailerBreak);
    for (const selector of ['#standby','#overlay','#ribbon','#voting-overlay','#blind-booking-overlay','#marbles-overlay']) $(selector).hidden = true;
    ribbonMotion?.cancel();
    ribbonKey = '';
    previous = '';
    votingKey = '';
    return;
  }
  const peopleOnly = usesNames(data.rules);
  if (renderMarbles(data)) return;
  const mediaMode = data.rules?.mediaMode ?? 'movie';
  const commands = requestCommands(data.rules,data.tvRequestCommand);
  const requestLabel = peopleOnly ? 'Join the ballot in DGG chat' : mediaMode === 'tv' ? 'Request a TV show in DGG chat' :
    mediaMode === 'mixed' ? 'Request a movie or TV show in DGG chat' : 'Request a movie in DGG chat';
  renderRoundContext(data,peopleOnly,mediaMode);
  renderRequestCommands(commands);
  const blindRequests = data.blindCounts && (['collecting','reviewing'].includes(data.phase) || (data.phase === 'idle' && alwaysOn));
  $('#blind-booking-overlay').hidden = !blindRequests;
  if (blindRequests) {
    for (const selector of ['#standby','#overlay','#ribbon','#voting-overlay']) $(selector).hidden = true;
    const {submitted,approved} = data.blindCounts;
    const meter = $('#blind-approval-progress');
    renderApprovalProgress(meter,data,approved);
    $('#blind-booking-counts').textContent = [data.phase === 'reviewing' ? 'Suggestions closed' : '',`${submitted} submitted`,meter.hidden ? `${approved} approved` : ''].filter(Boolean).join(' · ');
    $('#blind-booking-command-label').textContent = requestLabel;
    $('#blind-booking-command').hidden = data.phase !== 'collecting';
    $('#blind-booking-standby').hidden = data.phase !== 'idle';
    const rules = $('#blind-booking-rules');
    if (ribbon && ribbonRules) renderRoundRules(rules.querySelector('dl'),data.rules,data.demo);
    ribbonMotion?.cancel();
    votingKey = '';
    return;
  }
  if (data.phase === 'wheel') {
    for (const selector of ['#standby','#overlay','#ribbon','#voting-overlay']) $(selector).hidden = true;
    ribbonMotion?.cancel();
    votingKey = '';
    return;
  }
  const choices = data.marbles ? data.marbles.recent.map(title => ({title})) : data.choices ?? [];
  const showingQueue = ['collecting','reviewing'].includes(data.phase);
  const choiceVisible = data.includeConductorsChoice && showingQueue;
  renderChoiceBoard(choices,peopleOnly && !data.marbles,showingQueue);
  const choiceKey = JSON.stringify(choices);
  showConductorsChoice($('#overlay-choice-card'),choiceVisible && !ribbon,!!data.marbles,{showDetail:!!data.marbles});
  showConductorsChoice($('#ribbon-choice-card'),choiceVisible && ribbon,!!data.marbles,{stacked:true});
  const standby = alwaysOn && data.phase === 'idle';
  $('#standby').hidden = !standby;
  if (standby) {
    const intro = $('.standby-intro');
    const key = JSON.stringify(commands);
    if (intro.dataset.command !== key) {
      intro.dataset.command = key;
      const command = element('code',null,commands[0].name);
      if (commands.length === 2) {
        intro.replaceChildren('Once setup is ready, send ',command,' for movies or ',element('code',null,commands[1].name),
          ' for TV shows. Include a title or IMDb link.');
      } else intro.replaceChildren(peopleOnly ? 'Once signups open, type ' : 'Once setup is ready, send ',command,
        peopleOnly ? ' by itself in DGG chat. The winner picks what to watch.' : ' with a title or IMDb link in DGG chat.');
    }
    $('#standby-count-label').textContent = peopleOnly ? 'Viewers joined' : 'Approved so far';
    $('#standby-approved').textContent = peopleOnly ? choices.length : data.requests.filter(movie => movie.status === 'approved').length;
    if (peopleOnly) $('.standby-rules').hidden = true;
    else renderRoundRules($('.standby-rules dl'),data.rules ?? {},data.demo);
    const duration = data.marbles ? null : data.rules?.pollSettings?.[0]?.duration;
    $('#standby-duration').closest('div').hidden = duration == null;
    $('#standby-duration').textContent = duration == null ? '' : `${duration} min`;
  }
  const voting = !['idle','collecting'].includes(data.phase) &&
    (data.polls.length > 0 || data.phase.startsWith('publishing') || data.phase === 'publish-error');
  document.body.classList.toggle('vote-active',voting);
  $('#voting-overlay').hidden = !voting;
  if (voting) {
    requestPageStarted = 0;
    previous = '';
    $('#overlay').hidden = true;
    $('#ribbon').hidden = true;
    ribbonMotion?.cancel();
    renderVoting(data);
    return;
  }
  votingKey = '';
  const approvalCount = data.requests.filter(item => item.status === 'approved').length;
  if (ribbon) {
    renderApprovalProgress($('#ribbon-approval-progress'),data,approvalCount);
    $('#ribbon-command').hidden = data.phase !== 'collecting';
    $('.ribbon-viewport').hidden = peopleOnly;
    renderRibbon(data);
    return;
  }
  $('#overlay').hidden = data.phase === 'idle';
  if (data.phase === 'idle') { requestPageStarted = 0; previous = ''; return; }
  const poll = data.polls.at(-1);
  const title = data.winner ? 'Winner · ' + data.winner
    : peopleOnly ? 'People’s choices'
    : data.rules?.mediaMode === 'tv' ? 'TV requests'
      : data.rules?.mediaMode === 'mixed' ? 'Movie and TV requests' : 'Movie requests';
  $('#overlay-title').textContent = data.demo ? 'Demo · ' + title : title;
  const collecting = data.phase === 'collecting';
  renderApprovalProgress($('#overlay-approval-progress'),data,approvalCount);
  $('#overlay-command').hidden = data.phase !== 'collecting';
  $('#overlay-command').setAttribute('aria-label',requestLabel);
  $('#overlay-command p').textContent = requestLabel;
  $('.overlay-example').hidden = peopleOnly || mediaMode !== 'movie';
  $('#overlay-poll-title').hidden = collecting || !poll;
  $('#overlay-poll-title').textContent = poll?.title ?? '';
  $('#overlay-rules').hidden = !data.rules || peopleOnly;
  if (data.rules && !peopleOnly) renderRoundRules($('#overlay-rules dl'),data.rules,data.demo);
  columns.hidden = peopleOnly;
  $('#overlay-stage').textContent = ['first','runoff','tiebreak'].includes(data.phase) && poll
    ? pollTime(poll.endTime) : collecting && peopleOnly ? 'Signups open' : phases[data.phase];

  const approved = data.requests.filter(item => item.status === 'approved');
  const pending = data.requests.filter(item => ['pending','looking'].includes(item.status)).reverse();
  const rejected = data.requests.filter(item => item.status === 'rejected').reverse();
  const key = JSON.stringify([approved,pending,rejected,data.phase,data.rules,choiceVisible,choiceKey,innerWidth,innerHeight]);
  if (key === previous) { showRequestPages(); return; }
  if (!previous || !requestPageStarted) requestPageStarted = Date.now();
  previous = key;
  $('#overlay-count').textContent = approved.length;
  $('#review-heading').textContent = 'In review · ' + pending.length;
  $('#rejected-heading').textContent = 'Rejected · ' + rejected.length;
  document.body.classList.toggle('overlay-busy',data.requests.length > 12);
  [approved,pending,rejected].forEach((items,index) => {
    const group = groups[index];
    group.list.closest('section').hidden = !items.length && data.requests.length > 12;
    group.list.replaceChildren(...(items.length ? items.map(row) : [element('p','overlay-empty',group.empty)]));
  });
  fitRequests();
}

window.addEventListener('resize',fitRequests);
window.addEventListener('resize',fitVoting);
window.addEventListener('resize',() => {
  if (marblesData && !$('#marbles-overlay').hidden) renderMarbles(marblesData);
  alignMarbleArtwork();
});
if (ribbon) {
  const ribbonViewport = $('.ribbon-viewport');
  let ribbonWidth = 0;
  new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;
    if (width === ribbonWidth) return;
    ribbonWidth = width;
    if (width > 0 && !$('#ribbon').hidden && !ribbonViewport.hidden) showRibbon();
  }).observe(ribbonViewport);
}
if (ribbon && ribbonRules) {
  const rulesResize = new ResizeObserver(alignRibbonWheelBackdrop);
  rulesResize.observe($('#ribbon-rules'));
  rulesResize.observe($('.standby-rules'));
}
reducedMotion.addEventListener('change',() => { if (ribbon && !$('#ribbon').hidden) showRibbon(); });
document.fonts.ready.then(fitRequests);
document.fonts.ready.then(fitVoting);
const showcaseStorageKey = 'booth-overlay-showcase';
async function refreshFrame() {
  try {
    const query = showcase ? sessionStorage.getItem(showcaseStorageKey) ?? '' : null;
    const data = showcase ? await request('/api/showcase?' + query) : (await readOverlayState()).value;
    if (showcase && query !== (sessionStorage.getItem(showcaseStorageKey) ?? '')) return;
    if (sfb7Main) document.body.hidden = !sfb7UsesMainLayout(data);
    render(data);
    alignMarbleArtwork();
    updateWheelBackdrop(data);
    alignRibbonWheelBackdrop();
  }
  catch {
    updateMarbleArtwork({});
    updateWheelBackdrop({});
    for (const selector of ['#standby','#overlay','#ribbon','#voting-overlay','#overlay-wheel','#overlay-wheel-standby','#blind-booking-overlay','#editing-overlay','#marbles-overlay']) $(selector).hidden = true;
  }
}
if (showcase) window.addEventListener('storage',event => {
  if (event.key === showcaseStorageKey) void refreshFrame();
});
async function refresh() {
  await refreshFrame();
  setTimeout(refresh,1000);
}
refresh();
