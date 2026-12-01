import {$, element, phases, pollTime, poster, renderResultRows, renderRoundRules, request, runoffTally, statuses} from './shared.js';
import {conductorsChoice, mediaModes, renderApprovalProgress, renderWeightedWheel, requestCommands, showConductorsChoice} from './shared.js';

const params = new URLSearchParams(location.search);
const ribbonRules = params.has('ribbon_rules');
const style = params.get('style') || (ribbonRules ? 'ribbon' : null);
const wheelOnly = style === 'wheel';
const inlineWheel = params.get('wheel') === 'inline';
const alwaysOn = params.has('always_on');
const wideGlass = style === 'wide_glass';
const wide = style === '1080p' || wideGlass;
const standardPanel = style === null || style === 'default' || style === 'glass';
const ribbon = style === 'ribbon' || style === 'ticker';

document.body.classList.toggle('overlay-ribbon',ribbon);
document.body.classList.toggle('overlay-ribbon-rules',ribbon && ribbonRules);
document.body.classList.toggle('overlay-glass',style === 'glass' || wideGlass);
document.body.classList.toggle('overlay-wide-glass',wideGlass);
document.body.classList.toggle('overlay-wide',wide);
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

function renderRoundContext(data, peopleOnly, mediaMode) {
  const media = peopleOnly ? 'People’s choices' : mediaModes[mediaMode] ?? mediaModes.movie;
  const finish = data.rules?.wheelAfter;
  let wheelLabel = '';
  if (data.phase !== 'complete' && !data.polls.some(poll => poll.headToHead)) {
    if (finish === 'second') wheelLabel = 'Wheel after ranked vote';
    else if (finish === 'first' || data.polls[0]?.demoWheel) wheelLabel = 'Wheel after first vote';
  }
  for (const list of contextLists) {
    const placement = list.dataset.roundContext;
    const mediaAlreadyShown = placement === 'heading' || (!peopleOnly && mediaMode === 'mixed' && (
      (placement === 'standby' && data.tvRequestCommand) || (placement === 'blind' && data.phase === 'collecting')
    ));
    const label = mediaAlreadyShown ? '' : media;
    const key = `${label}|${wheelLabel}`;
    list.hidden = key === '|';
    if (list.dataset.context === key) continue;
    list.dataset.context = key;
    list.replaceChildren(...[label && element('li',null,label),
      wheelLabel && element('li','round-context-wheel',wheelLabel)].filter(Boolean));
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
  if (ribbon && !results.hidden) {
    const count = resultList.children.length;
    resultList.style.setProperty('--result-count',Math.max(1,count));
    resultList.style.setProperty('--recap-poster-width',count <= 4 ? '64px' : count <= 6 ? '48px' : '32px');
  } else if (!results.hidden && !$('#voting-overlay').hidden) {
    const count = resultList.children.length;
    const columns = count > 6 && results.clientWidth >= 480 ? 2 : 1;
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

function renderVoting(data) {
  const roundName = index => data.polls[index]?.headToHead ? 'Head-to-head' : index === 1 && data.polls[index]?.type === 'ranked_choice' ? 'Ranked vote' : roundNames[index];
  const poll = data.polls.at(-1);
  const complete = data.phase === 'complete';
  const waiting = data.phase.startsWith('publishing') || data.phase === 'publish-error';
  const activePoll = !complete && !waiting && !poll?.results ? poll : null;
  const finished = data.polls.findLast(poll => poll.results);
  const index = Math.max(0,data.polls.length - 1);
  const now = Date.now();
  const remaining = activePoll ? Math.max(0,activePoll.endTime * 1000 - now) : 0;
  const recapUntil = finished ? (finished.closedAt ?? finished.endTime * 1000) +
    (data.demo ? demoRecapDuration : recapDuration) : 0;
  const showRecap = ribbon && !complete && now < recapUntil;
  const resultRound = data.polls.indexOf(finished);
  const resultPageSize = ribbon ? Infinity : wide ? 12 : 8;
  const resultAge = finished ? Math.max(0,now - (finished.closedAt ?? finished.endTime * 1000)) : 0;
  const tallies = finished?.results.tallies ?? [];
  const tallyDuration = showRecap && tallies.length
    ? Math.min(5000,(recapUntil - (finished.closedAt ?? finished.endTime * 1000)) / tallies.length) : 5000;
  const frames = tallies.flatMap((tally,index) => Array.from({length:Math.max(1,Math.ceil(tally.options.length / resultPageSize))},(_,page) => ({index,page})));
  const frame = frames.length ? frames[Math.floor(resultAge / tallyDuration) % frames.length] : null;
  const summary = frame ? runoffTally(finished.results,frame.index) : finished?.results;
  const resultPages = Math.max(1,Math.ceil((summary?.options.length ?? 0) / resultPageSize));
  const resultPage = frame?.page ?? Math.floor(resultAge / 8000) % resultPages;
  const tallyLabel = frame ? `Round ${frame.index + 1} of ${tallies.length}${frame.index === tallies.length - 1 ? ' · Final tally' : ''}` : '';
  const resultHeading = [roundName(resultRound) + ' results',tallyLabel].filter(Boolean).join(' · ');
  $('#vote-clock-wrap').hidden = !activePoll;
  $('#vote-clock').textContent = remaining ? pollTime(activePoll.endTime) : '0:00';
  $('#vote-clock-label').textContent = remaining ? showRecap ? `${roundName(index)} open` : 'Voting closes in' : 'Counting votes';
  $('#vote-clock-wrap').classList.toggle('vote-clock-ending',remaining > 0 && remaining <= 30000);
  const status = data.phase === 'publish-error' ? 'Waiting for the host to resume voting.' :
    activePoll && !remaining ? 'Waiting for final results…' :
    showRecap && waiting ? 'Opening the next vote…' : '';
  $('#vote-status').textContent = status;
  $('#vote-status').hidden = !status;
  const key = JSON.stringify([data.phase,data.demo,data.polls,data.winner,data.winners,showRecap,resultPage,frame?.index]);
  if (key === votingKey) return;
  votingKey = key;
  const winners = data.winners?.length ? data.winners : complete && data.winner ? [{title:data.winner}] : [];
  document.body.classList.toggle('vote-blind-ballot',!!data.rules?.blindBooking && !complete);
  document.body.classList.toggle('vote-many-winners',winners.length > 2);
  document.body.classList.toggle('vote-shared-winner',winners.length > 1);
  document.body.classList.toggle('vote-has-winner',complete && winners.length > 0);
  document.body.classList.toggle('vote-complete',complete);
  document.body.classList.toggle('vote-has-results',!!finished);
  document.body.classList.toggle('vote-large-results',(finished?.results.options.length ?? 0) > 8);
  document.body.classList.toggle('vote-recap',showRecap);
  document.body.classList.toggle('vote-runoff-tally',!!frame);
  $('#vote-phase').textContent = [data.demo ? 'Demo' : '',showRecap ? resultHeading :
    complete ? winners.length > 1 ? 'Shared result' : winners.length ? 'Winner announced' : 'Voting complete' :
    data.phase === 'publish-error' ? 'Vote paused' : waiting ? 'Opening the vote…' : roundName(index)].filter(Boolean).join(' · ');
  $('#vote-title').hidden = showRecap || (complete && winners.length > 0) || (waiting && !poll);
  $('#vote-title').textContent = complete ? 'No winner this round' : poll?.title ?? '';
  $('#vote-link').hidden = !activePoll || data.demo;
  if (activePoll && !data.demo) {
    $('#vote-link').href = 'https://dinkdonk.mov/poll/'+activePoll.id;
    $('#vote-link').textContent = 'dinkdonk.mov/poll/'+activePoll.id;
  }
  $('#vote-winner').hidden = !complete || !winners.length;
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
  $('#vote-current').hidden = showRecap || complete || !poll || !!poll.results;
  const movies = poll?.movies ?? poll?.ids.map(id => data.requests.find(item => String(item.movie?.id) === String(id))?.movie ?? {id,title:'Movie'}) ?? [];
  $('#vote-options').style.setProperty('--ballot-count',Math.max(1,movies.length));
  document.body.classList.toggle('vote-large-ballot',movies.length > 8);
  $('#vote-options').replaceChildren(...movies.map(movie => {
    const node = element('div','vote-option');
    const info = element('div');
    info.append(element('strong',null,movie.title),element('span',null,movie.clue ?? movie.year ?? ''));
    if (data.rules?.blindBooking) {
      node.classList.add('blind-booking-option');
      node.append(info);
      return node;
    }
    const artwork = poster(movie);
    const image = artwork.querySelector('img');
    if (image) image.src = image.src.replace('image.tmdb.org/t/p/w92/','image.tmdb.org/t/p/w342/');
    node.append(artwork,info);
    node.title = [movie.title,movie.year].filter(Boolean).join(' · ');
    return node;
  }));
  $('#vote-results').hidden = ribbon ? !showRecap && !(complete && finished) : !finished;
  if (showRecap) {
    const advancingIds = resultRound === 0 || summary.advanced?.length ? summary.advanced : summary.leaders;
    const advances = new Set((advancingIds ?? []).map(String));
    const finalists = summary.options.filter(movie => advances.has(String(movie.id)));
    const runnersUp = resultRound === 0
      ? summary.options.filter(movie => !advances.has(String(movie.id))).slice(0,2) : [];
    const options = frame ? summary.options : [...finalists,...runnersUp];
    $('#vote-results-heading').textContent = resultHeading;
    $('#vote-results-list').style.setProperty('--result-count',Math.max(1,options.length));
    renderResultRows($('#vote-results-list'),{...summary,options},frame ? '' : 'Didn’t advance');
  } else if (finished && (!ribbon || complete)) {
    const round = resultRound;
    $('#vote-results-heading').textContent = resultHeading;
    const options = resultPages > 1 ? summary.options.slice(resultPage * resultPageSize,(resultPage + 1) * resultPageSize) : summary.options;
    renderResultRows($('#vote-results-list'),{...summary,options});
    const details = [];
    if (finished.results.voters != null) details.push(`${finished.results.voters} voters`);
    if (summary.instantRunoff) details.push('Last recorded tally per movie');
    if (round === 0 && finished.results.advanced.length) details.push(`${finished.results.advanced.length} advance`);
    if (!finished.results.options.some(movie => movie.votes > 0)) details.push('No votes were cast');
    if (resultPages > 1) {
      details.push(`Results ${resultPage * resultPageSize + 1}–${resultPage * resultPageSize + options.length} of ${summary.options.length}`);
      $('#vote-results-list').querySelectorAll('.vote-rank').forEach((rank,index) => { rank.textContent = resultPage * resultPageSize + index + 1; });
    }
    $('#vote-results-note').textContent = details.join(' · ');
  }
  fitVoting();
}

function showRibbon(fresh = false) {
  ribbonMotion?.cancel();
  if ($('.ribbon-viewport').hidden) return;
  const track = $('#ribbon-track');
  const group = element('div','ribbon-group');
  const items = reducedMotion.matches
    ? ribbonItems.slice(ribbonIndex,ribbonIndex + 3) : ribbonItems;
  for (const item of items) {
    const card = element('div','ribbon-card ' + item.status);
    card.dataset.requestId = item.id;
    card.classList.toggle('ribbon-fresh',fresh && ribbonUpdated.has(item.id));
    const info = element('div','ribbon-info');
    info.append(element('strong',null,[item.movie?.title ?? item.query,item.movie?.year].filter(Boolean).join(' · ')),
      element('span','ribbon-status',statuses[item.status] ?? 'Checking'));
    if (item.reason) info.append(element('span','ribbon-reason',item.reason));
    card.title = info.textContent;
    card.append(poster(item.movie),info);
    group.append(card);
  }
  if (!items.length) group.append(element('p','ribbon-empty','Waiting for movie requests'));
  track.replaceChildren(group);
  const distance = group.getBoundingClientRect().width + 16;
  if (!reducedMotion.matches && distance > $('.ribbon-viewport').clientWidth) {
    const clone = group.cloneNode(true);
    clone.setAttribute('aria-hidden','true');
    clone.querySelectorAll('.ribbon-fresh').forEach(node => node.classList.remove('ribbon-fresh'));
    track.append(clone);
    // Quantize motion to movie frames without running a JavaScript frame loop.
    const fps = 24000 / 1001;
    const speed = 34.5 * (1 + .4 * Math.min(1,Math.max(0,(items.length - 10) / 30)));
    const frames = Math.ceil(distance / speed * fps);
    ribbonMotion = track.animate([{transform:'translateX(0)'},{transform:`translateX(-${distance}px)`}],
      {duration:frames / fps * 1000,iterations:Infinity,easing:`steps(${frames}, end)`});
  }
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
  const peopleOnly = data.rules?.ballotMode === 'people';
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
  } else if (!items.length) showRibbon();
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

function render(data) {
  if (wheelOnly || inlineWheel) renderWeightedWheel($('#overlay-wheel'),data);
  if (wheelOnly) {
    $('#overlay-wheel-standby').hidden = !alwaysOn || !$('#overlay-wheel').hidden;
    return;
  }
  const editing = data.phase === 'paused';
  $('#editing-overlay').hidden = !editing;
  if (editing) {
    for (const selector of ['#standby','#overlay','#ribbon','#voting-overlay','#blind-booking-overlay']) $(selector).hidden = true;
    ribbonMotion?.cancel();
    ribbonKey = '';
    previous = '';
    votingKey = '';
    return;
  }
  const peopleOnly = data.rules?.ballotMode === 'people';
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
  const choices = data.choices ?? [];
  const showingQueue = ['collecting','reviewing'].includes(data.phase);
  const choiceVisible = data.includeConductorsChoice && showingQueue;
  const list = $(ribbon ? '#ribbon-named-choices' : '#overlay-named-choices');
  const choiceKey = JSON.stringify(choices);
  list.hidden = !showingQueue || !choices.length;
  if (list.dataset.choices !== choiceKey) {
    list.dataset.choices = choiceKey;
    list.replaceChildren(...choices.slice(0,12).map(choice => element('li',null,choice.title)));
    if (choices.length > 12) list.append(element('li',null,`+${choices.length - 12} more`));
  }
  showConductorsChoice($('#overlay-choice-card'),choiceVisible && !ribbon);
  showConductorsChoice($('#ribbon-choice-card'),choiceVisible && ribbon);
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
    const duration = data.rules?.pollSettings?.[0]?.duration;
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
window.addEventListener('resize',() => { if (ribbon && !$('#ribbon').hidden) showRibbon(); });
reducedMotion.addEventListener('change',() => { if (ribbon && !$('#ribbon').hidden) showRibbon(); });
document.fonts.ready.then(fitRequests);
document.fonts.ready.then(fitVoting);
async function refresh() {
  try { render(await request('/api/overlay')); }
  catch {
    for (const selector of ['#standby','#overlay','#ribbon','#voting-overlay','#overlay-wheel','#overlay-wheel-standby','#blind-booking-overlay','#editing-overlay']) $(selector).hidden = true;
  }
  setTimeout(refresh,1000);
}
refresh();
