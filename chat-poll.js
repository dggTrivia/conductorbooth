import {randomInt, randomUUID} from 'node:crypto';

export function chatPollImage(value) {
  if (!value) return '';
  if (typeof value === 'string' && value.length <= 100_000 &&
      /^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return value;
  try {
    if (typeof value !== 'string' || value.length > 700) throw new Error();
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error();
    return url.href;
  } catch {
    throw new Error('Use a direct HTTPS image URL.');
  }
}

function pollText(value, limit, error) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) throw new Error(error);
  return value.trim();
}

const historyLimit = 20;
const maxDurationSeconds = 3599;

export function createChatPoll(now = Date.now, savedHistory = [], saveHistory = () => {}) {
  let poll = null;
  let originalBallot = null;
  let history = Array.isArray(savedHistory) ? savedHistory.slice(0,historyLimit) : [];
  let counts = [];
  let revision = 0;
  let drawWinner = null;
  let acceptFrom = 0;
  let manualPause = false;
  let chatReady = true;
  const ballots = new Map();

  function startRound(ballot, round, startTime) {
    const {duration} = ballot;
    poll = {
      ...ballot, id:randomUUID(), round, startedAt:startTime, endsAt:startTime + duration,
      open:true, paused:false, pauseReason:null, remainingMs:null
    };
    acceptFrom = startTime;
    manualPause = false;
    counts = ballot.options.map(() => 0);
    ballots.clear();
    drawWinner = null;
    revision++;
    applyPause(startTime);
  }

  function currentView() {
    const {resultsHidden, ...view} = poll;
    return {
      ...view, counts:poll.open && poll.hideLiveResults ? null : [...counts], total:ballots.size,
      resultsUntil:resultsHidden ? poll.endsAt : poll.endsAt + poll.resultsSeconds * 1000
    };
  }

  function finishRound(at, nextStart = at) {
    poll = {...poll, open:false, paused:false, pauseReason:null, remainingMs:null, endsAt:at};
    revision++;
    const current = currentView();
    const record = poll.round === 'initial' ? current : {...current,originalBallot};
    history = [record,...history].slice(0,historyLimit);
    saveHistory(history);

    if (!ballots.size) return;
    const ranked = poll.options.map((option,index) => ({option,votes:counts[index]}))
      .sort((a,b) => b.votes - a.votes);
    const leaders = ranked.filter(row => row.votes === ranked[0].votes);
    if (poll.round === 'initial' && poll.runoffSeconds) {
      return openFinal('runoff',ranked.slice(0,2),nextStart);
    }
    if (poll.round !== 'sudden-death' && poll.suddenDeath && leaders.length > 1) {
      return openFinal('sudden-death',leaders,nextStart);
    }
  }

  function openFinal(round, rows, at) {
    startRound({
      ...originalBallot, allowMultiple:false, duration:(originalBallot.runoffSeconds || 30) * 1000,
      headToHead:rows.length === 2 && (originalBallot.headToHead || rows.some(row => row.option.image)),
      options:rows.map(row => row.option)
    },round,at);
  }

  function tick() {
    const time = now();
    if (poll?.open && !poll.paused && time >= poll.endsAt) finishRound(poll.endsAt,time);
  }

  function applyPause(time) {
    if (!poll?.open) return;
    const pauseReason = manualPause ? 'host' : chatReady ? null : 'chat';
    if (poll.pauseReason === pauseReason) return;
    if (pauseReason) {
      poll.remainingMs = poll.paused ? poll.remainingMs : Math.max(0,poll.endsAt - time);
    } else {
      poll.endsAt = time + poll.remainingMs;
      poll.remainingMs = null;
      acceptFrom = time;
    }
    poll.pauseReason = pauseReason;
    poll.paused = Boolean(pauseReason);
    revision++;
  }

  function requireCurrent(id) {
    tick();
    if (!poll || id !== poll.id) throw new Error('The chat poll has changed. Check the current poll and try again.');
  }

  function requireOpen(id) {
    requireCurrent(id);
    if (!poll.open) throw new Error('Voting has already closed.');
  }

  return {
    tick,
    snapshot(overlay = false) {
      tick();
      if (!poll || overlay && !poll.open &&
          (poll.resultsHidden || now() >= poll.endsAt + poll.resultsSeconds * 1000)) return null;
      return currentView();
    },
    get revision() { return revision; },
    get drawWinner() { return drawWinner; },
    history() {
      tick();
      return history;
    },
    setChatReady(ready) {
      if (chatReady === ready) return;
      chatReady = ready;
      tick();
      applyPause(now());
    },
    start(input) {
      tick();
      if (poll?.open) throw new Error('Close the current chat poll before starting another.');
      const question = pollText(input.question,140,'Enter a question of 1–140 characters.');
      if (!Array.isArray(input.options) || input.options.length < 2 || input.options.length > 10) {
        throw new Error('Add between 2 and 10 choices.');
      }
      const options = input.options.map((choice,index) => ({
        label:pollText(choice?.label,100,`Enter text for choice ${index + 1} (up to 100 characters).`),
        image:chatPollImage(choice.image),
        caption:choice.caption ? pollText(choice.caption,120,'Keep image captions under 121 characters.') : ''
      }));
      const {minutes,seconds,resultsSeconds = 30,hideLiveResults = false,
        runoffSeconds = 0,suddenDeath = false,allowMultiple = false,headToHead = false} = input;
      if (!Number.isInteger(minutes) || minutes < 0 || minutes > 59 ||
          !Number.isInteger(seconds) || seconds < 0 || seconds > 59 || !minutes && !seconds) {
        throw new Error('Choose a timer between 0:01 and 59:59.');
      }
      if (!Number.isInteger(resultsSeconds) || resultsSeconds < 0 || resultsSeconds > 300) {
        throw new Error('Choose a results display time between 0 and 300 seconds.');
      }
      if (!Number.isInteger(runoffSeconds) || runoffSeconds < 0 || runoffSeconds > maxDurationSeconds) {
        throw new Error('Set a runoff timer from 1 to 3599 seconds, or set 0 to skip it.');
      }
      if (![hideLiveResults,suddenDeath,allowMultiple,headToHead].every(value => typeof value === 'boolean')) {
        throw new Error('Poll switches must be on or off.');
      }
      if (headToHead && options.length !== 2) throw new Error('The head-to-head layout needs exactly two choices.');
      const image = chatPollImage(input.image);
      const imageSize = input.imageSize ?? 'medium';
      if (!['small','medium','large'].includes(imageSize)) throw new Error('Choose Small, Medium, or Large images.');
      const duration = (minutes * 60 + seconds) * 1000;
      originalBallot = {question,image,imageSize,options,duration,resultsSeconds,hideLiveResults,
        runoffSeconds,suddenDeath,allowMultiple,headToHead};
      startRound(originalBallot,'initial',now());
    },
    close(id) {
      requireOpen(id);
      finishRound(now());
    },
    extend(id, seconds) {
      requireOpen(id);
      if (!Number.isInteger(seconds) || seconds < 1 || seconds > maxDurationSeconds) {
        throw new Error('Choose a positive number of seconds to add.');
      }
      const extra = seconds * 1000;
      const remaining = poll.paused ? poll.remainingMs : poll.endsAt - now();
      if (remaining + extra > maxDurationSeconds * 1000) throw new Error('The timer cannot exceed 59:59.');
      poll.duration += extra;
      poll.endsAt += extra;
      if (poll.paused) poll.remainingMs += extra;
      revision++;
    },
    pause(id) {
      requireOpen(id);
      manualPause = true;
      applyPause(now());
    },
    resume(id) {
      requireOpen(id);
      if (!chatReady) throw new Error('Wait for DGG chat to reconnect before resuming voting.');
      manualPause = false;
      applyPause(now());
    },
    hide(id) {
      requireCurrent(id);
      if (poll.open) throw new Error('Close voting before hiding the poll.');
      if (!poll.resultsHidden) {
        poll.resultsHidden = true;
        revision++;
      }
    },
    draw(id) {
      requireCurrent(id);
      if (poll.open || !ballots.size) throw new Error('A poll with votes must finish before drawing a voter.');
      if (!drawWinner) {
        drawWinner = [...ballots.values()][randomInt(ballots.size)].user;
        revision++;
      }
    },
    vote({user,chatVote,timestamp} = {}) {
      tick();
      if (!poll?.open || poll.paused || typeof user !== 'string' || !user) return;
      if (Array.isArray(chatVote) && !poll.allowMultiple) return;
      const options = Array.isArray(chatVote) ? [...new Set(chatVote)].sort((a,b) => a - b) : [chatVote];
      if (!options.length ||
          options.some(option => !Number.isInteger(option) || option < 1 || option > poll.options.length)) return;
      const rawTime = Number(timestamp);
      const secondsTimestamp = rawTime > 0 && rawTime < 1e12;
      const sentAt = secondsTimestamp ? rawTime * 1000 : rawTime;
      // The second containing a final round's start can still contain votes for the prior ballot.
      const precisionAllowance = secondsTimestamp && poll.round === 'initial' ? 999 : 0;
      if (sentAt && sentAt + precisionAllowance < acceptFrom) return;
      const key = user.toLowerCase();
      const previous = ballots.get(key);
      if (sentAt && previous?.sentAt > sentAt) return;
      ballots.set(key,{user,options,sentAt:sentAt || now()});
      if (previous?.options.join() === options.join()) return;
      for (const option of previous?.options ?? []) counts[option - 1]--;
      for (const option of options) counts[option - 1]++;
      revision++;
    }
  };
}
