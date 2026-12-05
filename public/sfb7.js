import {$, activeTrailerRound, createWheelAudio, element, isSfb7, pollTime, poster, renderWeightedWheel, request, sfb7TrailerId, sfb7UsesMainLayout, stateReader} from './shared.js';

const readState = stateReader('/api/overlay');
const showcase = location.pathname === '/showcase/sfb7';
const passivePreview = !showcase && new URLSearchParams(location.search).has('preview');
const runoffSource = location.pathname === '/trailers' ||
  (showcase && new URLSearchParams(location.search).get('preview') === 'runoff');
if (runoffSource) document.title = 'Runoff trailers · Conductor’s Booth';
const mainFrame = $('#sfb7-main-overlay');
const playerSlot = $('#stage-player');
const playButton = $('#stage-play');
const soundButton = $('#stage-wheel-sound');
const wheelSound = createWheelAudio(() => !showcase && !passivePreview);
let wheelAudioRequested = false;
let appliedSeek = 0;
let appliedSeekId;
let lastSeekTarget = 0;
let lastSeekAt = 0;
soundButton.addEventListener('click',async () => {
  await wheelSound.enable();
  soundButton.hidden = wheelSound.isPlaying();
});
let player;
let playerReady = false;
let apiRequested = false;
let state;
let playingStep;
let requestedVideo;
let videoStep;
let startedStep;
let appliedVolume;
let demoTimer;
let playerWatchdog;
const playerId = crypto.randomUUID();
let lastReportAt = 0;
let playerStatus = 'ready';

function setCaption(title,detail = '',canPlay = false) {
  const caption = $('#stage-caption');
  const captionTitle = $('#stage-caption-title');
  const captionDetail = $('#stage-caption-detail');
  caption.hidden = !title;
  playButton.hidden = !canPlay;
  if (captionTitle.textContent === title && captionDetail.textContent === detail) return;
  captionTitle.textContent = title;
  captionDetail.textContent = detail;
  caption.classList.remove('sfb7-sample-trailer');
  caption.querySelector('.sfb7-feature-poster')?.remove();
}

function featurePoster(movie) {
  const caption = $('#stage-caption');
  caption.classList.add('sfb7-sample-trailer');
  if (!movie?.poster || caption.querySelector('.sfb7-feature-poster')) return;
  const art = poster(movie);
  art.classList.add('sfb7-feature-poster');
  caption.prepend(art);
}

function reportPlayer(status = playerStatus) {
  if (showcase || passivePreview || !playingStep || state?.sfb7?.step !== playingStep ||
      !activeTrailerRound(state.phase,state.sfb7)) return;
  playerStatus = status;
  lastReportAt = Date.now();
  const progress = playerReady && startedStep === playingStep
    ? {position:player.getCurrentTime(),duration:player.getDuration()} : {};
  return request('/api/action',{action:'trailer-report',step:playingStep,player:playerId,status,...progress}).catch(() => {});
}

function trailerFailed(title) {
  clearTimeout(playerWatchdog);
  setCaption(title,'Moving to the next trailer.');
  if (playerStatus !== 'failed') void reportPlayer('failed');
}

function advance(step) {
  return request('/api/action',{action:'sfb7-ended',step,player:playerId}).catch(() => {
    if (step === playingStep) setCaption('Use the host controls to continue');
  });
}

function applyTrailerVolume() {
  const value = state?.trailerVolume ?? 100;
  if (!playerReady || value === appliedVolume) return;
  player.setVolume(value);
  appliedVolume = value;
}

function loadVideo(video) {
  if (!playerReady || videoStep === playingStep) return;
  videoStep = playingStep;
  if (requestedVideo === video) {
    player.seekTo(0,true);
    player.playVideo();
  } else {
    requestedVideo = video;
    player.loadVideoById(video);
  }
}

function currentTrailerVideo() {
  const round = state?.sfb7;
  return showcase || passivePreview ? null : sfb7TrailerId(round?.queue?.[round.index],state?.demo);
}

function seekTrailer(round) {
  const seek = round?.seekSeconds ?? 0;
  if (showcase || passivePreview || !playerReady || startedStep !== playingStep || !playingStep) return;
  const jump = round?.seekTo?.id && round.seekTo.id !== appliedSeekId ? round.seekTo : null;
  if (!jump && seek <= appliedSeek) return;
  const position = player.getCurrentTime();
  const duration = player.getDuration();
  if (!Number.isFinite(position) || !duration) return;
  const base = Date.now() - lastSeekAt < 2000 ? Math.max(position,lastSeekTarget) : position;
  const target = Math.min(duration,jump ? jump.position + seek - jump.offset : base + seek - appliedSeek);
  if (jump) appliedSeekId = jump.id;
  appliedSeek = seek;
  lastSeekTarget = target;
  lastSeekAt = Date.now();
  player.seekTo(target,true);
}

function requestPlayer() {
  if (apiRequested) return;
  apiRequested = true;
  window.onYouTubeIframeAPIReady = () => {
    const video = currentTrailerVideo();
    if (!activeTrailerRound(state.phase,state.sfb7) || !video) {
      apiRequested = false;
      return;
    }
    const frame = element('iframe');
    const url = new URL('https://www.youtube.com/embed/' + video);
    url.search = new URLSearchParams({enablejsapi:'1',origin:location.origin,playsinline:'1',rel:'0'});
    frame.src = url;
    frame.title = 'Official trailer player';
    frame.allow = 'autoplay; fullscreen; encrypted-media';
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    playerSlot.replaceChildren(frame);
    player = new window.YT.Player(frame,{events:{
      onReady:() => {
        playerReady = true;
        appliedVolume = undefined;
        applyTrailerVolume();
        const current = currentTrailerVideo();
        if (activeTrailerRound(state.phase,state.sfb7) && current && playingStep) loadVideo(current);
      },
      onStateChange:event => {
        const current = state?.sfb7?.queue?.[state?.sfb7?.index];
        if (!current || videoStep !== playingStep || event.target.getVideoData().video_id !== currentTrailerVideo()) return;
        if (event.data === window.YT.PlayerState.PLAYING) {
          startedStep = playingStep;
          if (playerStatus !== 'playing') void reportPlayer('playing');
          seekTrailer(state.sfb7);
          clearTimeout(playerWatchdog);
          setCaption('');
        } else if (event.data === window.YT.PlayerState.ENDED && startedStep === playingStep) {
          advance(playingStep);
        } else if (event.data === window.YT.PlayerState.BUFFERING && playerStatus === 'playing') {
          void reportPlayer('waiting');
          clearTimeout(playerWatchdog);
          const step = playingStep;
          playerWatchdog = setTimeout(() => {
            if (step === playingStep && playerStatus === 'waiting') trailerFailed('Trailer stopped buffering');
          },18000);
        }
      },
      onAutoplayBlocked:() => {
        if (!playingStep || videoStep !== playingStep || playerStatus === 'blocked' || playerStatus === 'failed') return;
        clearTimeout(playerWatchdog);
        const step = playingStep;
        void reportPlayer('blocked');
        setCaption('Click to play with sound','In OBS, use Interact on this browser source.',true);
        playerWatchdog = setTimeout(() => {
          if (playingStep === step && playerStatus === 'blocked') trailerFailed('Autoplay was blocked');
        },12000);
      },
      onError:event => {
        const video = event.target.getVideoData()?.video_id;
        if (playingStep && (!video || video === currentTrailerVideo())) trailerFailed('This trailer can’t play here');
      }
    }});
  };
  if (window.YT?.Player) return window.onYouTubeIframeAPIReady();
  const script = element('script');
  script.src = 'https://www.youtube.com/iframe_api';
  script.addEventListener('error',() => {
    apiRequested = false;
    if (playingStep) trailerFailed('Couldn’t load YouTube');
  });
  document.head.append(script);
}

playButton.addEventListener('click',() => {
  if (!playerReady) return;
  const video = currentTrailerVideo();
  if (videoStep !== playingStep) loadVideo(video);
  player.playVideo();
});

function showTrailer(round,data) {
  if (round?.step === playingStep) return;
  playingStep = round?.step;
  startedStep = null;
  playerStatus = 'ready';
  appliedSeek = 0;
  appliedSeekId = null;
  lastSeekAt = 0;
  clearTimeout(demoTimer);
  clearTimeout(playerWatchdog);
  const current = round?.queue?.[round.index];
  const video = currentTrailerVideo();
  playerSlot.hidden = !video;
  if (!video && playerReady) player.stopVideo();
  if (!current) {
    setCaption(round?.loading ? 'Finding trailers…' : 'Trailers start soon','A two-minute final vote follows the trailers.');
  } else if (data.demo && !video) {
    setCaption(current.title,showcase ? 'Sample trailer · Showcase preview' : 'Sample card · No demo video for this title');
    featurePoster(current);
    const step = playingStep;
    if (!showcase) demoTimer = setTimeout(() => advance(step),8000);
  } else if (video) {
    setCaption('Loading trailer…');
    void reportPlayer('ready');
    const step = playingStep;
    playerWatchdog = setTimeout(() => {
      if (step === playingStep && startedStep !== step) trailerFailed('Trailer did not load');
    },16000);
    if (playerReady) loadVideo(video);
    else requestPlayer();
  } else {
    setCaption(current.title,'Trailer unavailable. The conductor can play it externally or skip.');
  }
}

function renderPicks(data,round,visible) {
  const panel = $('#stage-pick-reveal');
  panel.hidden = !visible;
  if (!visible) return;
  const first = data.polls[0];
  const choices = [round.chat[0],round.chat[1],round.conductor];
  const list = $('#stage-pick-cards');
  const key = JSON.stringify([first.id,choices]);
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  list.replaceChildren(...choices.map((id,index) => {
    const movie = first.movies.find(entry => entry.id === id);
    const row = element('li',index === 2 && movie ? 'sfb7-reveal-conductor' : '');
    const copy = element('div');
    const scores = first.results?.options ?? [];
    const score = scores.find(option => option.id === id)?.votes;
    const tied = index < 2 && Number.isFinite(score) ? scores.filter(option => option.votes === score) : [];
    const cutoffDraw = tied.some(option => !round.chat.includes(option.id));
    const label = index === 2 ? 'Conductor’s pick' : tied.length > 1
      ? cutoffDraw ? 'Chat · Advanced by draw' : 'Chat · Tied'
      : index === 0 ? 'Chat · First place' : 'Chat · Second place';
    copy.append(element('small',null,label),
      element('strong',null,movie?.title ?? 'Choosing now'));
    const details = [movie?.year,index < 2 && Number.isFinite(score) ? `${score.toLocaleString()} votes` : null].filter(Boolean);
    if (details.length) copy.append(element('span',null,details.join(' · ')));
    if (movie) row.append(poster(movie));
    row.append(copy);
    return row;
  }));
}

function render(data) {
  state = data;
  applyTrailerVolume();
  const stage = $('#sfb7-stage');
  const round = data.sfb7;
  const runoff = round?.kind === 'runoff';
  const showMainLayout = !runoffSource && sfb7UsesMainLayout(data);
  if (showMainLayout && !mainFrame.hasAttribute('src')) {
    mainFrame.src = '/sfb7/requests?style=1080p&always_on' + (showcase ? '&preview' : '');
  } else if (!showMainLayout && mainFrame.hasAttribute('src')) {
    mainFrame.removeAttribute('src');
  }
  mainFrame.hidden = !showMainLayout;
  const matchesSource = runoffSource ? runoff : isSfb7(data.rules);
  stage.hidden = showMainLayout || !matchesSource || !['first','trailers','publishing-runoff','publish-error','runoff','tiebreak','publishing-tiebreak','complete'].includes(data.phase);
  if (stage.hidden && playingStep && playerReady) player.stopVideo();
  if (stage.hidden) { playingStep = null; clearTimeout(demoTimer); clearTimeout(playerWatchdog); return; }
  const trailers = activeTrailerRound(data.phase,round) && !round?.finished;
  const current = trailers && round?.queue?.[round.index];
  const final = data.polls[1];
  const activePoll = ['first','runoff','tiebreak'].includes(data.phase) && data.polls.at(-1);
  const spinning = trailers && !!round?.wheel && Date.now() >= round.wheel.startedAt;
  const revealing = !runoff && trailers && !!round && !spinning && !round.queue && !round.loading && !round.wildcards.length;
  $('#stage-title').textContent = current?.title ?? (spinning ? 'Wildcard draw' : trailers ? runoff ? 'Runoff trailers' : 'SFB7 shortlist' :
    data.phase === 'first' ? 'SFB7 first vote' : data.phase === 'tiebreak' ? runoff ? 'Tiebreaker' : 'SFB7 tiebreaker' : data.phase === 'complete' ? data.winner ?? 'Round complete' : runoff ? 'Runoff vote' : 'SFB7 final vote');
  $('#stage-meta').textContent = current ? `Trailer ${round.index + 1} / ${round.queue.length}` :
    activePoll ? pollTime(activePoll.endTime) : data.phase === 'complete' && data.winner ? runoff ? 'Winner' : 'SFB7 winner' : '';
  const votingInfo = $('#stage-vote-info');
  votingInfo.hidden = !activePoll;
  votingInfo.textContent = activePoll ? [current && ('Vote closes in ' + pollTime(activePoll.endTime)),data.demo ? 'Demo vote' : 'dinkdonk.mov/poll/' + activePoll.id].filter(Boolean).join(' · ') : '';
  const next = current && round.queue[round.index + 1];
  $('#stage-next').hidden = !next;
  $('#stage-next').textContent = next ? 'Up next · ' + next.title : '';
  const screen = $('#stage-screen');
  screen.hidden = spinning || revealing;
  renderPicks(data,round,revealing);
  if (!runoff && trailers && !showcase && !passivePreview && !wheelAudioRequested) {
    wheelAudioRequested = true;
    void wheelSound.enable();
  }
  soundButton.hidden = showcase || passivePreview || runoff || !trailers || !!round?.queue || wheelSound.isPlaying();
  renderWeightedWheel($('#stage-wheel'),{phase:spinning ? 'wheel' : '',wheel:spinning ? {...round.wheel,purpose:'wildcard'} : null},wheelSound);
  if (trailers && !spinning && !round?.queue) {
    showTrailer(round,data);
    setCaption(round?.loading ? 'Finding trailers…' : 'Trailers start soon',runoff ? 'The conductor is preparing the runoff.' : 'A two-minute final vote follows the trailers.');
  } else if (trailers && !spinning) {
    const otherPlayer = !showcase && round.player && round.player.id !== playerId && Date.now() - round.player.seenAt < 12000;
    if (passivePreview) {
      playerSlot.hidden = true;
      setCaption('Trailer preview', current?.title ?? 'Use the host page to preview individual trailers.');
    } else if (otherPlayer) {
      if (playingStep && playerReady) player.stopVideo();
      playingStep = null;
      clearTimeout(playerWatchdog);
      clearTimeout(demoTimer);
      playerSlot.hidden = true;
      setCaption('Trailer is playing on another source');
    } else {
      showTrailer(round,data);
      seekTrailer(round);
      if (playingStep && playerStatus !== 'failed' && playerSlot.hidden === false && Date.now() - lastReportAt >= 4500) void reportPlayer();
    }
  }
  else {
    if (playingStep && playerReady) player.stopVideo();
    playingStep = null;
    clearTimeout(playerWatchdog);
    clearTimeout(demoTimer);
    playerSlot.hidden = true;
    if (!spinning) setCaption(data.phase === 'first' ? 'Chat’s top two advance' :
      data.phase === 'complete' ? data.winner ?? 'Round complete' :
      activePoll ? data.phase === 'tiebreak' ? 'Break the tie' :
        ['instant_runoff','ranked_choice'].includes(activePoll.type) ? 'Rank your finalists' :
        activePoll.type === 'point_assignment' ? 'Assign points to finalists' :
        activePoll.type === 'multi_choice' ? 'Vote for your finalists' : 'Vote for one finalist' : data.phase === 'publish-error' ? 'Waiting for the conductor' : 'Opening the final vote…',
      activePoll ? data.demo ? 'Local demo vote' : 'dinkdonk.mov/poll/' + activePoll.id : '');
    if (data.phase === 'complete' && data.winners?.length === 1) featurePoster(data.winners[0]);
  }
  const lineup = $('#stage-lineup');
  lineup.hidden = revealing;
  const shortlist = round?.queue ?? [...(round?.chat ?? []),round?.conductor,...(round?.wildcards ?? [])]
    .map((id,index) => {
      const movie = data.polls[0]?.movies.find(movie => movie.id === id);
      return movie && {...movie,role:index < 2 ? 'Chat' : index === 2 ? 'Conductor' : 'Wildcard'};
    }).filter(Boolean);
  const tieIds = data.phase === 'tiebreak' ? new Set(data.polls.at(-1)?.movies.map(movie => movie.id)) : null;
  const ballots = activePoll?.movies ?? [];
  let entries = data.phase === 'first' || (runoff && ((!current && activePoll) || !shortlist.length))
    ? (ballots.length ? ballots : data.polls[0]?.movies.filter(movie => round?.ballotIds?.includes(movie.id)) ?? [])
    : tieIds ? shortlist.filter(movie => tieIds.has(movie.id)) : shortlist;
  stage.classList.toggle('sfb7-first-ballot',data.phase === 'first');
  if (data.phase === 'first' && entries.length > 24) {
    const pages = Math.ceil(entries.length / 24);
    const page = Math.floor(Date.now() / 8000) % pages;
    entries = entries.slice(page*24,(page+1)*24);
    $('#stage-next').hidden = false;
    $('#stage-next').textContent = `Ballot page ${page + 1} of ${pages}`;
  }
  const key = JSON.stringify([entries,current?.id,final?.id,data.phase === 'complete' ? data.winners : null]);
  if (lineup.dataset.key !== key) {
    lineup.dataset.key = key;
    lineup.replaceChildren(...entries.map(movie => {
      const selected = movie.id === current?.id || (data.phase === 'complete' && data.winners?.some(winner => winner.id === movie.id));
      const row = element('li',selected ? 'sfb7-current' : '');
      const copy = element('div');
      if (movie.role || movie.year) copy.append(element('small',null,movie.role ?? String(movie.year)));
      copy.append(element('strong',null,movie.title));
      row.append(poster(movie),copy);
      return row;
    }));
  }
}

async function refresh() {
  try {
    const data = showcase ? await request('/api/showcase?' + sessionStorage.getItem('booth-overlay-showcase')) : (await readState()).value;
    render(data);
  } catch (error) {
    console.warn('SFB7 stage refresh failed',error);
  }
  setTimeout(refresh,750);
}
refresh();
