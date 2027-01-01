import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createChatPoll} from './chat-poll.js';
import {parseFrame} from './rules.js';

const input = {question:'Which game next?',options:[{label:'One'},{label:'Two'}],minutes:0,seconds:30};
const chat = (nick,data,timestamp) => parseFrame('MSG ' + JSON.stringify({nick,data,timestamp}));

test('hidden results expose turnout but withhold choice totals until voting closes', () => {
  let time = 1_800_000_000_000;
  const poll = createChatPoll(() => time);
  poll.start({...input,hideLiveResults:true});
  poll.vote(chat('First','1',time));
  poll.vote(chat('Second','2',time));
  poll.vote(chat('Third','2',time));
  assert.equal(poll.snapshot().total,3);
  assert.equal(poll.snapshot().counts,null);
  time += 30_000;
  assert.deepEqual(poll.snapshot().counts,[1,2]);
});

test('chat votes use bare numbers and the latest valid vote per viewer', () => {
  let time = 1_800_000_000_000;
  const poll = createChatPoll(() => time);
  poll.start(input);
  assert.equal(chat('Voter','1').chatVote,1);
  assert.equal(chat('Voter','!v 1'),null);
  assert.equal(chat('Voter','!vote 1'),null);
  assert.equal(chat('Voter','!v 11'),null);
  assert.equal(chat('Voter','!v 1 and 2'),null);
  assert.equal(chat('Voter','10').chatVote,10);
  poll.vote(chat('Voter','1',time - 5000));
  poll.vote(chat('Voter',' 1 ',time));
  poll.vote(chat('Second','2',time));
  poll.vote(chat('Third','3',time));
  time += 1000;
  poll.vote(chat('VOTER','2',time));
  poll.vote(chat('Voter','1',time - 500));
  assert.deepEqual(poll.snapshot().counts,[0,2]);
  assert.equal(poll.snapshot().total,2);
  assert.ok(!JSON.stringify(poll.snapshot()).includes('Voter'));
  time += 29000;
  poll.vote(chat('Late','1',time));
  assert.equal(poll.snapshot().open,false);
  assert.deepEqual(poll.snapshot().counts,[0,2]);
  assert.equal(poll.snapshot().resultsUntil,time + 30_000);
});

test('chat poll validates media and lifecycle before changing state', () => {
  const poll = createChatPoll(() => 1000);
  assert.throws(() => poll.start({...input,seconds:0}),/timer/);
  assert.throws(() => poll.start({...input,resultsSeconds:301}),/results display/);
  assert.throws(() => poll.start({...input,options:[input.options[0]]}),/2 and 10/);
  assert.throws(() => poll.start({...input,image:'javascript:alert(1)'}),/HTTPS/);
  poll.start({...input,image:'https://example.com/image.png'});
  const {id} = poll.snapshot();
  assert.throws(() => poll.start(input),/current chat poll/);
  assert.throws(() => poll.hide(id),/Close voting/);
  assert.throws(() => poll.close('stale-id'),/changed/);
  poll.close(id);
  assert.equal(poll.snapshot().open,false);
  poll.hide(id);
  assert.equal(poll.snapshot().resultsUntil,poll.snapshot().endsAt);
  poll.start({...input,resultsSeconds:0});
  assert.equal(poll.snapshot().resultsUntil,poll.snapshot().endsAt);
});

test('runoff starts a separate timed ballot for the top two and archives both rounds', () => {
  let time = 1_800_000_000_000;
  let history;
  const poll = createChatPoll(() => time,[],entries => { history = entries; });
  const options = [{label:'A'},{label:'B'},{label:'C'},{label:'D'}];
  poll.start({...input,options,runoffSeconds:12,hideLiveResults:true});
  const initial = poll.snapshot();
  poll.vote(chat('First','3',time));
  poll.vote(chat('Second','3',time));
  poll.vote(chat('Third','4',time));
  poll.vote(chat('Fourth','2',time));

  time += 30_000;
  const runoff = poll.snapshot();
  assert.equal(runoff.round,'runoff');
  assert.notEqual(runoff.id,initial.id);
  assert.equal(runoff.endsAt,time + 12_000);
  assert.deepEqual(runoff.options.map(option => option.label),['C','B']);
  assert.equal(runoff.total,0);
  assert.deepEqual(history[0].counts,[0,1,2,1]);
  assert.throws(() => poll.close(initial.id),/changed/);
  poll.vote(chat('First','2',time - 1));
  assert.equal(poll.snapshot().total,0);
  poll.vote(chat('Second','2',time));
  poll.close(runoff.id);
  assert.deepEqual(poll.snapshot().counts,[0,1]);
  poll.draw(runoff.id);
  assert.equal(poll.drawWinner,'Second');
  assert.equal(Object.hasOwn(poll.snapshot(),'drawWinner'),false);
  assert.deepEqual(history[0].originalBallot.options.map(option => option.label),['A','B','C','D']);
  assert.equal(createChatPoll(() => time,history).history().length,2);
});

test('a runoff rejects delayed votes with second timestamps from the transition second', () => {
  for (const closeEarly of [false,true]) {
    let time = 1_800_000_000_250;
    const poll = createChatPoll(() => time);
    poll.start({...input,runoffSeconds:12});
    poll.vote(chat('Voter','1',Math.floor(time / 1000)));
    assert.equal(poll.snapshot().total,1);
    time += closeEarly ? 23_000 : 30_000;
    if (closeEarly) poll.close(poll.snapshot().id);

    poll.vote(chat('Delayed','2',Math.floor((time - 1) / 1000)));
    assert.equal(poll.snapshot().round,'runoff');
    assert.equal(poll.snapshot().total,0);
    poll.vote(chat('Precise','1',time));
    time += 1000;
    poll.vote(chat('Next second','2',Math.floor(time / 1000)));
    assert.deepEqual(poll.snapshot().counts,[1,1]);
  }
});

test('multiple choices replace a previous ballot and sudden death runs only once', () => {
  let time = 1_800_000_000_000;
  const poll = createChatPoll(() => time);
  poll.start({...input,allowMultiple:true,suddenDeath:true});
  poll.vote(chat('First','2 2 1',time));
  assert.deepEqual(poll.snapshot().counts,[1,1]);
  assert.equal(poll.snapshot().total,1);
  poll.vote(chat('FIRST','2',++time));
  assert.deepEqual(poll.snapshot().counts,[0,1]);
  poll.vote(chat('Second','1',time));
  poll.close(poll.snapshot().id);
  assert.equal(poll.snapshot().round,'sudden-death');
  assert.equal(poll.snapshot().allowMultiple,false);
  poll.vote(chat('First','2 2',++time));
  assert.equal(poll.snapshot().total,0);
  poll.vote(chat('First','2',++time));
  poll.vote(chat('Second','1',time));
  poll.close(poll.snapshot().id);
  assert.equal(poll.snapshot().open,false);
  assert.equal(poll.history().length,2);
});

test('an empty poll skips the runoff and avoids publishing a winner', () => {
  let time = 1_800_000_000_000;
  const poll = createChatPoll(() => time);
  poll.start({...input,runoffSeconds:20,suddenDeath:true});
  time += 30_000;
  assert.equal(poll.snapshot().round,'initial');
  assert.equal(poll.snapshot().open,false);
  assert.throws(() => poll.draw(poll.snapshot().id),/with votes/);
});

test('pause, reconnect and extension preserve the remaining timer and reject stale votes', () => {
  let time = 1_800_000_000_000;
  const poll = createChatPoll(() => time);
  poll.start(input);
  const {id} = poll.snapshot();
  time += 5000;
  poll.setChatReady(false);
  assert.equal(poll.snapshot().pauseReason,'chat');
  assert.equal(poll.snapshot().remainingMs,25000);
  assert.throws(() => poll.resume(id),/reconnect/);
  poll.extend(id,15);
  time += 120_000;
  poll.vote(chat('First','2',time));
  assert.equal(poll.snapshot().total,0);
  assert.equal(poll.snapshot(true).open,true);
  poll.setChatReady(true);
  assert.equal(poll.snapshot().paused,false);
  assert.equal(poll.snapshot().endsAt,time + 40000);
  poll.vote(chat('First','2',time - 1));
  assert.equal(poll.snapshot().total,0);
  poll.vote(chat('First','2',time));
  assert.equal(poll.snapshot().total,1);
  poll.pause(id);
  poll.setChatReady(false);
  poll.setChatReady(true);
  assert.equal(poll.snapshot().pauseReason,'host');
  poll.resume(id);
  poll.close(id);
  assert.equal(poll.snapshot(true).open,false);
  time += 30_000;
  assert.equal(poll.snapshot(true),null);
  assert.equal(poll.snapshot().open,false);
});
