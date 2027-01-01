import {$,element,request as send} from './shared.js';

const snapshotPath = location.pathname === '/overlay/chat-poll' ? '/api/chat-poll?overlay=1' : '/api/chat-poll';
let snapshot, snapshotTag;

async function request(path,data,signal) {
  if (path !== '/api/chat-poll' || data) return send(path,data,signal);
  const previous = snapshot;
  const headers = {};
  if (snapshotTag) headers['If-None-Match'] = snapshotTag;
  if (previous?.poll?.id) headers['X-Chat-Poll-Ballot'] = previous.poll.id;
  const response = await fetch(snapshotPath,{cache:'no-store',headers,signal});
  if (response.status === 304 && previous) return previous;
  if (!response.ok) throw new Error('The local server returned an error.');
  const value = await response.json();
  if (value.ballotUnchanged) {
    if (value.poll?.id !== previous?.poll?.id || !previous?.poll?.options) {
      if (!previous) throw new Error('The local server did not send the chat ballot.');
      snapshot = snapshotTag = undefined;
      return request(path,data,signal);
    }
    const {image,options} = previous.poll;
    snapshot = {...value,poll:{...value.poll,image,options}};
  } else {
    snapshot = value;
  }
  snapshotTag = response.headers.get('ETag');
  return snapshot;
}

const container = $('#chat-poll-card');
const form = $('#chat-poll-form');
if (!form) {
  const params = new URLSearchParams(location.search);
  const corner = params.get('corner');
  if (['top-left','top-right','bottom-left','bottom-right'].includes(corner)) document.body.dataset.corner = corner;
  if (params.get('anchor') === 'bottom') document.body.dataset.anchor = 'bottom';
}
let poll, connected = false, busy = false, hydrated = false;

function formatted(node,text) {
  const pattern = /(?<!\*)\*\*([^*]+)\*\*(?!\*)|(?<!\*)\*([^*]+)\*(?!\*)/g;
  let offset = 0;
  for (const match of text.matchAll(pattern)) {
    node.append(text.slice(offset,match.index),element(match[1] ? 'em' : 'strong',null,match[1] ?? match[2]));
    offset = match.index + match[0].length;
  }
  node.append(text.slice(offset));
  return node;
}

function plain(text) {
  return formatted(document.createElement('span'),text).textContent;
}

function image(url, label) {
  if (/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(url) && url.length <= 100_000) {
    const img = element('img','chat-poll-image');
    img.alt = label;
    img.src = url;
    return img;
  }
  let source;
  try {
    source = new URL(url);
    if (source.protocol !== 'https:' || source.username || source.password) return null;
  } catch { return null; }
  const img = element('img','chat-poll-image');
  img.alt = label;
  img.referrerPolicy = 'no-referrer';
  img.addEventListener('error',() => {
    if (form) img.replaceWith(element('span','chat-poll-image-error','Image unavailable. Try a direct image link or paste the image.'));
    else img.remove();
  },{once:true});
  img.src = source.href;
  return img;
}

function timeLeft(ms) {
  const seconds = Math.max(0,Math.ceil(ms / 1000));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2,'0');
}

function visibleOnAir(view) {
  return Boolean(view && (view.paused || Date.now() < view.resultsUntil));
}

function createCardRenderer(container, now = Date.now) {
  let card, cardKey, lastView, status, instructions, tally, choices, rows, timerBar;
  function fitBallot() {
    if (!card?.isConnected || !container.clientWidth) return;
    card.classList.remove('chat-poll-two-columns');
    card.style.removeProperty('zoom');
    choices.style.removeProperty('min-height');
    let availableHeight = 876;
    if (!form) availableHeight = window.innerHeight - 24;
    // Leave a few pixels for layout rounding when the browser applies zoom.
    availableHeight = Math.max(1,availableHeight - 3);
    if ((card.classList.contains('chat-poll-duel') || card.offsetHeight > availableHeight) && container.clientWidth >= 720 && rows.length > 1) {
      card.classList.add('chat-poll-two-columns');
    }
    const height = card.offsetHeight;
    const targetHeight = availableHeight * .67;
    const preferredScale = Math.max(1,targetHeight / height);
    const scale = Math.min(preferredScale,2,container.clientWidth / card.offsetWidth,availableHeight / height);
    if (scale !== 1) card.style.zoom = scale;
    // Once width caps the font size, use extra height for evenly spaced choices.
    const extraHeight = targetHeight / scale - height;
    if (extraHeight > 1) choices.style.minHeight = (choices.offsetHeight + extraHeight) + 'px';
  }
  window.addEventListener('resize',fitBallot);
  for (const event of ['load','error']) {
    container.addEventListener(event,() => requestAnimationFrame(fitBallot),true);
  }
  return function renderCard(view, preview = false, connectionLost = false) {
    if (!view) {
      if (cardKey == null) return;
      container.replaceChildren();
      lastView = cardKey = card = rows = null;
      return;
    }
    const {question,options} = view;
    // Live ballots are immutable for a round. Don't serialize image data on each vote.
    const key = view.id ?? (view === lastView ? cardKey : JSON.stringify([question,view.image,view.imageSize,view.headToHead,view.round,options]));
    lastView = view;
    const newBallot = key !== cardKey;
    if (newBallot) {
      cardKey = key;
      card = element('article','chat-poll-card');
      card.dataset.imageSize = view.imageSize ?? 'medium';
      const heading = element('header','chat-poll-card-heading');
      status = element('span','chat-poll-card-status');
      tally = element('span','chat-poll-tally');
      const title = formatted(element('h2'),question);
      const round = {'runoff':'Top two runoff','sudden-death':'Tiebreaker'}[view.round];
      heading.append(element('span','chat-poll-stage',round ?? 'Chat poll'),status);
      card.append(heading);
      card.classList.toggle('chat-poll-duel',options.length === 2 && Boolean(view.headToHead || (round && options.every(o => o.image))));
      const questionImage = image(view.image, '');
      if (questionImage) {
        questionImage.classList.add('chat-poll-question-image');
        card.append(title,questionImage);
      } else card.append(title);
      card.classList.toggle('chat-poll-with-images',Boolean(questionImage) || options.some(option => option.image));
      instructions = element('p','chat-poll-voting');
      timerBar = element('progress','chat-poll-timer');
      timerBar.setAttribute('aria-label','Time left to vote');
      choices = element('ol','chat-poll-board');
      rows = options.map(({label,image:url,caption},index) => {
        const row = element('li','chat-poll-row');
        const choice = element('div','chat-poll-choice');
        choice.append(element('span','chat-poll-number',String(index + 1)));
        const picture = image(url,'');
        if (picture) choice.append(picture);
        const copy = element('div','chat-poll-choice-copy');
        const badge = element('span','chat-poll-result-badge');
        badge.hidden = true;
        copy.append(badge);
        copy.append(formatted(element('span','chat-poll-label'),label));
        if (picture && caption) copy.append(formatted(element('span','chat-poll-caption'),caption));
        choice.append(copy);
        const amount = element('strong','chat-poll-amount');
        const share = element('span','chat-poll-share');
        const count = element('small','chat-poll-count');
        amount.append(share,count);
        choice.append(amount);
        const bar = element('progress','chat-poll-bar');
        bar.max = 100;
        bar.setAttribute('aria-label',label + ' vote share');
        row.append(choice,bar);
        choices.append(row);
        return {row,amount,share,count,bar,badge};
      });
      card.append(instructions,timerBar,choices,tally);
      container.replaceChildren(card);
    }
    const currentTime = now();
    // Only a server-confirmed close can declare a winner or advance a round.
    const paused = !!view.paused;
    const open = paused || !!view.open;
    const finishing = open && !paused && view.endsAt <= currentTime;
    const reconnecting = open && !finishing && connectionLost;
    const timeLeftMs = paused ? view.remainingMs : view.endsAt - currentTime;
    const demoSeconds = preview ? (view.minutes * 60 + view.seconds) * 1000 : 0;
    const remaining = preview ? demoSeconds : open ? Math.max(0,timeLeftMs) : 0;
    const phase = preview ? 'preview' : reconnecting ? 'reconnecting' : paused ? 'paused' : finishing ? 'finishing' : open ? 'open' : 'closed';
    const phaseChanged = card.dataset.phase !== phase;
    card.dataset.phase = phase;
    const urgent = phase === 'open' && remaining <= 10_000;
    card.toggleAttribute('data-closing-soon',urgent);
    const statusText = {
      preview:'Closes in ' + timeLeft(remaining),
      open:'Closes in ' + timeLeft(remaining),
      paused:'Paused · ' + timeLeft(remaining) + ' left',
      reconnecting:'Reconnecting',
      finishing:'Voting ended',
      closed:'Voting closed'
    }[phase];
    if (status.textContent !== statusText) status.textContent = statusText;
    const canVote = phase === 'open' || preview;
    const hideShares = Boolean(view.hideLiveResults && (open || preview));
    const high = Math.max(0,...(view.counts ?? []));
    const winningOptions = high ? options.filter((_,index) => view.counts[index] === high) : [];
    const outcome = !winningOptions.length ? 'No votes cast' : winningOptions.length > 1 ? 'Tie for first' : 'Winner';
    const round = view.round === 'runoff' || view.round === 'sudden-death';
    const tipKey = [phase,hideShares,view.allowMultiple,view.pauseReason,round,canVote ? '' : outcome].join('|');
    // A fresh card needs its own instruction even when the previous phase matches.
    const tipChanged = instructions.dataset.tip !== tipKey;
    if (tipChanged) {
      instructions.dataset.tip = tipKey;
      if (canVote) {
        if (view.allowMultiple) {
          instructions.replaceChildren('Send choice numbers in DGG chat, separated by spaces. Example ', element('code',null,'1 2'));
        } else {
          instructions.replaceChildren('Type ', element('code',null,'1–' + options.length),
            round ? ' in DGG chat to vote again' : ' in DGG chat to vote');
        }
        if (hideShares) instructions.append(element('span','chat-poll-hidden-note','Results hidden until voting closes'));
      } else {
        const message = {
          paused:view.pauseReason === 'chat' ? 'DGG chat disconnected. Wait for voting to resume.' : 'Voting paused. Wait before sending a number.',
          reconnecting:'Wait for the live poll to return before voting.',
          finishing:'Waiting for the final tally. Stop voting.',
          closed:'Final results · ' + outcome
        }[phase];
        instructions.textContent = message;
      }
    }
    timerBar.hidden = !canVote && phase !== 'paused';
    timerBar.max = preview ? Math.max(1,demoSeconds) : Math.max(1,view.duration || (view.endsAt - view.startedAt));
    timerBar.value = remaining;
    const total = view.total ?? 0;
    rows.forEach(({row,amount,share,count,bar,badge},index) => {
      const votes = view.counts?.[index] ?? 0;
      const percent = total ? Math.round(votes * 100 / total) : 0;
      const winner = !open && !preview && high > 0 && votes === high;
      row.classList.toggle('chat-poll-winner',winner);
      amount.hidden = bar.hidden = hideShares;
      share.textContent = percent + '%';
      count.textContent = votes + (votes === 1 ? ' vote' : ' votes');
      badge.hidden = !winner;
      badge.textContent = winner ? (winningOptions.length > 1 ? 'Tied for first' : 'Winner') : '';
      amount.title = hideShares ? '' : votes + (votes === 1 ? ' vote' : ' votes');
      bar.value = percent;
    });
    tally.hidden = preview;
    const participation = total.toLocaleString() + (total === 1 ? ' voter' : ' voters');
    if (tally.textContent !== participation) tally.textContent = participation;
    if (newBallot || phaseChanged || tipChanged) fitBallot();
  };
}

// Render at the OBS source size before scaling the host preview. A narrow
// editor column must never change the ballot's layout or line breaks.
function previewRenderer(frame, now = Date.now) {
  const surface = element('div','chat-poll-surface');
  frame.classList.add('chat-poll-frame');
  frame.replaceChildren(surface);
  const anchor = $('#chat-poll-corner');
  function resize() {
    const scale = frame.clientWidth / 960;
    surface.style.transform = 'scale(' + scale + ') translate(12px,12px)';
    surface.dataset.anchor = anchor.value;
  }
  new ResizeObserver(resize).observe(frame);
  anchor.addEventListener('change',resize);
  queueMicrotask(resize);
  resize();
  return createCardRenderer(surface,now);
}
function editorRenderer() {
  const render = previewRenderer(container);
  const dialog = $('#chat-poll-inspect');
  let inspect, current;
  $('#chat-poll-fullscreen')?.addEventListener('click',() => {
    dialog.showModal();
    inspect ??= previewRenderer($('#chat-poll-inspect-preview'));
    if (current) inspect(...current);
  });
  dialog?.addEventListener('close',() => inspect?.(null));
  return (...args) => {
    current = args;
    render(...args);
    if (dialog?.open) inspect(...args);
  };
}
const renderCard = form ? editorRenderer() : createCardRenderer(container);

function setupOverlayDemo() {
  const dialog = $('#chat-poll-demo');
  const buttons = [...dialog.querySelectorAll('[data-stage]')];
  const options = [
    {label:'The Fellowship of the Ring',caption:'Fantasy adventure',image:'https://image.tmdb.org/t/p/w342/6oom5QYQ2yQTMJIbnvbkBL9cHo6.jpg'},
    {label:'Inside Out',caption:'Animated comedy',image:'https://image.tmdb.org/t/p/w342/2H1TmgdfNtsKlU9jKdeNyYL5y8T.jpg'},
    {label:'Play a chat game'},
    {label:'Watch a short film'},
    {label:'Do a live Q&A'},
    {label:'Take a break'}
  ];
  const moreStages = $('#chat-poll-demo-more');
  const duration = 90_000;
  const running = {now:49_000,counts:[28,35,14,9,8,6],total:100};
  const paused = {...running,now:55_000,paused:true,remainingMs:35_000};
  const runoff = {now:13_000,duration:45_000,counts:[4,7],total:11,
    options:[options[1],options[0]],round:'runoff',headToHead:true};
  const stages = {
    before:{now:0,counts:[0,0,0,0,0,0],total:0},
    voting:running,
    winner:{now:duration,counts:[42,61,22,14,12,9],total:160,open:false},
    paused,runoff,
    multiple:{...running,allowMultiple:true,counts:[49,62,19,13,10,8]},
    hidden:{...running,hideLiveResults:true,counts:null},
    closing:{...running,now:duration - 5000},
    counting:{...running,now:duration},
    reconnecting:{...running,connectionLost:true},
    disconnected:{...paused,pauseReason:'chat'},
    tiebreaker:{...runoff,round:'sudden-death',now:8500,counts:[3,4],total:7},
    tie:{...runoff,open:false,now:45_000,counts:[17,17],total:34},
    empty:{now:duration,open:false,counts:[0,0,0,0,0,0],total:0}
  };
  let stage = stages.before;
  const render = previewRenderer($('#chat-poll-demo-preview'),() => stage.now);

  function showStage(name) {
    stage = stages[name];
    buttons.forEach(button => button.setAttribute('aria-pressed',String(button.dataset.stage === name)));
    if (buttons.some(button => button.dataset.stage === name)) moreStages.value = '';
    const {connectionLost = false,...sample} = stage;
    render({question:'What should we do after the main event?',options,imageSize:'medium',
      startedAt:0,endsAt:sample.duration ?? duration,duration,open:true,...sample},false,connectionLost);
  }
  for (const button of buttons) button.addEventListener('click',() => showStage(button.dataset.stage));
  moreStages.addEventListener('change',() => showStage(moreStages.value || 'before'));
  $('#chat-poll-open-demo').addEventListener('click',() => {
    dialog.showModal();
    showStage('before');
  });
  dialog.addEventListener('close',() => render(null));
}

if (form) {
  setupOverlayDemo();
  const fields = $('#chat-poll-fields');
  const choices = $('#chat-poll-fields-list');
  const add = $('#chat-poll-add');
  const start = $('#chat-poll-start');
  const reset = $('#chat-poll-reset');
  const close = $('#chat-poll-close');
  const hide = $('#chat-poll-hide');
  const pause = $('#chat-poll-pause');
  const extend = $('#chat-poll-extend');
  const draw = $('#chat-poll-draw');
  const drawResult = $('#chat-poll-draw-result');
  const liveStatus = $('#chat-poll-live-status');
  const runoffTime = $('#chat-poll-runoff-time');
  const historyDialog = $('#chat-poll-history');
  const historyItems = $('#chat-poll-history-items');
  const templatePicker = $('#chat-poll-templates');
  const templateName = $('#chat-poll-template-name');
  const saveTemplate = $('#chat-poll-save-template');
  const deleteTemplate = $('#chat-poll-delete-template');
  const presets = new Map([
    ['yes-no',['Yes','No']],
    ['letters',['A','B','C','D']],
    ['rating',['1','2','3','4','5']],
    ['head-to-head',['Option A','Option B']]
  ]);
  const feedback = $('#chat-poll-feedback');
  let actionVersion = 0;
  const previewTitle = $('#chat-poll-preview-title');
  const previewStatus = $('#chat-poll-preview-status');
  const lastResult = $('#chat-poll-last-result');
  const cornerSelect = $('#chat-poll-corner');
  const questionLink = form.elements.image;
  const questionImage = $('#chat-poll-question-pasted');
  const removeQuestionImage = $('#chat-poll-remove-question-image');
  let pastedQuestion = '';
  const draftKey = 'booth-chat-poll-draft';
  const templateKey = 'booth-chat-poll-templates';
  let templates = [];
  let chatStatus = 'connecting';
  let drawWinner = null;
  let savedDraft = '';
  let reviewingResult = false;
  let draftGeneration = 0;
  let hasSavedDraft = false;

  function setQuestionImage(value) {
    pastedQuestion = value.startsWith('data:') ? value : '';
    questionLink.value = pastedQuestion ? '' : value;
    questionImage.hidden = !pastedQuestion;
    removeQuestionImage.hidden = !value;
    if (value) questionLink.closest('details').open = true;
  }

  function note(message, error = false) {
    feedback.textContent = message;
    feedback.dataset.error = String(error);
    feedback.hidden = !message;
  }

  function numberChoices() {
    const count = choices.children.length;
    [...choices.children].forEach((row,index) => {
      row.querySelector('.chat-poll-editor-number').textContent = String(index + 1);
      row.querySelector('.chat-poll-answer').setAttribute('aria-label','Choice ' + (index + 1));
      row.querySelector('.chat-poll-option-image').setAttribute('aria-label','Image for choice ' + (index + 1));
      const remove = row.querySelector('.chat-poll-remove');
      row.querySelector('[data-move="up"]').disabled = index === 0;
      row.querySelector('[data-move="down"]').disabled = index === count - 1;
      row.querySelector('.chat-poll-caption-input').setAttribute('aria-label','Caption for choice ' + (index + 1));
      remove.disabled = count <= 2;
      remove.setAttribute('aria-label','Remove choice ' + (index + 1));
    });
    $('#chat-poll-option-count').textContent = count + ' of 10';
    add.disabled = count >= 10;
  }

  function appendChoice(label = '', url = '', caption = '') {
    const row = element('li','chat-poll-editor-option');
    const number = element('span','chat-poll-editor-number');
    const input = element('input','chat-poll-answer');
    input.required = true;
    input.maxLength = 100;
    input.placeholder = 'Choice text';
    input.value = label;
    const details = element('details','chat-poll-media');
    details.append(element('summary',null,'Option image'));
    const imageInput = element('input','chat-poll-option-image');
    imageInput.type = 'url';
    imageInput.maxLength = 700;
    imageInput.placeholder = 'https://…';
    const captionInput = element('input','chat-poll-caption-input');
    captionInput.maxLength = 120;
    captionInput.placeholder = 'Image caption (optional)';
    captionInput.value = caption;
    const pasted = element('p','help chat-poll-pasted','Clipboard image attached');
    const paste = element('button','quiet','Paste image');
    const clearImage = element('button','quiet','Remove image');
    paste.type = clearImage.type = 'button';
    function setImage(value) {
      row.dataset.pasted = value.startsWith('data:') ? value : '';
      imageInput.value = row.dataset.pasted ? '' : value;
      pasted.hidden = !row.dataset.pasted;
      clearImage.hidden = !value;
      if (value) details.open = true;
    }
    setImage(url);
    bindImagePaste([row],paste,setImage);
    clearImage.addEventListener('click',() => { setImage(''); update(); });
    imageInput.addEventListener('input',() => {
      row.dataset.pasted = '';
      pasted.hidden = true;
      clearImage.hidden = !imageInput.value;
    });
    const mediaActions = element('div','chat-poll-media-actions');
    mediaActions.append(paste,clearImage);
    details.append(mediaActions,pasted,imageInput,captionInput);
    const remove = element('button','quiet chat-poll-remove','Remove');
    remove.type = 'button';
    remove.addEventListener('click',() => {
      const next = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      numberChoices();
      next?.querySelector('.chat-poll-answer').focus();
      update();
    });
    const ordering = element('div','chat-poll-ordering');
    for (const [direction,label] of [['up','Up'],['down','Down']]) {
      const move = element('button','quiet',label);
      move.type = 'button';
      move.dataset.move = direction;
      move.addEventListener('click',() => {
        const sibling = direction === 'up' ? row.previousElementSibling : row.nextElementSibling;
        if (!sibling) return;
        if (direction === 'up') sibling.before(row);
        else sibling.after(row);
        numberChoices();
        input.focus();
        update();
      });
      ordering.append(move);
    }
    ordering.append(remove);
    row.append(number,input,ordering,details);
    choices.append(row);
    numberChoices();
    return input;
  }

  function bindImagePaste(targets,paste,setImage) {
    async function attach(blob,generation = draftGeneration) {
      if (!blob?.type.startsWith('image/')) throw new Error('Copy an image first.');
      if (blob.size > 20_000_000) throw new Error('Paste an image under 20 MB.');
      const bitmap = await createImageBitmap(blob);
      try {
        if (generation !== draftGeneration || !paste.isConnected) return;
        const canvas = element('canvas');
        const scale = Math.min(1,420 / Math.max(bitmap.width,bitmap.height));
        canvas.width = Math.max(1,Math.round(bitmap.width * scale));
        canvas.height = Math.max(1,Math.round(bitmap.height * scale));
        canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
        const encoded = canvas.toDataURL('image/webp',.7);
        if (!encoded.startsWith('data:image/webp;') || encoded.length > 100_000) throw new Error('Could not attach this image. Try a smaller copy.');
        setImage(encoded);
        note('');
        update();
      } finally { bitmap.close(); }
    }
    const pasteError = error => note(error.message || 'Could not paste the image.',true);
    for (const target of targets) target.addEventListener('paste',event => {
      const blob = [...(event.clipboardData?.files ?? [])].find(file => file.type.startsWith('image/'));
      if (!blob) return;
      event.preventDefault();
      void attach(blob).catch(pasteError);
    });
    paste.addEventListener('click',async () => {
      const generation = draftGeneration;
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const type = item.types.find(value => value.startsWith('image/'));
          if (!type) continue;
          await attach(await item.getType(type),generation);
          return;
        }
        note('Copy an image, then click Paste image or press Ctrl+V in the field.',true);
      } catch {
        note('Click the image or text field and press Ctrl+V to paste the image.',true);
      }
    });
  }

  function draft() {
    const runoff = form.elements.runoff.checked;
    return {question:form.elements.question.value.trim(),image:pastedQuestion || questionLink.value.trim(),
      imageSize:form.elements.imageSize.value,
      options:[...choices.children].map(row => ({
        label:row.querySelector('.chat-poll-answer').value.trim(),
        image:row.dataset.pasted || row.querySelector('.chat-poll-option-image').value.trim(),
        caption:row.querySelector('.chat-poll-caption-input').value.trim()
      })),minutes:form.elements.minutes.valueAsNumber,seconds:form.elements.seconds.valueAsNumber,
      resultsSeconds:form.elements.resultsSeconds.valueAsNumber,hideLiveResults:form.elements.hideLiveResults.checked,
      allowMultiple:form.elements.allowMultiple.checked,headToHead:form.elements.headToHead.checked,
      runoffSeconds:runoff ? form.elements.runoffMinutes.valueAsNumber * 60 + form.elements.runoffSecondsPart.valueAsNumber : 0,
      suddenDeath:form.elements.suddenDeath.checked};
  }

  function restoreDraft(value) {
    draftGeneration++;
    form.elements.question.value = value.question ?? '';
    setQuestionImage(value.image ?? '');
    form.elements.imageSize.value = value.imageSize ?? 'medium';
    form.elements.hideLiveResults.checked = value.hideLiveResults === true;
    form.elements.allowMultiple.checked = value.allowMultiple === true;
    form.elements.headToHead.checked = value.headToHead === true && value.options.length === 2;
    form.elements.suddenDeath.checked = value.suddenDeath === true;
    form.elements.runoff.checked = value.runoffSeconds > 0;
    const runoffSeconds = value.runoffSeconds || Number(form.elements.runoffSecondsPart.defaultValue);
    form.elements.runoffMinutes.value = Math.floor(runoffSeconds / 60);
    form.elements.runoffSecondsPart.value = runoffSeconds % 60;
    if (value.allowMultiple || value.headToHead || value.runoffSeconds || value.suddenDeath) {
      $('.chat-poll-rules').open = true;
    }
    for (const field of ['minutes','seconds','resultsSeconds']) {
      form.elements[field].value = value[field] ?? '';
    }
    choices.replaceChildren();
    for (const choice of value.options) appendChoice(choice.label,choice.image,choice.caption);
  }

  function saveDraft() {
    const serialized = JSON.stringify({...draft(),anchor:cornerSelect.value});
    if (savedDraft === serialized) return;
    savedDraft = serialized;
    try { sessionStorage.setItem(draftKey,serialized); } catch {}
  }

  function useDraft(value,message) {
    restoreDraft(value);
    hasSavedDraft = true;
    reviewingResult = false;
    saveDraft();
    note(message);
    update();
  }

  function reusableBallot(value) {
    const original = value.originalBallot ?? value;
    const seconds = Math.min(3599,Math.round(original.duration / 1000));
    return Number.isFinite(seconds) ? {...original,minutes:Math.floor(seconds / 60),seconds:seconds % 60} : original;
  }

  function refreshTemplates() {
    const selected = templatePicker.value;
    templatePicker.replaceChildren(new Option('Choose a template',''),
      ...templates.map(item => new Option(item.name,item.name)));
    if (templates.some(item => item.name === selected)) templatePicker.value = selected;
  }

  function writeTemplates(next) {
    try {
      localStorage.setItem(templateKey,JSON.stringify(next));
      templates = next;
      refreshTemplates();
      return true;
    } catch {
      note('This browser could not save the template. Try removing some saved images or templates.',true);
      return false;
    }
  }

  function canStartPolling() {
    return connected && ['connected','busy','offline'].includes(chatStatus);
  }

  function validBallot(current) {
    return !!current.question && current.options.every(choice => !!choice.label)
      && (current.minutes > 0 || current.seconds > 0)
      && (!form.elements.runoff.checked || current.runoffSeconds > 0)
      && [...fields.querySelectorAll('input')].every(input => input.validity.valid);
  }

  function update() {
    const open = !!poll?.open;
    const finishing = open && !poll.paused && poll.endsAt <= Date.now();
    const locked = open || busy;
    if (fields.disabled !== locked) fields.disabled = locked;
    if (fields.hidden !== open) {
      fields.hidden = open;
      form.querySelector('h2').textContent = open ? 'Live poll controls' : 'Poll setup';
      form.querySelector('h2 + .help').hidden = open;
    }
    runoffTime.hidden = runoffTime.disabled = !form.elements.runoff.checked;
    form.elements.headToHead.disabled = choices.children.length !== 2;
    const current = draft();
    const rulesSummary = form.querySelector('.chat-poll-rules summary');
    const enabled = [
      current.allowMultiple && 'Multiple choices', current.headToHead && 'Head-to-head',
      current.runoffSeconds > 0 && 'Top two runoff ' + timeLeft(current.runoffSeconds * 1000),
      current.suddenDeath && 'Tiebreaker'
    ].filter(Boolean);
    const summaryText = ['Voting options',...enabled].join(' · ');
    if (rulesSummary.textContent !== summaryText) rulesSummary.textContent = summaryText;
    add.disabled = current.headToHead || choices.children.length >= 10;
    const valid = validBallot(current);
    start.disabled = !canStartPolling() || locked || !valid;
    saveTemplate.disabled = locked || !valid || !templateName.value.trim();
    deleteTemplate.hidden = !templatePicker.value;
    reset.disabled = locked || (!current.question && !current.image && current.options.length === 2 &&
      !current.options.some(choice => choice.label || choice.image || choice.caption));
    close.hidden = pause.hidden = extend.hidden = !open;
    const showingResults = !open && visibleOnAir(poll);
    const canReview = !!poll && !open && !showingResults;
    hide.hidden = !showingResults;
    close.disabled = busy || !connected || finishing;
    hide.disabled = busy || !connected;
    pause.disabled = close.disabled || poll?.pauseReason === 'chat';
    const pauseLabel = poll?.paused ? 'Resume voting' : 'Pause voting';
    if (pause.textContent !== pauseLabel) pause.textContent = pauseLabel;
    for (const button of extend.querySelectorAll('button')) button.disabled = close.disabled;
    draw.hidden = open || !poll?.total;
    draw.disabled = busy || !connected || !!drawWinner;
    drawResult.hidden = !drawWinner;
    const drawText = drawWinner ? 'Random voter drawn · ' + drawWinner : '';
    if (drawResult.textContent !== drawText) drawResult.textContent = drawText;
    const reviewing = canReview && reviewingResult;
    lastResult.hidden = !canReview;
    lastResult.textContent = reviewing ? 'Preview next poll' : 'View last result';
    previewTitle.textContent = open ? 'Live overlay' : showingResults ? 'On-air results' : reviewing ? 'Last result' : 'Overlay preview';
    const round = poll?.round === 'runoff' ? 'Runoff' : poll?.round === 'sudden-death' ? 'Tiebreaker' : 'First vote';
    const disconnectedPoll = poll?.pauseReason === 'host'
      ? 'DGG chat disconnected. Wait for DGG to reconnect before resuming this poll.'
      : 'DGG chat disconnected. Voting will resume when DGG reconnects.';
    const connectionMessage = !connected ? 'Reconnect to the local app to control this poll.'
      : !canStartPolling() ? (open ? disconnectedPoll
        : 'Waiting for DGG chat to connect before voting can start.') : '';
    const next = poll?.round === 'initial' && poll.runoffSeconds ? ' · Top-two runoff enabled' : '';
    const status = connectionMessage || (open ? round + ' · ' + (finishing ? 'Waiting for final tally'
      : poll.paused ? 'Paused · ' + timeLeft(poll.remainingMs ?? 0) + ' left'
        : 'Voting open' + next) : !locked && !valid ? 'Enter a question, label each choice, and set the voting time.' : '');
    if (liveStatus.textContent !== status) liveStatus.textContent = status;
    liveStatus.dataset.warning = Boolean(connectionMessage);
    const message = !connected ? 'Waiting for the local app to reconnect.'
      : finishing ? 'Waiting for the server to confirm the tally.'
      : poll?.paused ? 'The timer and voting are paused.'
      : open ? 'Voting is open in DGG chat.'
      : showingResults ? 'Results are visible in OBS and will hide automatically.'
      : 'OBS is transparent. Starting a poll will show it on stream.';
    if (previewStatus.textContent !== message) previewStatus.textContent = message;
    if (open || showingResults || reviewing) renderCard(poll,false,!connected);
    else {
      renderCard({...current,question:current.question || 'Your question goes here',
        minutes:current.minutes || 0,seconds:current.seconds || 0,
        options:current.options.map((choice,index) => ({...choice,label:choice.label || 'Choice ' + (index + 1)}))},true);
    }
  }

  async function act(data) {
    if (busy || !connected) return;
    actionVersion++;
    busy = true;
    note('');
    update();
    try {
      apply(await request('/api/chat-poll/action',data,AbortSignal.timeout(5000)));
      if (data.action === 'start') window.scrollTo(0,0);
    } catch (error) {
      note(error.name === 'TimeoutError' ? 'The request timed out. Check the current status before retrying.' : error.message,true);
    } finally {
      busy = false;
      update();
    }
  }

  async function copy(value,message) {
    try {
      await navigator.clipboard.writeText(value);
      note(message);
    } catch {
      note(value);
    }
  }

  function apply(state) {
    const chat = $('#chat-poll-connection');
    chatStatus = state.chat;
    chat.textContent = chatStatus === 'offline' ? 'Offline test mode' : canStartPolling() ? 'DGG connected' : 'DGG chat is disconnected';
    chat.dataset.online = canStartPolling();
    if (poll?.id !== state.poll?.id) reviewingResult = false;
    poll = state.poll;
    drawWinner = state.drawWinner ?? null;
    if (!hydrated && !hasSavedDraft && poll && !form.elements.question.value && !draft().options.some(choice => choice.label || choice.image)) {
      restoreDraft({...reusableBallot(poll),runoffSeconds:0});
    }
    hydrated = true;
  }

  appendChoice();
  appendChoice();
  try {
    const value = JSON.parse(sessionStorage.getItem(draftKey));
    if (value?.options?.length >= 2 && value.options.length <= 10) {
      hasSavedDraft = true;
      restoreDraft(value);
    }
    if (value?.anchor === 'bottom' || value?.corner?.startsWith('bottom-')) cornerSelect.value = 'bottom';
  } catch {}
  try {
    const saved = JSON.parse(localStorage.getItem(templateKey));
    if (Array.isArray(saved)) templates = saved.filter(item => typeof item?.name === 'string' && Array.isArray(item.draft?.options));
  } catch {}
  refreshTemplates();
  bindImagePaste([questionLink.closest('details'),form.elements.question],
    $('#chat-poll-paste-question'),setQuestionImage);
  removeQuestionImage.addEventListener('click',() => { setQuestionImage(''); update(); });
  questionLink.addEventListener('input',() => {
    pastedQuestion = '';
    questionImage.hidden = true;
    removeQuestionImage.hidden = !questionLink.value;
  });
  window.addEventListener('pagehide',saveDraft);
  cornerSelect.addEventListener('change',saveDraft);
  lastResult.addEventListener('click',() => { reviewingResult = !reviewingResult; update(); });
  add.addEventListener('click',() => { if (!add.disabled) { appendChoice().focus(); update(); } });
  $('#chat-poll-preset').addEventListener('change',event => {
    const preset = event.target.value;
    if (!presets.has(preset)) return;
    if (draft().options.some(choice => choice.label || choice.image) &&
        !confirm('Replace the current choices with this preset?')) {
      event.target.value = '';
      return;
    }
    useDraft({...draft(),options:presets.get(preset).map(label => ({label})),
      headToHead:preset === 'head-to-head'},'Preset loaded.');
    event.target.value = '';
  });
  templatePicker.addEventListener('change',() => {
    const template = templates.find(item => item.name === templatePicker.value);
    if (template) {
      const current = draft();
      if ((current.question || current.options.some(choice => choice.label || choice.image))
          && !confirm('Replace the current draft with this template?')) {
        templatePicker.value = '';
      } else {
        templateName.value = template.name;
        useDraft(template.draft,'Template loaded.');
      }
    }
    update();
  });
  saveTemplate.addEventListener('click',() => {
    const name = templateName.value.trim();
    if (!name || saveTemplate.disabled) return;
    if (templates.some(item => item.name === name) && !confirm('Update the existing template?')) return;
    if (writeTemplates([...templates.filter(item => item.name !== name),{name,draft:draft()}])) {
      templatePicker.value = name;
      note('Template saved.');
    }
    update();
  });
  deleteTemplate.addEventListener('click',() => {
    if (templatePicker.value && confirm('Delete this saved template?') &&
        writeTemplates(templates.filter(item => item.name !== templatePicker.value))) {
      templateName.value = '';
      note('Template deleted.');
    }
    update();
  });
  form.addEventListener('input',update);
  form.addEventListener('keydown',event => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault();
  });
  form.addEventListener('submit',event => {
    event.preventDefault();
    if (start.disabled) return;
    saveDraft();
    void act({action:'start',...draft()});
  });
  reset.addEventListener('click',() => {
    if (reset.disabled) return;
    draftGeneration++;
    hasSavedDraft = true;
    reviewingResult = false;
    form.elements.question.value = '';
    setQuestionImage('');
    questionLink.closest('details').open = false;
    form.elements.headToHead.checked = false;
    form.elements.runoff.checked = false;
    form.elements.suddenDeath.checked = false;
    for (const input of runoffTime.querySelectorAll('input')) input.value = input.defaultValue;
    choices.replaceChildren();
    appendChoice();
    appendChoice();
    saveDraft();
    note('Poll cleared. Ready for a new question.');
    form.elements.question.focus();
    update();
  });
  close.addEventListener('click',() => {
    if (poll?.open && confirm('Close voting now? The configured runoff or tiebreaker can start immediately.')) {
      void act({action:'close',id:poll.id});
    }
  });
  pause.addEventListener('click',() => {
    if (poll?.open) void act({action:poll.paused ? 'resume' : 'pause',id:poll.id});
  });
  extend.addEventListener('click',event => {
    const button = event.target.closest('[data-add-time]');
    if (button && poll?.open) void act({action:'extend',id:poll.id,seconds:Number(button.dataset.addTime)});
  });
  draw.addEventListener('click',() => {
    if (poll && !draw.disabled) void act({action:'draw',id:poll.id});
  });
  hide.addEventListener('click',() => { if (poll) void act({action:'hide',id:poll.id}); });
  $('#chat-poll-open-history').addEventListener('click',async () => {
    historyItems.replaceChildren(element('p','help','Loading results…'));
    historyDialog.showModal();
    try {
      const {history} = await request('/api/chat-poll/history',null,AbortSignal.timeout(4000));
      if (!history.length) {
        historyItems.replaceChildren(element('p','help','Completed polls will appear here.'));
        return;
      }
      historyItems.replaceChildren(...history.map(value => {
        const details = element('details','chat-poll-history-entry');
        const name = value.round === 'runoff' ? 'Runoff' : value.round === 'sudden-death' ? 'Tiebreaker' : 'First vote';
        details.append(element('summary',null,plain(value.question) + ' · ' + name));
        const summary = element('p','help',new Date(value.endsAt).toLocaleString() + ' · ' + value.total +
          (value.total === 1 ? ' voter' : ' voters'));
        const high = Math.max(0,...(value.counts ?? []));
        const list = element('ol');
        value.options.forEach(({label},index) => {
          const count = value.counts?.[index] ?? 0;
          const entry = element('li',null,plain(label) + ' · ' + count + (count === 1 ? ' vote' : ' votes'));
          if (high && count === high) entry.classList.add('chat-poll-history-leading');
          list.append(entry);
        });
        const reuse = element('button',null,'Load as new draft');
        reuse.type = 'button';
        reuse.disabled = !!poll?.open || busy;
        reuse.addEventListener('click',() => {
          if (poll?.open || busy) return;
          const current = draft();
          if ((current.question || current.options.some(choice => choice.label || choice.image))
              && !confirm('Replace the current draft with this poll?')) return;
          historyDialog.close();
          useDraft(reusableBallot(value),'Poll loaded. Review it before starting a new vote.');
          form.elements.question.focus();
        });
        details.append(summary,list,reuse);
        return details;
      }));
    } catch {
      historyItems.replaceChildren(element('p','help','Could not load poll history. Try opening it again.'));
    }
  });
  $('#chat-poll-copy-url').addEventListener('click',() => {
    const url = new URL('/overlay/chat-poll',location.href);
    if (cornerSelect.value === 'bottom') url.searchParams.set('anchor','bottom');
    void copy(url.href,'OBS URL copied.');
  });
  $('#chat-poll-announcement').addEventListener('click',() => {
    const view = poll?.open ? poll : draft();
    if (!view.question || view.options.some(choice => !choice.label)) {
      note('Enter the question and all choice labels before copying the announcement.',true);
      return;
    }
    const choices = view.options.map(({label},index) => (index + 1) + '. ' + plain(label)).join(' | ');
    const instructions = view.allowMultiple ? 'Send choice numbers in one message, separated by spaces (example: 1 2).'
      : 'Send one choice number (1–' + view.options.length + ').';
    const stage = view.round === 'runoff' ? 'Chat runoff' : view.round === 'sudden-death' ? 'Chat tiebreaker' : 'Chat poll';
    void copy([stage + ' ·',plain(view.question),'·',choices,'·',instructions].join(' '),'Announcement copied. Paste it into DGG chat.');
  });
  async function refresh() {
    if (!busy) {
      const version = actionVersion;
      try {
        const state = await request('/api/chat-poll',null,AbortSignal.timeout(4000));
        if (!busy && version === actionVersion) {
          connected = true;
          apply(state);
        }
      } catch {
        if (!busy && version === actionVersion) {
          connected = false;
          $('#chat-poll-connection').textContent = 'Local app disconnected';
          $('#chat-poll-connection').dataset.online = 'false';
        }
      }
    }
    update();
    setTimeout(refresh,850);
  }
  update();
  void refresh();
} else {
  let connectionLost = false;
  const updateOverlay = () => renderCard(visibleOnAir(poll) ? poll : null,false,connectionLost);
  async function refresh() {
    try {
      ({poll} = await request('/api/chat-poll',null,AbortSignal.timeout(2000)));
      connectionLost = false;
    } catch {
      connectionLost = true;
    }
    updateOverlay();
    setTimeout(refresh,850);
  }

  // Stop showing the voting instruction when time runs out even if a request
  // for the final tally is still in flight.
  setInterval(updateOverlay,250);
  void refresh();
}
