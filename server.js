import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import manifest from './package.json' with {type:'json'};
import {openPrivateStore} from './private-store.js';
import {integrations} from './integrations.js';
import {genres, parseFrame, pollDefaults, sharedPollSettings} from './rules.js';
import {createSession} from './session.js';
import {demoBank, demoDefaults, starterDemoCount} from './demo.js';
import {namedChoice, serverRevision} from './public/shared.js';
import {blindOverlay} from './blind-booking.js';

const host = '127.0.0.1';
const port = Number(process.env.PORT ?? 18831);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT must be between 1024 and 65535.');
const origin = `http://${host}:${port}`;
const {read,save} = openPrivateStore(new URL('./',import.meta.url));

let keys = read('keys.json', {});
const credentials = () => ({dink:keys.dink || process.env.DINKDONK_API_KEY, tmdb:keys.tmdb || process.env.TMDB_TOKEN});
const api = integrations(credentials);
const session = createSession(api, read('session.json', null), data => save('session.json', data));
let chat = 'connecting';
let reconnect = 1000;
let queued = 0;
const seen = new Map();
const assets = {
  '/':['index.html','text/html'], '/overlay':['overlay.html','text/html'],
  '/style.css':['style.css','text/css'], '/host.js':['host.js','text/javascript'],
  '/overlay.js':['overlay.js','text/javascript'], '/shared.js':['shared.js','text/javascript']
};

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
      JSON.stringify([message.id,message.user,message.timestamp,message.query,message.choice,message.requestedMedia]);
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
    Promise.resolve(message.choice ? session.addChoice(message.user,true,session.state.startedAt) : session.suggest(message))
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

function view(overlay = false) {
  const {phase, demo = false, requests, polls, winner, winners = [], rules, error, uncertain} = session.state;
  const choices = (session.state.choiceIds ?? []).map(namedChoice);
  const wheel = session.state.wheel ?? null;
  const roundRules = {...rules,pollShared:sharedPollSettings(rules),pollSettings:rules.pollSettings ?? pollDefaults};
  if (overlay) {
    if (rules.blindBooking || polls[0]?.blindOptions) {
      return {phase,demo,tvRequestCommand:true,rules:{blindBooking:true,mediaMode:rules.mediaMode,wheelAfter:rules.wheelAfter,autoAt:rules.autoAt},
        ...blindOverlay({phase,requests,polls,winner,winners,wheel})};
    }
    return {phase,demo,tvRequestCommand:true,polls,winner,winners,choices,wheel,rules:roundRules,includeConductorsChoice:!!session.state.includeConductorsChoice,requests:(rules.ballotMode === 'people' ? [] : requests).filter(row =>
      ['approved','pending','rejected','looking'].includes(row.status)).map(({id,status,movie,query,user,reason,hostAdded,hostOverride}) => ({
        id,status,movie,query,user:hostAdded || hostOverride ? 'Bot' : user,reason
      }))};
  }
  const ready = credentials();
  const samples = demo ? demoBank(rules.mediaMode) : [];
  return {serverRevision,appVersion:manifest.version,phase,demo,demoControls:demo ? session.state.demoOptions ?? demoDefaults : null,
    tvRequestCommand:true,choices,wheel,includeConductorsChoice:!!session.state.includeConductorsChoice,
    demoRemaining:samples.filter(movie => !requests.some(row => row.movie?.id === movie.id)).length,
    demoStarterRemaining:samples.slice(0,starterDemoCount).filter(movie => !requests.some(row => row.movie?.id === movie.id)).length,
    requests, polls, winner,winners, rules:roundRules, nextRules:session.state.nextRules ?? null, genres, error, uncertain, chat,
    keys:{dink:!!ready.dink,tmdb:!!ready.tmdb}};
}

const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy','no-referrer');
  response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' https://image.tmdb.org; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  if (![host + ':' + port, 'localhost:' + port].includes(request.headers.host)) {
    return json(response, 403, {error:'Use the local address.'});
  }
  const path = request.url?.split('?')[0];
  try {
    if (request.method === 'GET' && Object.hasOwn(assets,path)) {
      const [file, type] = assets[path];
      response.writeHead(200, {'Content-Type':type + '; charset=utf-8','Cache-Control':'no-store'});
      return response.end(readFileSync(new URL('./public/' + file, import.meta.url)));
    }
    if (request.method === 'GET' && path === '/api/state') return json(response, 200, view());
    if (request.method === 'GET' && path === '/api/health') return json(response, 200, {app:'movie-requests',serverRevision});
    if (request.method === 'GET' && path === '/api/overlay') return json(response, 200, view(true));
    if (request.method !== 'POST' || path !== '/api/action') return json(response, 404, {error:'Not found.'});
    if (![origin, `http://localhost:${port}`].includes(request.headers.origin)) {
      return json(response, 403, {error:'Open the host page locally.'});
    }
    const input = await body(request);
    switch (input.action) {
      case 'keys': {
        if (!['idle','complete','publish-error'].includes(session.state.phase)) throw new Error('Finish the round before changing credentials.');
        const next = {...keys};
        for (const name of ['dink','tmdb']) {
          if (typeof input[name] !== 'string' || !input[name].trim()) continue;
          const key = input[name].trim();
          if (/\s/.test(key) || key.length > 4096) throw new Error('Paste the key or token by itself, without any spaces.');
          next[name] = key;
        }
        save('keys.json', next);
        keys = next;
        break;
      }
      case 'start': await session.start(input.rules); break;
      case 'start-demo': await session.start(input.rules,true); break;
      case 'add-demo': await session.addDemo(); break;
      case 'add-demo-five': await session.addDemo(true); break;
      case 'configure-demo': await session.configureDemo(input); break;
      case 'close-demo-vote': await session.closeDemoVote(); await session.tick(); break;
      case 'demo-chat': {
        if (!session.state.demo || session.state.phase !== 'collecting') throw new Error('Open suggestions in a demo round first.');
        const nick = String(input.username ?? '').trim();
        const data = String(input.command ?? '').trim();
        if (!/^[a-z0-9_][a-z0-9_-]{0,31}$/i.test(nick)) throw new Error('Enter a valid sample chat username.');
        const message = parseFrame('MSG ' + JSON.stringify({nick,data}));
        if (!message) throw new Error('Enter !rqmovie or !rqshow with a title, or type !rqchoice by itself.');
        if (message.choice) await session.addChoice(nick,true,session.state.startedAt,true);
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
      case 'spin-wheel': await session.spinWheel(); break;
      case 'resume': await session.resume(input.rules); break;
      case 'prepare-round': await session.prepareRound(); break;
      case 'save-setup': await session.saveSetup(input.phase,input.rules); break;
      case 'restore-defaults': await session.restoreDefaults(); break;
      case 'decide': await session.decide(input.id,input.decision); break;
      case 'publish': await session.publish(); break;
      case 'publish-head-to-head': await session.publishHeadToHead(); break;
      case 'publish-wheel-demo': await session.publish(true); break;
      case 'recover': await session.recover(input.id ?? ''); break;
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
  connectChat();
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
