export const serverRevision = 53;
export const movieFrameRate = 24000 / 1001;
export const movieFrameMs = 1000 / movieFrameRate;
export const brandName = 'Conductor’s Booth';
export const mediaModes = {movie:'Movies only', mixed:'Movies and TV shows', tv:'TV shows only'};
export const marblesModes = {off:'DinkDonk polls', sfb7:'SFB7 · Trailers and final vote', titles:'Marbles · Approved titles', play:'Marbles · !play signups'};
export const isSfb7 = rules => rules?.marblesMode === 'sfb7';
export const sfb7FirstVoteTypes = ['single_choice','multi_choice'];
export function sfb7FirstVoteType(rules) {
  const type = rules.sfb7FirstVoteType ?? rules.pollSettings?.[0]?.type;
  return sfb7FirstVoteTypes.includes(type) ? type : 'multi_choice';
}
export const sfb7ExactTiebreak = rules => rules.sfb7AutoTiebreak ?? rules.autoTiebreak ?? true;
export const sfb7UsesMainLayout = ({rules,phase,polls}) => isSfb7(rules) &&
  (['idle','collecting','reviewing','paused','publishing','runoff','tiebreak'].includes(phase) ||
    (phase === 'publish-error' && !polls.length));

const demoTrailerIds = {
  1091:'F2XmJFmDyb0', // The Thing
  348:'EI8fv1wWrQs', // Alien
  218:'nGrW-OR2uDk', // The Terminator
  680:'s7EdQ4FqbhY', // Pulp Fiction
  550:'dfeUzm6KF4g', // Fight Club
  27205:'Qwe6qXFTdgc' // Inception
};

export const sfb7TrailerId = (movie,demo) => movie?.youtube ?? (demo ? demoTrailerIds[movie?.id] : null);
export const isMarbles = rules => ['titles','play','choices'].includes(rules?.marblesMode);
export const allowsRunoffTrailers = rules => !isMarbles(rules) && !isSfb7(rules) &&
  rules?.ballotMode !== 'people' && !rules?.blindBooking && rules?.wheelAfter !== 'first';
export const activeTrailerRound = (phase,round) => phase === 'trailers' ||
  (phase === 'runoff' && round?.timing === 'during' && !!round.queue && !round.finished);
export function runoffTrailerMinutes(entries,configured = 2) {
  const seconds = entries.reduce((sum,entry) => {
    if (entry.skipTrailer || !entry.youtube) return sum;
    const selected = entry.sources?.find(option => option.video === entry.youtube);
    return sum + (selected?.durationSeconds ?? 120);
  },0);
  return Math.max(5,configured,Math.ceil((seconds + 60) / 60));
}
export const usesNames = rules => isMarbles(rules) ? rules.marblesMode !== 'titles' : rules?.ballotMode === 'people';
export const marblesConfirmationMs = 10_000;
export const peopleChoiceLimit = 50;
export function requestCommands(rules, tvRequestCommand) {
  if (isMarbles(rules) && usesNames(rules)) return [{name:'!play',hint:''}];
  if (usesNames(rules)) return [{name:'!rqchoice',hint:''}];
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
export function showConductorsChoice(container, visible, race = false, {stacked = false, showDetail = !stacked} = {}) {
  container.hidden = !visible;
  if (visible && (!container.firstChild || container.dataset.race !== String(race))) {
    container.replaceChildren();
    container.dataset.race = String(race);
    const copy = element('div');
    const title = element('strong',null,conductorsChoice.title);
    if (stacked) title.replaceChildren('Conductor’s',element('br'),'Choice');
    copy.append(title);
    if (showDetail) copy.append(element('small',null,race ? 'Added to the race' : 'Added to the first ballot'));
    container.append(poster(conductorsChoice),copy);
  }
}
export const pollSharedDefaults = {resultState:'public', broadcast:true, randomize:true};
export const pollDefaults = [
  {title:'', type:'multi_choice', duration:3, maxOptions:6, maxPoints:null},
  {title:'', type:'instant_runoff', duration:2, maxOptions:6, maxPoints:null},
  {title:'', type:'single_choice', duration:2, maxOptions:6, maxPoints:null}
];
export const peopleChoiceDefaults = {wheelAfter:'first',firstVoteType:'multi_choice',wheelSize:10};
export const blindClueDefaults = {genre:true,runtime:true,score:true,language:true,certification:true,keywords:true,decade:false};
export function blindClueSettings(rules) {
  return Object.fromEntries(Object.entries(blindClueDefaults).map(([key,defaultValue]) => {
    const value = rules.blindClues?.[key] ?? (key === 'decade' ? rules.blindDecade : undefined);
    return [key,typeof value === 'boolean' ? value : defaultValue];
  }));
}
export const defaults = {
  mode: 'manual', genres: [], excludedGenres: [], genreMatch: 'any', runtime: null, months: null,
  from: '', to: '', zone: 'UTC', lowVotes: null, maxShowings: null, perPerson: 1, autoAt: 20,
  yearFrom:null, yearTo:null, runoffSize:null, runoffTrailers:'off', autoTiebreak:true, tiebreakMargin:0, mediaMode:'movie',
  pollShared:pollSharedDefaults, pollSettings:pollDefaults, ballotMode:'movies', marblesMode:'off', sfb7Wildcards:1, wheelAfter:'off', wheelMode:'winner', wheelSize:null,
  blindBooking:false, blindClues:blindClueDefaults
};

export const wheelModes = {winner:'First spin wins',elimination:'Last one standing wins'};
export const wheelFinalistDefault = 7;
export function wheelSpinRange(mode,entries) {
  if (mode !== 'elimination') return [15_000,25_000];
  if (entries >= 6) return [2_500,3_600];
  if (entries > 2) return [4_500,6_500];
  return [13_000,18_000];
}
export const wheelWeight = (entry, mode) => mode === 'elimination' ? 1 / entry.votes : entry.votes;

export function wheelLandingTurn({entries,mode,targetId,winnerId}) {
  const selected = mode === 'elimination' ? targetId : winnerId;
  const index = entries.findIndex(entry => entry.id === selected);
  if (index < 0) return 0;
  const weights = entries.map(entry => wheelWeight(entry,mode));
  const total = weights.reduce((sum,weight) => sum + weight,0);
  const preceding = weights.slice(0,index).reduce((sum,weight) => sum + weight,0);
  return 1 - (preceding + weights[index] / 2) / total;
}

export function runoffCount(ballotSize, override) {
  return override ?? (ballotSize < 15 ? 4 : 5);
}

export function headToHeadChoices(state) {
  if (isSfb7(state.rules)) return [];
  if (state.polls.length !== 2 || (state.phase !== 'complete' && (state.phase !== 'wheel' || state.wheel?.startedAt != null))) return [];
  const options = state.polls[1].results?.options ?? [];
  return options.length >= 2 ? options.slice(0,2) : [];
}

export const $ = selector => document.querySelector(selector);

export function renderApprovalProgress(panel, state, approved, host = false) {
  const goal = Number(state.rules?.autoAt);
  const remaining = Math.max(0, goal - approved);
  const collecting = state.phase === 'collecting';
  panel.hidden = !goal || isMarbles(state.rules) || state.rules?.ballotMode === 'people' || (!collecting && !(host && state.phase === 'reviewing'));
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
  if (showAll && isMarbles(rules)) entries.push(['Round format',marblesModes[rules.marblesMode]]);
  if (showAll && !(isMarbles(rules) && usesNames(rules))) {
    entries.push(['Accept requests for', mediaModes[rules.mediaMode] ?? mediaModes.movie],
      ['Approval',rules.mode === 'auto' ? 'Automatic' : 'Manual review']);
    if (!isMarbles(rules)) entries.push(['Publish',rules.autoAt ? `At ${rules.autoAt} approvals` : 'By button'],
      ...(rules.wheelAfter === 'first' ? [] : [[rules.wheelAfter === 'second' ? 'Ranked ballot spots' : 'Runoff spots',
        rules.runoffSize || (rules.wheelAfter === 'second' ? wheelFinalistDefault : '4 below 15, otherwise 5')]]),
      ...(rules.wheelAfter === 'second' ? [['Wheel spots',rules.wheelSize || 'All scored choices']] : []),
      ['DGG broadcast',demo ? 'Off (demo)' : rules.pollShared?.broadcast ? 'On' : 'Off']);
  }
  if (!(isMarbles(rules) && usesNames(rules))) {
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
  }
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

export function createWheelAudio(enabled = () => true) {
  let wheelAudio;
  const sound = {
    click() {
      const at = wheelAudio?.currentTime ?? 0;
      wheelTone('triangle',740,240,at,.028,.075);
      wheelTone('sine',1900,1150,at,.013,.029);
    },
    land(eliminated) {
      const at = wheelAudio?.currentTime ?? 0;
      wheelTone('triangle',210,90,at,.13,.13);
      if (eliminated) {
        wheelTone('triangle',370,195,at + .045,.21,.08);
        return;
      }
      for (const [index,note] of [523.25,659.25,783.99,1046.5].entries()) {
        wheelTone('sine',note,note,at + .035 + index * .065,.34 - index * .035,.072);
      }
    }
  };
  function wheelTone(type,startHz,endHz,at,duration,volume) {
    if (!enabled() || wheelAudio?.state !== 'running') return;
    const voice = wheelAudio.createOscillator();
    const envelope = wheelAudio.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(startHz,at);
    voice.frequency.exponentialRampToValueAtTime(endHz,at + duration);
    envelope.gain.setValueAtTime(.0001,at);
    envelope.gain.exponentialRampToValueAtTime(volume,at + .004);
    envelope.gain.exponentialRampToValueAtTime(.0001,at + duration);
    voice.connect(envelope).connect(wheelAudio.destination);
    voice.onended = () => { voice.disconnect(); envelope.disconnect(); };
    voice.start(at);
    voice.stop(at + duration);
  }
  async function enable() {
    if (!enabled() || !globalThis.AudioContext) return;
    try {
      wheelAudio ??= new AudioContext();
      await wheelAudio.resume();
    } catch {
      // Audio may be unavailable in an embedded browser. The spin can still run.
    }
  }

  return {...sound,enable,isPlaying:() => wheelAudio?.state === 'running'};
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
  const wildcard = wheel.purpose === 'wildcard';
  const targetId = eliminating ? wheel.targetId : wheel.winnerId;
  const total = wheel.entries.reduce((sum,entry) => sum + wheelWeight(entry,wheel.mode),0);
  const startTurn = wheel.startTurn ?? 0;
  const canvas = element('canvas','wheel-disc');
  canvas.style.transform = `rotate(${startTurn}turn)`;
  canvas.width = canvas.height = 600;
  canvas.setAttribute('aria-hidden','true');
  const ctx = canvas.getContext('2d');
  const list = element('ol','wheel-odds');
  let angle = 0;
  wheel.entries.forEach((entry,index) => {
    const fraction = wheelWeight(entry,wheel.mode) / total;
    const span = fraction * 2 * Math.PI;
    const middle = angle + span / 2;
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
  const status = element('p','wheel-status',wheel.startedAt != null ? 'Spin starting…' :
    wheel.lastEliminated ? `${wheel.lastEliminated} is out. ${wheel.entries.length} left.` : 'Waiting for the host to spin');
  status.setAttribute('role','status');
  const guide = wildcard ? 'The wheel picks a finalist at random.' : eliminating
    ? `Each spin eliminates one choice. Choices with more ${wheel.unit} are more likely to stay in.`
    : `The wheel picks the winner. Choices with more ${wheel.unit} have better odds.`;
  const odds = element('p','wheel-odds-label',wildcard ? 'Chance of advancing' : eliminating ? 'Chance of going out' : 'Chance of winning');
  list.setAttribute('aria-label',odds.textContent);
  copy.append(element('h2',null,wildcard ? 'Wildcard selection' : wheelModes[wheel.mode] ?? wheelModes.winner),element('p','wheel-guide',guide),status,odds,list);
  panel.replaceChildren(art,copy);
  if (wheel.startedAt == null) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const initialTime = Date.now();
  const initialFrame = performance.now();
  const duration = wheel.endAt - wheel.startedAt;
  const quickElimination = eliminating && wheel.entries.length >= 6 && duration <= wheelSpinRange('elimination',wheel.entries.length)[1];
  const fullTurns = quickElimination ? Math.round(duration / 450) : Math.max(3,Math.round(duration / 1250));
  const landingTurn = wheelLandingTurn(wheel);
  const travel = fullTurns + ((landingTurn - startTurn + 1) % 1);
  let lastPeg = Math.floor(startTurn * wheelPegs);
  let lastVisualFrame = -1;
  let lastBeat = -Infinity;
  let pointerMotion;
  function frame(timestamp) {
    if (!canvas.isConnected || panel.hidden) return;
    const elapsed = initialTime + timestamp - initialFrame - wheel.startedAt;
    const t = Math.max(0,Math.min(1,elapsed / duration));
    // Ease in for the release, then coast gently to the selected slice.
    const turns = startTurn + travel * (1 - (1 - t) ** 4 * (1 + 4 * t));
    const visualFrame = Math.floor(Math.max(0,elapsed) / movieFrameMs);
    if (t === 1 || (!reduced.matches && visualFrame !== lastVisualFrame)) {
      canvas.style.transform = `rotate(${turns}turn)`;
      lastVisualFrame = visualFrame;
    }
    const peg = Math.floor(turns * wheelPegs);
    if (t > 0 && status.textContent === 'Spin starting…') status.textContent = wildcard ? 'Drawing a wildcard…' : eliminating ? 'Spinning to eliminate one choice…' : 'Spinning for the winner…';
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
      status.textContent = survivor ? `Winner · ${survivor.title}` : selected ? wildcard
        ? `Wildcard finalist · ${selected.title}` : eliminating
          ? `${selected.title} is out · ${wheel.entries.length - 1} left` : `Winner · ${selected.title}` : 'Spin complete';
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

export function runoffReveal(summary, elapsed, demo = false) {
  const tallies = summary?.tallies ?? [];
  if (tallies.length < 2) return null;
  const hold = demo ? 2100 : 3200;
  const durations = [hold];
  for (const [index,tally] of tallies.slice(0,-1).entries()) {
    const before = new Map(tally.options.map(movie => [String(movie.id),movie.votes]));
    const added = tallies[index+1].options.reduce((total,movie) =>
      total + Math.max(0,movie.votes - (before.get(String(movie.id)) ?? 0)),0);
    durations.push(hold,2000 + Math.min(4000,added * 125));
  }
  let offset = Math.max(0,elapsed);
  const stage = durations.findIndex(duration => {
    if (offset < duration) return true;
    offset -= duration;
    return false;
  });
  if (stage < 0) return null;

  const index = Math.floor(stage / 2);
  const eliminating = stage % 2 === 1;
  const tally = tallies[index];
  const counts = new Map(tally.options.map(option => [String(option.id),option.votes]));
  const previous = new Map(tallies[index - 1]?.options.map(option => [String(option.id),option.votes]));
  const justTransferred = new Set(!eliminating && index > 0 ? tallies[index - 1].eliminated.map(String) : []);
  const out = new Map();
  for (const earlier of tallies.slice(0,index)) {
    const votes = new Map(earlier.options.map(option => [String(option.id),option.votes]));
    for (const id of earlier.eliminated) out.set(String(id),{round:earlier.number,votes:votes.get(String(id))});
  }
  const eliminated = new Set(eliminating ? tally.eliminated.map(String) : []);
  const opening = new Map(tallies[0].options.map(option => [String(option.id),option.votes]));
  const openingOrder = new Map([...opening.keys()].map((id,index) => [id,index]));
  const options = [...summary.options].sort((a,b) => (opening.get(String(b.id)) ?? 0) - (opening.get(String(a.id)) ?? 0) ||
    (openingOrder.get(String(a.id)) ?? Infinity) - (openingOrder.get(String(b.id)) ?? Infinity));
  const rows = options.map(movie => {
    const id = String(movie.id);
    const alreadyOut = out.get(id);
    const votes = alreadyOut?.votes ?? counts.get(id) ?? 0;
    const transfer = !eliminating && index > 0 && !alreadyOut && previous.has(id) ? Math.max(0,votes - previous.get(id)) : 0;
    const draining = justTransferred.has(id);
    return {...movie,votes,
      eliminatedRound:eliminated.has(id) ? tally.number : alreadyOut?.round,
      newlyOut:eliminated.has(id),
      draining,transfer,barVotes:alreadyOut ? 0 : votes,
      fromVotes:draining ? votes : transfer > 0 ? votes-transfer : null};
  });
  const names = rows.filter(movie => movie.newlyOut).map(movie => movie.title);
  return {stage,offset,duration:durations[stage],options:rows,unit:summary.unit,voteScale:[...opening.values()].reduce((total,votes) => total + votes,0),
    heading:eliminating ? 'Elimination' : index === 0 ? 'First preferences' : index === tallies.length - 1 ? 'Final count' : 'Votes transferred',
    detail:names.length ? names.join(', ') + (names.length === 1 ? ' is out' : ' are out') : '',
    round:tally.number,rounds:tallies.length};
}

export function renderResultRows(container,summary,otherLabel = '') {
  const maximum = Math.max(1,summary.voteScale ?? 0,...summary.options.map(option => option.votes));
  const prior = [...container.children];
  const reuse = summary.stage != null && prior.length === summary.options.length &&
    summary.options.every((movie,index) => prior[index].dataset.resultId === String(movie.id));
  const rows = summary.options.map((movie,index) => {
    const row = reuse ? prior[index] : element('li','vote-result');
    row.dataset.resultId = String(movie.id);
    const advances = summary.advanced?.some(id => String(id) === String(movie.id));
    const leader = summary.leaders?.some(id => String(id) === String(movie.id));
    row.classList.toggle('is-advanced',!!(advances || leader));
    row.classList.toggle('is-eliminated',!!movie.eliminatedRound);
    row.classList.toggle('runoff-just-out',!!movie.newlyOut);
    row.classList.toggle('runoff-transfer',movie.transfer > 0);
    row.classList.toggle('runoff-drain',!!movie.draining);
    const share = (movie.barVotes ?? movie.votes) / maximum;
    if (!summary.instantRunoff) row.style.setProperty('--result-width',`${share*100}%`);
    row.style.setProperty('--runoff-share',share);
    if (movie.fromVotes != null) {
      row.style.setProperty('--runoff-from',movie.fromVotes / maximum);
      row.style.setProperty('--transfer-duration',`${summary.duration}ms`);
      row.style.setProperty('--transfer-delay',`-${summary.offset}ms`);
      row.style.setProperty('--transfer-frames',Math.ceil(summary.duration / movieFrameMs));
    }
    const info = reuse ? row.querySelector('.vote-result-info') : element('div','vote-result-info');
    const title = [movie.title,movie.year,movie.mediaType === 'tv' ? 'TV' : null].filter(Boolean).join(' · ');
    const label = movie.transfer > 0 ? '+' + movie.transfer + ' transferred' :
      advances ? summary.advanceLabel ?? 'Advances' : leader ? summary.leaders.length > 1 ? 'Tied for first' : 'First place' :
      movie.eliminatedRound ? `Eliminated · round ${movie.eliminatedRound}` : otherLabel;
    if (!reuse) info.append(element('strong',null,title),element('span','vote-result-label'));
    info.querySelector('.vote-result-label').textContent = label;
    const count = reuse ? row.querySelector('.vote-result-count') : element('div','vote-result-count');
    const unit = summary.instantRunoff ? `votes · R${movie.eliminatedRound ?? summary.roundCount}` :
      summary.stage != null && movie.barVotes === 0 && movie.eliminatedRound ? `was ${movie.votes}` : summary.unit;
    if (!reuse) {
      count.append(element('strong'),element('span'));
      row.append(element('span','vote-rank',index+1),poster(movie),info,count);
    }
    count.firstElementChild.textContent = movie.barVotes ?? movie.votes;
    count.lastElementChild.textContent = unit;
    if (movie.fromVotes != null && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const value = count.firstElementChild;
      const final = movie.barVotes ?? movie.votes;
      const started = performance.now() - summary.offset;
      const frame = now => {
        if (!value.isConnected || container.dataset.runoffStage !== String(summary.stage)) return;
        const elapsed = Math.max(0,now-started);
        const progress = Math.min(1,Math.floor(elapsed / movieFrameMs) * movieFrameMs / summary.duration);
        value.textContent = elapsed >= summary.duration ? final : Math.round(movie.fromVotes + (final-movie.fromVotes)*progress);
        if (elapsed < summary.duration) requestAnimationFrame(frame);
      };
      value.textContent = Math.round(movie.fromVotes + (final-movie.fromVotes)*Math.min(1,summary.offset/summary.duration));
      requestAnimationFrame(frame);
    }
    row.title = `${title} · ${movie.votes} ${summary.unit}${label ? ' · '+label : ''}`;
    return row;
  });
  container.dataset.runoffStage = summary.stage ?? '';
  if (!reuse) container.replaceChildren(...rows);
}

export const statuses = {approved:'Approved', pending:'In review', looking:'Checking', rejected:'Rejected'};
export const phases = {idle:'Setup', collecting:'Taking requests', reviewing:'Suggestions closed', paused:'Suggestions paused', marbles:'Race prepared', trailers:'SFB7 · Shortlist and trailers', publishing:'Publishing', first:'First vote', wheel:'Weighted wheel',
  'publishing-runoff':'Publishing runoff', runoff:'Runoff', 'publishing-tiebreak':'Publishing tiebreaker',
  tiebreak:'Tiebreaker', 'publish-error':'Publication paused', complete:'Complete'};

export async function request(path, data, signal) {
  const response = await fetch(path, data ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data),signal} : {signal});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'The local server returned an error.');
  return result;
}

export function stateReader(path) {
  let etag, value;
  return async () => {
    // Retain the parsed state here so OBS still updates local timers on a 304.
    const response = await fetch(path,{cache:'no-store',headers:etag ? {'If-None-Match':etag} : {},signal:AbortSignal.timeout(5000)});
    if (response.status === 304 && value) return {value,changed:false};
    if (!response.ok) throw new Error('The local server returned an error.');
    value = await response.json();
    etag = response.headers.get('ETag');
    return {value,changed:true};
  };
}
export function pollTime(endTime) {
  const remaining = Math.max(0, Math.ceil(endTime - Date.now() / 1000));
  return remaining ? `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2,'0')}` : 'Closed';
}
