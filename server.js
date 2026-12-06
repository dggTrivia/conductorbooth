import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {realpath, stat} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {win32} from 'node:path';
import manifest from './package.json' with {type:'json'};
import {openPrivateStore} from './private-store.js';
import {integrations} from './integrations.js';
import {genres, parseFrame, pollDefaults, sharedPollSettings} from './rules.js';
import {createSession} from './session.js';
import {availableDemoEntries, demoDefaults} from './demo.js';
import {isMarbles, namedChoice, serverRevision, usesNames} from './public/shared.js';
import {blindOverlay} from './blind-booking.js';
import {showcaseSample} from './showcase.js';

const host = '127.0.0.1';
const port = Number(process.env.PORT ?? 18831);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT must be between 1024 and 65535.');
const origin = `http://${host}:${port}`;
const {read,save} = openPrivateStore(new URL('./',import.meta.url));

let keys = read('keys.json', {});
let keyChecks = {};
let preferences = read('preferences.json', {});
const canLaunchMarblesExe = process.platform === 'win32';
const marblesExecutables = new Set(['marblesonstream.exe','marblesonstream-win64-shipping.exe']);

async function validateMarblesExe(value) {
  if (!canLaunchMarblesExe) throw new Error('A custom Marbles executable requires Windows.');
  if (typeof value !== 'string' || value.length > 1024) throw new Error('Enter the full path to MarblesOnStream.exe.');
  const path = value.trim().replace(/^"(.*)"$/,'$1');
  const valid = candidate => /^[a-z]:[\\/]/i.test(candidate) &&
    !/[:<>|"*?\x00-\x1f]/.test(candidate.slice(2)) && marblesExecutables.has(win32.basename(candidate).toLowerCase());
  if (!valid(path)) throw new Error('Paste the full local path to MarblesOnStream.exe, including the drive letter.');
  let resolved;
  try {
    resolved = await realpath(path);
    if (!(await stat(resolved)).isFile()) throw new Error();
  } catch {
    throw new Error('MarblesOnStream.exe could not be found. Check the path or choose Steam.');
  }
  if (!valid(resolved)) throw new Error('Choose the game executable on a local drive.');
  return resolved;
}

async function launchMarblesExe(path) {
  const executable = await validateMarblesExe(path);
  await new Promise((resolve,reject) => {
    const child = spawn(executable,[],{cwd:win32.dirname(executable),detached:true,stdio:'ignore',shell:false});
    child.once('error',() => reject(new Error('Windows could not open Marbles. Check the saved path or choose Steam.')));
    child.once('spawn',() => {
      child.unref();
      resolve();
    });
  });
}
const credentials = () => ({dink:keys.dink || process.env.DINKDONK_API_KEY, tmdb:keys.tmdb || process.env.TMDB_TOKEN,
  youtube:keys.youtube || process.env.YOUTUBE_API_KEY});
const api = integrations(credentials);
const session = createSession(api, read('session.json', null), data => save('session.json', data), Date.now, {backgroundPublication:true});
let chat = 'connecting';
let reconnect = 1000;
let queued = 0;
const seen = new Map();
const assets = {
  '/':['index.html','text/html'], '/overlay':['overlay.html','text/html'],
  '/showcase':['showcase.html','text/html'], '/showcase/overlay':['overlay.html','text/html'],
  '/sfb7/requests':['overlay.html','text/html'],
  '/showcase.js':['showcase.js','text/javascript'], '/showcase.css':['showcase.css','text/css'],
  '/style.css':['style.css','text/css'], '/host.js':['host.js','text/javascript'],
  '/overlay.js':['overlay.js','text/javascript'],
  '/sfb7':['sfb7.html','text/html'], '/trailers':['sfb7.html','text/html'], '/showcase/sfb7':['sfb7.html','text/html'], '/sfb7.js':['sfb7.js','text/javascript'],
  '/sfb7.css':['sfb7.css','text/css'], '/shared.js':['shared.js','text/javascript']
};
// Keep a matching asset set available if the project is updated during a round.
const startupAssets = new Map();
for (const [file] of Object.values(assets)) {
  if (!startupAssets.has(file)) startupAssets.set(file,readFileSync(new URL('./public/' + file, import.meta.url)));
}
function publicAsset(file) {
  const shared = readFileSync(new URL('./public/shared.js', import.meta.url));
  const diskRevision = Number(/^export const serverRevision = (\d+);/m.exec(shared.toString())?.[1]);
  if (diskRevision !== serverRevision) return startupAssets.get(file);
  return file === 'shared.js' ? shared : readFileSync(new URL('./public/' + file, import.meta.url));
}

function connectChat() {
  const socket = new WebSocket('wss://chat.destiny.gg/ws');
  const timeout = setTimeout(() => socket.close(), 12000);
  socket.addEventListener('open', () => {
    clearTimeout(timeout);
    chat = 'connected';
    reconnect = 1000;
  });
  socket.addEventListener('close', () => {
    clearTimeout(timeout);
    chat = 'reconnecting';
    setTimeout(connectChat, reconnect);
    reconnect = Math.min(reconnect * 2, 30000);
  });
  socket.addEventListener('message', ({data}) => {
    if (session.state.phase !== 'collecting' || session.state.demo) return;
    const message = parseFrame(data);
    if (!message) return;
    // Treat only a replay of the same command as a duplicate. An ID alone
    // must not suppress a different request from the same viewer.
    const key = message.timestamp == null && message.id == null ? null :
      JSON.stringify([message.id,message.user,message.timestamp,message.query,message.choice,message.play,message.requestedMedia]);
    if (key && seen.has(key)) return;
    if (queued >= 64) {
      chat = 'busy';
      return;
    }
    if (key) {
      seen.set(key, true);
      if (seen.size > 1024) seen.delete(seen.keys().next().value);
    }
    queued++;
    Promise.resolve(message.choice || message.play ? session.addChoice(message.user,true,session.state.startedAt,false,!!message.play,message.timestamp) : session.suggest(message))
      .catch(error => console.error(error.message)).finally(() => {
      queued--;
      if (chat === 'busy' && queued < 64) chat = 'connected';
    });
  });
}

function json(response, status, body) {
  response.writeHead(status, {'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store'});
  response.end(JSON.stringify(body));
}

async function body(request) {
  if (!request.headers['content-type']?.startsWith('application/json')) throw new Error('Send JSON.');
  let raw = '';
  for await (const chunk of request) {
    raw += chunk;
    if (raw.length > 16000) throw new Error('Request too large.');
  }
  return JSON.parse(raw || '{}');
}

const stateEpoch = randomUUID();
const stateResponses = new Map();
let stateRevision = 0;

function sendState(request,response,overlay) {
  let cached = stateResponses.get(overlay);
  const state = session.state;
  if (!cached || cached.state !== state || cached.preferences?.trailerVolume !== preferences.trailerVolume ||
      (!overlay && (cached.chat !== chat || cached.keys !== keys || cached.keyChecks !== keyChecks || cached.preferences !== preferences))) {
    cached = {state,chat,keys,keyChecks,preferences,etag:'"' + stateEpoch + '-' + ++stateRevision + '"',body:JSON.stringify(view(overlay))};
    stateResponses.set(overlay,cached);
  }
  const headers = {'Cache-Control':'private, no-cache','ETag':cached.etag};
  const tags = request.headers['if-none-match']?.split(/\s*,\s*/) ?? [];
  if (tags.includes(cached.etag)) {
    response.writeHead(304,headers);
    return response.end();
  }
  response.writeHead(200,{...headers,'Content-Type':'application/json; charset=utf-8'});
  response.end(cached.body);
}

function view(overlay = false) {
  const {phase, demo = false, requests, polls, winner, winners = [], rules, error, uncertain} = session.state;
  const choices = (session.state.choiceIds ?? []).map(namedChoice);
  const wheel = session.state.wheel ?? null;
  const race = session.state.race ?? null;
  const savedSfb7 = session.state.sfb7;
  const sfb7 = savedSfb7 && overlay ? {...savedSfb7,trailerReview:undefined} : savedSfb7 ?? null;
  const trailerVolume = preferences.trailerVolume ?? 100;
  const names = (session.state.choiceIds ?? []).slice(-20).map(id => id.slice(7));
  const alreadyIn = session.state.marblesAlreadyIn;
  const marbles = isMarbles(rules) ? {count:choices.length,recent:names,racers:race?.entries.length ?? null,
    started:race?.started === true,repeat:!!session.state.marblesRepeat,
    alreadyIn:alreadyIn && session.state.choiceIds?.includes(alreadyIn.id)
      ? {name:alreadyIn.id.slice(7),at:alreadyIn.at} : null} : null;
  const roundRules = {...rules,pollShared:sharedPollSettings(rules),pollSettings:rules.pollSettings ?? pollDefaults};
  if (overlay) {
    if (!marbles && (rules.blindBooking || polls[0]?.blindOptions)) {
      const {mediaMode,wheelAfter,autoAt,perPerson,yearFrom,yearTo,genres,excludedGenres,runtime,months,from,to,zone,lowVotes,maxShowings} = rules;
      return {phase,demo,tvRequestCommand:true,rules:{blindBooking:true,mediaMode,wheelAfter,autoAt,perPerson,
        yearFrom,yearTo,genres,excludedGenres,runtime,months,from,to,zone,lowVotes,maxShowings},
        ...blindOverlay({phase,requests,polls,winner,winners,wheel})};
    }
    return {phase,demo,tvRequestCommand:true,polls,sfb7,trailerVolume,winner:marbles ? null : winner,winners:marbles ? [] : winners,choices:marbles ? [] : choices,wheel,marbles,rules:roundRules,includeConductorsChoice:!!session.state.includeConductorsChoice,requests:(usesNames(rules) ? [] : requests).filter(row =>
      ['approved','pending','rejected','looking'].includes(row.status)).map(({id,status,movie,query,user,reason,hostAdded,hostOverride}) => ({
        id,status,movie,query,user:hostAdded || hostOverride ? 'Bot' : user,reason
      }))};
  }
  const ready = credentials();
  return {serverRevision,appVersion:manifest.version,phase,demo,demoControls:demo ? session.state.demoOptions ?? demoDefaults : null,
    tvRequestCommand:true,choices,wheel,race,marblesRepeat:!!session.state.marblesRepeat,sfb7,trailerVolume,includeConductorsChoice:!!session.state.includeConductorsChoice,
    demoRemaining:demo ? availableDemoEntries(session.state).length : 0,
    requests, polls, winner,winners, rules:roundRules, nextRules:session.state.nextRules ?? null, genres, error, uncertain, chat,
    checkingBallot:!!session.state.checkingBallot,resultsError:!!session.state.resultsError,
    marblesLauncher:{custom:canLaunchMarblesExe,exe:preferences.marblesExe ?? ''},
    keys:{dink:!!ready.dink,tmdb:!!ready.tmdb,youtube:!!ready.youtube},keyChecks,
    keySources:Object.fromEntries(['dink','tmdb','youtube'].map(name => [name,keys[name] ? 'saved' : ready[name] ? 'environment' : null]))};
}

const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  const path = request.url?.split('?')[0];
  response.setHeader('Referrer-Policy',['/','/sfb7','/trailers'].includes(path) ? 'strict-origin-when-cross-origin' : 'no-referrer');
  const trailerPolicy = ['/sfb7','/trailers'].includes(path)
    ? "; script-src 'self' https://www.youtube.com https://s.ytimg.com; frame-src https://www.youtube.com" + (path === '/sfb7' ? " 'self'" : '')
    : path === '/' ? '; frame-src https://www.youtube.com' : '';
  const ancestors = ['/showcase/overlay','/showcase/sfb7','/sfb7/requests'].includes(path) ? "'self'" : "'none'";
  response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' https://image.tmdb.org; frame-ancestors "+ancestors+"; base-uri 'none'; form-action 'self'"+trailerPolicy);
  const localHosts = [host, 'localhost', 'conductorbooth.localhost'].map(name => name + ':' + port);
  if (!localHosts.includes(request.headers.host)) {
    return json(response, 403, {error:'Use the local address.'});
  }
  try {
    if (request.method === 'GET' && Object.hasOwn(assets,path)) {
      const [file, type] = assets[path];
      response.writeHead(200, {'Content-Type':type + '; charset=utf-8','Cache-Control':'no-store'});
      return response.end(publicAsset(file));
    }
    if (request.method === 'GET' && path === '/api/marbles.csv') {
      const race = session.state.race;
      if (!race) return json(response,404,{error:'Prepare a Marbles lineup first.'});
      response.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="marbles-entrants.csv"','Cache-Control':'no-store'});
      return response.end(race.entries.map(entry => entry.raceName).join('\r\n') + '\r\n');
    }
    if (request.method === 'GET' && path === '/api/state') return sendState(request,response,false);
    if (request.method === 'GET' && path === '/api/health') return json(response, 200, {app:'movie-requests',serverRevision});
    if (request.method === 'GET' && path === '/api/overlay') return sendState(request,response,true);
    if (request.method === 'GET' && path === '/api/showcase') {
      return json(response,200,showcaseSample(new URL(request.url,origin).searchParams));
    }
    if (request.method !== 'POST' || path !== '/api/action') return json(response, 404, {error:'Not found.'});
    if (!localHosts.map(name => 'http://' + name).includes(request.headers.origin)) {
      return json(response, 403, {error:'Open the host page locally.'});
    }
    const input = await body(request);
    switch (input.action) {
      case 'keys': {
        if (!session.state.resultsError && !['idle','complete','publish-error'].includes(session.state.phase)) throw new Error('Finish the round before changing credentials.');
        const next = {...keys};
        for (const name of ['dink','tmdb','youtube']) {
          if (typeof input[name] !== 'string' || !input[name].trim()) continue;
          const key = input[name].trim();
          if (/\s/.test(key) || key.length > 4096) throw new Error('Paste the key or token by itself, without any spaces.');
          next[name] = key;
        }
        save('keys.json', next);
        keyChecks = Object.fromEntries(Object.entries(keyChecks).filter(([name]) => next[name] === keys[name]));
        keys = next;
        break;
      }
      case 'test-key': {
        const name = input.service;
        if (!['dink','tmdb','youtube'].includes(name)) throw new Error('Unknown API connection.');
        if (process.env.CONDUCTORS_BOOTH_OFFLINE === '1') throw new Error('Connection checks are unavailable in the offline test server.');
        const checkedKey = credentials()[name];
        let result;
        try {
          await api.testConnection(name);
          result = {verified:true};
        } catch (error) {
          result = {verified:false,message:error.message};
        }
        if (credentials()[name] === checkedKey) keyChecks = {...keyChecks,[name]:result};
        break;
      }
      case 'start': await session.start(input.rules); break;
      case 'start-demo': await session.start(input.rules,true); break;
      case 'add-demo': await session.addDemo(); break;
      case 'add-demo-five': await session.addDemo(5); break;
      case 'configure-demo': await session.configureDemo(input); break;
      case 'close-demo-vote': await session.closeDemoVote(); await session.tick(); break;
      case 'demo-chat': {
        if (!session.state.demo || session.state.phase !== 'collecting') throw new Error('Open suggestions in a demo round first.');
        const nick = String(input.username ?? '').trim();
        const data = String(input.command ?? '').trim();
        if (!/^[a-z0-9_][a-z0-9_-]{0,31}$/i.test(nick)) throw new Error('Enter a valid sample chat username.');
        const message = parseFrame('MSG ' + JSON.stringify({nick,data}));
        if (!message) throw new Error('Enter !rqmovie or !rqshow with a title, or type !rqchoice or !play by itself.');
        if (message.choice || message.play) await session.addChoice(nick,true,session.state.startedAt,true,!!message.play);
        else await session.suggest(message,true);
        break;
      }
      case 'add-host-movie': await session.addHostMovie(input.query,input.enforceRules !== false,input.rules,input.queue === true); break;
      case 'stop': await session.stop(); break;
      case 'close-suggestions': await session.closeSuggestions(); break;
      case 'reopen-suggestions': await session.reopenSuggestions(); break;
      case 'pause': await session.pause(); break;
      case 'viewer-limit': await session.setViewerLimit(input.perPerson); break;
      case 'conductors-choice': await session.setConductorsChoice(input.enabled); break;
      case 'add-choice': await session.addChoice(input.username); break;
      case 'remove-choice': await session.removeChoice(input.id); break;
      case 'sfb7-conductor': await session.setSfb7Conductor(input.id); break;
      case 'sfb7-draw': await session.drawSfb7(); break;
      case 'sfb7-find-trailers': await session.prepareSfb7Trailers(); break;
      case 'sfb7-review-source': await session.selectSfb7ReviewTrailer(input.movie,input.video); break;
      case 'sfb7-play': await session.playSfb7(); break;
      case 'sfb7-seek': await session.seekSfb7(input.step,input.seconds,input.position); break;
      case 'sfb7-source': await session.selectSfb7Trailer(input.step,input.video); break;
      case 'trailer-volume': {
        if (!Number.isInteger(input.volume) || input.volume < 0 || input.volume > 100) throw new Error('Set trailer volume between 0 and 100.');
        const next = {...preferences,trailerVolume:input.volume};
        save('preferences.json',next);
        preferences = next;
        break;
      }
      case 'sfb7-skip': await session.advanceSfb7(input.step); break;
      case 'sfb7-ended': await session.advanceSfb7(input.step,true,input.player); break;
      case 'trailer-report': await session.reportTrailer(input.step,input.player,input.status,input.position,input.duration); break;
      case 'trailer-retry': await session.retryTrailer(input.step); break;
      case 'trailer-finish': await session.finishTrailerStage(); break;
      case 'trailer-review-skip': await session.skipTrailerReview(input.movie,input.skip); break;
      case 'trailer-review-link': await session.addTrailerReviewVideo(input.movie,input.video); break;
      case 'spin-wheel': await session.spinWheel(); break;
      case 'resume': await session.resume(input.rules); break;
      case 'prepare-round': await session.prepareRound(input.discardActive === true); break;
      case 'save-setup': await session.saveSetup(input.phase,input.rules,input.baseline); break;
      case 'restore-defaults': await session.restoreDefaults(); break;
      case 'decide': await session.decide(input.id,input.decision); break;
      case 'prepare-marbles': await session.prepareMarbles(); break;
      case 'marbles-started': await session.markMarblesStarted(); break;
      case 'repeat-marbles': await session.repeatMarbles(); break;
      case 'reopen-marbles': await session.reopenMarbles(); break;
      case 'save-marbles-launcher': {
        const marblesExe = input.path === '' ? '' : await validateMarblesExe(input.path);
        const next = {...preferences,marblesExe};
        save('preferences.json',next);
        preferences = next;
        break;
      }
      case 'launch-marbles': {
        if (!session.state.race) throw new Error('Prepare a Marbles lineup first.');
        if (!preferences.marblesExe) throw new Error('Save the Marbles executable path first, or launch it through Steam.');
        await launchMarblesExe(preferences.marblesExe);
        break;
      }
      case 'publish': await session.publish(); break;
      case 'publish-head-to-head': await session.publishHeadToHead(); break;
      case 'publish-wheel-demo': await session.publish(true); break;
      case 'recover': await session.recover(input.id ?? ''); break;
      case 'retry-results': await session.retryResults(); await session.tick(); break;
      case 'end-without-results': await session.endWithoutResults(); break;
      case 'abort': await session.abortPublication(); break;
      default: throw new Error('Unknown action.');
    }
    json(response, 200, view());
  } catch (error) {
    json(response, 400, {error:error.message});
  }
});

server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Set PORT to a free port in .env.` : error.message);
  process.exitCode = 1;
});
server.listen(port, host, () => {
  console.log(`Host: ${origin}/\nOBS:  ${origin}/overlay`);
  if (process.env.CONDUCTORS_BOOTH_OFFLINE === '1') chat = 'offline';
  else connectChat();
  let checking = false;
  setInterval(async () => {
    if (checking) return;
    checking = true;
    try {
      await session.tick();
    } catch (error) {
      console.error(error.message);
    } finally {
      checking = false;
    }
  }, 3500);
});
