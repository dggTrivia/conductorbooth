import {$, defaults, element, phases, pollTime, poster, releaseRange, renderResultRows, renderRoundRules, request, runoffCount, runoffTally, serverRevision, statuses} from './shared.js';
import {stateReader} from './shared.js';
import {activeTrailerRound, allowsRunoffTrailers, blindClueSettings, conductorsChoice, createWheelAudio, headToHeadChoices, isMarbles, isSfb7, mediaModes, peopleChoiceDefaults, renderApprovalProgress, renderWeightedWheel, requestCommands, sfb7ExactTiebreak, sfb7FirstVoteType, sfb7FirstVoteTypes, sfb7TrailerId, runoffTrailerMinutes, showConductorsChoice, usesNames, wheelFinalistDefault, wheelModes} from './shared.js';

const wheelSoundToggle = $('#wheel-sound');
const wheelSound = createWheelAudio(() => wheelSoundToggle.checked);
const enableWheelAudio = wheelSound.enable;

const rules = $('#rules');
const settingsReview = $('#settings-review');
const hostRoundFlow = $('#host-round-flow');
try {
  hostRoundFlow.open = localStorage.getItem('host-round-flow') === 'expanded';
} catch {
  // The disclosure works for this page even when browser storage is unavailable.
}
hostRoundFlow.addEventListener('toggle',() => {
  try {
    localStorage.setItem('host-round-flow',hostRoundFlow.open ? 'expanded' : 'collapsed');
  } catch {}
});
let reviewPlacements = [];
const blindClueControls = [...$('#blind-clues').querySelectorAll('[data-blind-clue]')];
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
let displayedServerRules;
let peopleChoicePrevious = null;
let setupSaveTimer;
let setupSaving;
let setupSaveStatus = '';
const roundPresetsKey = 'booth-round-presets-v1';
const roundPresetSelect = $('#round-preset-select');
let roundPresets = [];
try {
  const saved = JSON.parse(localStorage.getItem(roundPresetsKey));
  if (Array.isArray(saved)) roundPresets = saved.filter(item => typeof item?.name === 'string' && item.config?.pollSettings);
} catch {}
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
  const {dink,tmdb,youtube} = apiKeysForm.elements;
  for (const button of apiKeysForm.querySelectorAll('[data-test-key]')) {
    button.disabled = !snapshot?.keys[button.dataset.testKey] || !serverOnline || busy ||
      !!apiKeysForm.elements[button.dataset.testKey].value.trim();
  }
  $('#save-api-keys').disabled = ![dink,tmdb,youtube].some(input => !input.disabled && input.value.trim());
}

function openApiSettings(event) {
  overlayMenu.open = false;
  apiFeedback.hidden = true;
  apiDialog.showModal();
  const opener = event?.currentTarget;
  const target = opener?.matches('[data-open-trailer-api],#setup-api-link') ? 'tmdb' : $('#key-warning').dataset.missingKey;
  if (target && !apiKeysForm.elements[target].disabled) apiKeysForm.elements[target].focus();
}

function updateApiConnections(state, config) {
  const names = usesNames(config);
  const marbles = isMarbles(config);
  const required = {
    dink:!marbles || (!names && (Number(config.months) > 0 || ![null,'',undefined].includes(config.maxShowings))),
    tmdb:!names && ['tv','mixed'].includes(config.mediaMode),
    youtube:false
  };
  const labels = {dink:'DinkDonk',tmdb:'TMDB',youtube:'YouTube'};
  const missing = Object.keys(required).filter(name => required[name] && !state.keys[name]);
  const next = missing[0];
  const warning = $('#key-warning');
  warning.hidden = !next;
  warning.dataset.missingKey = next ?? '';
  warning.textContent = next ? `${labels[next]} key needed` : '';
  const summary = $('#api-round-status');
  const status = missing.length ? `Add ${missing.map(name => labels[name]).join(' and ')} for this setup. You can still try a demo.` :
    Object.values(required).some(Boolean) ? 'All keys required for this setup are configured.' : 'This Marbles setup can run without API keys.';
  if (summary.textContent !== status) summary.textContent = status;
  summary.hidden = false;
  summary.dataset.missing = String(missing.length > 0);
  const canEdit = state.resultsError || ['idle','complete','publish-error'].includes(state.phase);
  const locked = $('#api-locked');
  locked.hidden = canEdit && serverOnline;
  locked.textContent = serverOnline ? 'API keys can be changed after this round ends.' : 'Reconnect to the local app to save keys.';
  for (const [name,label] of Object.entries(labels)) {
    const input = apiKeysForm.elements[name];
    const badge = $(`#${name}-key-status`);
    const configured = state.keys[name];
    const supported = Object.hasOwn(state.keys,name);
    const source = state.keySources?.[name];
    const verification = state.keyChecks?.[name];
    const check = apiKeysForm.querySelector(`[data-test-key="${name}"]`);
    check.disabled = !configured || !serverOnline || busy || !!input.value.trim();
    const issue = $(`#${name}-connection-issue`);
    issue.hidden = !verification?.message;
    issue.textContent = verification?.message ?? '';
    badge.textContent = !supported ? 'Restart to enable' : configured
      ? verification?.verified ? 'Verified' : verification ? 'Needs attention' : source === 'saved' ? 'Saved locally' : source === 'environment' ? 'From environment' : 'Configured'
      : required[name] ? 'Missing · required' : 'Missing · optional';
    badge.dataset.status = !supported ? 'unavailable' : configured ? verification?.verified ? 'configured' : verification ? 'required' : 'optional' : required[name] ? 'required' : 'optional';
    input.disabled = !supported || !canEdit || !serverOnline || busy;
    input.placeholder = configured ? 'Paste a new key to replace it' : `Paste your ${label} ${name === 'tmdb' ? 'token or key' : 'key'}`;
  }
  $('#dink-key-card').dataset.required = String(required.dink && !state.keys.dink);
  $('#api-app-version').textContent = state.appVersion ? `Version ${state.appVersion}` : '';
  updateApiSaveButton();
  const preparing = state.phase === 'idle';
  $('#start').hidden = !preparing || !!next;
  const connect = $('#connect-required-key');
  connect.hidden = !preparing || !next;
  connect.textContent = next ? `Add ${labels[next]} key` : '';
  const trailerLookup = isSfb7(config) || (allowsRunoffTrailers(config) && ['before','during'].includes(config.runoffTrailers));
  const missingTrailers = trailerLookup && !state.keys.tmdb && !state.keys.youtube;
  const limitations = [
    missingTrailers && 'Automatic trailer lookup needs a TMDB or YouTube key. You can paste trailer links.',
    config.blindBooking && !state.keys.tmdb && 'Blind Booking has fewer clues without TMDB.',
    !names && config.mediaMode !== 'tv' && config.mode === 'auto' && !state.keys.tmdb &&
      'Without TMDB, auto-approval rejects recent movies whose US digital release can’t be verified.'
  ].filter(Boolean).join(' ');
  const requirements = [
    required.dink && !state.keys.dink && (marbles ? 'a DinkDonk key for watch-history rules' : 'a DinkDonk key for live polls'),
    required.tmdb && !state.keys.tmdb && 'a TMDB key or token for TV requests'
  ].filter(Boolean);
  const readiness = $('#setup-api-readiness');
  readiness.hidden = !preparing || !requirements.length && !limitations;
  readiness.dataset.blocked = String(requirements.length > 0);
  const blocking = $('#setup-api-blocking');
  const blockingText = requirements.length ? `Add ${requirements.join(' and ')} before starting live. You can still try a demo.` : '';
  if (blocking.textContent !== blockingText) blocking.textContent = blockingText;
  blocking.hidden = !blockingText;
  const featureNote = $('#setup-api-limitations');
  if (featureNote.textContent !== limitations) featureNote.textContent = limitations;
  featureNote.hidden = !limitations;
  $('#setup-api-link').hidden = !!next || !limitations;
  const pausedLive = state.phase === 'paused' && !state.demo;
  const pausedNote = $('#settings-api-warning');
  const pausedText = requirements.length
    ? `This draft needs ${requirements.join(' and ')}. Choose settings that use your configured keys or prepare a new round to add a key.`
    : limitations;
  if (pausedNote.textContent !== pausedText) pausedNote.textContent = pausedText;
  pausedNote.hidden = !pausedLive || !pausedText;
  if (state.phase === 'paused') {
    const blocked = pausedLive && requirements.length > 0;
    $('#resume').disabled = busy || !serverOnline || blocked;
    $('#apply-settings-review').disabled = busy || !serverOnline || blocked;
  }
  const trailerSources = [state.keys.tmdb && 'TMDB',state.keys.youtube && 'YouTube'].filter(Boolean);
  for (const note of document.querySelectorAll('[data-trailer-api-note]')) {
    note.textContent = trailerSources.length ? `Automatic trailer lookup uses ${trailerSources.join(' and ')}.` :
      'Add a TMDB or YouTube key for automatic trailer lookup, or paste a YouTube link during trailer review.';
  }
  for (const button of rules.querySelectorAll('[data-open-trailer-api]')) button.hidden = trailerSources.length > 0;
  return required;
}

$('#open-api-settings').addEventListener('click',openApiSettings);
$('#setup-api-link').addEventListener('click',openApiSettings);
for (const button of rules.querySelectorAll('[data-open-trailer-api]')) button.addEventListener('click',openApiSettings);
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
  if (url.pathname !== '/overlay') return url.href;
  const wheel = url.searchParams.get('style') === 'wheel';
  const standby = wheel ? overlayWheelStandby : overlayStandby;
  if (standby.checked) url.searchParams.set('always_on','');
  if (!wheel && overlayStaticMarbles.checked) url.searchParams.set('static_marbles','');
  return url.href;
}
function updateOverlayLinks() {
  for (const button of overlayMenu.querySelectorAll('[data-copy]')) {
    const url = new URL(overlayUrl(button.dataset.copy));
    url.searchParams.set('preview','');
    button.previousElementSibling.href = url.href;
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
    const panel = element('section','poll-fields');
    panel.dataset.poll = index;
    const heading = element('h4',null,['First poll','Runoff','Tiebreaker'][index]);
    panel.append(heading);
    if (index === 1) {
      const spotsSlot = element('div');
      spotsSlot.id = 'runoff-spots-slot';
      spotsSlot.append(runoffSpots);
      panel.append(spotsSlot);
    }
    if (index === 2) panel.append(tiebreakSettings);
    function field(label, name, options, description, standalone = false) {
      const wrapper = element('label');
      const control = element(options.choices ? 'select' : 'input');
      if (standalone) control.name = name;
      else control.dataset.field = name;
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
    if (index === 0) {
      field('SFB7 voting type','sfb7FirstVoteType',{choices:Object.fromEntries(sfb7FirstVoteTypes.map(value => [value,pollTypes[value]]))},
        'SFB7 advances the top two titles from a single-choice or multi-choice vote.',true);
      field('SFB7 maximum choices per voter','sfb7MaxOptions',{type:'number',min:1,max:6},
        'Limit how many titles a viewer can select on the SFB7 first ballot.',true);
    }
    if (index === 2) {
      const help = element('p','help');
      help.id = 'tiebreak-method-help';
      panel.append(help);
    }
    pollFields.append(panel);
  }
}

function fillRuleFields(initialRules, genres) {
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
  rules.elements.marblesMode.value = initialRules.marblesMode === 'choices' ? 'play' : initialRules.marblesMode ?? 'off';
  rules.elements.ballotMode.value = initialRules.ballotMode ?? defaults.ballotMode;
  peopleChoicePrevious = initialRules.peopleChoicePrevious ?? null;
  $('#poll-visibility').value = initialRules.pollShared.resultState;
  $('#poll-broadcast').checked = initialRules.pollShared.broadcast;
  $('#poll-shuffle').checked = initialRules.pollShared.randomize;
  $('#tiebreak-margin').value = initialRules.tiebreakMargin ?? defaults.tiebreakMargin;
  rules.elements.tiebreakTrigger.value = initialRules.autoTiebreak === false ? 'manual' :
    initialRules.tiebreakMargin > 0 ? 'margin' : 'exact';
  rules.elements.wheelMode.value = initialRules.wheelMode ?? defaults.wheelMode;
  rules.elements.blindBooking.value = String(initialRules.blindBooking ?? defaults.blindBooking);
  const clues = blindClueSettings(initialRules);
  for (const input of blindClueControls) input.checked = clues[input.dataset.blindClue];
  setupPollFields(initialRules.pollSettings);
  rules.elements.sfb7FirstVoteType.value = sfb7FirstVoteType(initialRules);
  rules.elements.sfb7MaxOptions.value = initialRules.sfb7MaxOptions ?? initialRules.pollSettings[0].maxOptions ?? defaults.pollSettings[0].maxOptions;
  rules.elements.sfb7AutoTiebreak.checked = sfb7ExactTiebreak(initialRules);
  const excluded = initialRules.excludedGenres ?? [];
  $('#genreMode').value = excluded.length && !initialRules.genres.length ? 'exclude' : 'include';
  const selected = $('#genreMode').value === 'exclude' ? excluded : initialRules.genres;
  for (const name of genres) {
      const label = element('label','genre');
      const input = element('input');
      input.type = 'checkbox';
      input.value = name;
      input.checked = selected.includes(name);
      label.append(input,element('span',null,name));
      $('#genres').append(label);
  }
}

function renderSetup(state) {
  const editable = ['idle','complete','paused'].includes(state.phase);
  const marbles = isMarbles(state.rules);
  const unavailable = busy || !serverOnline || state.serverRevision !== serverRevision;
  const peopleOnly = usesNames(state.rules);
  const canReview = queueOpen(state);
  const paused = state.phase === 'paused';
  const filling = !setupFilled;
  editorPhase = state.phase;
  $('.round-mode-picker').hidden = !editable && !settingsReview.open;
  $('#quick-settings').hidden = !editable && !settingsReview.open;
  $('#review-all-settings').disabled = !serverOnline;
  $('#round-presets').hidden = !canSaveSetup(state);
  updateRoundPresetButtons();
  $('#review-pause').hidden = !canReview;
  $('#review-pause').disabled = unavailable;
  $('#settings-review-fields').disabled = !editable || unavailable;
  $('#settings-review-status').textContent = paused ? 'Apply rules and reopen to use these edits in this round.' :
    editable ? 'Setup changes are saved for the next round.' :
    canReview ? 'Pause suggestions to edit the round settings.' : 'Round settings are locked until the round ends.';
  if (!setupFilled) {
    fillRuleFields(state.nextRules ?? state.rules,state.genres);
    setupFilled = true;
  }
  $('#controls').disabled = !editable || unavailable;
  const blindAvailable = state.serverRevision === serverRevision;
  $('#blind-clues').disabled = !blindAvailable;
  $('#setup-title').textContent = canReview ? 'Round controls' : editable ? 'Round setup' : 'Round settings';
  $('#setup-status').textContent = !serverOnline ? 'Disconnected' : busy ? 'Working…' : editable ? 'Editable' : 'Rules locked';
  $('#host-movie').hidden = peopleOnly || (!canReview && state.phase !== 'idle') || state.serverRevision !== serverRevision;
  for (const control of $('#host-movie-form').elements) control.disabled = unavailable;
  const preparing = state.phase === 'idle';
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
  $('#prepare-round').hidden = $('#review-reset-round').hidden = state.phase === 'idle' || state.serverRevision !== serverRevision;
  $('#prepare-round').disabled = $('#review-reset-round').disabled = unavailable;
  $('#prepare-round').classList.toggle('primary',state.phase === 'complete');
  $('#restore-defaults').disabled = unavailable || !editable;
  $('#restore-defaults').hidden = !editable;
  $('#restore-defaults').textContent = paused ? 'Restore defaults in draft' : 'Restore default settings';
  $('#reset-help').hidden = state.phase !== 'paused';
  $('#reset-help').textContent = 'Apply rules and reopen to use this draft and recheck the queue.';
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
  const namedCount = state.choices?.length ?? 0;
  const approved = peopleOnly ? 0 : state.requests.filter(row => row.status === 'approved').length;
  const ballotCount = approved + namedCount + Number(!!state.includeConductorsChoice);
  const excess = Math.max(0,namedCount - (state.choiceLimit ?? Infinity));
  const sfb7 = isSfb7(state.rules);
  const minimum = 3 + (state.rules.sfb7Wildcards ?? 1);
  const ready = sfb7 ? approved >= minimum : marbles ? ballotCount > 0 : namedCount ? ballotCount >= 2 : approved >= 2;
  $('#publish-panel').hidden = !canReview;
  $('#publish-heading').textContent = marbles ? 'Marbles lineup' : 'First poll';
  $('#publish').disabled = unavailable || !ready || excess > 0 || state.checkingBallot;
  $('#publish-wheel-demo').hidden = sfb7 || marbles || !state.demo || state.serverRevision !== serverRevision;
  $('#publish-wheel-demo').disabled = unavailable || !ready || excess > 0;
  $('#publish-target').textContent = marbles ? 'One marble per entrant · Close entries when ready' : publicationTarget(state);
  $('#publish-readiness').textContent = marbles ? (ballotCount ? String(ballotCount) + ' ready to race' : 'Waiting for entrants') : ready ? `${ballotCount} choices on the first ballot.`
    : sfb7 ? `${approved} of ${minimum} titles approved to publish.` : peopleOnly || namedCount ? 'Add at least two choices to publish.' : `${approved} of 2 titles approved to publish.`;
  if (excess) $('#publish-readiness').textContent = 'Remove ' + excess + ' to reach the ' + state.choiceLimit + '-viewer limit.';
  renderApprovalProgress($('#host-approval-progress'),state,approved,true);
  const choiceButton = $('#conductors-choice');
  choiceButton.hidden = sfb7 || marbles || state.serverRevision !== serverRevision;
  choiceButton.disabled = unavailable;
  choiceButton.setAttribute('aria-pressed',String(!!state.includeConductorsChoice));
  choiceButton.textContent = state.includeConductorsChoice ? 'Remove Conductors Choice' : 'Add Conductors Choice';
  $('#publish').textContent = marbles ? 'Prepare race' : state.checkingBallot ? 'Checking shortlist…' : state.demo ? 'Run demo poll' : 'Publish first poll';
  $('#demo-publish-note').hidden = !state.demo || marbles;
  if (state.demo && !marbles) $('#publish').setAttribute('aria-describedby','demo-publish-note');
  else $('#publish').removeAttribute('aria-describedby');
  $('#poll-summary').hidden = false;
  $('#poll-summary').textContent = marbles ? 'Marbles on Stream · Manual start' :
    sfb7 ? `${pollTypes[sfb7FirstVoteType(state.rules)]} first vote · Shortlist and trailers · 2 min final${sfb7ExactTiebreak(state.rules) ? ' · Exact-tie vote enabled' : ''}` :
    state.rules.wheelAfter && state.rules.wheelAfter !== 'off'
    ? `${state.rules.wheelAfter === 'first' ? 'First vote' : 'First vote → Ranked vote'} → ${wheelModes[state.rules.wheelMode] ?? wheelModes.winner}`
    :
    state.rules.pollSettings.slice(0,2).map(poll => poll.duration + ' min ' + pollTypes[poll.type].toLowerCase())
      .concat((state.rules.autoTiebreak ?? true) ? `${state.rules.pollSettings[2].duration} min tiebreaker ${state.rules.tiebreakMargin ? `within ${state.rules.tiebreakMargin} pp` : 'if tied'}` : 'Manual 1v1 available').join(' · ');
  const lastCall = $('#last-call');
  lastCall.hidden = !(marbles && peopleOnly && state.phase === 'collecting');
  lastCall.dataset.running = Boolean(state.lastCallAt);
  for (const button of lastCall.querySelectorAll('button')) {
    button.disabled = unavailable;
    button.hidden = button.hasAttribute('data-last-call') === Boolean(state.lastCallAt);
  }
  $('#stop').hidden = state.phase !== 'collecting' || state.serverRevision !== serverRevision;
  $('#stop').disabled = unavailable;
  $('#stop').textContent = peopleOnly ? 'Close signups' : 'Close suggestions';
  $('#reopen-suggestions').hidden = state.phase !== 'reviewing';
  $('#reopen-suggestions').disabled = unavailable;
  $('#reopen-suggestions').textContent = peopleOnly ? 'Reopen signups' : 'Reopen suggestions';
  $('#recovery').hidden = state.phase !== 'publish-error';
  $('#recovery-help').textContent = state.uncertain
    ? 'DinkDonk may already have received the poll. Check DinkDonk and enter the existing poll ID to reconnect.'
    : 'DinkDonk rejected publication. Fix the error shown above, then retry. If the poll already exists, reconnect by ID.';
  $('#retry-publish').hidden = !!state.uncertain;
  for (const control of $('#recovery').elements) control.disabled = unavailable;
  $('#results-recovery').hidden = !state.resultsError;
  $('#retry-results').disabled = $('#end-without-results').disabled = unavailable;
  updateSummary();
  if (filling) {
    validateSettings();
    savedDraft = currentRules();
    displayedServerRules = JSON.stringify(state.nextRules ?? state.rules);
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

function inactiveSetting(control) {
  for (let parent = control.parentElement; parent && parent !== rules; parent = parent.parentElement) {
    if (parent.hidden) return true;
  }
  return control.hidden;
}

const settingsErrors = new Map();
let settingsErrorSerial = 0;
function validateSettings(focus = false) {
  const {yearFrom,yearTo,from,to,tiebreakMargin} = rules.elements;
  yearTo.setCustomValidity(yearFrom.value && yearTo.value && Number(yearFrom.value) > Number(yearTo.value)
    ? 'Enter a year at or after the starting year.' : '');
  to.setCustomValidity((from.value || to.value) && (!from.value || !to.value || from.value === to.value)
    ? 'Enter two different times, or clear both.' : '');
  tiebreakMargin.setCustomValidity(!inactiveSetting(tiebreakMargin) && Number(tiebreakMargin.value) <= 0
    ? 'Enter a margin greater than zero.' : '');
  const invalid = Array.from(rules.elements).filter(control =>
    control.willValidate && !control.validity.valid && !inactiveSetting(control));
  for (const [control,error] of settingsErrors) {
    if (invalid.includes(control)) continue;
    control.removeAttribute('aria-invalid');
    const descriptions = (control.getAttribute('aria-describedby') ?? '').split(' ').filter(id => id && id !== error.id);
    if (descriptions.length) control.setAttribute('aria-describedby',descriptions.join(' '));
    else control.removeAttribute('aria-describedby');
    error.remove();
    settingsErrors.delete(control);
  }
  for (const control of invalid) {
    let error = settingsErrors.get(control);
    if (!error) {
      error = element('span','setting-error');
      error.id = 'setting-error-' + ++settingsErrorSerial;
      const anchor = control.closest('label') ?? control;
      anchor.after(error);
      control.setAttribute('aria-invalid','true');
      control.setAttribute('aria-describedby',[control.getAttribute('aria-describedby'),error.id].filter(Boolean).join(' '));
      settingsErrors.set(control,error);
    }
    error.textContent = control.validationMessage;
  }
  if (focus && invalid.length) {
    const first = invalid[0];
    if (!settingsReview.open && settingsReview.contains(first)) $('#review-all-settings').click();
    first.focus();
  }
  return invalid.length === 0;
}

function currentRules() {
  const fields = {};
  const saved = savedDraft ?? snapshot?.nextRules ?? snapshot?.rules ?? defaults;
  for (const control of rules.elements) {
    if (control.name && (control.type !== 'radio' || control.checked)) {
      fields[control.name] = !control.validity.valid && inactiveSetting(control)
        ? String(saved[control.name] ?? '') : control.type === 'checkbox' ? control.checked : control.value;
    }
  }
  for (const pair of [['yearFrom','yearTo'],['from','to']]) {
    const end = rules.elements[pair[1]];
    if (end.validity.customError && inactiveSetting(end)) {
      for (const name of pair) fields[name] = String(saved[name] ?? '');
    }
  }
  fields.blindBooking = fields.ballotMode === 'movies' &&
    (snapshot?.serverRevision === serverRevision ? fields.blindBooking === 'true' : !!snapshot?.rules.blindBooking);
  fields.autoTiebreak = fields.tiebreakTrigger !== 'manual';
  fields.peopleChoicePrevious = peopleChoicePrevious;
  if (fields.tiebreakTrigger !== 'margin') fields.tiebreakMargin = '0';
  delete fields.tiebreakTrigger;
  if (isSfb7(fields) && fields.autoAt !== '') fields.autoAt = String(Math.max(Number(fields.autoAt),3 + Number(fields.sfb7Wildcards || 1)));
  fields.blindClues = Object.fromEntries(blindClueControls.map(input => [input.dataset.blindClue,input.checked]));
  const selected = Array.from($('#genres').querySelectorAll(':checked'), input => input.value);
  fields.genres = $('#genreMode').value === 'include' ? selected : [];
  fields.excludedGenres = $('#genreMode').value === 'exclude' ? selected : [];
  fields.genreMatch = 'any';
  fields.pollShared = {resultState:$('#poll-visibility').value,broadcast:$('#poll-broadcast').checked,
    randomize:$('#poll-shuffle').checked};
  fields.pollSettings = Array.from(document.querySelectorAll('[data-poll]'), (panel,index) =>
    Object.fromEntries(Array.from(panel.querySelectorAll('[data-field]'), input => {
      const name = input.dataset.field;
      const value = !input.validity.valid && inactiveSetting(input)
        ? String(saved.pollSettings?.[index]?.[name] ?? defaults.pollSettings[index][name] ?? '') : input.value;
      return [name,value];
    })));
  return fields;
}

const draftSections = {
  'Round format':['marblesMode','sfb7Wildcards'],
  'Approval and requests':['mode','mediaMode','perPerson'],
  'Ballot and clues':['ballotMode','blindBooking','blindClues'],
  'Eligibility':['runtime','months','maxShowings','yearFrom','yearTo','genres','excludedGenres','lowVotes','from','to'],
  'Publishing':['autoAt','pollShared','zone'],
  'Votes and tiebreaker':['pollSettings','runoffSize','runoffTrailers','autoTiebreak','tiebreakMargin','sfb7FirstVoteType','sfb7MaxOptions','sfb7AutoTiebreak'],
  'Wheel finale':['wheelAfter','wheelMode','wheelSize','peopleWheelSize']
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
  const post = !snapshot?.demo && config.pollShared.broadcast ? ' The poll link will be posted in DGG chat.' : '';
  const current = snapshot?.requests.filter(row => row.status === 'approved').length ?? 0;
  warning.classList.toggle('publish-on-reopen',current >= Number(config.autoAt));
  warning.textContent = current >= Number(config.autoAt)
    ? `Reopening can publish immediately. ${current} are approved and the threshold is ${config.autoAt}. The app rechecks the queue first.${post}`
    : `Reopening rechecks the queue and publishes if it reaches ${config.autoAt} approvals. ${current} are approved now.${post}`;
}

function scheduleSetupSave() {
  if (!canSaveSetup(snapshot)) return;
  clearTimeout(setupSaveTimer);
  setupSaveTimer = setTimeout(saveSetup,250);
}

function saveSetup() {
  if (!canSaveSetup(snapshot) || !serverOnline || busy) return;
  if (setupSaving) return setupSaving;
  const phase = snapshot.phase;
  const feedback = message => {
    setupSaveStatus = message;
    updateDraftSummary(currentRules());
  };
  if (!validateSettings()) {
    feedback('Finish entering valid settings to save your changes.');
    return;
  }
  const config = currentRules();
  const draft = JSON.stringify(config);
  if (draft === JSON.stringify(savedDraft)) {
    if (setupSaveStatus.startsWith('Finish entering')) feedback('Setup saved on this computer.');
    return;
  }
  feedback('Saving setup…');
  setupSaving = request('/api/action',{action:'save-setup',phase,rules:config,baseline:savedDraft},AbortSignal.timeout(10000)).then(updated => {
    savedDraft = config;
    if (JSON.stringify(currentRules()) === draft && snapshot.phase === updated.phase) {
      setupFilled = false;
      render(updated);
    }
    feedback('Setup saved on this computer.');
  }).catch(error => {
    feedback(error.name === 'TimeoutError'
      ? 'Setup save timed out. Change a setting to retry, or refresh to check what was saved.'
      : 'Setup could not be saved. ' + error.message);
  }).finally(() => {
    setupSaving = null;
    if (JSON.stringify(currentRules()) !== draft) scheduleSetupSave();
  });
  return setupSaving;
}

function showRoundPresetFeedback(text) {
  const node = $('#round-preset-feedback');
  node.textContent = text;
  node.hidden = !text;
}

function updateRoundPresetButtons() {
  const available = canSaveSetup(snapshot) && serverOnline && !busy;
  const name = $('#round-preset-name').value.trim();
  const existing = roundPresets.some(preset => preset.name.toLowerCase() === name.toLowerCase());
  roundPresetSelect.disabled = !available || !roundPresets.length;
  $('#round-preset-name').disabled = !available;
  $('#load-round-preset').disabled = $('#remove-round-preset').disabled = !available || !roundPresetSelect.value;
  const save = $('#save-round-preset');
  save.disabled = !available || !name;
  save.textContent = existing ? 'Update preset' : 'Save preset';
}

function renderRoundPresets(selected = '') {
  const placeholder = element('option',null,roundPresets.length ? 'Select a saved preset' : 'No saved presets');
  placeholder.value = '';
  roundPresetSelect.replaceChildren(placeholder,...roundPresets.map(({name}) => {
    const option = element('option',null,name);
    option.value = name;
    return option;
  }));
  roundPresetSelect.value = selected;
  updateRoundPresetButtons();
}

function storeRoundPresets(presets,selected) {
  try {
    localStorage.setItem(roundPresetsKey,JSON.stringify(presets));
  } catch {
    showRoundPresetFeedback('This browser could not save round presets.');
    return false;
  }
  roundPresets = presets;
  renderRoundPresets(selected);
  return true;
}

const pollFlowArts = {single_choice:'single',multi_choice:'multi',ranked_choice:'ranked',point_assignment:'points',instant_runoff:'elimination'};
const flowArtPieces = {requests:3,people:3,blind:4,single:3,multi:3,ranked:3,points:3,elimination:3,tiebreak:2,wheel:1,winner:1,trailers:3,
  'race-signups':3,'race-titles':2,'race-lineup':3,'marble-track':3,'race-finish':1};

function settingsFlowArt(kind) {
  const art = element('div',`settings-flow-art flow-art-${kind}`);
  art.setAttribute('aria-hidden','true');
  if (kind === 'trailers-during') {
    const player = element('div','flow-trailer-player');
    player.append(element('span','flow-trailer-play'));
    const ballot = element('div','flow-trailer-ballot');
    ballot.append(element('span'),element('span'),element('span'));
    art.append(player,element('span','flow-trailer-plus'),ballot);
    return art;
  }
  for (let index = 0; index < flowArtPieces[kind]; index++) {
    art.append(element('span',null,kind === 'ranked' ? index + 1 : undefined));
  }
  return art;
}

function roundFlowSteps(config) {
  const wheel = config.wheelAfter !== 'off';
  const ranked = config.wheelAfter === 'second';
  const second = config.wheelAfter !== 'first';
  const description = index => `${pollTypes[config.pollSettings[index].type] ?? 'Vote'} · ${config.pollSettings[index].duration} min`;
  const voteArt = index => pollFlowArts[config.pollSettings[index].type] ?? 'single';
  let steps = [config.ballotMode === 'people' ? ['Viewer signups','People’s choices','people'] :
    ['Requests',mediaModes[config.mediaMode] ?? mediaModes.movie,'requests'],
  [config.blindBooking ? 'Blind ballot' : 'First poll',description(0),config.blindBooking ? 'blind' : voteArt(0)]];
  if (second) {
    const timing = allowsRunoffTrailers(config) && config.runoffTrailers;
    const condition = 'If at least two choices advance';
    if (timing === 'before') steps.push(['Trailers before voting','Runoff trailers OBS source','trailers',null,'If a movie or TV finalist advances to the second vote']);
    steps.push(timing === 'during'
      ? [ranked ? 'Ranked vote with trailers' : 'Runoff with trailers','5 min minimum with trailers','trailers-during',null,condition]
      : ranked ? ['Ranked vote',`${config.runoffSize || wheelFinalistDefault} finalist spots · ${config.pollSettings[1].duration} min`,'ranked',null,condition]
      : ['Runoff',description(1),voteArt(1),null,condition]);
  }
  if (wheel) {
    const wheelLabel = wheelModes[config.wheelMode] ?? wheelModes.winner;
    const spots = config.peopleWheelSize || (ranked && config.wheelSize) || peopleChoiceDefaults.wheelSize;
    steps.push(['Wheel finale',config.ballotMode === 'people' ? `Top ${spots} · ${wheelLabel}` : wheelLabel,'wheel']);
  }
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
  if (isSfb7(config)) steps = [
    ['Requests',mediaModes[config.mediaMode] ?? mediaModes.movie,'requests'],
    ['First poll',`${pollTypes[sfb7FirstVoteType(config)]} · ${config.pollSettings[0].duration} min · Top two advance`,pollFlowArts[sfb7FirstVoteType(config)]],
    ['Shortlist',`Conductor + ${config.sfb7Wildcards || 1} wheel wildcard(s)`,'wheel'],
    ['Trailer stage','Play on the SFB7 Mode OBS source','trailers'],
    ['Final vote','Single choice · 2 min','single'],
    ['Winner','Highest vote total','winner',sfb7ExactTiebreak(config) ? `Exact tie · ${description(2)}` : '']
  ];
  return steps;
}

function renderSettingsFlow(config) {
  const editing = snapshot?.phase === 'paused';
  const next = ['idle','complete'].includes(snapshot?.phase);
  const active = next ? config : snapshot?.rules ?? config;
  const preview = editing || next ? config : active;
  $('#host-round-flow-label').textContent = editing ? 'Active round flow' : 'Round flow';
  $('#settings-flow-title').textContent = editing ? 'After reopening' : next ? 'Next round flow' : 'Active round flow';
  const activeSteps = roundFlowSteps(active);
  const previewSteps = preview === active ? activeSteps : roundFlowSteps(preview);
  const phase = snapshot?.phase;
  const relevant = phase === 'marbles' ? snapshot.race?.started ? /^Run the race/ : /^Prepare lineup/ :
    phase === 'trailers' ? snapshot.sfb7?.kind === 'runoff' ? /^Trailers before voting/ :
      snapshot.sfb7?.trailerReview || snapshot.sfb7?.loading || snapshot.sfb7?.queue ? /^Trailer stage/ : /^Shortlist/ :
    phase === 'wheel' ? /^Wheel finale/ : phase === 'complete' ? /^(Winner|Race results)/ :
    phase === 'runoff' || phase === 'tiebreak' ? /^(Runoff|Ranked vote|Final vote)/ :
    phase === 'first' ? /^(First poll|Blind ballot)/ : null;
  const compact = $('#host-flow-compact');
  const current = Math.max(0,activeSteps.findIndex(([label]) => relevant?.test(label)));
  const compactKey = JSON.stringify([activeSteps.map(([label]) => label),current]);
  if (compact.dataset.key !== compactKey) {
    compact.dataset.key = compactKey;
    compact.replaceChildren(...activeSteps.map(([label],index) => {
      const item = element('span',null,label);
      if (index === current) item.setAttribute('aria-current','step');
      return item;
    }));
  }
  for (const [flow,steps] of [[hostRoundFlow.querySelector('ol'),activeSteps],[$('#settings-flow'),previewSteps]]) {
    const key = JSON.stringify(steps);
    if (flow.dataset.flow === key) continue;
    flow.dataset.flow = key;
    flow.replaceChildren(...steps.map(([label,detail,art,branch,condition]) => {
      const step = element('li');
      step.append(element('strong',null,label),element('span',null,detail),settingsFlowArt(art));
      if (condition) step.append(element('p','flow-condition',condition));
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
  note.hidden = isSfb7(preview) || isMarbles(preview) || preview.wheelAfter === 'first';
  note.textContent = preview.wheelAfter === 'second' ? 'The host can choose a 1v1 after the ranked vote in place of the wheel.' :
    'The host can open a top-two 1v1 after the runoff when the third poll is still available.';
}

$('#review-all-settings').addEventListener('click',() => {
  if (!snapshot || settingsReview.open) return;
  restoreSettingsLayout();
  const slots = [
    ['#quick-settings','#review-quick-slot'],['.round-mode-picker','#review-format-slot'],
    ['#format-options','#review-format-slot'],['#round-finish-options','#review-wheel-slot'],
    ['#quick-eligibility-rules','#review-eligibility-basics'],['#past-showings-setting','#review-eligibility-basics'],
    ['#auto-publish-quick','#review-auto-publish-slot']
  ];
  reviewPlacements = slots.map(([selector,slot]) => {
    const node = $(selector);
    const marker = document.createComment('Round settings location');
    node.before(marker);
    $(slot).append(node);
    return [node,marker];
  });
  updateSettingsError();
  settingsReview.showModal();
  $('.settings-review-body').scrollTop = 0;
  renderSetup(snapshot);
});
function restoreSettingsLayout() {
  if (!reviewPlacements.length) return;
  for (const [node,marker] of reviewPlacements) marker.replaceWith(node);
  reviewPlacements = [];
  if (snapshot) renderSetup(snapshot);
}

function closeSettingsReview() {
  settingsReview.close();
  restoreSettingsLayout();
}
$('#close-settings-review').addEventListener('click',closeSettingsReview);
$('#keep-settings-draft').addEventListener('click',closeSettingsReview);
settingsReview.addEventListener('cancel',event => {
  event.preventDefault();
  closeSettingsReview();
});
$('#review-pause').addEventListener('click',() => act({action:'pause'}));
$('#apply-settings-review').addEventListener('click',async () => {
  if (snapshot?.phase !== 'paused' || !validateSettings(true)) return;
  if (await act({action:'resume',rules:currentRules()})) closeSettingsReview();
});
settingsReview.addEventListener('click',event => {
  const target = event.target.closest('[data-settings-jump]');
  if (target) document.getElementById(target.dataset.settingsJump).scrollIntoView({block:'start'});
});
settingsReview.addEventListener('close',() => {
  if (!settingsReview.open) restoreSettingsLayout();
});

rules.addEventListener('click',event => {
  const mode = event.target.closest('[data-round-mode]');
  if (mode) {
    if (mode.disabled || mode.getAttribute('aria-pressed') === 'true') return;
    const choice = mode.dataset.roundMode;
    const wasPeopleChoice = rules.elements.marblesMode.value === 'off' && rules.elements.ballotMode.value === 'people';
    const firstVoteType = $('#poll-settings [data-poll="0"] [data-field="type"]');
    if (choice === 'people') {
      peopleChoicePrevious = {wheelAfter:rules.elements.wheelAfter.value,firstVoteType:firstVoteType.value};
      rules.elements.wheelAfter.value = peopleChoiceDefaults.wheelAfter;
      firstVoteType.value = peopleChoiceDefaults.firstVoteType;
      firstVoteType.dispatchEvent(new Event('input'));
    } else if (wasPeopleChoice) {
      rules.elements.wheelAfter.value = peopleChoicePrevious?.wheelAfter ?? defaults.wheelAfter;
      firstVoteType.value = peopleChoicePrevious?.firstVoteType ?? defaults.pollSettings[0].type;
      firstVoteType.dispatchEvent(new Event('input'));
      peopleChoicePrevious = null;
    }
    rules.elements.marblesMode.value = ['sfb7','titles','play'].includes(choice) ? choice : 'off';
    rules.elements.ballotMode.value = choice === 'people' ? 'people' : 'movies';
    rules.elements.blindBooking.value = String(choice === 'blind');
    updateSummary();
    validateSettings();
    scheduleSetupSave();
    return;
  }
  const button = event.target.closest('[data-reset-section]');
  if (!button || button.disabled || $('#controls').disabled) return;
  const section = button.dataset.resetSection;
  const fields = {
    years:['yearFrom','yearTo'],
    exceptions:['from','to','lowVotes'],
    polls:['runoffSize','runoffTrailers','zone','tiebreakMargin','wheelAfter','wheelMode','wheelSize','peopleWheelSize']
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
    if (rules.elements.marblesMode.value === 'off' && rules.elements.ballotMode.value === 'people') {
      rules.elements.wheelAfter.value = peopleChoiceDefaults.wheelAfter;
    }
    rules.elements.tiebreakTrigger.value = 'exact';
    rules.elements.sfb7AutoTiebreak.checked = true;
    rules.elements.sfb7FirstVoteType.value = defaults.pollSettings[0].type;
    rules.elements.sfb7MaxOptions.value = defaults.pollSettings[0].maxOptions;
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
  validateSettings();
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
  for (const button of rules.querySelectorAll('[data-auto-at]')) {
    button.setAttribute('aria-pressed',String(button.dataset.autoAt === rules.elements.autoAt.value));
  }
  const marbles = isMarbles(config);
  const sfb7 = isSfb7(config);
  const names = usesNames(config) && !sfb7;
  const marbleSignups = marbles && names;
  const nextRound = ['idle','complete'].includes(snapshot?.phase);
  const roundRules = nextRound ? config : snapshot?.rules;
  const requiredKeys = roundRules ? updateApiConnections(snapshot,snapshot.phase === 'paused' ? config : roundRules) : null;
  const modeCard = $('#setup-round-mode');
  modeCard.hidden = !roundRules;
  if (roundRules) {
    const roundMarbles = isMarbles(roundRules);
    const roundSfb7 = isSfb7(roundRules);
    const roundNames = usesNames(roundRules) && !roundSfb7;
    const wheelActive = !roundMarbles && !roundSfb7 && ['first','second'].includes(roundRules.wheelAfter);
    modeCard.dataset.format = roundSfb7 ? 'sfb7' : roundMarbles ? 'marbles' : 'poll';
    $('#setup-round-mode-label').textContent = nextRound ? 'Next round' : 'Active round';
    $('#setup-round-mode-name').textContent = roundSfb7 ? 'SFB7' :
      roundMarbles ? roundNames ? 'Marbles · !play signups' : 'Marbles · Approved titles' :
      roundNames ? 'People’s Choice' : roundRules.blindBooking ? 'Blind Booking' : 'DinkDonk polls';
    const commands = requestCommands(roundRules,snapshot?.tvRequestCommand).map(({name}) => name).join(' / ');
    $('#setup-round-mode-detail').textContent = [
      commands,
      wheelActive && 'Wheel finale'
    ].filter(Boolean).join(' · ');
  }
  const zoneSlot = $(marbles ? '#marbles-zone-slot' : '#poll-zone-slot');
  const zone = $('#zone-setting');
  if (zone.parentElement !== zoneSlot) zoneSlot.append(zone);
  $('#marbles-zone-slot').hidden = !marbles;
  $('#zone-label').textContent = marbles ? 'Time zone for showing windows' : 'Time zone for poll titles and showing times';
  const formatNeedsRestart = snapshot && snapshot.serverRevision !== serverRevision;
  const activeMode = marbles || sfb7 ? config.marblesMode : names ? 'people' : config.blindBooking ? 'blind' : 'standard';
  const canSwitchNamedBallot = snapshot?.phase === 'paused' && snapshot.rules.marblesMode === 'off' && !snapshot.rules.blindBooking;
  for (const card of rules.querySelectorAll('[data-round-mode]')) {
    const option = card.dataset.roundMode;
    card.setAttribute('aria-pressed',String(option === activeMode));
    card.disabled = !snapshot || formatNeedsRestart || !serverOnline || busy ||
      (!nextRound && !(canSwitchNamedBallot && ['standard','people'].includes(option)));
  }
  const formatLock = $('#round-format-lock');
  formatLock.hidden = !snapshot || (!formatNeedsRestart && nextRound);
  formatLock.textContent = formatNeedsRestart ? 'Restart Conductor’s Booth to change the round format.' :
    canSwitchNamedBallot ? 'Use Reset round to switch to Blind Booking, SFB7, or Marbles.' :
    'Use Reset round to choose a different format, or finish the current round.';
  for (const selector of ['#approval-setting','#media-setting','#limit-settings','#viewer-limit-help','#quick-eligibility-rules',
    '#past-showings-setting','#review-requests','#review-eligibility']) $(selector).hidden = names;
  for (const selector of ['#review-polls','#review-publishing']) $(selector).hidden = marbles;
  for (const selector of ['#round-finish-options','#review-finale','.wheel-setup']) $(selector).hidden = marbles || sfb7;
  $('#auto-publish-quick').hidden = marbles || names;
  $('#format-options').hidden = !sfb7 && activeMode !== 'blind';
  $('#sfb7-settings').hidden = !sfb7;
  const trailerPanel = $('#runoff-trailer-settings');
  trailerPanel.hidden = !allowsRunoffTrailers(config);
  const trailerTimingHelp = {
    before:'Play the selected trailers first, then open the runoff vote.',
    during:'The runoff opens with the trailers. Voting lasts at least five minutes, with at least one minute after the estimated playlist ends.'
  }[config.runoffTrailers];
  trailerPanel.dataset.enabled = String(!!trailerTimingHelp);
  $('#runoff-trailer-obs').hidden = !trailerTimingHelp;
  $('#runoff-trailer-off').hidden = !!trailerTimingHelp;
  const trailerTimingMessage = $('#runoff-trailer-timing-help');
  const trailerDescription = trailerTimingHelp
    ? trailerTimingHelp + ' Trailers need a second vote with at least one movie or TV finalist. Named choices have no trailer.' : '';
  if (trailerTimingMessage.textContent !== trailerDescription) trailerTimingMessage.textContent = trailerDescription;
  rules.elements.autoAt.min = sfb7 ? 3 + Number(config.sfb7Wildcards || 1) : 2;
  if (sfb7 && rules.elements.autoAt.value !== config.autoAt) rules.elements.autoAt.value = config.autoAt;
  $('#auto-publish-help').textContent = sfb7
    ? `SFB7 needs at least ${rules.elements.autoAt.min} approved titles for the selected wildcard count. Leave blank to publish manually.`
    : 'Counts approved titles. Leave blank to publish manually.';
  for (const button of settingsReview.querySelectorAll('[data-settings-jump]')) {
    button.hidden = !!document.getElementById(button.dataset.settingsJump).closest('[hidden]');
  }
  const preparing = snapshot?.phase === 'idle';
  if (preparing) {
    $('#host-movie').hidden = names || (marbles && !snapshot.keys.dink && requiredKeys.dink) || snapshot.serverRevision !== serverRevision;
  }
  $('#host-intro').textContent = marbles
    ? (marbleSignups ? 'Collect chat signups and race them in Marbles on Stream.' : 'Review requests and race the approved titles in Marbles on Stream.')
    : names ? 'Collect viewer names for a DinkDonk vote. The winner picks what to watch.'
    : 'Collect suggestions from Destiny.gg and run the vote on DinkDonk.';
  $('#start').textContent = names ? 'Open signups' : 'Start suggestions';
  $('#blind-clues').hidden = activeMode !== 'blind';
  const mediaMode = snapshot?.phase === 'idle' ? config.mediaMode : snapshot?.rules.mediaMode ?? defaults.mediaMode;
  const needsTmdb = requiredKeys?.tmdb && !snapshot?.keys.tmdb;
  $('#host-title').textContent = sfb7 ? 'SFB7 requests' : marbleSignups ? 'Marbles signups' :
    names ? 'People’s Choice' : mediaMode === 'tv' ? 'TV requests' : mediaMode === 'mixed' ? 'Movie and TV requests' : 'Movie requests';
  $('#host-movie-label').textContent = mediaMode === 'tv' ? 'Add a TV show' : mediaMode === 'mixed' ? 'Add a title' : 'Add a movie';
  $('#host-movie-query').placeholder = mediaMode === 'movie' ? 'The Thing (1982)' : 'Breaking Bad (2008)';
  $('#media-help').hidden = config.mediaMode === 'movie';
  $('#media-help').textContent = [
    needsTmdb ? 'Live TV lookup requires a TMDB token or key under API connections.' : '',
    config.mediaMode === 'mixed' ? `${snapshot?.tvRequestCommand ? 'Viewers use !rqmovie for movies and !rqshow for TV.' : 'Restart the local server to enable !rqshow.'} In the host form, use tv: or movie: to choose the type.` :
      `${snapshot?.tvRequestCommand ? 'Viewers use !rqshow.' : 'Restart the local server to enable !rqshow.'} Max runtime uses episode length.`
  ].filter(Boolean).join(' ');
  $('#viewer-limit-help').textContent = Number(config.perPerson) > 0
    ? `${config.perPerson} approved and ${Number(config.perPerson) + 2} total per viewer, including pending. Reaching the approval cap clears their other pending requests.`
    : 'Leave blank for unlimited suggestions per viewer.';
  const plan = $('#setup-publish-plan');
  const publishingRules = nextRound || snapshot?.phase === 'paused' ? config : snapshot?.rules;
  const canAutoPublish = publishingRules?.ballotMode !== 'people' && Number(publishingRules?.autoAt) >= 2;
  plan.hidden = !publishingRules || isMarbles(publishingRules) ||
    !['idle','complete','paused','collecting','reviewing'].includes(snapshot?.phase);
  if (publishingRules) {
    const prefix = snapshot?.phase === 'paused' ? 'After reopening · ' : '';
    $('#setup-publish-action').textContent = prefix + (canAutoPublish ? `Auto-publish at ${publishingRules.autoAt} approvals` : 'Publish manually');
    $('#setup-publish-target').textContent = publicationTarget({rules:publishingRules,demo:!nextRound && snapshot.demo});
  }
  const wheelEnabled = config.wheelAfter !== 'off';
  const rankedFinal = config.wheelAfter === 'second';
  const elimination = config.wheelMode === 'elimination';
  const ranked = $('#poll-settings [data-poll="1"]');
  if (!ranked) return;
  $('.wheel-setup').classList.toggle('wheel-setup-enabled',wheelEnabled);
  $('#wheel-setup-state').textContent = rankedFinal ? 'After ranked vote' : wheelEnabled ? 'After first vote' : 'Off';
  const runoffSpots = $('#runoff-spots-field');
  const spotsSlot = $(rankedFinal ? '#wheel-ranked-spots' : '#runoff-spots-slot');
  if (runoffSpots.parentElement !== spotsSlot) spotsSlot.append(runoffSpots);
  $('#wheel-mode-field').hidden = !wheelEnabled;
  const peopleWheel = wheelEnabled && !marbles && config.ballotMode === 'people';
  $('#wheel-size-field').hidden = !rankedFinal || peopleWheel;
  $('#wheel-size').disabled = !rankedFinal || peopleWheel;
  $('#people-wheel-size-field').hidden = !peopleWheel;
  $('#people-wheel-size').placeholder = String((rankedFinal && config.wheelSize) || peopleChoiceDefaults.wheelSize);
  $('#people-wheel-size-help').textContent = rankedFinal
    ? 'Ranking points in the second vote decide who reaches the wheel. Ties at the cutoff are decided by a draw.'
    : 'The first poll includes all entrants. Its highest vote totals qualify for the wheel. Ties at the cutoff are decided by a draw.';
  $('#wheel-mode-help').textContent = elimination
    ? 'Each spin removes one choice. Higher scores are safer. Spins take 2.5–3.6 seconds with six or more choices, then slow down for the final two.'
    : 'One 15–25 second spin picks the winner. Higher scores get bigger slices.';
  $('#wheel-plan').textContent = rankedFinal ? 'Viewers rank the finalists. Their ranking points set the odds for the wheel finale.' :
    wheelEnabled ? 'The first vote sets the wheel odds. This skips the runoff and its trailer stage.' :
    'A first vote and a runoff decide the winner. A close result can trigger a tiebreaker.';
  const first = $('#poll-settings [data-poll="0"]');
  for (const field of first.querySelectorAll('[data-field="type"],[data-field="maxOptions"],[data-field="maxPoints"]')) {
    const type = config.pollSettings[0].type;
    field.closest('.explained-field').hidden = sfb7 || (field.dataset.field === 'maxOptions' && type !== 'multi_choice') ||
      (field.dataset.field === 'maxPoints' && type !== 'point_assignment');
  }
  rules.elements.sfb7FirstVoteType.closest('.explained-field').hidden = !sfb7;
  rules.elements.sfb7MaxOptions.closest('.explained-field').hidden = !sfb7 || config.sfb7FirstVoteType !== 'multi_choice';
  $('#standard-tiebreak-trigger').hidden = sfb7 || wheelEnabled;
  $('#sfb7-tiebreak-trigger').hidden = !sfb7;
  $('#tiebreak-method-help').hidden = sfb7;
  $('#tiebreak-method-help').textContent = 'A manual 1v1 uses single choice and this poll’s title and duration.';
  const marginSelected = rules.elements.tiebreakTrigger.value === 'margin';
  $('#tiebreak-margin-field').hidden = sfb7 || wheelEnabled || !marginSelected;
  $('#tiebreak-margin-help').textContent = sfb7
    ? sfb7ExactTiebreak(config) ? 'An exact tie for first opens this vote. A tie margin is only used in regular polls.' : 'An exact tie is left to the host to resolve.'
    : wheelEnabled
    ? 'After the ranked vote, you can open a top-two 1v1 before the wheel spins.'
    : !config.autoTiebreak ? 'You can open a top-two 1v1 from the second poll’s results.'
    : marginSelected && !sfb7 ? 'Example: 41% versus 40% triggers a tiebreaker with a 1-point margin.'
    : 'A tiebreaker opens automatically when first place is tied.';
  runoffSpots.hidden = sfb7 || config.wheelAfter === 'first';
  $('#runoff-spots-label').textContent = rankedFinal ? 'Ranked ballot spots' : 'Runoff spots';
  rules.elements.runoffSize.placeholder = rankedFinal ? String(wheelFinalistDefault) : 'Automatic';
  $('#runoff-help').textContent = rankedFinal ? `The top ${config.runoffSize || wheelFinalistDefault} choices advance. Ties at the cutoff advance together.` :
    'Automatically advances 4 from ballots under 15 movies, or 5 from larger ballots. Ties at the cutoff always advance.';
  ranked.hidden = sfb7 || config.wheelAfter === 'first';
  ranked.querySelector('h4').textContent = rankedFinal ? 'Ranked vote' : 'Runoff';
  ranked.querySelector('[data-field="type"]').closest('.explained-field').hidden = rankedFinal;
  ranked.querySelector('[data-field="maxOptions"]').closest('.explained-field').hidden = rankedFinal || config.pollSettings[1].type !== 'multi_choice';
  ranked.querySelector('[data-field="maxOptions"]').required = !rankedFinal && config.pollSettings[1].type === 'multi_choice';
  ranked.querySelector('[data-field="maxPoints"]').closest('.explained-field').hidden = rankedFinal || config.pollSettings[1].type !== 'point_assignment';
  $('#poll-settings [data-poll="2"]').hidden = !sfb7 && config.wheelAfter === 'first';
  renderSettingsFlow(config);
  const preset = presets.find(([,from,to]) => String(from) === config.yearFrom && String(to) === config.yearTo);
  $('#year-preset').value = preset ? `${preset[1]}:${preset[2]}` : '';
  $('#year-summary').textContent = preset?.[0] ?? releaseRange(config);
  const genreCount = config.genres.length + config.excludedGenres.length;
  const chosenGenres = [...config.genres,...config.excludedGenres];
  $('#genre-summary').textContent = genreCount ? `${config.excludedGenres.length ? 'NOT: ' : ''}${chosenGenres.slice(0,2).join(', ')}${genreCount > 2 ? ` +${genreCount - 2}` : ''}` : 'Any';
  const rewatchGap = Number(config.months) > 0;
  $('#exceptions-summary').textContent = rewatchGap && (config.lowVotes !== '' || (config.from && config.to)) ? 'On' : 'Off';
  $('#rewatch-exception-fields').hidden = !rewatchGap;
  $('#rewatch-exceptions-off').hidden = rewatchGap;
  if (snapshot?.phase === 'paused') {
    $('#pause-help').textContent = 'Reopening rechecks rejected movies too. Newly eligible requests may exceed the per-viewer limit; host declines stay declined.' +
      (config.autoAt && !marbles && config.ballotMode !== 'people' ? ` At ${config.autoAt} approvals, reopening automatically opens the poll${!snapshot.demo && config.pollShared.broadcast ? ' and posts the link in DGG' : ''}.` : '');
  }
  const locked = snapshot && !['idle','complete'].includes(snapshot.phase);
  const effective = locked ? snapshot.rules : config;
  const demo = snapshot?.demo && !['idle','complete'].includes(snapshot.phase);
  renderRoundRules($('#rule-summary'),effective,demo,true);
  $('#announcement').hidden = demo || !['idle','collecting'].includes(snapshot?.phase) || atCapacity(snapshot);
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

function atCapacity(state) {
  return state?.choiceLimit > 0 && state.choices.length >= state.choiceLimit;
}

function filterRoster() {
  const query = $('#roster-search').value.trim().toLowerCase().replace(/^@/,'');
  const rows = $('#named-choice-list').children;
  let matches = 0;
  for (const row of rows) {
    row.hidden = !row.firstElementChild.textContent.toLowerCase().includes(query);
    if (!row.hidden) matches++;
  }
  $('#roster-matches').textContent = query ? matches ? matches + ' of ' + rows.length : 'No matching viewers' : '';
}
$('#roster-search').addEventListener('input',filterRoster);

function renderQueue(state) {
  const peopleOnly = usesNames(state.rules);
  const collecting = queueOpen(state);
  const marbles = isMarbles(state.rules);
  const choices = marbles ? (state.choices ?? []).map(choice => ({...choice,title:choice.id.slice(7)})) : state.choices ?? [];
  const choicePanel = $('#named-choices');
  const titlesRace = state.rules.marblesMode === 'titles';
  choicePanel.hidden = isSfb7(state.rules) || (titlesRace || !collecting) && !choices.length;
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
  const undo = collecting && state.reviewUndo;
  $('#review-undo').hidden = !undo;
  $('#review-undo-title').textContent = undo ? `Last reviewed · ${undo.title}` : '';
  $('#review-undo-button').disabled = unavailable;
  $('#review-threshold').hidden = true;
  if (atCapacity(state)) $('#named-choice-help').textContent = 'Ballot full. Remove a viewer to free a spot.';
  for (const control of $('#named-choice-form').elements) control.disabled = unavailable || atCapacity(state);
  $('#named-choice-form button').textContent = marbles ? 'Add racer' : 'Add choice';
  $('#roster-tools').hidden = !peopleOnly || !choices.length;
  if ($('#roster-tools').hidden) $('#roster-search').value = '';
  const choiceList = $('#named-choice-list');
  const choiceKey = JSON.stringify([choices,collecting,unavailable]);
  if (choiceList.dataset.key !== choiceKey) {
    choiceList.dataset.key = choiceKey;
    const existing = new Map([...choiceList.children].map(row => [row.dataset.id,row]));
    for (const [index,choice] of choices.entries()) {
      const row = existing.get(choice.id) ?? element('li');
      row.dataset.id = choice.id;
      if (!row.firstElementChild) row.append(element('span'));
      if (row.firstElementChild.textContent !== choice.title) row.firstElementChild.textContent = choice.title;
      if (collecting && !row.querySelector('button')) {
        const button = element('button','small quiet','Remove');
        button.type = 'button';
        button.addEventListener('click',() => act({action:'remove-choice',id:choice.id}));
        row.append(button);
      }
      const remove = row.querySelector('button');
      if (!collecting) remove?.remove();
      else {
        remove.disabled = unavailable;
        remove.setAttribute('aria-label',`Remove ${choice.title}`);
      }
      if (choiceList.children[index] !== row) choiceList.insertBefore(row,choiceList.children[index] ?? null);
    }
    while (choiceList.children.length > choices.length) choiceList.lastElementChild.remove();
    filterRoster();
  }
  $('#queue-title').textContent = peopleOnly ? (marbles ? 'Race signups' : 'People’s choices') : 'Request queue';
  for (const selector of ['.filters','.queue-search','#rows']) $(selector).hidden = peopleOnly;
  showConductorsChoice($('#host-choice-card'),state.includeConductorsChoice && (collecting || state.phase === 'paused'),marbles);
  if (peopleOnly) {
    $('#shortlist-count').textContent = state.choiceLimit
      ? choices.length + ' / ' + state.choiceLimit + (atCapacity(state) ? ' · Full' : ' joined')
      : `${choices.length} joined`;
    $('#empty').hidden = collecting || choices.length > 0;
    $('#empty-title').textContent = marbles ? 'No racers yet' : 'No named choices yet';
    $('#empty-text').textContent = marbles ? 'Open signups to build the lineup.' : 'Open suggestions to build the ballot.';
    return;
  }
  const count = status => state.requests.filter(row => row.status === status).length;
  const approvedCount = count('approved');
  const pending = count('pending');
  const limit = state.rules.autoAt ? Math.max(state.rules.autoAt,isSfb7(state.rules) ? 3 + state.rules.sfb7Wildcards : 2) : null;
  const needed = limit - approvedCount;
  const showThreshold = state.phase === 'collecting' && !marbles && limit && needed > 0 && pending >= needed;
  if (showThreshold) {
    const warning = $('#review-threshold');
    warning.hidden = false;
    warning.textContent = `The ${state.demo ? 'demo vote' : 'first poll'} opens automatically after ${needed} more ${needed === 1 ? 'approval' : 'approvals'}.`;
  }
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
  if (phase === 'first' && allowsRunoffTrailers(rules) && ['before','during'].includes(rules.runoffTrailers)) return 'Review runoff trailers';
  if (isSfb7(rules)) return phase === 'first' ? 'Shortlist and trailers' : sfb7ExactTiebreak(rules) ? 'Winner or exact-tie vote' : 'Winner';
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
    'sfb7-find-trailers':'Finding and checking trailers for the finalists…',
    'add-demo-five':'Adding samples from the demo bank…',
    'add-host-movie':'Looking up the movie…',
    publish:state.demo ? 'Starting the local demo poll…' : 'Publishing the approved shortlist…',
    'restore-defaults':'Restoring default settings…',keys:'Saving API connections…'})[currentAction] ?? 'Updating the round…';
  if (isMarbles(state.rules)) {
    if (state.phase === 'collecting' && state.lastCallAt) return 'Signups close automatically after last call. Prepare the race when ready.';
    if (state.phase === 'collecting') return usesNames(state.rules)
      ? (state.marblesRepeat ? 'Existing racers are still in. New racers can join with !play. Copy or download the refreshed lineup after preparing the race.' :
        state.demo ? 'Add demo racers or simulate !play. Prepare the race when the lineup is ready.' :
        'Signups are open in DGG chat. Prepare the race when the lineup is ready.')
      : 'Requests are open. Approved titles join the lineup until you prepare the race.';
    if (state.phase === 'reviewing') return 'Entries are closed. Review the lineup and prepare the race when ready.';
    if (state.phase === 'marbles') return state.race?.started
      ? 'The Booth overlay is hidden. Edit the lineup or prepare a new round to show it again.'
      : 'Copy or download the lineup, then run the race in Marbles on Stream.';
    if (state.phase === 'idle') return 'Choose how to collect racers, then open entries or try a local demo.';
  }
  if (state.phase === 'collecting') {
    if (atCapacity(state)) return 'Ballot full. Publish the vote or remove a viewer to reopen a spot.';
    if (state.rules.ballotMode === 'people') return 'Collect named choices here or with !rqchoice in DGG chat, then publish the ballot.';
    const count = state.requests.filter(item => item.status === 'approved').length;
    const review = state.requests.filter(item => item.status === 'pending').length;
    const approvals = `${count} approved`;
    return `${approvals}${review ? ` · ${review} awaiting review` : ''}. ` + (state.rules.autoAt
      ? `The first poll opens automatically at ${state.rules.autoAt} approvals${state.demo ? ' in this demo' : state.rules.pollShared.broadcast ? ' and is posted to DGG chat' : ''}.`
      : state.demo ? 'Use the sample buttons to fill the queue.' : `Viewers can send ${chatRequestUsage(state.rules)} in DGG chat.`);
  }
  if (isSfb7(state.rules)) {
    if (state.phase === 'first') return 'The top two titles advance to the SFB7 shortlist.';
    if (state.phase === 'trailers') return 'Build the shortlist, then play the trailers. The final vote opens when the trailer queue ends.';
    if (state.phase === 'runoff') return 'The two-minute single-choice final is open.';
  }
  if (state.phase === 'wheel') return state.wheel?.startedAt != null ? 'Wheel finale in progress.' : 'Start the next spin when you’re ready.';
  if (state.phase === 'first' && (state.rules.wheelAfter === 'first' || (state.rules.wheelAfter === 'off' && state.polls.at(-1)?.demoWheel))) return 'The first vote sets the odds for the weighted wheel.';
  if (state.phase === 'runoff' && state.rules.wheelAfter === 'second') return 'Ranking points set the odds for the weighted wheel.';
  if (state.phase === 'trailers' && state.sfb7?.kind === 'runoff') return state.sfb7.timing === 'during'
    ? 'Review the finalist trailers, then open the runoff and play the trailers together.' : 'Review and play the trailers before the runoff opens.';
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
  const names = isMarbles(state.rules) && usesNames(state.rules);
  $('#edit-racers').hidden = state.phase !== 'marbles' || (names && started);
  const unavailable = busy || !serverOnline;
  const repeat = $('#repeat-marbles');
  repeat.hidden = !names || state.phase !== 'marbles';
  repeat.disabled = unavailable || state.serverRevision !== serverRevision;
  $('#repeat-marbles-help').hidden = repeat.hidden;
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
$('#repeat-marbles').addEventListener('click',() => act({action:'repeat-marbles'}));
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

const trailerSourceNames = {tmdb:'TMDB',youtube:'YouTube search',demo:'Built-in demo',manual:'Pasted link'};
const trailerVolume = $('#sfb7-volume');
const trailerVolumeValue = $('#sfb7-volume-value');
let pendingVolume;
let volumeTimer;
let volumeSaving = false;

async function saveTrailerVolume() {
  if (volumeSaving || pendingVolume == null) return;
  volumeSaving = true;
  while (pendingVolume != null) {
    const volume = pendingVolume;
    pendingVolume = null;
    try {
      const updated = await request('/api/action',{action:'trailer-volume',volume});
      snapshot = {...snapshot,trailerVolume:updated.trailerVolume};
    } catch (error) {
      message = error.message;
      render(snapshot);
    }
  }
  volumeSaving = false;
}
trailerVolume.addEventListener('input',() => {
  pendingVolume = Number(trailerVolume.value);
  trailerVolumeValue.value = pendingVolume + '%';
  clearTimeout(volumeTimer);
  volumeTimer = setTimeout(saveTrailerVolume,140);
});
trailerVolume.addEventListener('change',saveTrailerVolume);

let reviewedMovie;
const reviewPanel = $('#sfb7-review-trailers');
const previewPanel = $('#sfb7-review-preview');
const previewPlayer = $('#sfb7-preview-player');

function closeTrailerPreview() {
  previewPlayer.replaceChildren();
  previewPanel.hidden = true;
}

function trailerDuration(seconds) {
  return Number.isFinite(seconds) ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2,'0') : 'Length unavailable';
}

function imdbTrailerLink(movie) {
  return /^tt[0-9]+$/.test(movie.imdbId) ? `https://www.imdb.com/title/${movie.imdbId}/videos/`
    : 'https://www.imdb.com/find/?' + new URLSearchParams({q:[movie.title,movie.year].filter(Boolean).join(' '),s:'tt'});
}

function renderTrailerReview(entries,unavailable) {
  reviewPanel.hidden = !entries;
  if (!entries) {
    if (!previewPanel.hidden) closeTrailerPreview();
    reviewedMovie = null;
    return;
  }
  const movie = entries.find(item => item.id === reviewedMovie) ?? entries[0];
  reviewedMovie = movie.id;
  const movies = $('#sfb7-review-movies');
  const moviesKey = JSON.stringify(entries);
  if (movies.dataset.key !== moviesKey) {
    movies.dataset.key = moviesKey;
    movies.replaceChildren(...entries.map(item => {
      const button = element('button','sfb7-review-film');
      button.type = 'button';
      button.dataset.movie = item.id;
      const copy = element('span');
      const selected = item.sources.find(option => option.video === item.youtube);
      const status = item.skipTrailer ? 'Skipped' : item.youtube ? `Ready · ${trailerDuration(selected?.durationSeconds)}` : 'Missing trailer';
      copy.append(element('strong',null,[item.title,item.year].filter(Boolean).join(' · ')),
        element('small',null,status));
      button.append(poster(item),copy);
      return button;
    }));
  }
  for (const button of movies.children) button.setAttribute('aria-pressed',String(button.dataset.movie === String(movie.id)));
  const selected = entries.filter(item => item.youtube && !item.skipTrailer);
  const durations = selected.map(item => item.sources.find(option => option.video === item.youtube)?.durationSeconds);
  const knownSeconds = durations.reduce((sum,seconds) => sum + (seconds ?? 0),0);
  const unknown = durations.filter(seconds => !seconds).length;
  $('#sfb7-review-count').textContent = `${selected.length} of ${entries.length} trailers ready`;
  const concurrent = snapshot.sfb7?.timing === 'during';
  const duration = concurrent ? runoffTrailerMinutes(entries,snapshot.rules.pollSettings?.[1]?.duration) : null;
  $('#trailer-total').textContent = selected.length
    ? [knownSeconds && trailerDuration(knownSeconds) + ' of trailers',unknown && `${unknown} with unknown runtime`,duration && `Runoff · ${duration} min`].filter(Boolean).join(' · ')
    : 'No trailers selected';
  const skip = $('#trailer-review-skip');
  skip.textContent = movie.skipTrailer ? 'Restore trailer' : 'Skip this trailer';
  skip.disabled = unavailable;
  $('#trailer-add-link').disabled = unavailable;
  $('#sfb7-play').textContent = concurrent && selected.length ? 'Start runoff and play trailers' : 'Play all trailers';
  $('#sfb7-review-movie-title').textContent = movie.title;
  $('#sfb7-review-imdb').href = imdbTrailerLink(movie);
  const options = $('#sfb7-review-options');
  const key = JSON.stringify([movie.id,movie.sources,movie.lookupIssues]);
  if (options.dataset.key !== key) {
    options.dataset.key = key;
    $('#trailer-custom-url').value = '';
    options.replaceChildren(...movie.sources.map(option => {
      const row = element('div','sfb7-review-option');
      row.dataset.video = option.video;
      const info = element('div');
      info.append(element('strong',null,option.title ?? movie.title),
        element('small',null,[trailerSourceNames[option.source],option.alsoListedOn && trailerSourceNames[option.alsoListedOn],
          option.channel,trailerDuration(option.durationSeconds),option.definition?.toUpperCase()].filter(Boolean).join(' · ')));
      const preview = element('button',null,'Preview');
      const select = element('button',null,'Use trailer');
      preview.type = select.type = 'button';
      preview.dataset.preview = select.dataset.select = option.video;
      row.append(info,preview,select);
      return row;
    }));
    for (const issue of movie.lookupIssues ?? []) options.append(element('p','help',issue));
    if (!movie.sources.length && !movie.lookupIssues?.length) options.append(element('p','help','No embeddable trailer found for this title.'));
  }
  for (const button of options.querySelectorAll('[data-select]')) {
    const selected = button.dataset.select === movie.youtube;
    button.setAttribute('aria-pressed',String(selected));
    button.textContent = selected ? 'Selected' : 'Use trailer';
    button.disabled = unavailable;
  }
  $('#sfb7-play').disabled = unavailable;
}

$('#sfb7-review-movies').addEventListener('click',event => {
  const button = event.target.closest('button[data-movie]');
  if (!button) return;
  const movie = snapshot.sfb7?.trailerReview?.find(item => String(item.id) === button.dataset.movie);
  if (!movie || movie.id === reviewedMovie) return;
  reviewedMovie = movie.id;
  closeTrailerPreview();
  renderSfb7(snapshot);
});
$('#sfb7-review-options').addEventListener('click',event => {
  const movie = snapshot.sfb7?.trailerReview?.find(item => item.id === reviewedMovie);
  const preview = event.target.closest('button[data-preview]');
  const select = event.target.closest('button[data-select]');
  if (select && select.getAttribute('aria-pressed') !== 'true') {
    act({action:'sfb7-review-source',movie:movie?.id,video:select.dataset.select});
  }
  if (!preview || !movie) return;
  const option = movie.sources.find(item => item.video === preview.dataset.preview);
  if (!option || !/^[a-zA-Z0-9_-]{11}$/.test(option.video)) return;
  const frame = document.createElement('iframe');
  frame.src = 'https://www.youtube.com/embed/' + option.video + '?autoplay=1&playsinline=1';
  frame.title = 'Preview: ' + (option.title ?? movie.title);
  frame.allow = 'autoplay; fullscreen; encrypted-media';
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  $('#sfb7-preview-title').textContent = movie.title + ' · Preview';
  previewPlayer.replaceChildren(frame);
  previewPanel.hidden = false;
});
$('#sfb7-close-preview').addEventListener('click',closeTrailerPreview);
$('#trailer-review-skip').addEventListener('click',() => {
  const movie = snapshot.sfb7?.trailerReview?.find(item => item.id === reviewedMovie);
  if (movie) act({action:'trailer-review-skip',movie:movie.id,skip:!movie.skipTrailer});
});
const addTrailerLink = () => {
  const field = $('#trailer-custom-url');
  if (reviewedMovie != null && field.value.trim()) act({action:'trailer-review-link',movie:reviewedMovie,video:field.value.trim()});
};
$('#trailer-add-link').addEventListener('click',addTrailerLink);
$('#trailer-custom-url').addEventListener('keydown',event => {
  if (event.key === 'Enter') { event.preventDefault(); addTrailerLink(); }
});

function renderSfb7(state) {
  const panel = $('#sfb7-handoff');
  const round = state.sfb7;
  const runoff = round?.kind === 'runoff';
  panel.hidden = !round || (!activeTrailerRound(state.phase,round) &&
    !(state.phase === 'runoff' && runoff && round.timing === 'during'));
  if (panel.hidden) { renderTrailerReview(null); return; }
  $('#sfb7-title').textContent = runoff ? 'Runoff trailers' : 'SFB7 shortlist';
  $('#trailer-stage-link').href = runoff ? '/trailers?preview' : '/sfb7?preview';
  $('#trailer-stage-link').textContent = runoff ? 'Preview runoff trailer layout' : 'Preview SFB7 layout';
  const unavailable = busy || !serverOnline;
  const movies = state.polls[0].movies;
  const current = !round.finished && round.queue?.[round.index];
  const ids = runoff ? round.ballotIds : [...round.chat,round.conductor,...round.wildcards];
  const status = current ? `Trailer ${round.index + 1} of ${round.queue.length} · ${current.title}` +
    (sfb7TrailerId(current,state.demo) ? '' : state.demo ? ' · Sample card' : ' · Open IMDb or skip') :
    round.finished ? 'Trailer stage complete.' : round.loading ? 'Finding trailers…' : round.wheel ? 'Drawing wildcards…' :
    round.trailerReview ? 'Review the finalists’ trailers before you put the trailer stage on stream.' :
    runoff || round.wildcards.length ? 'Shortlist ready. Find trailers for all finalists.' :
    'Choose one title from the first ballot, then spin for the remaining spots.';
  $('#sfb7-status').textContent = status;
  const playerStatus = $('#trailer-player-status');
  const player = current && Date.now() - (round.player?.seenAt ?? 0) < 12_000 ? round.player : null;
  const playerText = current ? player ? ({
    ready:'Overlay connected. Waiting for playback.',
    playing:'Overlay connected. Playing.',
    waiting:'Overlay is buffering.',
    blocked:'Autoplay blocked. In OBS, right-click the browser source, choose Interact, then click Play trailer.'
  })[player.status] : Date.now() - (round.stepStartedAt ?? 0) > 12_000
    ? 'The trailer source is not responding. Show or refresh it in OBS, or skip this trailer.'
    : 'Waiting for the playback source. Show it in OBS.' : '';
  playerStatus.textContent = [playerText,round.notice].filter(Boolean).join(' ');
  playerStatus.hidden = !playerStatus.textContent;
  $('#trailer-retry').hidden = !current || player?.status === 'playing';
  $('#trailer-retry').disabled = unavailable;
  const list = $('#sfb7-finalists');
  const key = JSON.stringify([ids,current?.id,state.rules.sfb7Wildcards]);
  if (list.dataset.key !== key) {
    list.dataset.key = key;
    list.replaceChildren(...Array.from({length:runoff ? ids.length : 3 + state.rules.sfb7Wildcards},(_,index) => {
      const movie = movies.find(movie => movie.id === ids[index]);
      const row = element('li',current && movie?.id === current.id ? 'sfb7-current' : '');
      row.append(element('small',null,runoff ? 'Finalist' : index < 2 ? 'Chat' : index === 2 ? 'Conductor' : 'Wildcard'),
        element('strong',null,movie?.title ?? state.choices?.find(choice => choice.id === ids[index])?.title ?? 'Named choice'));
      return row;
    }));
  }
  const picker = $('#sfb7-picker');
  picker.hidden = runoff || !!(round.wheel || round.wildcards.length);
  if (!picker.hidden) {
    const choices = $('#sfb7-pick');
    const eligible = movies.filter(movie => !round.chat.includes(movie.id));
    const choicesKey = JSON.stringify(eligible.map(({id,title,year,poster}) => [id,title,year,poster]));
    if (choices.dataset.key !== choicesKey) {
      choices.dataset.key = choicesKey;
      choices.replaceChildren(...eligible.map(movie => {
        const button = element('button','sfb7-pick-card');
        button.type = 'button';
        button.dataset.movieId = String(movie.id);
        const copy = element('span','sfb7-pick-copy');
        copy.append(element('strong',null,movie.title));
        if (movie.year) copy.append(element('small',null,String(movie.year)));
        button.append(poster(movie),copy);
        return button;
      }));
    }
    for (const button of choices.children) {
      button.setAttribute('aria-pressed',String(button.dataset.movieId === String(round.conductor)));
      button.disabled = unavailable;
    }
  }
  $('#sfb7-draw').hidden = picker.hidden;
  $('#sfb7-draw').disabled = unavailable || round.conductor == null;
  $('#sfb7-draw').textContent = state.rules.sfb7Wildcards === 2 ? 'Spin for two wildcards' : 'Spin for a wildcard';
  const findTrailers = $('#sfb7-find-trailers');
  const shortlistReady = runoff || (!round.wheel && round.wildcards.length === state.rules.sfb7Wildcards);
  findTrailers.hidden = !!(round.queue || round.wheel || round.trailerReview || round.finished) || !shortlistReady;
  const finish = $('#trailer-finish');
  finish.hidden = !shortlistReady || (round.finished && state.phase !== 'trailers');
  finish.disabled = unavailable;
  finish.textContent = state.phase === 'runoff' ? 'End trailers' : 'Open vote without trailers';
  findTrailers.disabled = unavailable || round.loading;
  findTrailers.textContent = round.loading ? 'Finding trailers…' : 'Find trailers';
  renderTrailerReview(round.queue ? null : round.trailerReview,unavailable);
  $('#sfb7-skip').hidden = !current;
  $('#sfb7-skip').disabled = unavailable;
  $('#sfb7-skip').textContent = current && round.index === round.queue.length - 1 && state.phase !== 'runoff' ? (runoff ? 'Skip and open runoff' : 'Skip and open final vote') : 'Skip to next trailer';
  if (pendingVolume == null && !volumeSaving && document.activeElement !== trailerVolume) {
    trailerVolume.value = state.trailerVolume ?? 100;
    trailerVolumeValue.value = trailerVolume.value + '%';
  }
  trailerVolume.disabled = !serverOnline || state.serverRevision !== serverRevision;
  const youtube = $('#sfb7-youtube');
  const video = sfb7TrailerId(current,state.demo);
  for (const button of panel.querySelectorAll('button[data-seek]')) {
    button.hidden = !video;
    button.disabled = unavailable || state.serverRevision !== serverRevision;
  }
  youtube.hidden = !video;
  if (video) youtube.href = 'https://www.youtube.com/watch?v=' + encodeURIComponent(video);
  const timeline = $('#trailer-timeline');
  const position = $('#trailer-position');
  timeline.hidden = !current || !player?.duration || player.position == null;
  position.disabled = unavailable;
  if (!timeline.hidden) {
    position.max = Math.floor(player.duration);
    if (document.activeElement !== position) position.value = Math.floor(player.position);
    $('#trailer-time').value = trailerDuration(Number(position.value)) + ' / ' + trailerDuration(Number(position.max));
  }
  $('#sfb7-sources').hidden = !current;
  if (!current) return;
  const source = current.trailerSource;
  $('#sfb7-source-current').textContent = video ? `Playing via YouTube · ${trailerSourceNames[source] ?? 'Selected trailer'}` : 'No embedded trailer found';
  const options = $('#sfb7-source-options');
  const keySources = JSON.stringify(current.sources ?? []);
  if (options.dataset.key !== keySources) {
    options.dataset.key = keySources;
    options.replaceChildren(...(current.sources ?? []).map(option => {
      const label = option.title ?? trailerSourceNames[option.source];
      const button = element('button','sfb7-source-option',label);
      button.type = 'button';
      button.dataset.video = option.video;
      if (option.title) button.title = option.title;
      return button;
    }));
  }
  for (const button of options.children) {
    button.setAttribute('aria-pressed',String(button.dataset.video === video));
    button.disabled = unavailable;
  }
  const imdb = $('#sfb7-imdb');
  const hasId = /^tt[0-9]+$/.test(current.imdbId);
  imdb.textContent = hasId ? 'IMDb videos · External' : 'Search IMDb · External';
  imdb.href = imdbTrailerLink(current);
}
$('#sfb7-pick').addEventListener('click',event => {
  const button = event.target.closest('button[data-movie-id]');
  if (button && !button.disabled && button.getAttribute('aria-pressed') !== 'true') {
    act({action:'sfb7-conductor',id:button.dataset.movieId});
  }
});
$('#sfb7-draw').addEventListener('click',() => act({action:'sfb7-draw'}));
$('#sfb7-find-trailers').addEventListener('click',() => act({action:'sfb7-find-trailers'}));
$('#sfb7-play').addEventListener('click',() => {
  closeTrailerPreview();
  act({action:'sfb7-play'});
});
$('#sfb7-skip').addEventListener('click',() => act({action:'sfb7-skip',step:snapshot.sfb7?.step}));
$('#trailer-retry').addEventListener('click',() => act({action:'trailer-retry',step:snapshot.sfb7?.step}));
$('#trailer-finish').addEventListener('click',() => act({action:'trailer-finish'}));
$('#sfb7-source-options').addEventListener('click',event => {
  const button = event.target.closest('button[data-video]');
  if (button && button.getAttribute('aria-pressed') !== 'true') {
    act({action:'sfb7-source',step:snapshot.sfb7?.step,video:button.dataset.video});
  }
});
$('.sfb7-controls').addEventListener('click',async event => {
  const button = event.target.closest('button[data-seek]');
  if (!button) return;
  try {
    await request('/api/action',{action:'sfb7-seek',step:snapshot.sfb7?.step,seconds:Number(button.dataset.seek)});
  } catch (error) {
    message = error.message;
    render(snapshot);
  }
});

const workflowNext = $('#workflow-next-action');
workflowNext.addEventListener('click',() => {
  const target = $(workflowNext.dataset.target);
  if (!target || target.disabled || target.hidden) return;
  if (target.matches('[data-filter],#publish')) target.click();
  if (target.id !== 'publish') {
    target.scrollIntoView({block:'center'});
    target.focus({preventScroll:true});
  }
});

function updateWorkflowAction(state) {
  const review = queueOpen(state) ? state.requests.filter(row => row.status === 'pending').length : 0;
  const actions = [
    [review > 0,'[data-filter="pending"]',`Review ${review} ${review === 1 ? 'request' : 'requests'}`],
    [queueOpen(state),'#publish',$('#publish').textContent],
    [state.phase === 'trailers','#sfb7-find-trailers','Find finalist trailers'],
    [state.phase === 'wheel','#spin-wheel','Go to wheel controls']
  ];
  const next = actions.find(([enabled,selector]) => enabled && $(selector)?.checkVisibility() && !$(selector).disabled);
  workflowNext.hidden = !next || busy || !serverOnline;
  if (next) {
    workflowNext.dataset.target = next[1];
    workflowNext.textContent = next[2];
  }
}

function updateLiveRoundClock(state) {
  const lastCallSeconds = Math.ceil((state.lastCallAt - Date.now()) / 1000);
  $('#last-call-note').textContent = !state.lastCallAt ? 'Close signups in' :
    lastCallSeconds > 0 ? 'Signups close in ' + lastCallSeconds + 's' : 'Closing signups…';
  const live = $('#live-round-status');
  live.hidden = ['idle','complete'].includes(state.phase);
  const stage = $('#live-round-stage');
  const phase = $('#phase').textContent;
  if (stage.textContent !== phase) stage.textContent = phase;
  const latest = state.polls.at(-1);
  const close = votePhases.includes(state.phase) && !latest?.results ? latest?.endTime :
    state.phase === 'wheel' && state.wheel?.endAt ? state.wheel.endAt / 1000 : null;
  const clock = $('#live-round-time');
  clock.hidden = !close;
  const value = close ? pollTime(close) : '';
  const text = value === 'Closed' ? state.phase === 'wheel' ? 'Revealing result…' : 'Counting votes…' : value;
  if (clock.textContent !== text) clock.textContent = text;
}

function updateChatRequestsWarning(state) {
  const warning = $('#chat-requests-warning');
  let info = '';
  if (!state.demo && state.phase === 'collecting' && serverOnline) {
    if (state.chat === 'busy') info = 'DGG requests are coming in faster than the app can check them.';
    else if (state.chat !== 'connected') info = 'DGG chat is disconnected. New requests may be missed until it reconnects.';
    if (state.chatDropped) {
      const missed = state.chatDropped;
      info += `${info ? ' ' : ''}${missed} ${missed === 1 ? 'request was' : 'requests were'} missed when the queue filled. Ask affected viewers to try again.`;
    }
  }
  warning.hidden = !info;
  if (warning.textContent !== info) warning.textContent = info;
}

function updateSettingsError() {
  const error = $('#settings-action-error');
  error.textContent = message;
  error.hidden = !message;
}

function render(state) {
  if (editorPhase !== state.phase && ['idle','paused','complete'].includes(state.phase)) setupFilled = false;
  if (canSaveSetup(state) && state.phase === snapshot?.phase && !setupSaving && savedDraft &&
      displayedServerRules !== JSON.stringify(state.nextRules ?? state.rules) &&
      JSON.stringify(currentRules()) === JSON.stringify(savedDraft)) setupFilled = false;
  snapshot = state;
  const error = message || state.error;
  $('#notice').hidden = !error;
  $('#notice').textContent = error;
  updateSettingsError();
  const needsRefresh = state.serverRevision > serverRevision;
  $('#server-update').hidden = state.serverRevision === serverRevision;
  $('#server-update-message').textContent = needsRefresh
    ? 'This tab was opened before the app restarted. Refresh it to use the current setup.'
    : 'The local server is still running the previous version. Restart Conductor’s Booth, then refresh this page.';
  $('#reload-host').hidden = !needsRefresh;
  const phase = state.phase === 'reviewing' && usesNames(state.rules) ? 'Signups closed' :
    state.phase === 'collecting' && atCapacity(state) ? 'Ballot full' :
    state.phase === 'collecting' && state.lastCallAt ? 'Last call' :
    state.phase === 'collecting' && usesNames(state.rules)
    ? 'Signups open' : state.phase === 'trailers' && state.sfb7?.kind === 'runoff' ? 'Runoff trailers' : phases[state.phase];
  $('#phase').textContent = state.demo ? 'Demo · ' + phase : phase;
  $('#phase').dataset.phase = state.phase;
  updateLiveRoundClock(state);
  updateChatRequestsWarning(state);
  $('#workflow-status').textContent = workflowStatus(state);
  $('#chat').textContent = !serverOnline ? 'Local server disconnected' : state.chat === 'connected' ? 'DGG connected' : state.chat === 'busy' ? 'DGG queue busy' : 'Connecting to DGG';
  $('#chat').dataset.online = serverOnline && state.chat === 'connected';
  if (editorPhase !== state.phase && state.phase === 'collecting') filter = 'pending';
  const archive = ['complete','publish-error','wheel','marbles','trailers',...votePhases].includes(state.phase) || state.phase.startsWith('publishing');
  if (queueArchived !== archive) {
    $('#queue-disclosure').open = !archive;
    queueArchived = archive;
  }
  $('#queue-summary').hidden = !archive;
  renderSetup(state);
  renderQueue(state);
  renderPolls(state);
  renderMarblesHandoff(state);
  renderSfb7(state);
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
  updateWorkflowAction(state);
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
    snapshot = await request('/api/action',data,AbortSignal.timeout(60000));
    if (['restore-defaults','start','start-demo','resume','prepare-round'].includes(data.action)) setupFilled = false;
    return true;
  } catch (error) {
    if (error.name === 'TimeoutError') {
      serverOnline = false;
      message = 'The action took too long. Reconnecting to check whether it completed.';
    } else message = error.message;
  } finally {
    busy = false;
    currentAction = '';
    render(snapshot);
    scheduleSetupSave();
  }
}

rules.addEventListener('click',event => {
  const preset = event.target.closest('[data-auto-at]');
  if (!preset || preset.disabled) return;
  rules.elements.autoAt.value = preset.dataset.autoAt;
  rules.elements.autoAt.dispatchEvent(new Event('input',{bubbles:true}));
  rules.elements.autoAt.dispatchEvent(new Event('change',{bubbles:true}));
});

$('#trailer-position').addEventListener('input',event => {
  const {value,max} = event.currentTarget;
  $('#trailer-time').value = trailerDuration(Number(value)) + ' / ' + trailerDuration(Number(max));
});
$('#trailer-position').addEventListener('change',event =>
  act({action:'sfb7-seek',step:snapshot.sfb7?.step,position:Number(event.currentTarget.value)}));

rules.addEventListener('input',event => {
  if (event.target.name === 'tiebreakTrigger' && event.target.value === 'margin' && !Number(rules.elements.tiebreakMargin.value)) {
    rules.elements.tiebreakMargin.value = '1';
  }
  updateSummary();
  validateSettings();
  scheduleSetupSave();
});
rules.addEventListener('change',saveSetup);
rules.addEventListener('invalid',event => {
  for (let parent = event.target.parentElement; parent && parent !== rules; parent = parent.parentElement) {
    if (parent.tagName === 'DETAILS') parent.open = true;
  }
},true);
$('#queue-search').addEventListener('input',() => { if (snapshot) renderQueue(snapshot); });
$('#review-undo-button').addEventListener('click',() => {
  if (snapshot?.reviewUndo) void act({action:'undo-review',id:snapshot.reviewUndo.id});
});
renderRoundPresets();
roundPresetSelect.addEventListener('change',updateRoundPresetButtons);
$('#round-preset-name').addEventListener('input',updateRoundPresetButtons);
$('#save-round-preset').addEventListener('click',() => {
  if (!validateSettings({focus:true})) return;
  const name = $('#round-preset-name').value.trim();
  if (!name) return;
  const saved = roundPresets.filter(preset => preset.name.toLowerCase() !== name.toLowerCase());
  if (saved.length >= 20) return showRoundPresetFeedback('You can save up to 20 presets. Delete one to make room.');
  saved.push({name,config:currentRules()});
  saved.sort((a,b) => a.name.localeCompare(b.name));
  if (storeRoundPresets(saved,name)) showRoundPresetFeedback(`Saved “${name}”.`);
});
$('#load-round-preset').addEventListener('click',() => {
  const preset = roundPresets.find(item => item.name === roundPresetSelect.value);
  if (!preset || !canSaveSetup(snapshot)) return;
  fillRuleFields(preset.config,snapshot.genres);
  updateSummary();
  validateSettings();
  scheduleSetupSave();
  showRoundPresetFeedback(`Loaded “${preset.name}” for the next round.`);
});
$('#remove-round-preset').addEventListener('click',() => {
  const name = roundPresetSelect.value;
  if (name && storeRoundPresets(roundPresets.filter(item => item.name !== name),'')) {
    showRoundPresetFeedback(`Deleted “${name}”.`);
  }
});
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

rules.addEventListener('keydown',event => {
  if (event.key === 'Enter' && event.target instanceof HTMLInputElement && event.target.type !== 'submit') {
    event.preventDefault();
  }
});
rules.addEventListener('submit',async event => {
  event.preventDefault();
  if (!['start','start-demo','resume'].includes(event.submitter?.id)) return;
  if (!snapshot || !serverOnline || snapshot.serverRevision !== serverRevision || settingsReview.open || !validateSettings(true)) return;
  const action = snapshot.phase === 'paused' ? 'resume' : event.submitter?.id === 'start-demo' ? 'start-demo' : 'start';
  if (action !== 'resume' && (snapshot.race || snapshot.polls.length || snapshot.requests.some(row => action === 'start-demo' || !row.staged))) {
    if (!await confirmRoundAction('Start a new round?',action === 'start-demo'
      ? 'Starting a demo replaces the current queue and poll results.'
      : 'Starting suggestions clears previous requests and results. Movies added in setup carry over.','Start round')) return;
  }
  act({action,rules:currentRules()});
});
$('#connect-required-key').addEventListener('click',openApiSettings);
$('#pause').addEventListener('click',async () => {
  if (await act({action:'pause'})) $('#review-all-settings').click();
});
viewerLimitForm.addEventListener('submit', event => {
  event.preventDefault();
  act({action:'viewer-limit',perPerson:viewerLimitForm.elements.perPerson.value});
});
async function returnToSetup() {
  const {rules:config,demo} = snapshot;
  const clear = isMarbles(config) ? usesNames(config) ? 'This clears the current roster.' :
    'This clears the current race lineup and requests.' : 'This clears the current requests and local poll results.';
  const external = !demo && !isMarbles(config)
    ? ' Any poll already published stays on DinkDonk.' : '';
  if (!await confirmRoundAction('Reset this round?',
    clear + external + ' Your saved settings are kept. You can choose any round format again.', 'Reset and return to setup')) return;
  if (!await act({action:'prepare-round',discardActive:true})) return;
  if (settingsReview.open) closeSettingsReview();
  $('#host-movie-form').reset();
  updateHostMovieMode();
  $('#host-movie').open = false;
  $('#queue-search').value = '';
  $('[data-filter="all"]').click();
  $('.round-mode-picker button[aria-pressed="true"]')?.focus();
}
$('#prepare-round').addEventListener('click',returnToSetup);
$('#review-reset-round').addEventListener('click',returnToSetup);
$('#restore-defaults').addEventListener('click',() => {
  if (snapshot?.phase !== 'paused') return act({action:'restore-defaults'});
  const baseline = savedDraft;
  const {marblesMode,ballotMode,blindBooking} = snapshot.rules;
  const wheelAfter = marblesMode === 'off' && ballotMode === 'people' ? peopleChoiceDefaults.wheelAfter : defaults.wheelAfter;
  setupFilled = false;
  renderSetup({...snapshot,nextRules:{...defaults,marblesMode,ballotMode,blindBooking,wheelAfter,peopleChoicePrevious}});
  savedDraft = baseline;
  updateDraftSummary(currentRules());
});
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
apiKeysForm.addEventListener('click',async event => {
  const check = event.target.closest('[data-test-key]');
  if (!check) return;
  const service = check.dataset.testKey;
  apiFeedback.hidden = false;
  apiFeedback.dataset.error = 'false';
  apiFeedback.textContent = 'Checking connection…';
  const ok = await act({action:'test-key',service});
  const result = snapshot.keyChecks?.[service];
  apiFeedback.dataset.error = String(!ok || !result?.verified);
  apiFeedback.textContent = ok && result?.verified ? 'Connection verified.' : result?.message || message || 'Connection could not be verified.';
});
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
    if (snapshot.lastCallAt > Date.now() && !await confirmRoundAction('End last call early?',
      'This closes signups immediately and locks the lineup.','Prepare race now')) return;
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
for (const button of document.querySelectorAll('[data-last-call]')) {
  button.addEventListener('click',() => act({action:'last-call',seconds:Number(button.dataset.lastCall)}));
}
$('#cancel-last-call').addEventListener('click',() => act({action:'cancel-last-call'}));
$('#retry-results').addEventListener('click',() => act({action:'retry-results'}));
$('#end-without-results').addEventListener('click',() => {
  if (window.confirm('End this round without a winner?')) act({action:'end-without-results'});
});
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
    const beforeRequest = snapshot;
    try {
      const {value:state} = await readHostState();
      if (!busy && snapshot === beforeRequest) {
        const reconnecting = !serverOnline;
        serverOnline = true;
        if (state.serverRevision > serverRevision && ['idle','complete'].includes(state.phase) && !settingsReview.open && !apiDialog.open &&
            (!savedDraft || JSON.stringify(currentRules()) === JSON.stringify(savedDraft))) {
          location.reload();
          return;
        }
        if (state !== lastPolledState || !snapshot || reconnecting) {
          lastPolledState = state;
          render(state);
        } else {
          renderPolls(state);
          updateLiveRoundClock(state);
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
$('#reload-host').addEventListener('click',() => location.reload());
refresh();
