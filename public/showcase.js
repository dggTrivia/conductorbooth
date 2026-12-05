import {$, element, wheelSpinRange} from './shared.js';

const modes = {
  requests:['Requests','glass',{collecting:'Taking requests',add:'Add 5 titles',busy:'Crowded queue',idle:'Standby',paused:'Editing rules',
    reviewing:'Reviewing',voting:'First ballot',complete:'Winner'}],
  runoff:['Instant runoff','1080p',{replay:'Replay count',large:'Replay large transfers',ballot:'Runoff ballot'}],
  trailers:['Runoff trailers','1080p',{before:'Before voting',during:'During voting',skip:'Skip trailer',ballot:'Main ballot overlay'}],
  blind:['Blind Booking','wide_glass',{ballot:'Clue tickets',requests:'Taking requests',ranked:'Ranked ballot',wheel:'Anonymous wheel',winner:'Start reveal'}],
  people:['People’s Choice','ribbon',{signup:'Signups',add:'Add 5 viewers',ballot:'Ballot',wheel:'Named wheel',winner:'Winner'}],
  matchup:['Head-to-head','glass',{ballot:'Ballot',winner:'Winner'}],
  wheel:['Wheel finale','1080p',{ready:'Wheel ready',spin:'First spin wins',eliminate:'Last one standing',next:'Next elimination',winner:'Winner card'}],
  marbles:['Marbles','1080p',{signup:'!play signups',add:'Add 5 entries',titles:'Title requests',marbles:'Lineup ready',started:'Race started'}],
  sfb7:['SFB7','1080p',{play:'Play full demo',setup:'Standby',collecting:'Requests',paused:'Editing rules',first:'First ballot',single:'Single-choice first ballot',shortlist:'Shortlist',wheel:'Wildcard wheel',trailers:'Trailers',skip:'Skip trailer',final:'Final vote',tiebreak:'Tiebreaker',winner:'Winner'}]
};
const layouts = {
  default:['Default',640],glass:['Glass',640],expanded:['Wide default',840],wide_glass:['Wide Glass',1280],
  '1080p':['1080p',1920],ribbon:['Ribbon',1920],ribbon_rules:['Ribbon + rules',1920]
};
const frame = $('iframe');
const stageBox = $('#showcase-stage');
const layout = $('#showcase-layout');
const tabs = $('#showcase-modes');
const actions = $('#showcase-actions');
const staticMarbles = $('#showcase-static');
const storageKey = 'booth-overlay-showcase';
const status = $('#showcase-status');
let mode, stage, count, start, step, spin, frameUrl, advanceTimer;
let playingRound = false;
let playbackStopped = false;
let trailerTiming = 'before';
const sfb7Sequence = ['setup','collecting','first','shortlist','wheel','trailers','final','winner'];

const showWheel = () => stage === 'wheel' || (mode === 'wheel' && stage !== 'winner');
const showTrailerSource = () => mode === 'trailers' && stage !== 'ballot';

function fit() {
  const width = showWheel() || mode === 'sfb7' || showTrailerSource() ? 1920 : layouts[layout.value][1];
  const scale = Math.min(stageBox.clientWidth / width,stageBox.clientHeight / 1080);
  Object.assign(frame.style,{width:width+'px',height:'1080px',transform:'scale('+scale+')',
    left:(stageBox.clientWidth-width*scale)/2+'px',top:(stageBox.clientHeight-1080*scale)/2+'px'});
}

function renderFrame() {
  const wheel = showWheel();
  const ribbonRules = layout.value === 'ribbon_rules';
  const params = new URLSearchParams({style:wheel?'wheel':ribbonRules?'ribbon':layout.value,always_on:''});
  if (!wheel && ribbonRules) params.set('ribbon_rules','');
  if (mode === 'marbles' && staticMarbles.checked) params.set('static_marbles','');
  const url = mode === 'sfb7' ? '/showcase/sfb7' :
    showTrailerSource() ? '/showcase/sfb7?preview=runoff' : '/showcase/overlay?' + params;
  if (url !== frameUrl) {
    frameUrl = url;
    frame.src = url;
  }
  layout.disabled = wheel || mode === 'sfb7' || showTrailerSource();
  fit();
}

function selectAction(action) {
  clearTimeout(advanceTimer);
  if (mode === 'sfb7') {
    if (action === 'play') {
      playingRound = !playingRound;
      playbackStopped = !playingRound;
      if (playingRound) { stage = 'setup'; step = 0; }
    } else if (action === 'skip' && stage === 'trailers') {
      if (step < 4) step++;
      else { stage = 'final'; step = 0; }
    } else {
      playingRound = false;
      playbackStopped = false;
      stage = action;
      step = 0;
    }
  } else if (mode === 'trailers' && action === 'skip') {
    if (step < 3) step++;
    else { stage = 'ballot'; step = 0; }
  } else if (action === 'add') {
    count = Math.min(200,count+5);
    if (!['collecting','busy','signup','titles'].includes(stage)) stage = mode==='requests'?'collecting':'signup';
  } else if (action === 'next') {
    if (stage !== 'elimination-ready') return;
    stage = 'eliminate';
  } else {
    stage = action;
    step = 0;
    if (mode === 'trailers' && ['before','during'].includes(stage)) trailerTiming = stage;
    if (stage === 'busy') count = Math.max(36,count);
  }
  updatePreview();
}

function updatePreview() {
  start = Date.now();
  const [shortest,longest] = wheelSpinRange(stage === 'eliminate' ? 'elimination' : 'winner',4 - step);
  spin = shortest + Math.floor(Math.random() * (longest - shortest + 1));
  sessionStorage.setItem(storageKey,new URLSearchParams({mode,stage,count,start,spin,step,timing:trailerTiming}).toString());
  for (const button of actions.children) {
    const id = button.dataset.action;
    button.setAttribute('aria-pressed',String(id===stage || (id === 'eliminate' && stage === 'elimination-ready')));
    if (id === 'next') button.disabled = stage !== 'elimination-ready';
  }
  renderFrame();
  if (mode === 'trailers') {
    actions.querySelector('[data-action="skip"]').disabled = stage === 'ballot';
    status.textContent = stage === 'ballot'
      ? 'The main overlay shows the runoff ballot in your selected layout.'
      : stage === 'before' ? 'The dedicated OBS source plays trailers before the second vote opens. Skip advances the sample playlist.'
      : 'The dedicated OBS source plays trailers with the runoff countdown visible. The main overlay continues to show the ballot.';
    status.hidden = false;
    return;
  }
  if (mode === 'sfb7') {
    const play = actions.querySelector('[data-action="play"]');
    play.textContent = playingRound ? 'Stop demo playback' : 'Play full demo';
    play.setAttribute('aria-pressed',String(playingRound));
    actions.querySelector('[data-action="skip"]').disabled = stage !== 'trailers';
    status.textContent = playbackStopped ? 'Demo playback stopped. Select any stage or play from the beginning.' : stage === 'trailers' ? 'Sample trailers advance automatically. Use Skip trailer to move ahead.' :
      stage === 'wheel' ? 'The wheel draws two wildcards, one at a time.' :
      stage === 'first' || stage === 'single' ? `${stage === 'single' ? 'Single choice' : 'Multi-choice'}. Chat’s top two advance to the shortlist.` :
      'Play the full sequence or jump to any stage. The tiebreaker is an optional branch.';
    status.hidden = false;
    if (stage === 'winner') {
      playingRound = false;
      play.textContent = 'Play full demo';
      play.setAttribute('aria-pressed','false');
      return;
    }
    if (playbackStopped || (!playingRound && !['wheel','trailers'].includes(stage))) return;
    const delay = {setup:3200,collecting:4300,first:5200,shortlist:4200,wheel:spin+2700,trailers:4500,final:5400}[stage];
    advanceTimer = setTimeout(() => {
      if (stage === 'wheel' && step === 0) step++;
      else if (stage === 'trailers' && step < 4) step++;
      else {
        stage = sfb7Sequence[sfb7Sequence.indexOf(stage)+1];
        step = 0;
      }
      updatePreview();
    },delay);
    return;
  }
  const spinning = ['wheel','spin','eliminate'].includes(stage);
  status.textContent = spinning ? 'The preview advances when the wheel lands.'
    : stage === 'elimination-ready' ? 'Select Next elimination to spin the remaining choices.' : '';
  status.hidden = !status.textContent;
  if (!spinning) return;
  advanceTimer = setTimeout(() => {
    if (stage === 'eliminate' && step < 2) {
      step++;
      stage = 'elimination-ready';
    } else stage = 'winner';
    updatePreview();
  },spin + (stage === 'eliminate' && step < 2 ? 2400 : 3000));
}

function openMode(next) {
  mode = next;
  playingRound = false;
  playbackStopped = false;
  const [,defaultLayout,controls] = modes[mode];
  layout.value = defaultLayout;
  count = 8;
  actions.replaceChildren();
  for (const [id,label] of Object.entries(controls)) {
    const button = element('button',null,label);
    button.type = 'button';
    button.dataset.action = id;
    button.addEventListener('click',() => selectAction(id));
    actions.append(button);
  }
  for (const tab of tabs.children) tab.setAttribute('aria-pressed',String(tab.dataset.mode===mode));
  $('#showcase-marbles-option').hidden = mode !== 'marbles';
  selectAction(mode === 'sfb7' ? 'setup' : Object.keys(controls)[0]);
}

for (const [key,[label]] of Object.entries(layouts)) layout.add(new Option(label,key));
for (const [key,[label]] of Object.entries(modes)) {
  const tab = element('button',null,label);
  tab.type = 'button';
  tab.dataset.mode = key;
  tab.addEventListener('click',() => openMode(key));
  tabs.append(tab);
}
layout.addEventListener('change',renderFrame);
staticMarbles.addEventListener('change',renderFrame);
new ResizeObserver(fit).observe(stageBox);
const initial = new URLSearchParams(location.search).get('demo');
openMode(Object.hasOwn(modes,initial)?initial:'requests');
