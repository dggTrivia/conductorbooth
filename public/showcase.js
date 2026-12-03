import {$, element} from './shared.js';

const modes = {
  requests:['Requests','glass',{collecting:'Taking requests',add:'Add 5 titles',busy:'Crowded queue',idle:'Standby',paused:'Editing rules',
    reviewing:'Reviewing',voting:'First ballot',complete:'Winner'}],
  runoff:['Instant runoff','1080p',{replay:'Replay count',large:'Replay large transfers'}],
  blind:['Blind Booking','wide_glass',{ballot:'Clue tickets',requests:'Taking requests',wheel:'Anonymous wheel',winner:'Start reveal'}],
  people:['People’s Choice','ribbon',{signup:'Signups',add:'Add 5 viewers',ballot:'Ballot',wheel:'Named wheel',winner:'Winner'}],
  matchup:['Head-to-head','glass',{ballot:'Ballot',winner:'Winner'}],
  wheel:['Wheel finale','1080p',{ready:'Wheel ready',spin:'First spin wins',eliminate:'Last one standing',next:'Next elimination',winner:'Winner card'}],
  marbles:['Marbles','1080p',{signup:'!play signups',add:'Add 5 entries',titles:'Title requests',marbles:'Lineup ready',started:'Race started'}]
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

const showWheel = () => stage === 'wheel' || (mode === 'wheel' && stage !== 'winner');

function fit() {
  const width = showWheel() ? 1920 : layouts[layout.value][1];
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
  const url = '/showcase/overlay?' + params;
  if (url !== frameUrl) {
    frameUrl = url;
    frame.src = url;
  }
  layout.disabled = wheel;
  fit();
}

function selectAction(action) {
  clearTimeout(advanceTimer);
  if (action === 'add') {
    count = Math.min(200,count+5);
    if (!['collecting','busy','signup','titles'].includes(stage)) stage = mode==='requests'?'collecting':'signup';
  } else if (action === 'next') {
    if (stage !== 'elimination-ready') return;
    stage = 'eliminate';
  } else {
    stage = action;
    step = 0;
    if (stage === 'busy') count = Math.max(36,count);
  }
  updatePreview();
}

function updatePreview() {
  start = Date.now();
  spin = (stage==='eliminate'?4700:6500) + 5000 + Math.floor(Math.random()*5001);
  sessionStorage.setItem(storageKey,new URLSearchParams({mode,stage,count,start,spin,step}).toString());
  for (const button of actions.children) {
    const id = button.dataset.action;
    button.setAttribute('aria-pressed',String(id===stage || (id === 'eliminate' && stage === 'elimination-ready')));
    if (id === 'next') button.disabled = stage !== 'elimination-ready';
  }
  renderFrame();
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
  },spin+3000);
}

function openMode(next) {
  mode = next;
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
  selectAction(Object.keys(controls)[0]);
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
