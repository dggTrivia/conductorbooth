import {$, defaults, element, phases, pollTime, poster, releaseRange, renderResultRows, renderRoundRules, request, runoffCount, runoffTally, serverRevision, statuses} from './shared.js';
import {stateReader} from './shared.js';
import {blindClueSettings, conductorsChoice, headToHeadChoices, isMarbles, mediaModes, renderApprovalProgress, renderWeightedWheel, requestCommands, showConductorsChoice, usesNames, wheelFinalistDefault, wheelModes} from './shared.js';

const wheelSoundToggle = $('#wheel-sound');
let wheelAudio;
const wheelSound = {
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
  if (!wheelSoundToggle.checked || wheelAudio?.state !== 'running') return;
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
function enableWheelAudio() {
  if (!wheelSoundToggle.checked || !window.AudioContext) return;
  try {
    wheelAudio ??= new AudioContext();
    wheelAudio.resume().catch(() => {});
  } catch {
    // Audio may be unavailable in an embedded browser. The spin can still run.
  }
}

const rules = $('#rules');
const settingsReview = $('#settings-review');
const hostRoundFlow = $('#host-round-flow');
const flowDiagrams = document.querySelectorAll('[data-round-flow]');
try {
  hostRoundFlow.open = localStorage.getItem('host-round-flow') !== 'collapsed';
} catch {
  // The disclosure works for this page even when browser storage is unavailable.
}
hostRoundFlow.addEventListener('toggle',() => {
  try {
    localStorage.setItem('host-round-flow',hostRoundFlow.open ? 'expanded' : 'collapsed');
  } catch {}
});
let reviewPlacements = [];
let reviewDetails = new Map();
const wheelSetupToggle = $('#wheel-setup-toggle');
const wheelSetupFields = $('#wheel-setup-fields');
const blindClueControls = [...$('#blind-clues').querySelectorAll('[data-blind-clue]')];
function showWheelSetup(open) {
  wheelSetupFields.hidden = !open;
  wheelSetupToggle.setAttribute('aria-expanded',String(open));
}
wheelSetupToggle.addEventListener('click',() => showWheelSetup(wheelSetupFields.hidden));
wheelSetupFields.addEventListener('invalid',() => showWheelSetup(true),true);
const viewerLimitForm = $('#viewer-limit-form');
const demoSettingsForm = $('#demo-settings-form');
const demoChatForm = $('#demo-chat-form');
let renderedDemoSettings = '';
let displayedViewerLimit;
let snapshot;
let filter = 'all';
let busy = false;
let message = '';
let renderedRows = '';
let setupFilled = false;
const readHostState = stateReader('/api/state');
let lastPolledState;
let serverOnline = false;
let currentAction = '';
let editorPhase = '';
let renderedPolls = '';
let queueArchived = false;
let savedDraft = null;
let setupSaveTimer;
let setupSaving;
let setupSaveStatus = '';
const queueOpen = state => ['collecting','reviewing'].includes(state.phase);
const canSaveSetup = state => state?.serverRevision === serverRevision && ['idle','complete'].includes(state.phase);

const pollTypes = {single_choice:'Single choice',multi_choice:'Multi-choice',ranked_choice:'Ranked choice',
  point_assignment:'Point assignment',instant_runoff:'Instant runoff'};
const votePhases = ['first','runoff','tiebreak'];
const voteNames = ['First vote','Runoff','Tiebreaker'];

function percentagePoints(margin) {
  return `${margin} percentage point${Number(margin) === 1 ? '' : 's'}`;
}

let helpId = 0;
function helpButton(heading, label, description) {
  const help = element('span','setting-help');
  const button = element('button','info-button','i');
  const tooltip = element('span','setting-tooltip',description);
  tooltip.id = 'setting-help-' + ++helpId;
  tooltip.setAttribute('role','tooltip');
  button.type = 'button';
  button.setAttribute('aria-label','About ' + label);
  button.setAttribute('aria-describedby',tooltip.id);
  button.addEventListener('click',() => button.focus());
  button.addEventListener('keydown',event => {
    if (event.key === 'Escape') button.blur();
  });
  help.append(button,tooltip);
  heading.append(help);
}

function explain(control, description, label = control.labels[0]) {
  const name = [...label.childNodes].filter(node => node !== control).map(node => node.textContent).join('').trim();
  const field = element('div','explained-field');
  const heading = element('div','setting-title');
  label.before(field);
  if (control.type !== 'checkbox' && label.contains(control)) {
    control.id ||= control.name || 'poll-field-' + (helpId + 1);
    label.htmlFor = control.id;
    control.remove();
  }
  heading.append(label);
  helpButton(heading,name,description);
  field.append(heading);
  if (control.type !== 'checkbox') field.append(control);
  return field;
}

for (const [selector, description] of Object.entries({
  '#mode':'Choose whether eligible requests need your approval or are approved automatically.',
  '[name="runtime"]':'Reject films longer than this many minutes.',
  '[name="months"]':'Reject films shown within this many months unless an exception applies.',
  '#lowVotes':'A recent showing with this many watched votes or fewer in its completed rating poll can pass the rewatch check.',
  '#maxShowings':'Reject movies shown more than this many times in DinkDonk history, regardless of when they played or how many people voted.',
  '#rules [name="perPerson"]':'Each viewer can have this many approved requests and two additional pending requests.',
  '[name="autoAt"]':'Automatically publish the first poll when this many titles have been approved.',
  '#year-preset':'Fill the release years from a decade or a preset range.',
  '[name="yearFrom"]':'Allow movies released in this year or later.',
  '[name="yearTo"]':'Allow movies released in this year or earlier.',
  '#genreMode':'Include movies with at least one selected genre, or exclude movies with any selected genre.',
  '[name="from"]':'Start counting showings at this local time for the rewatch gap.',
  '[name="to"]':'Stop counting showings at this local time, including windows that cross midnight.',
  '#zone':'Use this time zone for showing windows and the date in generated poll titles.',
  '#poll-visibility':'Choose who can see the results for all DinkDonk polls in this round.',
  '#poll-broadcast':'Post each live poll to Destiny.gg chat when it opens.',
  '#poll-shuffle':'Ask DinkDonk to shuffle movie choices for each voter.',
  '#recovery [name="id"]':'Enter the ID of an already published poll so the app can resume tracking it.'
})) explain($(selector),description);

const overlayMenu = $('.overlay-menu');
const apiDialog = $('#credentials');
const apiKeysForm = $('#keys');
const apiFeedback = $('#api-feedback');

function updateApiSaveButton() {
  const {dink,tmdb} = apiKeysForm.elements;
  $('#save-api-keys').disabled = dink.disabled || ![dink,tmdb].some(input => input.value.trim());
}

function openApiSettings() {
  overlayMenu.open = false;
  apiFeedback.hidden = true;
  apiDialog.showModal();
  if (!snapshot?.keys.dink) apiKeysForm.elements.dink.focus();
}

$('#open-api-settings').addEventListener('click',openApiSettings);
$('#close-api-settings').addEventListener('click',() => apiDialog.close());
apiDialog.addEventListener('close',() => {
  apiKeysForm.reset();
  updateApiSaveButton();
});
apiKeysForm.addEventListener('input',() => {
  apiFeedback.hidden = true;
  updateApiSaveButton();
});
const overlayStandby = $('#overlay-standby');
const overlayWheelStandby = $('#overlay-wheel-standby');
const overlayStaticMarbles = $('#overlay-static-marbles');
function overlayUrl(path) {
  const url = new URL(path,location.origin);
  const wheel = url.searchParams.get('style') === 'wheel';
  const standby = wheel ? overlayWheelStandby : overlayStandby;
  if (standby.checked) url.searchParams.set('always_on','');
  if (!wheel && overlayStaticMarbles.checked) url.searchParams.set('static_marbles','');
  return url.href;
}
function updateOverlayLinks() {
  for (const button of overlayMenu.querySelectorAll('[data-copy]')) {
    button.previousElementSibling.href = overlayUrl(button.dataset.copy);
  }
}
for (const option of [overlayStandby,overlayWheelStandby,overlayStaticMarbles]) {
  option.addEventListener('change',() => {
    $('#copy-status').hidden = true;
    updateOverlayLinks();
  });
}
updateOverlayLinks();
overlayMenu.addEventListener('click',async event => {
  const button = event.target.closest('[data-copy]');
  if (!button) return;
  const status = $('#copy-status');
  const url = overlayUrl(button.dataset.copy);
  status.hidden = false;
  try {
    await navigator.clipboard.writeText(url);
    status.textContent = 'URL copied.';
  } catch {
    status.textContent = url;
  }
});
document.addEventListener('click',event => {
  if (!overlayMenu.contains(event.target)) overlayMenu.open = false;
});
overlayMenu.addEventListener('keydown',event => {
  if (event.key === 'Escape') {
    overlayMenu.open = false;
    overlayMenu.querySelector('summary').focus();
  }
});

const presets = [
  ['Any year','',''],
  ['Before 2000','',1999],
  ['Post 2000',2000,''],
  ['Post 2010',2010,'']
];
for (let year = 1900; year <= 2020; year += 10) presets.push([`${year}s`,year,year+9]);
for (const [label,from,to] of presets) {
  const option = element('option',null,label);
  option.value = `${from}:${to}`;
  $('#year-preset').append(option);
}
function applyYearPreset(event) {
  if (!event.target.value) return;
  const [from,to] = event.target.value.split(':');
  rules.elements.yearFrom.value = from;
  rules.elements.yearTo.value = to;
  updateSummary();
  scheduleSetupSave();
}
// Apply before the form's bubbling input handler refreshes the preset summary.
$('#year-preset').addEventListener('input',applyYearPreset);
$('#year-preset').addEventListener('change',applyYearPreset);

function setupPollFields(settings) {
  const pollFields = $('#poll-settings');
  const runoffSpots = $('#runoff-spots-field');
  const tiebreakSettings = $('#tiebreak-settings');
  pollFields.replaceChildren();
  for (const [index, config] of settings.entries()) {
    const panel = element('details','poll-fields');
    panel.dataset.poll = index;
    panel.open = settingsReview.open;
    const heading = element('summary',null,['First poll','Runoff','Tiebreaker'][index]);
    if (settingsReview.open) heading.tabIndex = -1;
    panel.append(heading);
    if (index === 1) panel.append(runoffSpots);
    if (index === 2) panel.append(tiebreakSettings);
    function field(label, name, options, description) {
      const wrapper = element('label');
      const control = element(options.choices ? 'select' : 'input');
      control.dataset.field = name;
      if (options.choices) {
        for (const [value,title] of Object.entries(options.choices)) {
          const option = element('option',null,title);
          option.value = value;
          control.append(option);
        }
      } else {
        Object.assign(control,options);
      }
      control.value = config[name] ?? '';
      wrapper.append(label,control);
      panel.append(wrapper);
      return explain(control,description,wrapper);
    }
    field('Custom title','title',{maxLength:150,placeholder:'Use date and round name'},
      'Set a title for this poll or leave it blank to use the date and round name.');
    field('Duration (minutes)','duration',{type:'number',min:1,max:10080,required:true},'Set how long voting stays open.');
    const format = field('Voting type','type',{choices:pollTypes},'Choose how voters select or rank movies in this poll.');
    const choices = field('Maximum choices per voter','maxOptions',{type:'number',min:1,max:6},'Limit how many movies a voter can select.');
    choices.querySelector('input').value = config.maxOptions ?? 6;
    const points = field('Maximum points per voter','maxPoints',{type:'number',min:1,placeholder:'DinkDonk default'},
      'Set how many points each voter can distribute across movies.');
    const type = format.querySelector('select');
    function toggle() {
      choices.hidden = type.value !== 'multi_choice';
      points.hidden = type.value !== 'point_assignment';
      choices.querySelector('input').required = !choices.hidden;
      choices.querySelector('input').disabled = choices.hidden;
      points.querySelector('input').disabled = points.hidden;
    }
    type.addEventListener('input',toggle);
    toggle();
    if (index === 2) panel.append(element('p','help','A manual 1v1 uses single choice and this poll’s title and duration.'));
    pollFields.append(panel);
  }
}

function renderSetup(state) {
  const editable = ['idle','complete','paused'].includes(state.phase);
  const marbles = isMarbles(state.rules);
  const unavailable = busy || !serverOnline;
  const peopleOnly = usesNames(state.rules);
  const canReview = queueOpen(state);
  const paused = state.phase === 'paused';
  const filling = !setupFilled;
  if (editorPhase !== state.phase) {
    $('#rule-editor').open = false;
    editorPhase = state.phase;
  }
  $('#rule-editor-label').textContent = editable ? 'Advanced settings' : 'View advanced settings';
  $('#quick-settings').hidden = !editable && !settingsReview.open;
  $('#review-all-settings').disabled = !serverOnline;
  $('#review-pause').hidden = !canReview;
  $('#review-pause').disabled = unavailable;
  $('#settings-review-fields').disabled = !editable || unavailable;
  $('#settings-review-status').textContent = paused ? 'Apply rules and reopen to use these edits in this round.' :
    editable ? 'Setup changes are saved for the next round.' :
    canReview ? 'Pause suggestions to edit the round settings.' : 'Round settings are locked until the round ends.';
  if (!setupFilled) {
    const initialRules = state.nextRules ?? state.rules;
    $('#genres').replaceChildren();
    const zone = $('#zone');
    if (![...zone.options].some(option => option.value === initialRules.zone)) {
      const savedZone = element('option',null,initialRules.zone);
      savedZone.value = initialRules.zone;
      zone.append(savedZone);
    }
    for (const [name,value] of Object.entries(initialRules)) {
      if (!Array.isArray(value) && rules.elements[name]) {
        const control = rules.elements[name];
        if (control.type === 'checkbox') control.checked = value === true;
        else control.value = value ?? '';
      }
    }
    $('#marbles-mode').value = initialRules.marblesMode === 'choices' ? 'play' : initialRules.marblesMode ?? 'off';
    $('#poll-visibility').value = initialRules.pollShared.resultState;
    $('#poll-broadcast').checked = initialRules.pollShared.broadcast;
    $('#poll-shuffle').checked = initialRules.pollShared.randomize;
    $('#tiebreak-margin').value = initialRules.tiebreakMargin ?? defaults.tiebreakMargin;
    $('#auto-tiebreak').checked = initialRules.autoTiebreak ?? defaults.autoTiebreak;
    $('#wheel-mode').value = initialRules.wheelMode ?? defaults.wheelMode;
    rules.elements.blindBooking.value = String(initialRules.blindBooking ?? defaults.blindBooking);
    const clues = blindClueSettings(initialRules);
    for (const input of blindClueControls) input.checked = clues[input.dataset.blindClue];
    setupPollFields(initialRules.pollSettings);
    const excluded = initialRules.excludedGenres ?? [];
    $('#genreMode').value = excluded.length && !initialRules.genres.length ? 'exclude' : 'include';
    const selected = $('#genreMode').value === 'exclude' ? excluded : initialRules.genres;
    for (const name of state.genres) {
        const label = element('label','genre');
        const input = element('input');
        input.type = 'checkbox';
        input.value = name;
        input.checked = selected.includes(name);
        label.append(input,element('span',null,name));
        $('#genres').append(label);
    }
    setupFilled = true;
  }
  $('#controls').disabled = !editable || unavailable;
  const blindAvailable = state.serverRevision === serverRevision;
  const ballotLocked = state.phase === 'paused';
  rules.elements.blindBooking.disabled = !blindAvailable || ballotLocked;
  rules.elements.ballotMode.disabled = ballotLocked && !!state.rules.blindBooking;
  $('#blind-clues').disabled = !blindAvailable;
  $('#setup-title').textContent = canReview ? 'Round controls' : editable ? 'Round setup' : 'Round settings';
  $('#setup-status').textContent = !serverOnline ? 'Disconnected' : busy ? 'Working…' : editable ? 'Editable' : 'Rules locked';
  $('#key-warning').hidden = state.keys.dink;
  $('#api-warning').hidden = state.keys.dink;
  const canEditKeys = ['idle','complete','publish-error'].includes(state.phase);
  $('#api-locked').hidden = canEditKeys && serverOnline;
  $('#api-locked').textContent = serverOnline ? 'API keys can be changed after this round ends.' : 'Reconnect to the local app to save keys.';
  for (const [name,missing] of [['dink','Required for live polls'],['tmdb','Optional for movie-only rounds']]) {
    const input = apiKeysForm.elements[name];
    const status = $(`#${name}-key-status`);
    status.textContent = state.keys[name] ? 'Saved' : missing;
    status.dataset.saved = String(state.keys[name]);
    input.disabled = !canEditKeys || unavailable;
    input.placeholder = state.keys[name] ? 'Paste a new key to replace it' :
      name === 'dink' ? 'Paste your DinkDonk key' : 'Paste a TMDB token or key';
  }
  $('#api-app-version').textContent = state.appVersion ? `Version ${state.appVersion}` : '';
  updateApiSaveButton();
  $('#host-movie').hidden = peopleOnly || (!canReview && state.phase !== 'idle') || state.serverRevision !== serverRevision;
  for (const control of $('#host-movie-form').elements) control.disabled = unavailable;
  const preparing = state.phase === 'idle';
  $('#connect-dink').hidden = !preparing || state.keys.dink;
  $('#start').hidden = !preparing;
  $('#start').disabled = unavailable;
  $('#start-demo').hidden = !preparing;
  $('#start-demo').disabled = unavailable;
  $('#resume').hidden = state.phase !== 'paused';
  $('#resume').disabled = unavailable;
  $('#settings-draft-actions').hidden = !paused;
  $('#apply-settings-review').disabled = unavailable;
  $('#pause-help').hidden = state.phase !== 'paused';
  $('#pause').disabled = unavailable;
  viewerLimitForm.hidden = peopleOnly || !canReview || state.serverRevision !== serverRevision;
  for (const control of viewerLimitForm.elements) control.disabled = unavailable;
  if (!viewerLimitForm.hidden && displayedViewerLimit !== state.rules.perPerson) {
    displayedViewerLimit = state.rules.perPerson;
    viewerLimitForm.elements.perPerson.value = displayedViewerLimit ?? '';
    rules.elements.perPerson.value = displayedViewerLimit ?? '';
    if (savedDraft) savedDraft.perPerson = rules.elements.perPerson.value;
  }
  if (viewerLimitForm.hidden) displayedViewerLimit = undefined;
  $('#active-viewer-limit').textContent = state.rules.perPerson == null
    ? 'Active limit: Unlimited' : `Active: ${state.rules.perPerson} approved · ${state.rules.perPerson + 2} total with pending`;
  const canReset = ['idle','complete','collecting','reviewing','paused','marbles'].includes(state.phase) &&
    (state.phase !== 'idle' || state.requests.length || state.polls.length);
  const demoComplete = state.demo && state.phase === 'complete';
  $('#prepare-round').hidden = !canReset || demoComplete || state.serverRevision !== serverRevision;
  $('#prepare-round').disabled = unavailable;
  $('#prepare-round').classList.toggle('primary',state.phase === 'complete');
  $('#restore-defaults').disabled = unavailable || !editable;
  $('#restore-defaults').hidden = !editable;
  $('#reset-help').hidden = state.phase !== 'paused';
  $('#reset-help').textContent = 'Restoring defaults rechecks the saved queue.';
  $('#session-actions').hidden = !canReview;
  $('#demo-help').hidden = !state.demo;
  $('#demo-help').textContent = marbles ? 'Local demo · Add sample racers or simulate chat.' : state.demoControls ? 'Polls and simulated chat stay local. Use Demo controls to test vote outcomes and sample history.' :
    'Demo stays local: no polls or chat posts. Polls run for 12 seconds; watch-history rules use empty history.';
  const demoVoting = votePhases.includes(state.phase);
  const demoSetup = ['collecting','paused'].includes(state.phase);
  $('#demo-controls').hidden = !state.demoControls || (!demoSetup && !demoVoting);
  if ($('#demo-controls').hidden) $('#demo-controls').open = false;
  const demoKey = JSON.stringify(state.demoControls);
  if (state.demoControls && renderedDemoSettings !== demoKey) {
    demoSettingsForm.elements.timing.value = state.demoControls.timing;
    demoSettingsForm.elements.outcome.value = state.demoControls.outcome;
    demoSettingsForm.elements.sampleHistory.checked = state.demoControls.sampleHistory;
  }
  renderedDemoSettings = demoKey;
  for (const control of demoSettingsForm.elements) control.disabled = unavailable;
  demoSettingsForm.elements.sampleHistory.disabled = unavailable || !demoSetup;
  $('#demo-fixture-help').hidden = !demoSetup || !demoSettingsForm.elements.sampleHistory.checked;
  $('#close-demo-vote').hidden = !demoVoting;
  demoChatForm.hidden = state.phase !== 'collecting';
  demoChatForm.elements.command.placeholder = peopleOnly ? requestCommands(state.rules,true)[0].name : state.rules.mediaMode === 'tv' ? '!rqshow Fargo' : '!rqmovie The Thing';
  for (const control of demoChatForm.elements) control.disabled = unavailable;
  const demoRemaining = state.demoRemaining ?? 0;
  const demoKind = peopleOnly ? 'usernames' : state.rules.mediaMode === 'tv' ? 'shows' : state.rules.mediaMode === 'mixed' ? 'titles' : 'movies';
  $('#demo-bank-actions').hidden = !state.demo || state.phase !== 'collecting';
  $('#demo-bank-count').textContent = demoRemaining ? demoRemaining + ' sample ' + demoKind + ' left' : 'Demo bank empty';
  for (const [id,count] of [['add-demo',1],['add-demo-five',5]]) {
    const button = $('#' + id);
    const size = Math.min(count,demoRemaining);
    button.disabled = unavailable || !size;
    button.textContent = '+' + (size || count);
    button.setAttribute('aria-label','Add ' + size + ' from the demo bank');
  }
  $('#end-demo').hidden = !state.demo;
  $('#end-demo').disabled = unavailable;
  $('#end-demo').textContent = demoComplete ? 'Return to setup' : 'End demo';
  $('#end-demo').classList.toggle('primary',demoComplete);
  const namedCount = state.choices?.length ?? 0;
  const approved = peopleOnly ? 0 : state.requests.filter(row => row.status === 'approved').length;
  const ballotCount = approved + namedCount + Number(!!state.includeConductorsChoice);
  const ready = marbles ? ballotCount > 0 : namedCount ? ballotCount >= 2 : approved >= 2;
  $('#publish-panel').hidden = !canReview;
  $('#publish-heading').textContent = marbles ? 'Marbles lineup' : 'First poll';
  $('#publish').disabled = unavailable || !ready;
  $('#publish-wheel-demo').hidden = marbles || !state.demo || state.serverRevision !== serverRevision;
  $('#publish-wheel-demo').disabled = unavailable || !ready;
  $('#publish-target').textContent = marbles ? 'One marble per entrant · Close entries when ready' : publicationTarget(state);
  $('#publish-readiness').textContent = marbles ? (ballotCount ? String(ballotCount) + ' ready to race' : 'Waiting for entrants') : ready ? `${ballotCount} choices on the first ballot.`
    : peopleOnly || namedCount ? 'Add at least two choices to publish.' : `${approved} of 2 titles approved to publish.`;
  renderApprovalProgress($('#host-approval-progress'),state,approved,true);
  const choiceButton = $('#conductors-choice');
  choiceButton.hidden = marbles || state.serverRevision !== serverRevision;
  choiceButton.disabled = unavailable;
  choiceButton.setAttribute('aria-pressed',String(!!state.includeConductorsChoice));
  choiceButton.textContent = state.includeConductorsChoice ? 'Remove Conductors Choice' : 'Add Conductors Choice';
  $('#publish').textContent = marbles ? 'Prepare race' : state.demo ? 'Run demo poll' : 'Publish first poll';
  $('#demo-publish-note').hidden = !state.demo || marbles;
  if (state.demo && !marbles) $('#publish').setAttribute('aria-describedby','demo-publish-note');
  else $('#publish').removeAttribute('aria-describedby');
  $('#poll-summary').hidden = false;
  $('#poll-summary').textContent = marbles ? 'Marbles on Stream · Manual start' : state.rules.wheelAfter && state.rules.wheelAfter !== 'off'
    ? `${state.rules.wheelAfter === 'first' ? 'First vote' : 'First vote → Ranked vote'} → ${wheelModes[state.rules.wheelMode] ?? wheelModes.winner}`
    :
    state.rules.pollSettings.slice(0,2).map(poll => poll.duration + ' min ' + pollTypes[poll.type].toLowerCase())
      .concat((state.rules.autoTiebreak ?? true) ? `${state.rules.pollSettings[2].duration} min tiebreaker ${state.rules.tiebreakMargin ? `within ${state.rules.tiebreakMargin} pp` : 'if tied'}` : 'Manual 1v1 available').join(' · ');
  $('#stop').hidden = state.phase !== 'collecting' || state.serverRevision !== serverRevision;
  $('#stop').disabled = unavailable;
  $('#stop').textContent = marbles && peopleOnly ? 'Close signups' : 'Close suggestions';
  $('#reopen-suggestions').hidden = state.phase !== 'reviewing';
  $('#reopen-suggestions').disabled = unavailable;
  $('#reopen-suggestions').textContent = marbles && peopleOnly ? 'Reopen signups' : 'Reopen suggestions';
  $('#recovery').hidden = state.phase !== 'publish-error';
  $('#recovery-help').textContent = state.uncertain
    ? 'DinkDonk may already have received the poll. Check DinkDonk and enter the existing poll ID to reconnect.'
    : 'DinkDonk rejected publication. Fix the error shown above, then retry. If the poll already exists, reconnect by ID.';
  $('#retry-publish').hidden = !!state.uncertain;
  for (const control of $('#recovery').elements) control.disabled = unavailable;
  updateSummary();
  if (filling) {
    savedDraft = currentRules();
    setupSaveStatus = 'Setup saved on this computer.';
    updateDraftSummary(savedDraft);
  }
}

function publicationTarget(state) {
  if (state.demo) return 'Local demo · No DGG chat post';
  const {broadcast,resultState} = state.rules.pollShared;
  const visibility = {public:'Public',conductor:'Conductors',admin:'Admins'}[resultState];
  return `DinkDonk · Results: ${visibility} · DGG chat post: ${broadcast ? 'On' : 'Off'}`;
}

function currentRules() {
  const fields = {};
  for (const control of rules.elements) {
    if (control.name) fields[control.name] = control.type === 'checkbox' ? control.checked : control.value;
  }
  fields.blindBooking = fields.ballotMode === 'movies' &&
    (snapshot?.serverRevision === serverRevision ? fields.blindBooking === 'true' : !!snapshot?.rules.blindBooking);
  fields.blindClues = Object.fromEntries(blindClueControls.map(input => [input.dataset.blindClue,input.checked]));
  const selected = Array.from($('#genres').querySelectorAll(':checked'), input => input.value);
  fields.genres = $('#genreMode').value === 'include' ? selected : [];
  fields.excludedGenres = $('#genreMode').value === 'exclude' ? selected : [];
  fields.genreMatch = 'any';
  fields.pollShared = {resultState:$('#poll-visibility').value,broadcast:$('#poll-broadcast').checked,
    randomize:$('#poll-shuffle').checked};
  fields.pollSettings = Array.from(document.querySelectorAll('[data-poll]'), panel =>
    Object.fromEntries(Array.from(panel.querySelectorAll('[data-field]'), input =>
      [input.dataset.field,input.type === 'checkbox' ? input.checked : input.value])));
  return fields;
}

const draftSections = {
  'Round format':['marblesMode'],
  'Approval and requests':['mode','mediaMode','perPerson'],
  'Ballot and clues':['ballotMode','blindBooking','blindClues'],
  'Eligibility':['runtime','months','maxShowings','yearFrom','yearTo','genres','excludedGenres','lowVotes','from','to'],
  'Publishing':['autoAt','pollShared','zone'],
  'Votes and tiebreaker':['pollSettings','runoffSize','autoTiebreak','tiebreakMargin'],
  'Wheel finale':['wheelAfter','wheelMode','wheelSize']
};

function updateDraftSummary(config) {
  const changes = savedDraft ? Object.entries(draftSections).filter(([,keys]) =>
    keys.some(key => JSON.stringify(config[key]) !== JSON.stringify(savedDraft[key]))).map(([label]) => label) : [];
  const paused = snapshot?.phase === 'paused';
  const draft = $('#settings-draft');
  const savedStatus = $('#setup-save-status');
  savedStatus.hidden = !canSaveSetup(snapshot);
  savedStatus.textContent = setupSaveStatus;
  draft.textContent = canSaveSetup(snapshot) ? setupSaveStatus : changes.length ? 'Pending changes · ' + changes.join(', ') :
    paused ? 'No changes yet. You can reopen with the current rules.' : '';
  const warning = $('#settings-publish-warning');
  const autoPublish = !isMarbles(config) && config.ballotMode !== 'people' && Number(config.autoAt) >= 2;
  warning.hidden = !paused || !autoPublish;
  const post = !snapshot?.demo && config.pollShared.broadcast ? ' and posts the link in DGG' : '';
  const current = snapshot?.requests.filter(row => row.status === 'approved').length ?? 0;
  const release = `At ${config.autoAt} approvals, reopening automatically opens the poll${post}.`;
  warning.textContent = `${current} approved now. ${release} The queue is checked again before publishing.`;
}

function scheduleSetupSave() {
  if (!canSaveSetup(snapshot)) return;
  clearTimeout(setupSaveTimer);
  setupSaveTimer = setTimeout(saveSetup,250);
}

function saveSetup() {
  if (!canSaveSetup(snapshot) || !serverOnline || busy) return;
  if (setupSaving) return setupSaving;
  const config = currentRules();
  const draft = JSON.stringify(config);
  if (draft === JSON.stringify(savedDraft)) return;
  const phase = snapshot.phase;
  const feedback = message => {
    setupSaveStatus = message;
    updateDraftSummary(currentRules());
  };
  if (Array.from(rules.elements).some(control => control.willValidate && !control.validity.valid)) {
    feedback('Finish entering valid settings to save your changes.');
    return;
  }
  feedback('Saving setup…');
  setupSaving = request('/api/action',{action:'save-setup',phase,rules:config}).then(() => {
    savedDraft = config;
    feedback('Setup saved on this computer.');
  }).catch(error => {
    feedback('Setup could not be saved. ' + error.message);
  }).finally(() => {
    setupSaving = null;
    if (JSON.stringify(currentRules()) !== draft) scheduleSetupSave();
  });
  return setupSaving;
}

const pollFlowArts = {single_choice:'single',multi_choice:'multi',ranked_choice:'ranked',point_assignment:'points',instant_runoff:'elimination'};
const flowArtPieces = {requests:3,people:3,blind:4,single:3,multi:3,ranked:3,points:3,elimination:3,tiebreak:2,wheel:1,winner:1,
  'race-signups':3,'race-titles':2,'race-lineup':3,'marble-track':3,'race-finish':1};

function settingsFlowArt(kind) {
  const art = element('div',`settings-flow-art flow-art-${kind}`);
  art.setAttribute('aria-hidden','true');
  for (let index = 0; index < flowArtPieces[kind]; index++) {
    art.append(element('span',null,kind === 'ranked' ? index + 1 : undefined));
  }
  return art;
}

function renderSettingsFlow(config) {
  const wheel = config.wheelAfter !== 'off';
  const ranked = config.wheelAfter === 'second';
  const second = config.wheelAfter !== 'first';
  const description = index => `${pollTypes[config.pollSettings[index].type] ?? 'Vote'} · ${config.pollSettings[index].duration} min`;
  const voteArt = index => pollFlowArts[config.pollSettings[index].type] ?? 'single';
  let steps = [config.ballotMode === 'people' ? ['Viewer signups','People’s choices','people'] :
    ['Requests',mediaModes[config.mediaMode] ?? mediaModes.movie,'requests'],
  [config.blindBooking ? 'Blind ballot' : 'First poll',description(0),config.blindBooking ? 'blind' : voteArt(0)]];
  if (second) steps.push(ranked ? ['Ranked vote',`${config.runoffSize || wheelFinalistDefault} finalist spots · ${config.pollSettings[1].duration} min`,'ranked'] :
    ['Runoff',description(1),voteArt(1)]);
  if (wheel) steps.push(['Wheel finale',wheelModes[config.wheelMode] ?? wheelModes.winner,'wheel']);
  const tiebreak = config.autoTiebreak && !wheel
    ? `${Number(config.tiebreakMargin) > 0 ? `Within ${percentagePoints(config.tiebreakMargin)}` : 'Exact tie'} · ${description(2)}` : '';
  steps.push(['Winner',tiebreak ? 'After the runoff or tiebreaker' : wheel ? 'Selected by the wheel' : 'After the runoff or host 1v1','winner',tiebreak]);
  if (isMarbles(config)) {
    const commands = requestCommands(config,true).map(command => command.name).join(' / ');
    steps = [
      [usesNames(config) ? 'Chat signups' : 'Title requests',commands + ' in DGG chat',
        usesNames(config) ? 'race-signups' : 'race-titles'],
      ['Prepare lineup',usesNames(config) ? 'One marble per viewer' : 'One marble per approved title','race-lineup'],
      ['Run the race','Paste entrants or import CSV','marble-track'],
      ['Race results','Shown in Marbles on Stream','race-finish']
    ];
  }
  const key = JSON.stringify(steps);
  for (const flow of flowDiagrams) {
    if (flow.dataset.flow === key) continue;
    flow.dataset.flow = key;
    flow.replaceChildren(...steps.map(([label,detail,art,branch]) => {
      const step = element('li');
      step.append(element('strong',null,label),element('span',null,detail),settingsFlowArt(art));
      if (branch) {
        const optional = element('div','flow-tiebreak-branch');
        optional.append(element('strong',null,'Via tiebreaker if needed'),element('span',null,branch));
        step.append(optional);
      }
      return step;
    }));
  }
  hostRoundFlow.hidden = false;
  const note = $('#settings-flow-note');
  note.hidden = isMarbles(config) || !second;
  note.textContent = ranked ? 'The host can choose a 1v1 after the ranked vote in place of the wheel.' :
    'The host can open a top-two 1v1 after the runoff when the third poll is still available.';
}

$('#review-all-settings').addEventListener('click',() => {
  if (!snapshot || settingsReview.open) return;
  const slots = [
    ['#quick-settings','#review-quick-slot'],['#quick-eligibility-rules','#review-eligibility-basics'],
    ['#past-showings-setting','#review-eligibility-basics'],['#years-group','#review-eligibility-slot'],
    ['#genre-group','#review-eligibility-slot'],['#rewatch-group','#review-eligibility-slot'],
    ['#poll-group','#review-polls-slot'],['.wheel-setup','#review-wheel-slot'],
    ['#restore-defaults','#review-reset-slot'],['#reset-help','#review-reset-slot']
  ];
  reviewPlacements = slots.map(([selector,slot]) => {
    const node = $(selector);
    const marker = document.createComment('Round settings location');
    node.before(marker);
    $(slot).append(node);
    return [node,marker];
  });
  reviewDetails = new Map([...settingsReview.querySelectorAll('details')].map(panel => [panel,panel.open]));
  for (const panel of reviewDetails.keys()) {
    panel.open = true;
    panel.querySelector('summary').tabIndex = -1;
  }
  const wheelWasOpen = !wheelSetupFields.hidden;
  settingsReview.dataset.wheelWasOpen = String(wheelWasOpen);
  showWheelSetup(true);
  $('#settings-apply-error').hidden = true;
  settingsReview.showModal();
  $('.settings-review-body').scrollTop = 0;
  renderSetup(snapshot);
});
$('#close-settings-review').addEventListener('click',() => settingsReview.close());
$('#keep-settings-draft').addEventListener('click',() => settingsReview.close());
$('#review-pause').addEventListener('click',() => act({action:'pause'}));
$('#apply-settings-review').addEventListener('click',async () => {
  if (snapshot?.phase !== 'paused' || !rules.reportValidity()) return;
  $('#settings-apply-error').hidden = true;
  await act({action:'resume',rules:currentRules()});
  if (snapshot.phase !== 'paused') settingsReview.close();
  else {
    const error = $('#settings-apply-error');
    error.textContent = message;
    error.hidden = !message;
  }
});
settingsReview.addEventListener('click',event => {
  if (event.target.closest('summary')) event.preventDefault();
  const target = event.target.closest('[data-settings-jump]');
  if (target) document.getElementById(target.dataset.settingsJump).scrollIntoView({block:'start'});
});
settingsReview.addEventListener('close',() => {
  for (const panel of settingsReview.querySelectorAll('details')) {
    panel.open = reviewDetails.get(panel) ?? false;
    panel.querySelector('summary').removeAttribute('tabindex');
  }
  for (const [node,marker] of reviewPlacements) marker.replaceWith(node);
  reviewPlacements = [];
  reviewDetails.clear();
  showWheelSetup(settingsReview.dataset.wheelWasOpen === 'true');
  if (snapshot) renderSetup(snapshot);
});

rules.addEventListener('click',event => {
  const button = event.target.closest('[data-reset-section]');
  if (!button || button.disabled || $('#controls').disabled) return;
  const section = button.dataset.resetSection;
  const fields = {
    years:['yearFrom','yearTo'],
    exceptions:['from','to','lowVotes'],
    polls:['runoffSize','zone','autoTiebreak','tiebreakMargin','wheelAfter','wheelMode','wheelSize']
  }[section] ?? [];
  for (const name of fields) {
    const control = rules.elements[name];
    if (control.type === 'checkbox') control.checked = defaults[name];
    else control.value = defaults[name] ?? '';
  }
  if (section === 'genres') {
    $('#genreMode').value = 'include';
    for (const input of $('#genres').querySelectorAll('input')) input.checked = false;
  }
  if (section === 'polls') {
    $('#poll-visibility').value = defaults.pollShared.resultState;
    $('#poll-broadcast').checked = defaults.pollShared.broadcast;
    $('#poll-shuffle').checked = defaults.pollShared.randomize;
    for (const panel of document.querySelectorAll('[data-poll]')) {
      for (const input of panel.querySelectorAll('[data-field]')) {
        input.value = defaults.pollSettings[Number(panel.dataset.poll)][input.dataset.field] ?? '';
      }
      panel.querySelector('[data-field="type"]')?.dispatchEvent(new Event('input'));
    }
  }
  updateSummary();
  scheduleSetupSave();
});

function chatRequestUsage(config) {
  return requestCommands(config,snapshot?.tvRequestCommand).map(({name,hint}) => `${name} ${hint}`.trim()).join(' or ');
}

function announcementText(config) {
  if (usesNames(config) && isMarbles(config)) {
    const command = requestCommands(config,true)[0].name;
    return '> dinkDonk Type ' + command + ' in DGG chat to join the marble race. dinkDonk';
  }
  if (config.ballotMode === 'people') return '> dinkDonk Type !rqchoice to enter. If your choice wins the vote, you pick what we watch. dinkDonk';
  const parts = [`> dinkDonk ${chatRequestUsage(config)}`];
  if (config.yearFrom || config.yearTo) parts.push(releaseRange(config));
  if (config.runtime) parts.push(`≤${config.runtime}min`);
  if (config.maxShowings != null && config.maxShowings !== '') parts.push(`≤${config.maxShowings} past showings`);
  if (config.months) {
    const window = config.from && config.to
      ? ` ${config.from}–${config.to} ${config.zone.split('/').at(-1).replaceAll('_',' ')}` : '';
    const exception = config.lowVotes != null && config.lowVotes !== '' ? `, block >${config.lowVotes} rating votes` : '';
    parts.push(`last watched <${config.months}mo${window}${exception}`);
  }
  if (config.perPerson) parts.push(`${config.perPerson} approved per viewer`);

  const matches = config.genres ?? [];
  const excludes = config.excludedGenres ?? [];
  const genreParts = [
    matches.length && matches.join(', '),
    excludes.length && `NOT: ${excludes.join(', ')}`
  ].filter(Boolean);
  const full = [...parts,...genreParts].join(' | ') + ' dinkDonk';
  if (full.length <= 280) return full;
  const counts = [
    matches.length && `${matches.length} genres`,
    excludes.length && `NOT: ${excludes.length} genres`
  ].filter(Boolean);
  return [...parts,...counts,'Genre list on overlay'].join(' | ') + ' dinkDonk';
}

function updateSummary() {
  const config = currentRules();
  const marbles = isMarbles(config);
  const names = marbles && usesNames(config);
  const zoneSlot = $(marbles ? '#marbles-zone-slot' : '#poll-zone-slot');
  const zone = $('#zone-setting');
  if (zone.parentElement !== zoneSlot) zoneSlot.append(zone);
  $('#marbles-zone-slot').hidden = !marbles;
  $('#zone-label').textContent = marbles ? 'Time zone for showing windows' : 'Time zone for poll titles and showing times';
  $('#marbles-mode').disabled = snapshot?.phase === 'paused' || snapshot?.serverRevision !== serverRevision;
  $('#marbles-mode-help').textContent = {
    off:'Collect entries and vote on DinkDonk.',
    titles:'Apply the usual request rules. Every approved title gets a marble.',
    play:'Viewers type !play for one marble each.'
  }[config.marblesMode];
  for (const selector of ['#approval-setting','#media-setting','#limit-settings','#viewer-limit-help','#quick-eligibility-rules',
    '#past-showings-setting','#years-group','#genre-group','#rewatch-group','#review-eligibility']) $(selector).hidden = names;
  for (const selector of ['#ballot-mode-setting','#auto-publish-setting','#auto-publish-help','.wheel-setup','#poll-group','#review-polls','#review-finale'])
    $(selector).hidden = marbles;
  const autoPublishField = $('#auto-publish-setting').closest('.explained-field');
  if (autoPublishField) autoPublishField.hidden = marbles;
  for (const button of settingsReview.querySelectorAll('[data-settings-jump]')) {
    button.hidden = !!document.getElementById(button.dataset.settingsJump).hidden;
  }
  const preparing = snapshot?.phase === 'idle';
  if (preparing) {
    const needsDink = !marbles || (!names && (Number(config.months) > 0 || config.maxShowings !== ''));
    $('#start').hidden = needsDink && !snapshot.keys.dink;
    $('#connect-dink').hidden = !needsDink || snapshot.keys.dink;
    $('#key-warning').hidden = !needsDink || snapshot.keys.dink;
    $('#host-movie').hidden = names || (marbles && !snapshot.keys.dink && needsDink) || snapshot.serverRevision !== serverRevision;
  }
  $('#host-intro').textContent = marbles
    ? (names ? 'Collect chat signups and race them in Marbles on Stream.' : 'Review requests and race the approved titles in Marbles on Stream.')
    : 'Collect suggestions from Destiny.gg and run the vote on DinkDonk.';
  $('#start').textContent = names ? 'Open signups' : 'Start suggestions';
  $('#ballot-entries-help').textContent = config.ballotMode === 'people'
    ? 'Viewers enter with !rqchoice. The vote decides who gets to pick what to watch.'
    : 'Approved requests go on the ballot. Only the host can add a viewer’s Choice entry. If it wins, that viewer picks what to watch.';
  $('#blind-booking-settings').hidden = marbles || config.ballotMode === 'people';
  $('#blind-clues').hidden = !config.blindBooking;
  $('#blind-booking-help').textContent = snapshot?.serverRevision !== serverRevision ? 'Restart the local server to enable Blind Booking.' :
    snapshot?.phase === 'paused' ? 'Ballot format locks when suggestions open. Prepare a new round to switch formats.' :
    config.blindBooking ? 'The overlay shows request counts until voting. Only the winning title is revealed.' :
    'Standard shows titles. Blind Booking shows clues and reveals the winning title at the end.';
  const mediaMode = snapshot?.phase === 'idle' ? config.mediaMode : snapshot?.rules.mediaMode ?? defaults.mediaMode;
  const needsTmdb = config.mediaMode !== 'movie' && !snapshot?.keys.tmdb;
  $('#host-title').textContent = names ? 'Marbles signups' : mediaMode === 'tv' ? 'TV requests' : mediaMode === 'mixed' ? 'Movie and TV requests' : 'Movie requests';
  $('#host-movie-label').textContent = mediaMode === 'tv' ? 'Add a TV show' : mediaMode === 'mixed' ? 'Add a title' : 'Add a movie';
  $('#host-movie-query').placeholder = mediaMode === 'movie' ? 'The Thing (1982)' : 'Breaking Bad (2008)';
  $('#media-help').hidden = config.mediaMode === 'movie';
  $('#media-help').textContent = [
    needsTmdb ? 'Live TV lookup requires a TMDB token or key under API connections.' : '',
    config.mediaMode === 'mixed' ? `${snapshot?.tvRequestCommand ? 'Viewers use !rqmovie for movies and !rqshow for TV.' : 'Restart the local server to enable !rqshow.'} In the host form, use tv: or movie: to choose the type.` :
      `${snapshot?.tvRequestCommand ? 'Viewers use !rqshow.' : 'Restart the local server to enable !rqshow.'} Max runtime uses episode length.`
  ].filter(Boolean).join(' ');
  $('#viewer-limit-help').textContent = Number(config.perPerson) > 0
    ? `Each viewer can have up to ${config.perPerson} approved and ${Number(config.perPerson) + 2} total across approved and pending.`
    : 'Leave blank for unlimited suggestions per viewer.';
  const plan = $('#setup-publish-plan');
  plan.hidden = !snapshot || marbles || config.ballotMode === 'people' || !['idle','paused'].includes(snapshot.phase) || !config.autoAt || !!snapshot.demo;
  plan.textContent = `Auto-publish at ${config.autoAt} approvals · ${publicationTarget({rules:config})}`;
  const wheelEnabled = config.wheelAfter !== 'off';
  const rankedFinal = config.wheelAfter === 'second';
  const elimination = config.wheelMode === 'elimination';
  const ranked = $('#poll-settings [data-poll="1"]');
  if (!ranked) return;
  wheelSetupToggle.parentElement.classList.toggle('wheel-setup-enabled',wheelEnabled);
  $('#wheel-setup-state').textContent = rankedFinal ? 'After ranked vote' : wheelEnabled ? 'After first vote' : 'Off';
  const runoffSpots = $('#runoff-spots-field');
  $('#wheel-mode-field').hidden = !wheelEnabled;
  $('#wheel-size-field').hidden = !rankedFinal;
  $('#wheel-size').disabled = !rankedFinal;
  $('#wheel-mode-help').textContent = elimination ? 'Each spin removes one title. Higher scores are less likely to be eliminated.' :
    'One spin picks the winner. Higher scores get bigger slices.';
  $('#wheel-plan').textContent = rankedFinal ? 'Viewers rank the finalists. Their ranking points set the odds for the wheel finale.' :
    wheelEnabled ? 'The first vote sets the odds. The host starts the wheel after voting closes.' :
    'A first vote and a runoff decide the winner. A close result can trigger a tiebreaker.';
  $('#tiebreak-margin-field').hidden = !config.autoTiebreak;
  $('#tiebreak-margin-help').textContent = wheelEnabled ? 'Automatic tiebreaks apply to rounds that finish by poll. After a ranked vote, you can choose a 1v1 before the wheel spins.' :
    config.autoTiebreak ? '0% means exact tie. A margin of 1% also includes choices within 1 percentage point of the leader.' :
    'You can open a single-choice 1v1 from the second poll’s results.';
  runoffSpots.hidden = config.wheelAfter === 'first' && !settingsReview.open;
  $('#runoff-spots-label').textContent = rankedFinal ? 'Ranked ballot spots' : 'Runoff spots';
  rules.elements.runoffSize.placeholder = rankedFinal ? String(wheelFinalistDefault) : 'Automatic';
  $('#runoff-help').textContent = rankedFinal ? `The top ${config.runoffSize || wheelFinalistDefault} choices advance. Ties at the cutoff advance together.` :
    'Automatically advances 4 from ballots under 15 movies, or 5 from larger ballots. Ties at the cutoff always advance.';
  ranked.hidden = config.wheelAfter === 'first' && !settingsReview.open;
  ranked.querySelector('summary').textContent = rankedFinal ? 'Ranked vote' : 'Runoff';
  ranked.querySelector('[data-field="type"]').closest('.explained-field').hidden = rankedFinal;
  ranked.querySelector('[data-field="maxOptions"]').closest('.explained-field').hidden = rankedFinal || config.pollSettings[1].type !== 'multi_choice';
  ranked.querySelector('[data-field="maxOptions"]').required = !rankedFinal && config.pollSettings[1].type === 'multi_choice';
  ranked.querySelector('[data-field="maxPoints"]').closest('.explained-field').hidden = rankedFinal || config.pollSettings[1].type !== 'point_assignment';
  $('#poll-settings-summary').textContent = wheelEnabled ? rankedFinal ? '2 votes + wheel' : '1 vote + wheel' :
    !config.autoTiebreak ? '2 votes + optional 1v1' : Number(config.tiebreakMargin) > 0 ? `Tie margin ${config.tiebreakMargin}%` : '2 votes + exact tie';
  renderSettingsFlow(config);
  const preset = presets.find(([,from,to]) => String(from) === config.yearFrom && String(to) === config.yearTo);
  $('#year-preset').value = preset ? `${preset[1]}:${preset[2]}` : '';
  $('#year-summary').textContent = preset?.[0] ?? releaseRange(config);
  const genreCount = config.genres.length + config.excludedGenres.length;
  const chosenGenres = [...config.genres,...config.excludedGenres];
  $('#genre-summary').textContent = genreCount ? `${config.excludedGenres.length ? 'NOT: ' : ''}${chosenGenres.slice(0,2).join(', ')}${genreCount > 2 ? ` +${genreCount - 2}` : ''}` : 'Any';
  $('#exceptions-summary').textContent = config.months && (config.lowVotes !== '' || (config.from && config.to)) ? 'On' : 'Off';
  $('#lowVotes').disabled = !config.months;
  $('#low-votes-status').textContent = config.months ? 'Recent showings at or below this vote count can pass the rewatch rule. Older showings already pass.' :
    'Set a rewatch gap to use this exception.';
  if (snapshot?.phase === 'paused') {
    $('#pause-help').textContent = 'Reopening rechecks rejected movies too. Newly eligible requests may exceed the per-viewer limit; host declines stay declined.' +
      (config.autoAt && !marbles && config.ballotMode !== 'people' ? ` At ${config.autoAt} approvals, reopening automatically opens the poll${!snapshot.demo && config.pollShared.broadcast ? ' and posts the link in DGG' : ''}.` : '');
  }
  const locked = snapshot && !['idle','complete','paused'].includes(snapshot.phase);
  const effective = locked ? snapshot.rules : config;
  const demo = snapshot?.demo && !['idle','complete'].includes(snapshot.phase);
  renderRoundRules($('#rule-summary'),effective,demo,true);
  $('#announcement').hidden = demo || !['idle','collecting'].includes(snapshot?.phase);
  const announcement = $('#announcement-text');
  const text = announcementText(effective) + (effective.marblesMode === 'titles' ? '\nThe approved titles race in Marbles on Stream.' : '');
  if (announcement.textContent !== text) {
    announcement.textContent = text;
    $('#announcement-status').hidden = true;
  }
  updateDraftSummary(currentRules());
}

$('#copy-announcement').addEventListener('click',async () => {
  const announcement = $('#announcement-text');
  const status = $('#announcement-status');
  try {
    await navigator.clipboard.writeText(announcement.textContent);
    status.textContent = 'Copied. Paste it into DGG chat.';
  } catch {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(announcement);
    selection.removeAllRanges();
    selection.addRange(range);
    status.textContent = 'Press Ctrl+C to copy the selected message.';
  }
  status.hidden = false;
});

function renderQueue(state) {
  const peopleOnly = usesNames(state.rules);
  const collecting = queueOpen(state);
  const marbles = isMarbles(state.rules);
  const choices = marbles ? (state.choices ?? []).map(choice => ({...choice,title:choice.id.slice(7)})) : state.choices ?? [];
  const choicePanel = $('#named-choices');
  const titlesRace = state.rules.marblesMode === 'titles';
  choicePanel.hidden = (titlesRace || !collecting) && !choices.length;
  if (choicePanel.hidden) choicePanel.open = false;
  $('#named-choice-count').textContent = choices.length ? `${choices.length} added` : '';
  $('#named-choice-form').hidden = titlesRace || !collecting;
  $('#named-choice-label').textContent = marbles ? 'Race entrants' : peopleOnly ? 'Named choices' : 'Add a viewer’s Choice';
  if (marbles && peopleOnly && collecting && choicePanel.dataset.signups !== state.phase) choicePanel.open = true;
  choicePanel.dataset.signups = state.phase;
  $('#named-choice-help').textContent = marbles ?
    (peopleOnly ? 'Add a username here or open signups for ' + requestCommands(state.rules,true)[0].name + ' in DGG chat.' :
      'These names were already added to this lineup.') : peopleOnly
    ? 'Add a username here, or have viewers type !rqchoice by itself in DGG chat. Publish the ballot when signups are ready.'
    : 'Enter a username to add an option like Alex Choice. Only the host can add these entries in a title poll.';
  const unavailable = busy || !serverOnline;
  for (const control of $('#named-choice-form').elements) control.disabled = unavailable;
  const choiceList = $('#named-choice-list');
  const choiceKey = JSON.stringify([choices,collecting,unavailable]);
  if (choiceList.dataset.key !== choiceKey) {
    choiceList.dataset.key = choiceKey;
    choiceList.replaceChildren(...choices.map(choice => {
      const row = element('li');
      row.append(element('span',null,choice.title));
      if (collecting) {
        const button = element('button','small quiet','Remove');
        button.type = 'button';
        button.disabled = unavailable;
        button.setAttribute('aria-label',`Remove ${choice.title}`);
        button.addEventListener('click',() => act({action:'remove-choice',id:choice.id}));
        row.append(button);
      }
      return row;
    }));
  }
  $('#queue-title').textContent = peopleOnly ? (marbles ? 'Race signups' : 'People’s choices') : 'Request queue';
  for (const selector of ['.filters','.queue-search','#rows']) $(selector).hidden = peopleOnly;
  showConductorsChoice($('#host-choice-card'),state.includeConductorsChoice && (collecting || state.phase === 'paused'),marbles);
  if (peopleOnly) {
    $('#shortlist-count').textContent = `${choices.length} joined`;
    $('#empty').hidden = collecting || choices.length > 0;
    $('#empty-title').textContent = marbles ? 'No racers yet' : 'No named choices yet';
    $('#empty-text').textContent = marbles ? 'Open signups to build the lineup.' : 'Open suggestions to build the ballot.';
    return;
  }
  const count = status => state.requests.filter(row => row.status === status).length;
  const approvedCount = count('approved');
  $('#shortlist-count').textContent = `${approvedCount} approved`;
  for (const button of document.querySelectorAll('[data-filter]')) {
    const value = button.dataset.filter;
    button.setAttribute('aria-pressed', value === filter);
    button.querySelector('span').textContent = value === 'all' ? state.requests.length : count(value);
  }
  const query = $('#queue-search').value.trim().toLocaleLowerCase();
  const filtered = state.requests.filter(row => filter === 'all' || row.status === filter);
  const visible = filtered.filter(row => !query || [row.movie?.title,row.movie?.year,row.query,row.user,row.reason]
    .filter(value => value != null).join(' ').toLocaleLowerCase().includes(query));
  if (filter === 'pending') visible.sort((a,b) => (a.receivedAt ?? Infinity) - (b.receivedAt ?? Infinity));
  else visible.reverse();
  $('#queue-results').hidden = !query;
  $('#queue-results').textContent = `${visible.length} of ${filtered.length} requests match`;
  $('#empty').hidden = !!visible.length;
  $('#empty-title').textContent = state.phase === 'collecting' ? 'Waiting for requests' : 'No titles in the queue';
  if (state.requests.length) {
    $('#empty-title').textContent = !query && filter === 'pending' ? 'You’re caught up' : 'No matching requests';
    $('#empty-text').textContent = query ? 'Clear the search or choose a different filter.'
      : filter === 'pending' ? 'Open Approved to see the current shortlist.' : 'Choose All to see the whole queue.';
  } else {
    $('#empty-text').replaceChildren(state.demo ? 'Click Add sample requests to load demo titles.' :
      state.phase === 'collecting' ? `Viewers can send ${chatRequestUsage(state.rules)} in DGG chat.` : 'Add a title yourself or open suggestions to take requests from chat.');
  }
  const key = JSON.stringify([visible,state.phase,busy,serverOnline,state.serverRevision]);
  if (key === renderedRows) return;
  renderedRows = key;
  $('#rows').replaceChildren(...visible.map(row => {
    const article = element('article','request-row');
    const info = element('div','request-info');
    const title = row.movie ? [row.movie.title,row.movie.year,row.movie.mediaType === 'tv' ? 'TV' : null].filter(Boolean).join(' · ') : row.query;
    const heading = element('h3',null,title);
    if (row.movie?.imdbId) {
      const link = element('a',null,title);
      link.href = 'https://www.imdb.com/title/' + row.movie.imdbId + '/';
      link.target = '_blank';
      link.rel = 'noopener';
      heading.replaceChildren(link);
    }
    const source = row.hostOverride ? 'Added by host · Rules bypassed' : row.hostAdded ? 'Added by host' : row.user;
    const meta = [source, row.movie?.runtime ? row.movie.runtime + ' min' : '', row.reason || row.movie?.genres?.slice(0,2).join(', ')].filter(Boolean);
    info.append(heading, element('p',null,meta.join(' · ')));
    const actions = element('div','row-actions');
    actions.append(element('span','status ' + row.status,statuses[row.status]));
    if (row.status === 'pending' && Number.isFinite(row.receivedAt)) {
      const time = element('time','request-age');
      time.dateTime = new Date(row.receivedAt).toISOString();
      time.title = new Date(row.receivedAt).toLocaleString();
      actions.append(time);
    }
    function decision(label, value) {
      const button = element('button','small',label);
      button.type = 'button';
      button.disabled = busy || !serverOnline;

      button.addEventListener('click', () => act({action:'decide',id:row.id,decision:value}));
      actions.append(button);
    }
    if (collecting && row.status === 'pending') {
      const verifyRelease = row.movie?.digitalRelease?.status === 'unknown' && !row.movie.digitalReleaseConfirmed;
      decision(verifyRelease ? 'Confirm US digital release & approve' : 'Approve','approve');
    }
    if (collecting && row.status === 'approved') decision('Return to review','review');
    if (state.phase === 'idle' && row.staged) decision('Remove','reject');
    if (collecting && ['pending','approved'].includes(row.status)) decision(row.status === 'approved' ? 'Remove' : 'Decline','reject');
    if (collecting && row.retryable) decision('Retry lookup','retry');
    if (collecting && state.serverRevision === serverRevision && row.status === 'rejected' && row.reason === 'Declined by host') decision('Recheck request','restore');
    article.append(poster(row.movie),info,actions);
    return article;
  }));
  updateRequestAge();
}

const relativeTime = new Intl.RelativeTimeFormat('en',{style:'short'});
function updateRequestAge() {
  for (const time of document.querySelectorAll('.request-age')) {
    const minutes = Math.max(0,Math.floor((Date.now() - Date.parse(time.dateTime))/60000));
    time.textContent = minutes === 0 ? 'Just now' : minutes >= 1440 ? relativeTime.format(-Math.floor(minutes/1440),'day') :
      minutes >= 60 ? relativeTime.format(-Math.floor(minutes/60),'hour') : relativeTime.format(-minutes,'minute');
  }
}

function nextVoteStep(state) {
  const {phase,rules,polls} = state;
  if (phase === 'tiebreak') return 'Winner or host pick if tied';
  if (phase === 'first') {
    if (rules.wheelAfter === 'first' || polls[0]?.demoWheel) return 'Weighted wheel';
    return rules.wheelAfter === 'second' ? 'Ranked vote for the finalists' : 'Runoff if two or more choices advance';
  }
  if (rules.wheelAfter === 'second') return 'Weighted wheel';
  if (!rules.autoTiebreak) return 'Result, with an optional host 1v1';
  return rules.tiebreakMargin ? `Result or tiebreaker within ${percentagePoints(rules.tiebreakMargin)}` : 'Winner unless there’s an exact tie';
}

function renderPolls(state) {
  const panel = $('#polls');
  const focus = $('#vote-focus');
  const latest = state.polls.at(-1);
  const active = votePhases.includes(state.phase) && latest && !latest.results;
  const key = JSON.stringify([state.polls,state.winner,state.winners,state.phase,state.demo,isMarbles(state.rules)]);
  if (key === renderedPolls) {
    if (active) $('#host-poll-timer').textContent = pollTime(latest.endTime) === 'Closed' ? 'Counting votes…' : pollTime(latest.endTime);
    return;
  }
  renderedPolls = key;
  focus.hidden = isMarbles(state.rules) || (!active && state.phase !== 'complete');
  focus.replaceChildren();
  if (!focus.hidden) {
    const copy = element('div','vote-focus-copy');
    const winners = state.winners ?? [];
    const title = element('h2',null,active ? latest.title : state.winner || 'No winner');
    title.id = 'vote-focus-title';
    const stage = active ? latest.headToHead ? 'Head-to-head' : state.phase === 'runoff' && latest.type === 'ranked_choice' ? 'Ranked vote' : voteNames[votePhases.indexOf(state.phase)]
      : winners.length > 1 ? 'Shared result' : state.winner ? 'Winner' : 'Round complete';
    copy.append(element('p','vote-focus-stage',stage),title);
    if (active && latest.demoConfig) copy.append(element('p','help',demoPublicationText(latest)));
    if (active && state.phase === 'tiebreak' && !latest.headToHead) {
      const close = state.polls.at(-2)?.results?.advanced?.length;
      copy.append(element('p','help',close
        ? `These titles finished within ${percentagePoints(state.rules.tiebreakMargin)} of first place.`
        : 'These titles tied for first in the runoff.'));
    }
    if (active && latest.movies?.length) {
      const ballot = element('details','host-ballot');
      const choices = element('ul');
      choices.append(...latest.movies.map(movie => element('li',null,movie.title)));
      ballot.append(element('summary',null,`On the ballot · ${latest.movies.length}`),choices);
      copy.append(ballot);
    }
    if (!active && state.wheel?.winnerId) copy.append(element('p','help','Selected by the weighted wheel.'));
    if (!active && winners[0]?.custom && winners.length === 1) {
      copy.append(element('p','help',winners[0].id === conductorsChoice.id ? 'The conductor picks what to watch.' : 'The winning viewer picks what to watch.'));
    }
    else if (!active && winners.length > 1) copy.append(element('p','help','The host makes the final pick.'));
    else if (!active && !state.winner) copy.append(element('p','help','The round ended without a winning movie.'));
    if (!active && winners.length === 1) focus.append(poster(winners[0]));
    focus.append(copy);
    if (active) {
      const actions = element('div','vote-focus-actions');
      const clock = element('time','timer',pollTime(latest.endTime) === 'Closed' ? 'Counting votes…' : pollTime(latest.endTime));
      clock.id = 'host-poll-timer';
      actions.append(clock,element('p','vote-next','Up next · ' + nextVoteStep(state)));
      if (!state.demo) {
        const open = element('a',null,'Open poll on DinkDonk');
        open.href = 'https://dinkdonk.mov/poll/' + latest.id;
        open.target = '_blank';
        open.rel = 'noopener';
        actions.append(open);
      }
      focus.append(actions);
    }
  }
  const rows = state.polls.map((poll,index) => {
    if (!poll.results) return null;
    const result = element('details','host-poll-results');
    result.append(element('summary',null,`${poll.headToHead ? 'Head-to-head' : index === 1 && poll.type === 'ranked_choice' ? 'Ranked vote' : voteNames[index]} results`));
    if (poll.demoConfig) result.append(element('p','help',demoPublicationText(poll)));
    if (!state.demo) {
      const link = element('a','help','Open completed poll on DinkDonk');
      link.href = 'https://dinkdonk.mov/poll/' + poll.id;
      link.target = '_blank';
      link.rel = 'noopener';
      result.append(link);
    }
    const tallies = poll.results.tallies ?? [];
    if (tallies.length) {
      for (let index = tallies.length - 1; index >= 0; index--) {
        const tally = tallies[index];
        const round = element('details','host-poll-results');
        round.open = index === tallies.length - 1;
        const label = round.open ? `Final tally · Round ${tally.number}` : `Round ${tally.number}`;
        const list = element('ol','vote-results-list');
        renderResultRows(list,runoffTally(poll.results,index));
        round.append(element('summary',null,label),list);
        result.append(round);
      }
    } else {
      const list = element('ol','vote-results-list');
      renderResultRows(list,poll.results);
      result.append(list);
    }
    return result;
  }).filter(Boolean).reverse();
  panel.hidden = !rows.length;
  panel.replaceChildren(element('h2',null,'Poll history'),...rows);
}

function demoPublicationText(poll) {
  const {duration,resultState,broadcast,randomize,maxOptions,maxPoints} = poll.demoConfig;
  const audience = {public:'Public',conductor:'Conductors',admin:'Admins'};
  return [`Configured: ${duration} min ${pollTypes[poll.type]?.toLowerCase() ?? ''}`,
    `Results: ${audience[resultState] ?? resultState}`,broadcast ? 'DGG chat post on' : 'DGG chat post off',
    randomize ? 'Shuffle on' : 'Shuffle off',maxOptions && `Up to ${maxOptions} choices per voter`,
    maxPoints && `Up to ${maxPoints} points per voter`].filter(Boolean).join(' · ');
}

function workflowStatus(state) {
  if (!serverOnline) return 'Local server disconnected. Actions are disabled until it reconnects.';
  if (busy) return ({resume:'Rechecking the queue and applying your rules…', 'add-demo':'Adding sample requests…',
    'prepare-marbles':'Preparing the race lineup…',
    'add-demo-five':'Adding samples from the demo bank…',
    'add-host-movie':'Looking up the movie…',
    publish:state.demo ? 'Starting the local demo poll…' : 'Publishing the approved shortlist…',
    'restore-defaults':'Restoring default settings…',keys:'Saving API connections…'})[currentAction] ?? 'Updating the round…';
  if (isMarbles(state.rules)) {
    if (state.phase === 'collecting') return usesNames(state.rules)
      ? (state.demo ? 'Add demo racers or simulate !play. Prepare the race when the lineup is ready.' :
        'Signups are open in DGG chat. Prepare the race when the lineup is ready.')
      : 'Requests are open. Approved titles join the lineup until you prepare the race.';
    if (state.phase === 'reviewing') return 'Entries are closed. Review the lineup and prepare the race when ready.';
    if (state.phase === 'marbles') return state.race?.started
      ? 'The Booth overlay is hidden. Edit the lineup or prepare a new round to show it again.'
      : 'Copy or download the lineup, then run the race in Marbles on Stream.';
    if (state.phase === 'idle') return 'Choose how to collect racers, then open entries or try a local demo.';
  }
  if (state.phase === 'collecting') {
    if (state.rules.ballotMode === 'people') return 'Collect named choices here or with !rqchoice in DGG chat, then publish the ballot.';
    const count = state.requests.filter(item => item.status === 'approved').length;
    const review = state.requests.filter(item => item.status === 'pending').length;
    const approvals = `${count} approved`;
    return `${approvals}${review ? ` · ${review} awaiting review` : ''}. ` + (state.rules.autoAt
      ? `The first poll opens automatically at ${state.rules.autoAt} approvals${state.demo ? ' in this demo' : state.rules.pollShared.broadcast ? ' and is posted to DGG chat' : ''}.`
      : state.demo ? 'Use the sample buttons to fill the queue.' : `Viewers can send ${chatRequestUsage(state.rules)} in DGG chat.`);
  }
  if (state.phase === 'wheel') return state.wheel?.startedAt != null ? 'Wheel finale in progress.' : 'Start the next spin when you’re ready.';
  if (state.phase === 'first' && (state.rules.wheelAfter === 'first' || (state.rules.wheelAfter === 'off' && state.polls.at(-1)?.demoWheel))) return 'The first vote sets the odds for the weighted wheel.';
  if (state.phase === 'runoff' && state.rules.wheelAfter === 'second') return 'Ranking points set the odds for the weighted wheel.';
  const ballotSize = state.polls[0]?.ids.length ?? 0;
  const rankedFinal = state.rules.wheelAfter === 'second';
  const qualifierLimit = state.rules.runoffSize ?? (rankedFinal ? wheelFinalistDefault : null);
  const spots = Math.min(ballotSize,runoffCount(ballotSize,qualifierLimit));
  return ({idle:!state.keys.dink ? 'Connect DinkDonk to run live polls, or try a local demo without posting to chat.' :
    state.requests.some(row => row.staged) ? 'Movies added in setup carry into the next live round. Review the settings, then start suggestions.' :
    'Review the round settings, then open suggestions in DGG chat or try a local demo.',
    reviewing:'Suggestions are closed. Finish reviewing, publish when ready, or reopen suggestions.',
    paused:'Incoming suggestions are paused. Edit the rules, then apply them and reopen the queue.',
    first:`The top ${spots} choices advance to the ${rankedFinal ? 'ranked vote' : 'runoff'}. Ties at the cutoff advance together.`,
    runoff:(state.rules.autoTiebreak ?? true) ? state.rules.tiebreakMargin
      ? `A third poll opens if another choice finishes within ${percentagePoints(state.rules.tiebreakMargin)} of first place.`
      : 'Runoff in progress. An exact tie opens a third poll.' : 'Runoff in progress. The host can open a 1v1 after voting closes.',
    tiebreak:'This is the final vote. An exact tie gives the host the final pick.',
    complete:state.demo ? 'Review the demo results or return to setup to clear the sample round.' :
      'Review the results, or prepare a new round to clear the queue and keep your settings.',
    publishing:'Opening the first poll on DinkDonk…',
    'publishing-runoff':rankedFinal ? 'First vote complete. Opening the ranked vote…' : 'First vote complete. Opening the runoff…',
    'publishing-tiebreak':'Runoff complete. Opening the tiebreaker…',
    'publish-error':'Publication needs attention. Use the recovery controls below.'})[state.phase] ?? 'Preparing the next poll…';
}

const marblesLaunchForm = $('#marbles-launch-form');

function renderMarblesHandoff(state) {
  const panel = $('#marbles-handoff');
  panel.hidden = !state.race;
  if (!state.race) {
    $('#marbles-copy-status').hidden = true;
    $('#marbles-launch-settings').open = false;
    return;
  }
  const started = state.race.started === true;
  $('#marbles-handoff-title').textContent = started ? 'Marbles game started' : 'Marbles lineup ready';
  const count = state.race.entries.length;
  $('#marbles-lineup-count').textContent = count + (count === 1 ? ' entrant' : ' entrants');
  $('#edit-racers').hidden = state.phase !== 'marbles';
  const unavailable = busy || !serverOnline;
  const markStarted = $('#marbles-started');
  markStarted.hidden = state.phase !== 'marbles' || started;
  markStarted.disabled = unavailable || state.serverRevision !== serverRevision;
  $('#edit-racers').disabled = unavailable;
  $('#copy-racers').disabled = unavailable;
  const launcher = state.marblesLauncher;
  const path = launcher?.exe ?? '';
  $('#open-steam-marbles').hidden = !!path;
  $('#open-custom-marbles').hidden = !path;
  $('#open-custom-marbles').disabled = unavailable;
  $('#marbles-launch-settings').hidden = !launcher?.custom;
  $('#marbles-launch-mode').textContent = path ? 'Custom path' : 'Steam';
  $('#reset-marbles-launcher').hidden = !path;
  if (marblesLaunchForm.dataset.savedPath !== path) {
    marblesLaunchForm.dataset.savedPath = path;
    marblesLaunchForm.elements.path.value = path;
  }
  for (const control of marblesLaunchForm.elements) control.disabled = unavailable;
}

function marblesStatus(copy) {
  const status = $('#marbles-copy-status');
  status.textContent = copy;
  status.hidden = !copy;
}

$('#copy-racers').addEventListener('click',async () => {
  try {
    await navigator.clipboard.writeText(snapshot.race.entries.map(entry => entry.raceName).join('\r\n'));
    marblesStatus('Entrants copied. Click Paste in Marbles.');
  } catch {
    marblesStatus('Clipboard unavailable. Use Download CSV and import it in Marbles.');
  }
});
$('#marbles-started').addEventListener('click',() => act({action:'marbles-started'}));
$('#edit-racers').addEventListener('click',() => act({action:'reopen-marbles'}));
marblesLaunchForm.addEventListener('submit',async event => {
  event.preventDefault();
  marblesStatus('');
  if (await act({action:'save-marbles-launcher',path:marblesLaunchForm.elements.path.value})) {
    marblesStatus('Executable path saved on this PC.');
  }
});
$('#reset-marbles-launcher').addEventListener('click',async () => {
  marblesStatus('');
  if (await act({action:'save-marbles-launcher',path:''})) marblesStatus('Marbles will open through Steam.');
});
$('#open-custom-marbles').addEventListener('click',async () => {
  marblesStatus('');
  if (await act({action:'launch-marbles'})) marblesStatus('Opening Marbles on Stream…');
});

function render(state) {
  snapshot = state;
  const error = message || state.error;
  $('#notice').hidden = !error;
  $('#notice').textContent = error;
  $('#server-update').hidden = state.serverRevision === serverRevision;
  const phase = state.phase === 'collecting' && isMarbles(state.rules) && usesNames(state.rules)
    ? 'Signups open' : phases[state.phase];
  $('#phase').textContent = state.demo ? 'Demo · ' + phase : phase;
  $('#phase').dataset.phase = state.phase;
  $('#workflow-status').textContent = workflowStatus(state);
  $('#chat').textContent = !serverOnline ? 'Local server disconnected' : state.chat === 'connected' ? 'DGG connected' : state.chat === 'busy' ? 'DGG queue busy' : 'Connecting to DGG';
  $('#chat').dataset.online = serverOnline && state.chat === 'connected';
  if (editorPhase !== state.phase && state.phase === 'collecting') filter = 'pending';
  const archive = ['complete','publish-error','wheel','marbles',...votePhases].includes(state.phase) || state.phase.startsWith('publishing');
  if (queueArchived !== archive) {
    $('#queue-disclosure').open = !archive;
    queueArchived = archive;
  }
  $('#queue-summary').hidden = !archive;
  renderSetup(state);
  renderQueue(state);
  renderPolls(state);
  renderMarblesHandoff(state);
  const matchup = headToHeadChoices(state);
  const matchupPanel = $('#head-to-head-controls');
  matchupPanel.hidden = state.serverRevision !== serverRevision || matchup.length !== 2;
  if (state.phase === 'wheel' && matchupPanel.previousElementSibling?.id !== 'wheel-controls') $('#wheel-controls').after(matchupPanel);
  if (state.phase !== 'wheel' && matchupPanel.previousElementSibling?.id !== 'vote-focus') $('#vote-focus').after(matchupPanel);
  $('#publish-head-to-head').disabled = busy || !serverOnline;
  $('#head-to-head-matchup').textContent = matchup.map(choice => choice.title).join(' vs. ');
  renderWeightedWheel($('#host-wheel'),state,wheelSound);
  $('#wheel-controls').hidden = state.phase !== 'wheel';
  $('#spin-wheel').hidden = state.phase !== 'wheel' || state.wheel?.startedAt != null;
  $('#spin-wheel').textContent = state.wheel?.mode === 'elimination' ? 'Spin to eliminate' : 'Spin for the winner';
  $('#spin-wheel').disabled = busy || !serverOnline || state.serverRevision !== serverRevision;
}

async function act(data) {
  if (busy || !snapshot || !serverOnline) return;
  if (data.action === 'prepare-round') {
    await setupSaving;
    await saveSetup();
    if (busy || !serverOnline) return;
  }
  clearTimeout(setupSaveTimer);
  busy = true;
  currentAction = data.action;
  message = '';
  render(snapshot);
  try {
    await setupSaving;
    snapshot = await request('/api/action',data);
    if (['restore-defaults','start','start-demo','resume','prepare-round'].includes(data.action)) setupFilled = false;
    return true;
  } catch (error) {
    message = error.message;
  } finally {
    busy = false;
    currentAction = '';
    render(snapshot);
    scheduleSetupSave();
  }
}

rules.addEventListener('input',() => {
  updateSummary();
  scheduleSetupSave();
});
rules.addEventListener('change',saveSetup);
rules.addEventListener('invalid',event => {
  for (let parent = event.target.parentElement; parent && parent !== rules; parent = parent.parentElement) {
    if (parent.tagName === 'DETAILS') parent.open = true;
  }
},true);
$('#queue-search').addEventListener('input',() => { if (snapshot) renderQueue(snapshot); });
function updateHostMovieMode() {
  const direct = $('#host-movie-mode').value === 'approve';
  $('#host-movie-enforce').hidden = !direct;
  $('#host-movie-submit').textContent = direct ? 'Approve title' : 'Add to queue';
  $('#host-movie-help').textContent = direct
    ? 'Adds the movie to the ballot shortlist. Clear the checkbox to bypass the round rules.'
    : 'Follows the round’s approval mode. Host additions are exempt from the viewer limit.';
}
$('#host-movie-mode').addEventListener('change',updateHostMovieMode);
$('#host-movie-form').addEventListener('submit',async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const queue = form.elements.mode.value === 'queue';
  if (await act({action:'add-host-movie',query:form.elements.query.value,queue,enforceRules:queue || form.elements.enforceRules.checked,
    rules:snapshot?.phase === 'idle' ? currentRules() : undefined})) {
    form.reset();
    updateHostMovieMode();
    $('#queue-search').value = '';
    $('[data-filter="all"]').click();
  }
});
function confirmRoundAction(title,copy,button) {
  const dialog = $('#round-confirmation');
  $('#round-confirmation-title').textContent = title;
  $('#round-confirmation-copy').textContent = copy;
  $('#round-confirmation-submit').textContent = button;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener('close',() => resolve(dialog.returnValue === 'confirm'),{once:true}));
}

rules.addEventListener('submit',async event => {
  event.preventDefault();
  if (!snapshot || !serverOnline || settingsReview.open) return;
  const action = snapshot.phase === 'paused' ? 'resume' : event.submitter?.id === 'start-demo' ? 'start-demo' : 'start';
  if (action !== 'resume' && (snapshot.race || snapshot.polls.length || snapshot.requests.some(row => action === 'start-demo' || !row.staged))) {
    if (!await confirmRoundAction('Start a new round?',action === 'start-demo'
      ? 'Starting a demo replaces the current queue and poll results.'
      : 'Starting suggestions clears previous requests and results. Movies added in setup carry over.','Start round')) return;
  }
  act({action,rules:currentRules()});
});
$('#connect-dink').addEventListener('click',openApiSettings);
$('#pause').addEventListener('click',async () => {
  if (await act({action:'pause'})) $('#review-all-settings').click();
});
viewerLimitForm.addEventListener('submit', event => {
  event.preventDefault();
  act({action:'viewer-limit',perPerson:viewerLimitForm.elements.perPerson.value});
});
async function returnToSetup(action) {
  if (await act({action})) {
    $('#host-movie-form').reset();
    updateHostMovieMode();
    $('#host-movie').open = false;
    $('#queue-search').value = '';
    $('[data-filter="all"]').click();
  }
}
$('#prepare-round').addEventListener('click', async () => {
  const {requests,polls} = snapshot;
  if (isMarbles(snapshot.rules)) {
    if (await confirmRoundAction('Prepare a new round?','Clear the race lineup, requests, and result. Your setup will be kept.','Clear round')) {
      await returnToSetup('prepare-round');
    }
    return;
  }
  const queueCount = `${requests.length} ${requests.length === 1 ? 'movie request' : 'movie requests'}`;
  const pollCount = `${polls.length} ${polls.length === 1 ? 'poll' : 'polls'}`;
  if (!await confirmRoundAction('Prepare a new round?',
    `Clear ${queueCount} and the history for ${pollCount}, then return to setup. Your saved settings will be kept.`,'Clear round')) return;
  await returnToSetup('prepare-round');
});
$('#restore-defaults').addEventListener('click',() => act({action:'restore-defaults'}));
$('#add-demo').addEventListener('click',() => act({action:'add-demo'}));
$('#add-demo-five').addEventListener('click',() => act({action:'add-demo-five'}));
demoSettingsForm.elements.sampleHistory.addEventListener('change',event => {
  $('#demo-fixture-help').hidden = !event.target.checked;
});
demoSettingsForm.addEventListener('submit',event => {
  event.preventDefault();
  const {timing,outcome,sampleHistory} = demoSettingsForm.elements;
  act({action:'configure-demo',timing:timing.value,outcome:outcome.value,sampleHistory:sampleHistory.checked});
});
demoChatForm.addEventListener('submit',async event => {
  event.preventDefault();
  const {username,command} = demoChatForm.elements;
  if (await act({action:'demo-chat',username:username.value,command:command.value}) && !demoChatForm.hidden) command.select();
});
$('#close-demo-vote').addEventListener('click',() => act({action:'close-demo-vote'}));
$('#end-demo').addEventListener('click',() => returnToSetup(snapshot.phase === 'complete' ? 'prepare-round' : 'stop'));
apiKeysForm.addEventListener('submit',async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const saved = await act({action:'keys',...Object.fromEntries(new FormData(form))});
  if (saved) form.reset();
  apiFeedback.hidden = !saved && !message;
  apiFeedback.dataset.error = String(!saved);
  apiFeedback.textContent = saved ? 'Saved on this computer.' : message;
  updateApiSaveButton();
});
$('#publish').addEventListener('click',async () => {
  if (isMarbles(snapshot.rules)) {
    const pending = snapshot.requests.filter(row => ['pending','looking'].includes(row.status)).length;
    if (pending && !await confirmRoundAction('Prepare the race?',pending + ' unapproved requests will stay out of the lineup.','Prepare race')) return;
    await act({action:'prepare-marbles'});
    return;
  }
  if (!snapshot.demo && !await confirmRoundAction('Publish the first poll?',
    `${$('#publish-readiness').textContent} ${publicationTarget(snapshot)}. Suggestions close when publication begins.`,'Publish first poll')) return;
  if (queueOpen(snapshot) && !$('#publish').disabled) act({action:'publish'});
});
$('#conductors-choice').addEventListener('click',() => act({action:'conductors-choice',enabled:!snapshot?.includeConductorsChoice}));
$('#named-choice-form').addEventListener('submit',async event => {
  event.preventDefault();
  const form = event.currentTarget;
  if (await act({action:'add-choice',username:form.elements.username.value})) form.reset();
});
$('#publish-wheel-demo').addEventListener('click',() => act({action:'publish-wheel-demo'}));
$('#publish-head-to-head').addEventListener('click',async () => {
  const finalists = headToHeadChoices(snapshot);
  if (finalists.length !== 2) return;
  const matchup = finalists.map(choice => choice.title).join(' vs. ');
  if (!snapshot.demo && !await confirmRoundAction('Publish a 1v1 vote?',`${matchup}. ${publicationTarget(snapshot)}.`,'Publish 1v1')) return;
  await act({action:'publish-head-to-head'});
});
$('#spin-wheel').addEventListener('click',() => {
  enableWheelAudio();
  act({action:'spin-wheel'});
});
wheelSoundToggle.addEventListener('change',enableWheelAudio);
$('#stop').addEventListener('click',() => act({action:'close-suggestions'}));
$('#reopen-suggestions').addEventListener('click',async () => {
  const {rules,requests,demo} = snapshot;
  if (!isMarbles(rules) && rules.ballotMode !== 'people' && rules.autoAt && requests.filter(row => row.status === 'approved').length >= rules.autoAt &&
      !await confirmRoundAction('Reopen suggestions?',`The approval target is already reached. Reopening automatically starts the ${demo ? 'demo poll' : 'poll'}${!demo && rules.pollShared.broadcast ? ' and posts the link in DGG' : ''}.`,'Reopen suggestions')) return;
  if (snapshot.phase === 'reviewing') act({action:'reopen-suggestions'});
});
$('#abort').addEventListener('click',() => act({action:'abort'}));
$('#retry-publish').addEventListener('click',() => act({action:'recover'}));
$('#recovery').addEventListener('submit', event => {
  event.preventDefault();
  act({action:'recover',id:event.currentTarget.elements.id.value.trim()});
});
for (const button of document.querySelectorAll('[data-filter]')) {
  button.addEventListener('click', () => {
    filter = button.dataset.filter;
    if (snapshot) renderQueue(snapshot);
  });
}

async function refresh() {
  if (!busy) {
    try {
      const {value:state} = await readHostState();
      if (!busy) {
        const reconnecting = !serverOnline;
        serverOnline = true;
        if (state !== lastPolledState || !snapshot || reconnecting) {
          lastPolledState = state;
          render(state);
        } else {
          renderPolls(state);
          updateRequestAge();
        }
      }
    } catch {
      serverOnline = false;
      if (snapshot) render(snapshot);
      else $('#chat').textContent = 'Local server disconnected';
    }
  }
  setTimeout(refresh, 1000);
}
refresh();
