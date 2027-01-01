import {expect,test} from '@playwright/test';

test('overlay demo shows all sample stages without creating a poll',async ({page,request}) => {
  const before = await (await request.get('/api/chat-poll')).json();
  await page.route('https://image.tmdb.org/**', route => route.fulfill({
    contentType:'image/svg+xml',
    body:route.request().url().includes('6oom5') ?
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"/>' :
      '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"/>'
  }));
  await page.goto('/chat-polls');
  await page.getByRole('button',{name:'Overlay demo'}).click();
  const demo = page.getByRole('dialog',{name:'Chat poll overlay demo'});
  await expect(demo.locator('.chat-poll-row')).toHaveCount(6);
  await expect(demo.locator('.chat-poll-card')).not.toHaveClass(/chat-poll-two-columns/);
  await expect(demo.locator('.chat-poll-image')).toHaveCount(2);
  await expect.poll(() => demo.locator('.chat-poll-image').evaluateAll(images => images.map(image => {
    const {width,height} = image.getBoundingClientRect();
    return Number((width / height).toFixed(2));
  }))).toEqual([0.67,1.5]);
  await expect(demo.locator('.chat-poll-timer')).toHaveCSS('height','16px');
  await expect(demo.getByText('0 voters')).toBeVisible();
  await expect(demo.getByText('1:30')).toBeVisible();
  await demo.getByRole('button',{name:'Voting in progress'}).click();
  await expect(demo.getByText('100 voters')).toBeVisible();
  await expect(demo.getByText('0:41')).toBeVisible();
  await demo.getByRole('button',{name:'Winner',exact:true}).click();
  await expect(demo.locator('.chat-poll-winner')).toContainText('Inside Out');
  await expect(demo.locator('.chat-poll-row')).toHaveCount(6);
  await expect(demo.locator('.chat-poll-timer')).toBeHidden();
  await expect(demo.getByText('Voting closed',{exact:true})).toBeVisible();
  await demo.getByRole('button',{name:'Paused',exact:true}).click();
  await expect(demo.locator('.chat-poll-voting')).toContainText('Voting paused');
  await expect(demo.locator('.chat-poll-voting code')).toHaveCount(0);
  await expect(demo.locator('.chat-poll-card-status')).toHaveText('Paused · 0:35 left');
  await demo.getByRole('button',{name:'Top two runoff',exact:true}).click();
  await expect(demo.locator('.chat-poll-stage')).toHaveText('Top two runoff');
  await expect(demo.locator('.chat-poll-row')).toHaveCount(2);
  await expect(demo.locator('.chat-poll-voting')).toContainText('Type 1–2 in DGG chat to vote again');
  const more = demo.getByRole('combobox',{name:'More preview states'});
  const card = demo.locator('.chat-poll-card');
  const cue = demo.locator('.chat-poll-voting');
  const status = demo.locator('.chat-poll-card-status');
  await expect(demo.locator('.chat-poll-surface')).toHaveCSS('width','936px');
  await expect(demo.locator('.chat-poll-surface')).toHaveCSS('height','876px');
  await more.selectOption('multiple');
  await expect(cue).toContainText('1 2');
  await expect(demo.getByText('100 voters')).toBeVisible();
  await more.selectOption('hidden');
  await expect(cue).toContainText('Results hidden until voting closes');
  await expect(demo.locator('.chat-poll-amount:visible')).toHaveCount(0);
  await more.selectOption('closing');
  await expect(card).toHaveAttribute('data-closing-soon','');
  await expect(status).toHaveText('Closes in 0:05');
  await more.selectOption('counting');
  await expect(cue).toContainText('Waiting for the final tally');
  await expect(cue.locator('code')).toHaveCount(0);
  await more.selectOption('reconnecting');
  await expect(status).toHaveText('Reconnecting');
  await expect(cue.locator('code')).toHaveCount(0);
  await more.selectOption('disconnected');
  await expect(cue).toContainText('DGG chat disconnected');
  await more.selectOption('tiebreaker');
  await expect(demo.locator('.chat-poll-stage')).toHaveText('Tiebreaker');
  await expect(cue).toContainText('Type 1–2 in DGG chat to vote again');
  await more.selectOption('tie');
  await expect(cue).toContainText('Final results · Tie for first');
  await expect(demo.locator('.chat-poll-winner')).toHaveCount(2);
  await more.selectOption('empty');
  await expect(cue).toContainText('Final results · No votes cast');
  await expect(demo.locator('.chat-poll-winner')).toHaveCount(0);
  await demo.getByRole('button',{name:'Before votes',exact:true}).click();
  await expect(more).toHaveValue('');
  await page.setViewportSize({width:1280,height:720});
  await expect.poll(() => demo.evaluate(node => node.scrollHeight - node.clientHeight)).toBeLessThanOrEqual(1);
  await demo.getByRole('button',{name:'Close',exact:true}).click();
  await expect(demo).toBeHidden();
  expect((await (await request.get('/api/chat-poll')).json()).poll).toEqual(before.poll);
});

test('a hidden poll reveals its results only after closing',async ({page,context,request,baseURL}) => {
  const overlay = await context.newPage();
  await overlay.setViewportSize({width:960,height:900});
  const headers = {Origin:baseURL};
  try {
    await page.goto('/chat-polls');
    await page.getByRole('textbox',{name:'Question',exact:true}).fill('Which game?');
    await page.getByRole('textbox',{name:'Choice 1',exact:true}).fill('Orchard');
    await page.getByRole('textbox',{name:'Choice 2',exact:true}).fill('Mountain');
    await page.getByRole('checkbox',{name:'Hide results until voting closes'}).check();
    await page.locator('[name="minutes"]').fill('4');
    await page.getByRole('button',{name:'Add choice',exact:true}).click();
    await page.getByRole('textbox',{name:'Choice 3',exact:true}).fill('Forest');
    await page.getByRole('button',{name:'Start chat poll'}).click();
    await overlay.goto('/overlay/chat-poll');
    await expect(overlay.getByText('Results hidden until voting closes')).toBeVisible();
    await expect(overlay.locator('.chat-poll-voting')).toContainText('Type 1–3 in DGG chat');
    const ballot = overlay.locator('.chat-poll-card');
    await expect.poll(async () => (await ballot.boundingBox()).width).toBeGreaterThan(650);
    const heightShare = async height => (await ballot.boundingBox()).height / height;
    await expect.poll(() => heightShare(900)).toBeGreaterThanOrEqual(.5);
    await expect.poll(() => heightShare(900)).toBeLessThanOrEqual(.7);
    await overlay.setViewportSize({width:720,height:1080});
    await expect.poll(() => heightShare(1080)).toBeGreaterThanOrEqual(.5);
    await expect.poll(() => heightShare(1080)).toBeLessThanOrEqual(.7);
    await expect(page.locator('#chat-poll-reset')).toBeHidden();
    await expect(page.locator('#chat-poll-reset')).toBeDisabled();
    await expect(overlay.getByText('0 voters')).toBeVisible();
    await expect(overlay.locator('.chat-poll-amount:visible,.chat-poll-bar:visible')).toHaveCount(0);
    page.once('dialog',dialog => dialog.accept());
    await page.getByRole('button',{name:'Close voting'}).click();
    await expect(overlay.getByText('Final results · No votes cast')).toBeVisible();
    await expect(overlay.locator('.chat-poll-amount:visible')).toHaveCount(3);
    await page.getByRole('button',{name:'Reset poll',exact:true}).click();
    await expect(page.getByRole('textbox',{name:'Question',exact:true})).toHaveValue('');
    await expect(page.getByRole('textbox',{name:'Choice 1',exact:true})).toHaveValue('');
    await expect(page.getByRole('textbox',{name:'Choice 2',exact:true})).toHaveValue('');
    await expect(page.getByRole('textbox',{name:'Choice 3',exact:true})).toHaveCount(0);
    await expect(overlay.getByText('Final results · No votes cast')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('textbox',{name:'Question',exact:true})).toHaveValue('');
    await expect(page.locator('[name="minutes"]')).toHaveValue('4');
    await expect(page.getByRole('checkbox',{name:'Hide results until voting closes'})).toBeChecked();
  } finally {
    const {poll} = await (await request.get('/api/chat-poll')).json();
    if (poll?.open) await request.post('/api/chat-poll/action',{headers,data:{action:'close',id:poll.id}});
    if (poll) await request.post('/api/chat-poll/action',{headers,data:{action:'hide',id:poll.id}});
  }
});

test('custom poll and its responsive overlay run alongside movie requests',async ({page,context,request,baseURL},info) => {
  const headers = {Origin:baseURL};
  const movie = async () => (await request.get('/api/state')).json();
  const {rules} = await movie();
  const overlay = await context.newPage();
  await overlay.setViewportSize({width:960,height:900});
  const transparentPixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV2YAAAAASUVORK5CYII=','base64');
  await context.route('https://images.example.com/**',route => route.fulfill({contentType:'image/png',body:transparentPixel}));
  try {
    const response = await request.post('/api/action',{headers,data:{action:'start-demo',rules}});
    expect(response.ok()).toBeTruthy();
    const {poll:previousPoll} = await (await request.get('/api/chat-poll')).json();
    await page.goto('/chat-polls');
    if (previousPoll) await page.getByRole('button',{name:'Reset poll',exact:true}).click();
    await overlay.goto('/overlay/chat-poll?anchor=bottom');
    await expect(overlay.locator('.chat-poll-card')).toHaveCount(0);
    const question = page.getByRole('textbox',{name:'Question',exact:true});
    await question.fill('Pick our *next* game');
    await question.press('Enter');
    await expect(page.getByRole('heading',{name:'Overlay preview'})).toBeVisible();
    await page.getByRole('link',{name:'Movie polls',exact:true}).click();
    await expect(page.getByRole('link',{name:'Movie polls',exact:true})).toHaveAttribute('aria-current','page');
    await page.getByRole('link',{name:'Chat polls',exact:true}).click();
    await expect(question).toHaveValue('Pick our *next* game');
    await expect(page.locator('[name="resultsSeconds"]')).toHaveValue('30');
    await page.getByLabel('Overlay image size').selectOption('large');
    await page.getByRole('checkbox',{name:'Hide results until voting closes'}).uncheck();
    await page.getByRole('spinbutton',{name:'Minutes'}).fill('0');
    await page.locator('[name="seconds"]').fill('40');
    await page.getByRole('textbox',{name:'Choice 1',exact:true}).fill('Orchard');
    await page.getByRole('textbox',{name:'Choice 2',exact:true}).fill('Mountain');
    await page.getByText('Option image',{exact:true}).first().click();
    await page.getByRole('textbox',{name:'Image for choice 1',exact:true}).fill('https://images.example.com/picture.png');
    await page.getByRole('textbox',{name:'Choice 2',exact:true}).fill('**Mountain**');
    await page.getByRole('textbox',{name:'Choice 2',exact:true}).evaluate(async input => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 16;
      canvas.getContext('2d').fillRect(0,0,16,16);
      const blob = await new Promise(resolve => canvas.toBlob(resolve));
      const data = new DataTransfer();
      data.items.add(new File([blob],'mountain.png',{type:blob.type}));
      input.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
    });
    await expect(page.locator('.chat-poll-pasted:visible')).toBeVisible();
    await page.getByRole('textbox',{name:'Caption for choice 2',exact:true}).fill('Sunrise route');
    await page.locator('.chat-poll-editor-option').nth(1).getByRole('button',{name:'Up',exact:true}).click();
    await expect(page.getByRole('textbox',{name:'Choice 1',exact:true})).toHaveValue('**Mountain**');
    for (let i = 3; i <= 10; i++) {
      await page.getByRole('button',{name:'Add choice'}).click();
      await page.getByRole('textbox',{name:'Choice '+i,exact:true}).fill('Game '+i);
    }
    await expect(page.getByRole('button',{name:'Add choice'})).toBeDisabled();
    await page.getByRole('button',{name:'Start chat poll'}).click();
    await expect(overlay.getByRole('heading',{name:'Pick our next game'}).locator('strong')).toHaveText('next');
    await expect(overlay.locator('.chat-poll-board li').first().locator('em')).toHaveText('Mountain');
    await expect(overlay.getByText('Sunrise route')).toBeVisible();
    await expect(overlay.locator('.chat-poll-card')).toHaveAttribute('data-image-size','large');
    await expect.poll(async () => Math.round((await overlay.locator('.chat-poll-card').boundingBox()).y +
      (await overlay.locator('.chat-poll-card').boundingBox()).height)).toBe(888);
    await expect(overlay.locator('.chat-poll-voting')).toContainText('Type 1–10 in DGG chat');
    await expect(overlay.locator('.chat-poll-board li')).toHaveCount(10);
    await expect.poll(() => overlay.locator('.chat-poll-image').first().evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
    const columnCount = () => overlay.locator('.chat-poll-board').evaluate(board =>
      getComputedStyle(board).gridTemplateColumns.split(' ').length);
    await expect.poll(columnCount).toBe(1);
    await overlay.setViewportSize({width:960,height:460});
    await expect.poll(columnCount).toBe(2);
    await expect.poll(async () => (await overlay.locator('.chat-poll-card').boundingBox()).height).toBeLessThanOrEqual(437);
    await overlay.setViewportSize({width:960,height:900});
    await expect.poll(columnCount).toBe(1);
    await overlay.screenshot({path:info.outputPath('chat-poll-overlay.png'),omitBackground:true});
    await page.screenshot({path:info.outputPath('chat-poll-host.png')});
    const {poll:live} = await (await request.get('/api/chat-poll')).json();
    for (let i = 0; i < 5; i++) {
      const response = await request.post('/api/chat-poll/action',{headers,
        data:{action:'demo-vote',id:live.id,username:'Viewer'+i,number:i === 4 ? '2' : '1'}});
      expect(response.ok()).toBeTruthy();
    }
    page.once('dialog',dialog => dialog.accept());
    await page.getByRole('button',{name:'Close voting'}).click();
    await expect(overlay.getByText('Final results')).toBeVisible();
    await expect(overlay.locator('.chat-poll-winner')).toContainText('Mountain');
    await expect(overlay.locator('.chat-poll-board li')).toHaveCount(10);
    await page.getByRole('button',{name:'Hide results from OBS'}).click();
    await expect(overlay.locator('.chat-poll-card')).toHaveCount(0);
    expect(await movie()).toMatchObject({phase:'collecting',demo:true});
    await page.locator('[name="seconds"]').fill('1');
    await page.locator('[name="resultsSeconds"]').fill('3');
    await page.getByRole('button',{name:'Start chat poll'}).click();
    await expect(overlay.getByText('Final results · No votes cast')).toBeVisible();
    await expect(overlay.locator('.chat-poll-card')).toHaveCount(0);
    await page.getByRole('button',{name:'View last result'}).click();
    await expect(page.getByRole('heading',{name:'Last result'})).toBeVisible();
  } finally {
    const {poll} = await (await request.get('/api/chat-poll')).json();
    if (poll) {
      await request.post('/api/chat-poll/action',{headers,data:{action:'close',id:poll.id}});
      await request.post('/api/chat-poll/action',{headers,data:{action:'hide',id:poll.id}});
    }
    await request.post('/api/action',{headers,data:{action:'prepare-round',discardActive:true}});
    await request.post('/api/action',{headers,data:{action:'save-setup',phase:'idle',rules}});
  }
});

test('numbers, live controls and a timed top-two runoff use a fresh ballot',async ({page,context,request,baseURL}) => {
  const act = async data => {
    const response = await request.post('/api/chat-poll/action',{headers:{Origin:baseURL},data});
    expect(response.ok(),await response.text()).toBeTruthy();
    return (await response.json()).poll;
  };
  const snapshot = async () => (await (await request.get('/api/chat-poll')).json()).poll;
  const overlay = await context.newPage();
  await overlay.setViewportSize({width:960,height:900});
  try {
    await page.goto('/chat-polls');
    await expect(page.locator('#chat-poll-connection')).not.toHaveText('');
    await page.locator('[name="question"]').fill('Who advances?');
    page.once('dialog',dialog => dialog.accept());
    await page.locator('#chat-poll-preset').selectOption('letters');
    await page.locator('[name="question"]').fill('Who advances?');
    await page.locator('[name="minutes"]').fill('2');
    await page.locator('[name="seconds"]').fill('0');
    await page.locator('.chat-poll-rules summary').click();
    await expect(page.locator('[name="runoff"]')).not.toBeChecked();
    await expect(page.locator('#chat-poll-runoff-time')).toBeHidden();
    await page.locator('[name="runoff"]').check();
    await expect(page.locator('[name="runoffMinutes"]')).toHaveValue('0');
    await expect(page.locator('[name="runoffSecondsPart"]')).toHaveValue('45');
    await page.locator('[name="allowMultiple"]').check();
    await page.locator('[name="runoffMinutes"]').fill('0');
    await page.locator('[name="runoffSecondsPart"]').fill('37');
    await page.locator('#chat-poll-fullscreen').click();
    await expect(page.locator('#chat-poll-inspect .chat-poll-row')).toHaveCount(4);
    await page.keyboard.press('Escape');
    await page.locator('#chat-poll-start').click();
    await overlay.goto('/overlay/chat-poll');
    await expect(overlay.locator('.chat-poll-voting')).toContainText('1 2');
    const first = await snapshot();
    await page.locator('#chat-poll-pause').click();
    await expect(overlay.locator('.chat-poll-card-status')).toContainText('Paused');
    await page.locator('#chat-poll-pause').click();
    await expect.poll(async () => (await snapshot()).paused).toBe(false);
    await page.locator('[data-add-time="30"]').click();
    await expect.poll(async () => (await snapshot()).endsAt).toBeGreaterThanOrEqual(first.endsAt + 30000);
    await act({action:'demo-vote',id:first.id,username:'VoterA',number:'3 4'});
    await act({action:'demo-vote',id:first.id,username:'VoterB',number:'4'});
    const final = await act({action:'close',id:first.id});
    expect(final).toMatchObject({round:'runoff',duration:37000,total:0,allowMultiple:false});
    expect(final.options.map(o => o.label)).toEqual([first.options[3].label,first.options[2].label]);
    await expect(overlay.locator('.chat-poll-stage')).toHaveText('Top two runoff');
    await expect(overlay.locator('.chat-poll-row')).toHaveCount(2);
    await act({action:'demo-vote',id:final.id,username:'VoterB',number:'2'});
    await act({action:'close',id:final.id});
    await expect(overlay.locator('.chat-poll-winner')).toContainText(first.options[2].label);
    await page.locator('#chat-poll-draw').click();
    await expect(page.locator('#chat-poll-draw-result')).toContainText('VoterB');
    await page.locator('#chat-poll-open-history').click();
    await expect(page.locator('#chat-poll-history')).toContainText('Who advances?');
  } finally {
    let poll = await snapshot();
    for (let i=0; poll?.open && i<3; i++) poll = await act({action:'close',id:poll.id});
    if (poll) await act({action:'hide',id:poll.id});
  }
});

test('unconfirmed tallies never produce a winner on disconnect',async ({page}) => {
  let sent = false;
  await page.route('**/api/chat-poll*',route => {
    if (sent) return route.abort();
    sent = true;
    return route.fulfill({json:{chat:'connected',poll:{question:'Which?',options:[{label:'A'},{label:'B'}],
      startedAt:Date.now()-5000,endsAt:Date.now()+2800,resultsUntil:Date.now()+30000,counts:[2,1],open:true,total:3}}});
  });
  await page.goto('/overlay/chat-poll');
  await expect(page.locator('.chat-poll-voting')).toContainText('Wait for the live poll to return before voting.');
  await expect(page.locator('.chat-poll-voting code')).toHaveCount(0);
  await expect(page.locator('.chat-poll-voting')).toContainText('Waiting for the final tally');
  await expect(page.locator('.chat-poll-winner')).toHaveCount(0);
});
