export const serverRevision = 23;
export const brandName = 'Conductor’s Booth';
export const mediaModes = {movie:'Movies only', mixed:'Movies and TV shows', tv:'TV shows only'};
export function requestCommands(rules, tvRequestCommand) {
  if (rules?.ballotMode === 'people') return [{name:'!rqchoice',hint:''}];
  const media = rules?.mediaMode;
  if (media === 'tv') return [{name:tvRequestCommand ? '!rqshow' : '!rqmovie',hint:'<show title or IMDb link>'}];
  if (media === 'mixed' && tvRequestCommand) return [{name:'!rqmovie',hint:'<movie title or IMDb link>'},
    {name:'!rqshow',hint:'<show title or IMDb link>'}];
  return [{name:'!rqmovie',hint:'<title or IMDb link>'}];
}
export const conductorsChoice = {id:'conductors-choice',title:'Conductors Choice',custom:true};
export const namedChoice = id => typeof id === 'string' && id.startsWith('choice:')
  ? {id,title:id.slice(7) + ' Choice',custom:true} : null;
export const textChoice = id => id === conductorsChoice.id ? conductorsChoice : namedChoice(id);
export function showConductorsChoice(container, visible) {
  container.hidden = !visible;
  if (visible && !container.firstChild) {
    const copy = element('div');
    copy.append(element('strong',null,conductorsChoice.title),element('small',null,'Added to the first ballot'));
    container.append(poster(conductorsChoice),copy);
  }
}
export const pollSharedDefaults = {resultState:'public', broadcast:true, randomize:true};
export const pollDefaults = [
  {title:'', type:'multi_choice', duration:3, maxOptions:6, maxPoints:null},
  {title:'', type:'instant_runoff', duration:2, maxOptions:6, maxPoints:null},
  {title:'', type:'single_choice', duration:2, maxOptions:6, maxPoints:null}
];
export const blindClueDefaults = {genre:true,runtime:true,score:true,language:true,certification:true,keywords:true,decade:false};
export function blindClueSettings(rules) {
  return Object.fromEntries(Object.entries(blindClueDefaults).map(([key,defaultValue]) => {
    const value = rules.blindClues?.[key] ?? (key === 'decade' ? rules.blindDecade : undefined);
    return [key,typeof value === 'boolean' ? value : defaultValue];
  }));
}
export const defaults = {
  mode: 'manual', genres: [], excludedGenres: [], genreMatch: 'any', runtime: null, months: null,
  from: '', to: '', zone: 'UTC', lowVotes: null, maxShowings: null, perPerson: 1, autoAt: null,
  yearFrom:null, yearTo:null, runoffSize:null, autoTiebreak:true, tiebreakMargin:0, mediaMode:'movie',
  pollShared:pollSharedDefaults, pollSettings:pollDefaults, ballotMode:'movies', wheelAfter:'off', wheelMode:'winner', wheelSize:null,
  blindBooking:false, blindClues:blindClueDefaults
};

export const wheelModes = {winner:'First spin wins',elimination:'Last one standing wins'};
export const wheelFinalistDefault = 7;
export const wheelWeight = (entry, mode) => mode === 'elimination' ? 1 / entry.votes : entry.votes;

export function runoffCount(ballotSize, override) {
  return override ?? (ballotSize < 15 ? 4 : 5);
}

export function headToHeadChoices(state) {
  if (state.polls.length !== 2 || (state.phase !== 'complete' && (state.phase !== 'wheel' || state.wheel?.startedAt != null))) return [];
  const options = state.polls[1].results?.options ?? [];
  return options.length >= 2 ? options.slice(0,2) : [];
}

export const $ = selector => document.querySelector(selector);

export function renderApprovalProgress(panel, state, approved, host = false) {
  const goal = Number(state.rules?.autoAt);
  const remaining = Math.max(0, goal - approved);
  const collecting = state.phase === 'collecting';
  panel.hidden = !goal || state.rules?.ballotMode === 'people' || (!collecting && !(host && state.phase === 'reviewing'));
  if (panel.hidden) return;
  const meter = panel.querySelector('progress');
  meter.max = goal;
  meter.value = Math.min(approved,goal);
  meter.setAttribute('aria-valuetext',`${approved} of ${goal} approvals`);
  panel.querySelector('strong').textContent = `${approved} / ${goal} approved`;
  const starts = state.demo ? 'starts the demo poll' : host && state.rules.pollShared.broadcast
    ? 'opens the poll and posts the link in DGG' : 'opens the poll';
  const detail = !collecting ? 'Auto-publish paused while suggestions are closed'
    : remaining === 0 ? (host ? 'Approval target reached' : 'Waiting for the poll to open')
      : remaining === 1 ? `Next approval ${starts}` : `${remaining} more to open the poll`;
  panel.querySelector('span').textContent = detail;
  panel.classList.toggle('approval-progress-close',collecting && remaining === 1);
}

export function releaseRange(rules) {
  if (rules.yearFrom && rules.yearTo) return `${rules.yearFrom}–${rules.yearTo}`;
  if (rules.yearFrom) return `${rules.yearFrom} onward`;
  if (rules.yearTo) return `Through ${rules.yearTo}`;
  return 'Any year';
}

export function renderRoundRules(list, rules, demo = false, showAll = false) {
  const include = rules.genres ?? [];
  const exclude = rules.excludedGenres ?? [];
  const entries = [];
  if (showAll) {
    entries.push(['Accept requests for', mediaModes[rules.mediaMode] ?? mediaModes.movie],
      ['Approval',rules.mode === 'auto' ? 'Automatic' : 'Manual review'],
      ['Publish',rules.autoAt ? `At ${rules.autoAt} approvals` : 'By button'],
      ...(rules.wheelAfter === 'first' ? [] : [[rules.wheelAfter === 'second' ? 'Ranked ballot spots' : 'Runoff spots',
        rules.runoffSize || (rules.wheelAfter === 'second' ? wheelFinalistDefault : '4 below 15, otherwise 5')]]),
      ...(rules.wheelAfter === 'second' ? [['Wheel spots',rules.wheelSize || 'All scored choices']] : []),
      ['DGG broadcast',demo ? 'Off (demo)' : rules.pollShared?.broadcast ? 'On' : 'Off']);
  }
  if (rules.yearFrom || rules.yearTo || showAll) entries.push(['Release years',releaseRange(rules)]);
  if (rules.perPerson || showAll) entries.push(['Approved per viewer',rules.perPerson || 'Unlimited']);
  if (include.length || showAll) {
    if (include.length || !exclude.length) entries.push(['Genres',include.join(', ') || 'Any genre']);
  }
  if (exclude.length) entries.push(['Genres',`NOT: ${exclude.join(', ')}`]);
  if (rules.runtime || showAll) entries.push(['Max runtime',rules.runtime ? `${rules.runtime} min` : 'Any']);
  if (rules.months || showAll) entries.push(['Rewatch gap',rules.months ? `${rules.months} months` : 'Off']);
  if (rules.months && rules.from && rules.to) {
    const zone = rules.zone?.split('/').at(-1).replaceAll('_',' ');
    entries.push(['Showing window',`${rules.from}–${rules.to} (${zone})`]);
  }
  if (rules.months && rules.lowVotes != null && rules.lowVotes !== '') {
    entries.push(['Exclude recent showings above',`${rules.lowVotes} watched votes in rating poll`]);
  }
  if (rules.maxShowings != null && rules.maxShowings !== '') entries.push(['Max past showings',rules.maxShowings]);
  if (!showAll) list.closest('section').hidden = entries.length === 0;
  const key = JSON.stringify(entries);
  if (list.dataset.rules === key) return;
  list.dataset.rules = key;
  list.replaceChildren(...entries.map(([label,value]) => {
    const item = element('div');
    item.append(element('dt',null,label),element('dd',null,value));
    return item;
  }));
}
export function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value != null) node.textContent = value;
  return node;
}

const wheelPegs = 24;
const wheelColors = ['#70412d','#245d61','#803944','#514578','#705327','#3d6545','#365675','#744c66'];

function wheelLabelLines(ctx, title, width, limit) {
  const words = title.trim().split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? line + ' ' + word : word;
    if (ctx.measureText(next).width <= width) {
      line = next;
    } else {
      if (line) lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= limit && lines.every(entry => ctx.measureText(entry).width <= width)) return lines;
}

function drawWheelTitle(ctx, title, index, middle, span) {
  const tangent = Math.tan(Math.min(span / 2,Math.PI / 3));
  const outer = 266;
  let layout;
  for (let font = 36; font >= 18 && !layout; font -= 2) {
    ctx.font = `750 ${font}px "Segoe UI", sans-serif`;
    for (const count of [1,2,3]) {
      const halfHeight = font * (count * .58 + .1);
      const inner = Math.max(58,(halfHeight + 5) / tangent);
      const width = Math.sqrt(outer ** 2 - halfHeight ** 2) - inner;
      if (width < font * 2.5) continue;
      const lines = wheelLabelLines(ctx,title,width,count);
      if (lines) {
        layout = {lines,font,inner};
        break;
      }
    }
  }
  if (!layout) {
    const font = 19;
    ctx.font = `750 ${font}px "Segoe UI", sans-serif`;
    const inner = Math.max(58,16 / tangent);
    const width = outer - inner;
    const chars = Array.from(title);
    while (chars.length && ctx.measureText(chars.join('').trimEnd() + '…').width > width) chars.pop();
    const label = chars.length >= 3 ? chars.join('').trimEnd() + '…' : String(index + 1);
    // Use the numbered odds key when the slice is physically too small for a title.
    const keyFont = Math.min(font,Math.floor(245 * tangent * 1.35));
    if (chars.length < 3 && keyFont < 12) return;
    layout = chars.length >= 3 ? {lines:[label],font,inner} : {lines:[label],font:keyFont,inner:225};
  }
  const flipped = middle > Math.PI;
  ctx.save();
  ctx.translate(300,300);
  ctx.rotate(middle - Math.PI / 2);
  if (flipped) ctx.rotate(Math.PI);
  ctx.font = `750 ${layout.font}px "Segoe UI", sans-serif`;
  ctx.fillStyle = '#fff5e7';
  ctx.textAlign = flipped ? 'right' : 'left';
  ctx.textBaseline = 'middle';
  const labelWidth = Math.max(...layout.lines.map(line => ctx.measureText(line).width));
  const halfHeight = layout.font * (layout.lines.length * .58 + .1);
  const rim = Math.sqrt(outer ** 2 - halfHeight ** 2);
  const inset = layout.inner + Math.max(0,(rim - layout.inner - labelWidth) / 2);
  const x = flipped ? -inset : inset;
  layout.lines.forEach((line,i) => ctx.fillText(line,x,(i - (layout.lines.length - 1) / 2) * layout.font * 1.13));
  ctx.restore();
}

export function renderWeightedWheel(panel, state, sound) {
  const wheel = state.wheel;
  const wasHidden = panel.hidden;
  panel.hidden = state.phase !== 'wheel' || !wheel;
  if (panel.hidden) return;
  const key = JSON.stringify(wheel);
  if (!wasHidden && panel.dataset.wheel === key) return;
  panel.dataset.wheel = key;
  const eliminating = wheel.mode === 'elimination';
  const targetId = eliminating ? wheel.targetId : wheel.winnerId;
  const total = wheel.entries.reduce((sum,entry) => sum + wheelWeight(entry,wheel.mode),0);
  const canvas = element('canvas','wheel-disc');
  canvas.width = canvas.height = 600;
  canvas.setAttribute('aria-hidden','true');
  const ctx = canvas.getContext('2d');
  const list = element('ol','wheel-odds');
  let angle = 0;
  let target = 0;
  wheel.entries.forEach((entry,index) => {
    const fraction = wheelWeight(entry,wheel.mode) / total;
    const span = fraction * 2 * Math.PI;
    const middle = angle + span / 2;
    if (entry.id === targetId) target = (1 - middle / (2 * Math.PI)) % 1;
    ctx.beginPath();
    ctx.moveTo(300,300);
    ctx.arc(300,300,293,angle - Math.PI / 2,angle + span - Math.PI / 2);
    ctx.closePath();
    const color = wheelColors[(entry.colorIndex ?? index) % wheelColors.length];
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = '#1f191d';
    ctx.lineWidth = 2;
    ctx.stroke();
    drawWheelTitle(ctx,entry.title,index,middle,span);
    angle += span;
    const item = element('li');
    const swatch = element('span','wheel-swatch');
    swatch.setAttribute('aria-hidden','true');
    swatch.style.backgroundColor = color;
    const number = element('span','wheel-number',`${index + 1}.`);
    number.setAttribute('aria-hidden','true');
    item.append(number,swatch,element('span',null,entry.title),
      element('strong',null,fraction < .001 ? '<0.1%' : `${(fraction * 100).toFixed(1)}%`));
    list.append(item);
  });
  for (let peg = 0; peg < wheelPegs; peg++) {
    const at = peg / wheelPegs * 2 * Math.PI;
    ctx.beginPath();
    ctx.arc(300 + 282 * Math.sin(at),300 - 282 * Math.cos(at),3.1,0,2 * Math.PI);
    ctx.fillStyle = '#eac280';
    ctx.fill();
  }
  const art = element('div','wheel-art');
  const pointer = element('span','wheel-pointer');
  pointer.setAttribute('aria-hidden','true');
  art.append(canvas,pointer);
  const copy = element('div','wheel-copy');
  const status = element('p','wheel-status',wheel.startedAt != null ? 'Get ready…' :
    wheel.lastEliminated ? `${wheel.lastEliminated} is out. ${wheel.entries.length} left.` : 'Ready to spin');
  status.setAttribute('role','status');
  const guide = eliminating ? `Each spin removes one title. More ${wheel.unit} means a lower chance of going out.` :
    `One spin picks the winner. More ${wheel.unit} means a bigger slice.`;
  const odds = element('p','wheel-odds-label',eliminating ? 'Chance of going out' : 'Chance of winning');
  list.setAttribute('aria-label',odds.textContent);
  copy.append(element('h2',null,wheelModes[wheel.mode] ?? wheelModes.winner),element('p','wheel-guide',guide),status,odds,list);
  panel.replaceChildren(art,copy);
  if (wheel.startedAt == null) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const initialTime = Date.now();
  const initialFrame = performance.now();
  const duration = wheel.endAt - wheel.startedAt;
  let lastPeg = 0;
  let lastBeat = -Infinity;
  let pointerMotion;
  function frame(timestamp) {
    if (!canvas.isConnected || panel.hidden) return;
    const elapsed = initialTime + timestamp - initialFrame - wheel.startedAt;
    const t = Math.max(0,Math.min(1,elapsed / duration));
    // Ease in for the release, then coast gently to the selected slice.
    const turns = (5 + target) * (1 - (1 - t) ** 4 * (1 + 4 * t));
    if (!reduced.matches || t === 1) canvas.style.transform = `rotate(${turns}turn)`;
    const peg = Math.floor(turns * wheelPegs);
    if (t > 0 && status.textContent === 'Get ready…') status.textContent = eliminating ? 'Spinning to eliminate…' : 'Spinning for the winner…';
    if (peg !== lastPeg && t < 1 && timestamp - lastBeat > 34) {
      lastBeat = timestamp;
      sound?.click();
      if (!reduced.matches) {
        pointerMotion?.cancel();
        pointerMotion = pointer.animate([{transform:'rotate(10deg)'},{transform:'rotate(0deg)'}],
          {duration:120,easing:'ease-out'});
      }
    }
    lastPeg = peg;
    if (t < 1) {
      requestAnimationFrame(frame);
    } else {
      const selectedIndex = wheel.entries.findIndex(entry => entry.id === targetId);
      const selected = wheel.entries[selectedIndex];
      art.classList.add('wheel-landed');
      list.children[selectedIndex]?.classList.add(eliminating ? 'wheel-eliminated' : 'wheel-selected');
      const survivor = eliminating && wheel.entries.length === 2 ? wheel.entries.find(entry => entry.id !== targetId) : null;
      status.textContent = survivor ? `${survivor.title} wins!` : selected ? `${selected.title} ${eliminating ? 'is out' : 'wins!'}` : 'Spin complete';
      if (elapsed - duration < 350) sound?.land(eliminating && !survivor);
    }
  }
  requestAnimationFrame(frame);
}

export function poster(movie) {
  const frame = element('span','poster');
  if (movie?.custom) {
    frame.classList.add('poster-choice');
    frame.append(element('span','mark'));
    frame.setAttribute('aria-hidden','true');
    return frame;
  }
  if (movie?.poster) {
    const image = element('img');
    image.src = movie.poster;
    image.alt = '';
    image.addEventListener('error', () => image.remove());
    frame.append(image);
  }
  return frame;
}

export function runoffTally(summary,index) {
  const tally = summary.tallies?.[index];
  if (!tally) return summary;
  const metadata = new Map(summary.options.map(movie => [movie.id,movie]));
  const final = index === summary.tallies.length - 1;
  const voteScale = summary.tallies[0].options.reduce((total,movie) => total + movie.votes,0);
  return {...summary,instantRunoff:false,voteScale,advanced:final ? summary.advanced : [],leaders:final ? summary.leaders : [],
    options:tally.options.map(({id,votes}) => ({...metadata.get(id),id,votes,
      eliminatedRound:tally.eliminated.includes(id) ? tally.number : null}))
      .sort((a,b) => b.votes - a.votes)};
}

export function renderResultRows(container,summary,otherLabel = '') {
  const maximum = Math.max(1,summary.voteScale ?? 0,...summary.options.map(option => option.votes));
  container.replaceChildren(...summary.options.map((movie,index) => {
    const row = element('li','vote-result');
    const advances = summary.advanced?.some(id => String(id) === String(movie.id));
    const leader = summary.leaders?.some(id => String(id) === String(movie.id));
    row.classList.toggle('is-advanced',advances || leader);
    row.classList.toggle('is-eliminated',!!movie.eliminatedRound);
    if (!summary.instantRunoff) row.style.setProperty('--result-width',`${movie.votes / maximum * 100}%`);
    const info = element('div','vote-result-info');
    const title = [movie.title,movie.year,movie.mediaType === 'tv' ? 'TV' : null].filter(Boolean).join(' · ');
    info.append(element('strong',null,title));
    const label = advances ? summary.advanceLabel ?? 'Advances' : leader ? summary.leaders.length > 1 ? 'Tied for first' : 'First place' :
      movie.eliminatedRound ? `Eliminated · round ${movie.eliminatedRound}` : otherLabel;
    if (label) info.append(element('span',null,label));
    const count = element('div','vote-result-count');
    count.append(element('strong',null,movie.votes),element('span',null,summary.instantRunoff
      ? `votes · R${movie.eliminatedRound ?? summary.roundCount}` : summary.unit));
    row.append(element('span','vote-rank',index+1),poster(movie),info,count);
    row.title = `${title} · ${movie.votes} ${summary.unit}${label ? ' · '+label : ''}`;
    return row;
  }));
}

export const statuses = {approved:'Approved', pending:'In review', looking:'Checking', rejected:'Rejected'};
export const phases = {idle:'Setup', collecting:'Taking requests', reviewing:'Suggestions closed', paused:'Suggestions paused', publishing:'Publishing', first:'First vote', wheel:'Weighted wheel',
  'publishing-runoff':'Publishing runoff', runoff:'Runoff', 'publishing-tiebreak':'Publishing tiebreaker',
  tiebreak:'Tiebreaker', 'publish-error':'Publication paused', complete:'Complete'};

export async function request(path, data) {
  const response = await fetch(path, data ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)} : {});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'The local server returned an error.');
  return result;
}

export function pollTime(endTime) {
  const remaining = Math.max(0, Math.ceil(endTime - Date.now() / 1000));
  return remaining ? `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2,'0')}` : 'Closed';
}
