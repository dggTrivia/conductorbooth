import {expect,test} from '@playwright/test';

test.beforeEach(async ({page}) => {
  await page.context().route('https://image.tmdb.org/**',route => route.abort());
});

test('round cards and approval controls restore the saved setup',async ({page,request,baseURL}) => {
  const state = async () => (await (await request.get('/api/state')).json());
  const original = await state();
  const card = name => page.locator(`[data-round-mode="${name}"]`);
  try {
    await page.goto('/');
    await expect(card('standard')).toHaveAttribute('aria-pressed','true');
    await page.locator('#approval-setting').getByText('Auto-approve',{exact:true}).click();
    await page.locator('#media-setting').getByText('Movies + TV',{exact:true}).click();
    await card('blind').press('Space');
    await expect(page.locator('#blind-clues')).toBeVisible();
    await expect.poll(async () => (await state()).rules).toMatchObject({mode:'auto',mediaMode:'mixed',blindBooking:true});
    await page.reload();
    await expect(card('blind')).toHaveAttribute('aria-pressed','true');
    await expect(page.getByRole('radio',{name:'Auto-approve'})).toBeChecked();
    await expect(page.getByRole('radio',{name:'Movies + TV'})).toBeChecked();
    await page.getByRole('button',{name:'Review all settings'}).click();
    await expect(page.locator('#review-finale .wheel-setup + #runoff-trailer-settings')).toBeHidden();
    await expect(page.locator('#review-publishing [name="autoAt"]')).toBeVisible();
    await expect(page.locator('#rewatch-exception-fields')).toBeHidden();
    await page.locator('[name="months"]').fill('6');
    await expect(page.locator('#rewatch-exception-fields')).toBeVisible();
    await page.locator('[data-poll="0"] [data-field="type"]').selectOption('single_choice');
    await page.locator('#close-settings-review').click();
    await card('people').click();
    await expect(page.locator('#approval-setting')).toBeHidden();
    await expect(page.locator('#wheel-setup-state')).toHaveText('After first vote');
    await expect.poll(async () => (await state()).rules).toMatchObject({ballotMode:'people',blindBooking:false,wheelAfter:'first',
      pollSettings:[{type:'multi_choice'},expect.any(Object),expect.any(Object)]});
    await page.reload();
    await expect(card('people')).toHaveAttribute('aria-pressed','true');
    await card('standard').click();
    await expect(page.locator('#wheel-setup-state')).toHaveText('Off');
    await expect.poll(async () => (await state()).rules).toMatchObject({ballotMode:'movies',wheelAfter:'off',
      pollSettings:[{type:'single_choice'},expect.any(Object),expect.any(Object)]});
    await card('sfb7').click();
    await page.getByText('2 wildcards',{exact:true}).click();
    await expect.poll(async () => (await state()).rules).toMatchObject({marblesMode:'sfb7',sfb7Wildcards:2});
    await card('titles').click();
    await expect(card('titles')).toHaveAttribute('aria-pressed','true');
    await card('play').click();
    await expect(card('play')).toHaveAttribute('aria-pressed','true');
    await card('standard').click();
    await page.getByRole('button',{name:'Review all settings'}).click();
    await expect(page.locator('#review-finale .wheel-setup + #runoff-trailer-settings')).toBeVisible();
    const trailers = page.locator('#runoff-trailer-settings');
    await trailers.getByText('During voting',{exact:true}).click();
    await expect(page.locator('#runoff-trailer-obs')).toBeVisible();
    await expect.poll(async () => (await state()).rules).toMatchObject({marblesMode:'off',ballotMode:'movies',runoffTrailers:'during'});
    await page.getByRole('button',{name:'Reset poll settings to defaults'}).click();
    await expect.poll(async () => (await state()).rules.runoffTrailers).toBe('off');
  } finally {
    await request.post('/api/action',{headers:{Origin:baseURL},data:{action:'save-setup',phase:'idle',rules:original.rules}});
  }
});

test('publishing and validation follow the active format and the paused draft',async ({page,request,baseURL}) => {
  const state = async () => (await (await request.get('/api/state')).json());
  const original = await state();
  const action = async data => {
    const result = await request.post('/api/action',{headers:{Origin:baseURL},data});
    expect(result.ok(),await result.text()).toBeTruthy();
  };
  const card = mode => page.locator(`[data-round-mode="${mode}"]`);
  const runtime = page.locator('[name="runtime"]');
  const approvals = page.locator('[name="autoAt"]');
  const publication = page.locator('#setup-publish-action');
  try {
    await page.goto('/');
    await expect(publication).toHaveText('Auto-publish at 20 approvals');
    await approvals.fill('');
    await expect(publication).toHaveText('Publish manually');
    await expect(page.locator('#setup-publish-target')).toContainText('Results: Public');
    await runtime.fill('0');
    await expect(runtime).toHaveAttribute('aria-invalid','true');
    await card('play').click();
    await expect(publication).toBeHidden();
    await expect.poll(async () => (await state()).rules).toMatchObject({marblesMode:'play',runtime:null});
    await card('standard').click();
    await runtime.fill('');
    await page.getByRole('button',{name:'Review all settings'}).click();
    const exact = page.getByText('Exact tie',{exact:true});
    await page.getByText('Within a margin',{exact:true}).click();
    await expect(page.getByLabel('Margin (percentage points)')).toHaveValue('1');
    await expect(page.locator('#settings-flow')).toContainText('Within 1 percentage point');
    await page.getByText('Manual only',{exact:true}).click();
    await expect(page.getByLabel('Margin (percentage points)')).toBeHidden();
    await exact.click();
    await card('sfb7').click();
    await expect(page.locator('#settings-flow')).toContainText('Exact tie');
    await page.getByRole('button',{name:'Restore default settings'}).click();
    await expect(publication).toHaveText('Auto-publish at 20 approvals');
    await page.locator('#close-settings-review').click();
    await action({action:'start-demo',rules:{...original.rules,mode:'auto',autoAt:20}});
    await action({action:'add-demo-five'});
    await page.reload();
    await page.getByRole('button',{name:'Pause and edit rules'}).click();
    await expect(page.locator('#host-round-flow-label')).toHaveText('Active round flow');
    await expect(page.locator('#settings-flow-title')).toHaveText('After reopening');
    await approvals.fill('2');
    await expect(page.locator('#settings-publish-warning')).toContainText('Reopening can publish immediately');
    await page.getByText('Manual only',{exact:true}).click();
    await expect(page.locator('#host-round-flow')).toContainText('Via tiebreaker if needed');
    await expect(page.locator('#settings-flow')).not.toContainText('Via tiebreaker if needed');
    await page.getByRole('button',{name:'Restore defaults in draft'}).click();
    await expect(approvals).toHaveValue('20');
    expect((await state()).rules.mode).toBe('auto');
  } finally {
    if ((await state()).demo) await action({action:'stop'});
    await action({action:'save-setup',phase:'idle',rules:original.rules});
  }
});

test('main setup shows trailer timing and OBS guidance only for supported runoffs',async ({page,request,baseURL}) => {
  const state = async () => (await (await request.get('/api/state')).json());
  const original = await state();
  const card = mode => page.locator(`[data-round-mode="${mode}"]`);
  const panel = page.locator('#round-controls #runoff-trailer-settings');
  const flow = page.locator('#host-round-flow');
  try {
    await page.goto('/');
    await expect(panel).toBeVisible();
    await expect(page.locator('#round-controls .wheel-setup + #runoff-trailer-settings')).toBeVisible();
    await expect(page.locator('#setup-api-blocking')).toContainText('DinkDonk key for live polls');
    await page.getByText('Movies + TV',{exact:true}).click();
    await expect(page.locator('#setup-api-blocking')).toContainText('TMDB key or token for TV requests');
    await page.getByText('Movies',{exact:true}).click();
    await expect(panel.getByRole('radio',{name:'Off',exact:true})).toBeChecked();
    await expect(panel.locator('#runoff-trailer-obs')).toBeHidden();
    await expect(page.locator('#setup-api-limitations')).toBeHidden();
    await panel.getByText('Before voting',{exact:true}).click();
    await expect(page.locator('#setup-api-limitations')).toContainText('Automatic trailer lookup needs a TMDB or YouTube key');
    await expect(panel.locator('#runoff-trailer-obs')).toContainText('Add the Runoff trailers source in OBS');
    await expect(page.getByRole('region',{name:'OBS sources for this round'})).toHaveCount(0);
    const obsMenu = page.locator('.overlay-menu');
    await obsMenu.locator(':scope > summary').click();
    await expect(obsMenu.getByRole('button',{name:'Copy runoff trailer overlay URL'})).toBeVisible();
    await obsMenu.locator(':scope > summary').click();
    await flow.locator('summary').click();
    await expect(flow).toContainText('Trailers before voting');
    await expect(flow.locator('.flow-art-trailers')).toBeVisible();
    await panel.getByText('During voting',{exact:true}).click();
    await expect(flow).toContainText('Runoff with trailers');
    await expect(flow).toContainText('If at least two choices advance');
    await expect(flow.locator('.flow-trailer-player')).toBeVisible();
    await expect(flow.locator('.flow-trailer-ballot > span')).toHaveCount(3);
    await expect(flow.locator('.flow-trailer-player')).toHaveCSS('height','48px');
    await expect(flow.locator('.flow-trailer-ballot')).toHaveCSS('height','48px');
    await expect(flow.locator('.flow-art-trailers')).toHaveCount(0);
    await expect.poll(async () => (await state()).rules.runoffTrailers).toBe('during');
    await page.reload();
    await expect(panel.getByRole('radio',{name:'During voting',exact:true})).toBeChecked();
    await page.getByRole('button',{name:'Review all settings'}).click();
    await page.getByText('Within a margin',{exact:true}).click();
    await page.getByLabel('Margin (percentage points)').fill('2');
    await expect.poll(async () => (await state()).rules.tiebreakMargin).toBe(2);
    await page.locator('#close-settings-review').click();
    const wheel = page.locator('.wheel-setup');
    await wheel.getByText('After ranked vote',{exact:true}).last().click();
    await expect(wheel.locator('#runoff-size')).toBeEditable();
    await expect(wheel.locator('#wheel-size')).toBeEditable();
    await wheel.getByText('Last one standing',{exact:true}).click();
    await expect(wheel.getByRole('radio',{name:'Last one standing'})).toBeChecked();
    await expect(flow).toContainText('Ranked vote with trailers');
    await expect(flow.locator('.flow-art-trailers-during')).toBeVisible();
    await wheel.getByText('After first vote',{exact:true}).click();
    await expect(wheel.locator('#wheel-size')).toBeHidden();
    await expect(panel).toBeHidden();
    await expect(flow).not.toContainText('with trailers');
    await expect.poll(async () => (await state()).rules).toMatchObject({wheelAfter:'first',runoffTrailers:'during'});
    await page.reload();
    await wheel.locator('.setup-segments').getByText('Off',{exact:true}).click();
    await expect(panel.getByRole('radio',{name:'During voting',exact:true})).toBeChecked();
    for (const mode of ['blind','people','titles','play','sfb7']) {
      await card(mode).click();
      await expect(panel).toBeHidden();
      if (mode === 'play') await expect(page.locator('#setup-api-readiness')).toBeHidden();
    }
    await expect(flow).toContainText('Play on the SFB7 Mode OBS source');
    await expect(page.locator('#sfb7-settings .sfb7-overlay-note')).toContainText('Use SFB7 Mode in OBS');
    await expect.poll(async () => (await state()).rules.marblesMode).toBe('sfb7');
    await page.getByRole('button',{name:'Review all settings'}).click();
    const vote = page.getByLabel('SFB7 voting type',{exact:true});
    await expect(vote.locator('option')).toHaveText(['Single choice','Multi-choice']);
    await vote.selectOption('single_choice');
    await expect(page.locator('#settings-flow')).toContainText('Single choice · 3 min · Top two advance');
    await expect(page.getByText('A manual 1v1 uses single choice and this poll’s title and duration.',{exact:true})).toBeHidden();
    await page.getByRole('checkbox',{name:/Open a vote if the SFB7/}).uncheck();
    await expect.poll(async () => (await state()).rules).toMatchObject({sfb7AutoTiebreak:false,sfb7FirstVoteType:'single_choice',tiebreakMargin:2});
    await page.reload();
    await card('standard').click();
    await page.getByRole('button',{name:'Review all settings'}).click();
    await expect(page.getByLabel('Margin (percentage points)')).toHaveValue('2');
  } finally {
    await request.post('/api/action',{headers:{Origin:baseURL},data:{action:'save-setup',phase:'idle',rules:original.rules}});
  }
});

test('Reset round can leave voting and paused settings',async ({page,request,baseURL}) => {
  const state = async () => (await (await request.get('/api/state')).json());
  const {rules} = await state();
  const action = async (fields) => {
    const response = await request.post('/api/action',{headers:{Origin:baseURL},data:fields});
    expect(response.ok(),await response.text()).toBeTruthy();
  };
  const confirm = page.getByRole('dialog',{name:'Reset this round?'});
  try {
    await page.goto('/');
    await expect(page.locator('#phase')).toHaveText('Setup');
    await expect(page.locator('#prepare-round')).toBeHidden();
    await page.getByRole('button',{name:'Review all settings'}).click();
    await expect(page.locator('#review-reset-round')).toBeHidden();
    await page.locator('#close-settings-review').click();
    await action({action:'start-demo',rules:{...rules,mode:'auto',autoAt:null}});
    await action({action:'add-demo-five'});
    await action({action:'publish'});
    await page.goto('/');
    await expect(page.locator('#phase')).toContainText('First vote');
    await page.locator('#prepare-round').click();
    await confirm.getByRole('button',{name:'Reset and return to setup'}).click();
    await expect(page.locator('[data-round-mode="blind"]')).toBeEnabled();
    expect(await state()).toMatchObject({phase:'idle',demo:false,polls:[],requests:[]});
    await page.locator('[data-round-mode="blind"]').click();
    await page.getByRole('button',{name:'Try a demo'}).click();
    await page.getByRole('button',{name:'Pause and edit rules'}).click();
    await page.locator('#review-reset-round').click();
    await confirm.getByRole('button',{name:'Reset and return to setup'}).click();
    await expect(page.locator('#settings-review')).toBeHidden();
    await expect(page.locator('[data-round-mode="play"]')).toBeEnabled();
    await expect(page.locator('#prepare-round')).toBeHidden();
    expect(await state()).toMatchObject({phase:'idle',rules:{blindBooking:true}});
  } finally {
    await action({action:'prepare-round',discardActive:true});
    await action({action:'save-setup',phase:'idle',rules});
  }
});

test('all formats reset to an editable setup without losing the format picker',async ({page,request,baseURL}) => {
  const state = async () => (await (await request.get('/api/state')).json());
  const {rules} = await state();
  const action = async data => {
    const response = await request.post('/api/action',{headers:{Origin:baseURL},data});
    expect(response.ok(),await response.text()).toBeTruthy();
  };
  const cards = page.locator('.round-mode-picker');
  const formats = ['standard','blind','people','sfb7','titles','play'];
  const review = page.locator('#settings-review');
  const confirm = page.getByRole('dialog',{name:'Reset this round?'});
  try {
    await page.goto('/');
    const runtime = page.locator('[name="runtime"]');
    await runtime.press('Enter');
    await expect(page.locator('#phase')).toHaveText('Setup');
    for (const [index,format] of formats.entries()) {
      const card = cards.locator('[data-round-mode="' + format + '"]');
      await card.click();
      await page.getByRole('button',{name:'Try a demo'}).click();
      await expect(page.locator('#prepare-round')).toBeVisible();
      if (index % 2) {
        await page.getByRole('button',{name:'Pause and edit rules'}).click();
        await review.locator('#review-reset-round').click();
      } else await page.locator('#prepare-round').click();
      await confirm.getByRole('button',{name:'Reset and return to setup'}).click();
      await expect(review).toBeHidden();
      await expect(cards.locator('[data-round-mode]')).toHaveCount(6);
      for (const item of await cards.locator('[data-round-mode]').all()) await expect(item).toBeEnabled();
      await expect(card).toHaveAttribute('aria-pressed','true');
    }
  } finally {
    await action({action:'prepare-round',discardActive:true});
    await action({action:'save-setup',phase:'idle',rules});
  }
});

test('settings restore after an external reset or a failed reset in the dialog',async ({page,request,baseURL}) => {
  const state = async () => (await (await request.get('/api/state')).json());
  const {rules} = await state();
  const action = async data => {
    const response = await request.post('/api/action',{headers:{Origin:baseURL},data});
    expect(response.ok(),await response.text()).toBeTruthy();
  };
  const review = page.locator('#settings-review');
  try {
    await page.goto('/');
    await page.getByRole('button',{name:'Review all settings'}).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'Review all settings'}).click();
    await expect(review.locator('[data-round-mode]')).toHaveCount(6);
    await page.keyboard.press('Escape');
    await expect(page.locator('#controls').locator('[name="wheelAfter"]').first()).toBeAttached();

    await action({action:'start-demo',rules:{...rules,marblesMode:'play'}});
    await expect(page.locator('#phase')).toContainText('Signups open');
    await action({action:'prepare-round',discardActive:true});
    await expect(page.locator('[data-round-mode="play"]')).toHaveAttribute('aria-pressed','true');

    await page.getByRole('button',{name:'Try a demo'}).click();
    await page.getByRole('button',{name:'Pause and edit rules'}).click();
    await page.route('**/api/action',async route => {
      if (route.request().postDataJSON()?.action !== 'prepare-round') return route.continue();
      await route.fulfill({status:500,json:{error:'Reset could not be saved. Try again.'}});
    });
    const reset = async () => {
      await review.locator('#review-reset-round').click();
      await page.getByRole('dialog',{name:'Reset this round?'}).getByRole('button',{name:'Reset and return to setup'}).click();
    };
    await reset();
    await expect(review.getByRole('alert')).toHaveText('Reset could not be saved. Try again.');
    await page.unroute('**/api/action');
    await reset();
    await expect(review).toBeHidden();
    await expect(page.locator('[data-round-mode="standard"]')).toBeEnabled();
  } finally {
    await action({action:'prepare-round',discardActive:true});
    await action({action:'save-setup',phase:'idle',rules});
  }
});

test('Marbles keeps the roster for another game and resets it from the host page',async ({page,context,request,baseURL}) => {
  const action = async data => {
    const response = await request.post('/api/action',{headers:{Origin:baseURL},data});
    expect(response.ok(),await response.text()).toBeTruthy();
    return response.json();
  };
  const current = async () => (await (await request.get('/api/state')).json());
  const {rules} = await current();
  try {
    await page.goto('/');
    await page.locator('[data-round-mode="play"]').click();
    await page.getByRole('button',{name:'Try a demo'}).click();
    await action({action:'demo-chat',username:'FirstRacer',command:'!play'});
    await page.locator('#publish').click();
    await page.getByRole('button',{name:'Marbles game started'}).click();
    const overlay = await context.newPage();
    await overlay.goto('/overlay?style=ribbon');
    await expect(overlay.locator('#marbles-overlay')).toBeHidden();
    await page.getByRole('button',{name:'Play one more game'}).click();
    await expect(overlay.locator('#marbles-overlay-stage')).toContainText('Existing racers stay in');
    await expect(overlay.locator('#marbles-overlay-count')).toHaveText('1');
    await action({action:'demo-chat',username:'firstracer',command:'!play'});
    await expect(overlay.locator('#marbles-already-in')).toHaveText('FirstRacer is already in the race');
    await expect(overlay.locator('#marbles-overlay-count')).toHaveText('1');
    await action({action:'demo-chat',username:'NewRacer',command:'!play'});
    await expect(overlay.locator('#marbles-overlay-count')).toHaveText('2');
    await page.locator('#publish').click();
    await expect(overlay.locator('#marbles-overlay-command')).toBeHidden();
    await expect(overlay.locator('#marbles-overlay-stage')).toHaveText('Signups closed');
    await expect(overlay.locator('#marbles-overlay-guidance')).toHaveText('Preparing the race');
    expect((await current()).race.entries.map(entry => entry.raceName)).toEqual(['FirstRacer','NewRacer']);
    const backToSetup = page.getByRole('button',{name:'Reset round',exact:true});
    const confirmation = page.getByRole('dialog',{name:'Reset this round?'});
    await backToSetup.click();
    await expect(confirmation).toContainText('This clears the current roster');
    await confirmation.getByRole('button',{name:'Cancel',exact:true}).click();
    expect((await current()).race.entries).toHaveLength(2);
    await backToSetup.click();
    await confirmation.getByRole('button',{name:'Reset and return to setup',exact:true}).click();
    await expect(page.locator('[data-round-mode="play"]')).toBeEnabled();
    expect((await current()).choices).toHaveLength(0);
    await page.locator('[data-round-mode="standard"]').click();
    await expect(page.locator('[data-round-mode="standard"]')).toHaveAttribute('aria-pressed','true');
    await expect.poll(async () => (await current()).rules.marblesMode).toBe('off');
  } finally {
    await action({action:'prepare-round'});
    await action({action:'save-setup',phase:'idle',rules});
  }
});

test('host opens an isolated showcase and a crowded Ribbon stays bounded',async ({page,context}) => {
  await page.goto('/');
  const [showcase] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('link',{name:'Overlay showcase'}).click()
  ]);
  await expect(showcase.getByRole('heading',{name:'Overlay showcase'})).toBeVisible();
  const preview = showcase.frameLocator('iframe');
  await expect(preview.getByRole('heading',{name:'Demo · Movie and TV requests'})).toBeVisible();
  await showcase.getByRole('combobox',{name:'Overlay'}).selectOption('ribbon');
  await showcase.getByRole('button',{name:'Crowded queue'}).click();
  const cards = preview.locator('#ribbon-track .ribbon-card');
  await expect(cards.nth(5)).toBeVisible();
  await expect.poll(() => cards.count()).toBeLessThan(12);
  const first = await cards.first().getAttribute('data-request-id');
  await expect(cards.first()).not.toHaveAttribute('data-request-id',first,{timeout:12_000});
  await showcase.getByRole('button',{name:'Marbles',exact:true}).click();
  await expect(preview.locator('#marbles-overlay')).toBeVisible();
  await showcase.getByRole('button',{name:'Race started'}).click();
  await expect(preview.locator('#marbles-overlay')).toBeHidden();
  expect((await (await page.request.get('/api/state')).json()).phase).toBe('idle');
});

test('runoff entries stay in place during elimination and transfer',async ({page}) => {
  await page.goto('/showcase?demo=runoff');
  const preview = page.frameLocator('iframe');
  await expect(preview.locator('#runoff-step')).toContainText('First preferences');
  const cards = preview.locator('#vote-results-list .vote-result');
  const first = cards.first();
  const top = (await first.boundingBox()).y;
  await expect(preview.locator('.runoff-just-out')).toHaveCount(1);
  expect(Math.abs((await first.boundingBox()).y-top)).toBeLessThan(1);
  await expect(preview.locator('.runoff-drain')).toHaveCount(1);
  await expect(preview.locator('.runoff-transfer')).toHaveCount(2);
  await expect(preview.locator('#runoff-flow path')).toHaveCount(2);
  expect(Math.abs((await first.boundingBox()).y-top)).toBeLessThan(1);
  await expect(preview.getByRole('heading',{name:'Alien · 1979'})).toBeVisible({timeout:20_000});
});

test('elimination wheel gives the lowest-vote choice the largest chance to go out',async ({page}) => {
  await page.clock.install();
  await page.goto('/showcase?demo=wheel');
  await page.getByRole('button',{name:'Last one standing'}).click();
  const preview = page.frameLocator('iframe');
  await expect(preview.getByRole('heading',{name:'Last one standing wins'})).toBeVisible();
  const odds = preview.locator('.wheel-odds li strong');
  await expect(odds).toHaveCount(4);
  const chances = (await odds.allTextContents()).map(Number.parseFloat);
  expect(chances).toEqual([...chances].sort((a,b) => a-b));
  expect(chances.at(-1) / chances[0]).toBeCloseTo(5,1);
  const next = page.getByRole('button',{name:'Next elimination'});
  await expect(next).toBeDisabled();
  await page.clock.fastForward(19_000);
  await expect(next).toBeEnabled();
  await expect(odds).toHaveCount(3);
  await expect(preview.locator('.wheel-status')).toContainText('Pulp Fiction is out');
  const disc = preview.locator('.wheel-disc');
  const angle = () => disc.evaluate(canvas => Number.parseFloat(canvas.style.transform.slice(7)));
  const landedAngle = await angle();
  const expected = (1 / 3) / (1 / 15 + 1 / 10 + 1 / 6 + 1 / 3) / 2;
  expect(landedAngle).toBeCloseTo(expected,8);
  await disc.evaluate(canvas => {
    const panel = canvas.closest('#overlay-wheel');
    const observer = new MutationObserver(() => {
      const replacement = panel.querySelector('.wheel-disc');
      if (!replacement || replacement === canvas) return;
      panel.dataset.nextSpinStart = replacement.style.transform;
      observer.disconnect();
    });
    observer.observe(panel,{childList:true});
  });
  await next.click();
  const panel = preview.locator('#overlay-wheel');
  await expect(panel).toHaveAttribute('data-next-spin-start',/^rotate\(/);
  const startingAngle = Number.parseFloat((await panel.getAttribute('data-next-spin-start')).slice(7));
  expect(startingAngle).toBeCloseTo(landedAngle,8);
});

test('Ribbon runoff keeps a readable tally and reserves the elimination message space',async ({page}) => {
  await page.goto('/showcase?demo=runoff');
  await page.getByRole('combobox',{name:'Overlay'}).selectOption('ribbon');
  await page.getByRole('button',{name:'Replay count'}).click();
  const preview = page.frameLocator('iframe');
  await expect(preview.locator('body.overlay-ribbon #runoff-step')).toContainText('First preferences');
  const count = preview.locator('.vote-result-count strong').first();
  expect(await count.evaluate(node => Number.parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThan(30);
  const opening = await count.boundingBox();
  await expect(preview.locator('#runoff-detail')).toContainText('is out');
  expect(Math.abs((await count.boundingBox()).y-opening.y)).toBeLessThan(1);
});

test('unchanged live snapshots get a 304 with separate tags for host and overlay',async ({request}) => {
  const initial = await request.get('/api/state');
  expect(initial.status()).toBe(200);
  const etag = initial.headers().etag;
  expect((await request.get('/api/state',{headers:{'If-None-Match':etag}})).status()).toBe(304);
  expect((await request.get('/api/overlay',{headers:{'If-None-Match':etag}})).status()).toBe(200);
  const overlay = await request.get('/api/overlay');
  const unchanged = await request.get('/api/overlay',{headers:{'If-None-Match':overlay.headers().etag}});
  expect(unchanged.status()).toBe(304);
  expect((await unchanged.body()).length).toBe(0);
});

test('SFB7 host runs the wildcard and trailer stage into a local final',async ({page,context,request,baseURL}) => {
  test.setTimeout(75_000);
  await page.route('https://image.tmdb.org/**',route => route.fulfill({
    contentType:'image/svg+xml',
    body:'<svg xmlns="http://www.w3.org/2000/svg" width="36" height="54"/>'
  }));
  const action = async data => {
    const response = await request.post('/api/action',{headers:{Origin:baseURL},data});
    expect(response.ok(),await response.text()).toBeTruthy();
  };
  await page.goto('/');
  await page.getByRole('button',{name:/^SFB7 Picks/}).click();
  await expect(page.getByRole('group',{name:'Wheel wildcards'})).toBeVisible();
  const {rules} = await (await request.get('/api/state')).json();
  await action({action:'start-demo',rules:{...rules,marblesMode:'sfb7',sfb7Wildcards:1,mode:'auto',autoAt:null}});
  await action({action:'add-demo-five'});
  await action({action:'publish'});
  await action({action:'close-demo-vote'});
  await page.reload();
  const stage = await context.newPage();
  await stage.setViewportSize({width:1920,height:1080});
  await stage.addInitScript(() => {
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function(...args) {
      document.body.dataset.wheelAudio = 'played';
      return start.apply(this,args);
    };
  });
  await stage.route('https://www.youtube.com/iframe_api',route => route.fulfill({
    contentType:'application/javascript',
    body:`window.YT = {PlayerState:{PLAYING:1,ENDED:0},Player:class {
      constructor(frame,{events}) { this.events = events; this.position = 5; setTimeout(events.onReady,0); }
      loadVideoById(id) { this.id = id; this.playVideo(); }
      getVideoData() { return {video_id:this.id}; }
      getCurrentTime() { return this.position; }
      getDuration() { return 120; }
      setVolume(value) { document.body.dataset.volume = String(value); }
      seekTo(position) { this.position = position; document.body.dataset.seek = String(position); }
      playVideo() { this.events.onStateChange({target:this,data:1}); }
      stopVideo() {}
    }}; window.onYouTubeIframeAPIReady();`
  }));
  await stage.route('https://www.youtube.com/embed/**',route => route.fulfill({body:'<html></html>'}));
  await stage.goto('/sfb7');
  await expect(stage.getByRole('heading',{name:'SFB7 shortlist'})).toBeVisible();
  await expect(stage.locator('#stage-guidance')).toHaveText('Final vote after trailers.');
  await expect(stage.locator('#stage-vote-info')).toBeHidden();
  await expect(stage.locator('#stage-pick-cards li')).toHaveText([/First place.*The Thing/,/Second place.*Alien/,/Conductor’s pick.*Choosing now/]);
  const picker = page.getByRole('group',{name:'Conductor’s pick'});
  await expect(picker.getByRole('button')).toHaveCount(3);
  await expect(picker.getByRole('button',{name:/The Thing|Alien/})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Spin for a wildcard'})).toBeDisabled();
  const terminator = picker.getByRole('button',{name:'The Terminator 1984'});
  await expect(terminator.locator('img')).toHaveAttribute('src',/image.tmdb.org/);
  await terminator.click();
  await expect(terminator).toHaveAttribute('aria-pressed','true');
  const pulpFiction = picker.getByRole('button',{name:'Pulp Fiction 1994'});
  await pulpFiction.press('Space');
  await expect(pulpFiction).toHaveAttribute('aria-pressed','true');
  await expect(terminator).toHaveAttribute('aria-pressed','false');
  await expect(stage.locator('.sfb7-reveal-conductor')).toContainText('Pulp Fiction');
  const sound = stage.getByRole('button',{name:'Enable wheel sound'});
  if (await sound.isVisible()) await sound.click();
  await page.getByRole('button',{name:'Spin for a wildcard'}).click();
  await expect(picker).toBeHidden();
  await expect(stage.getByRole('heading',{name:'Wildcard draw'})).toBeVisible();
  await expect(stage.locator('body')).toHaveAttribute('data-wheel-audio','played');
  await page.getByRole('button',{name:'Find trailers'}).click({timeout:32000});
  const review = page.getByRole('region',{name:'Review trailers'});
  await expect(review.getByRole('group',{name:'Finalists'}).getByRole('button')).toHaveCount(4);
  await page.route('https://www.youtube.com/embed/**',route => route.fulfill({body:'<html></html>'}));
  await review.getByRole('button',{name:'Preview',exact:true}).first().click();
  await expect(review.locator('iframe')).toBeVisible();
  await expect(stage.locator('#stage-player iframe')).toHaveCount(0);
  await page.getByRole('button',{name:'Play all trailers'}).click();
  await expect(review.locator('iframe')).toHaveCount(0);
  await expect(stage.locator('#stage-meta')).toHaveText('Trailer 1 / 4');
  await expect(stage.locator('#stage-lineup li')).toHaveCount(4);
  const seek = page.getByRole('button',{name:'+10 seconds',exact:true});
  await seek.click();
  await seek.click();
  await expect(stage.locator('body')).toHaveAttribute('data-seek','25');
  await page.getByRole('button',{name:'+30 seconds',exact:true}).click();
  await expect(stage.locator('body')).toHaveAttribute('data-seek','55');
  await expect(page.getByRole('button',{name:'Built-in demo'})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('link',{name:/IMDb.*External/})).toBeVisible();
  await page.getByRole('slider',{name:/Trailer volume/}).fill('47');
  await expect(stage.locator('body')).toHaveAttribute('data-volume','47');
  await expect(stage.locator('#stage-meta')).toHaveText('Trailer 1 / 4');
  for (let index = 2; index <= 4; index++) {
    await page.getByRole('button',{name:'Skip to next trailer'}).click();
    await expect(stage.locator('#stage-meta')).toHaveText('Trailer ' + index + ' / 4');
  }
  await page.getByRole('button',{name:'Skip and open final vote'}).click();
  const ballot = stage.frameLocator('#sfb7-main-overlay');
  await expect(ballot.locator('#vote-phase')).toContainText('SFB7 final vote');
  await expect(ballot.locator('#vote-clock')).toBeVisible();
  await expect(ballot.locator('#vote-options .vote-option')).toHaveCount(4);
  await expect(ballot.locator('#vote-results-heading')).toHaveText('First vote results');
  const state = await (await request.get('/api/state')).json();
  expect(state.polls[1].type).toBe('single_choice');
  expect(state.polls[1].ids).toHaveLength(4);
  await action({action:'stop'});
});

test('SFB7 showcase previews the trailer queue without changing the round',async ({page,request}) => {
  const original = await (await request.get('/api/state')).json();
  await page.goto('/showcase?demo=sfb7');
  const preview = page.frameLocator('iframe');
  const main = preview.frameLocator('#sfb7-main-overlay');
  await expect(main.locator('#standby')).toBeVisible();
  await page.locator('#showcase-actions').getByRole('button',{name:'Requests',exact:true}).click();
  await expect(main.locator('body')).toHaveClass(/overlay-wide/);
  await expect(main.locator('#overlay')).toBeVisible();
  await page.locator('#showcase-actions').getByRole('button',{name:'Editing rules'}).click();
  await expect(main.locator('#editing-overlay')).toBeVisible();
  await page.getByRole('button',{name:'Single-choice first ballot'}).click();
  await expect(page.locator('#showcase-status')).toContainText('Single choice');
  await page.getByRole('button',{name:'First ballot',exact:true}).click();
  await expect(preview.locator('#sfb7-main-overlay')).toBeHidden();
  await expect(preview.getByRole('heading',{name:'SFB7 first vote'})).toBeVisible();
  await expect(preview.locator('#stage-vote-info')).toContainText('Choose your titles');
  await expect(page.locator('iframe')).toHaveAttribute('src','/showcase/sfb7');
  await page.getByRole('button',{name:'Trailers',exact:true}).click();
  await expect(preview.locator('#stage-meta')).toHaveText('Trailer 1 / 5');
  await expect(preview.locator('#stage-status')).toHaveText('Trailer break');
  await expect(preview.locator('#stage-guidance')).toHaveText('Final vote after trailers.');
  await page.getByRole('button',{name:'Skip trailer',exact:true}).click();
  await expect(preview.locator('#stage-meta')).toHaveText('Trailer 2 / 5');
  await page.locator('#showcase-actions').getByRole('button',{name:'Final vote',exact:true}).click();
  await expect(main.locator('#vote-phase')).toContainText('SFB7 final vote');
  await expect(main.locator('#vote-options .vote-option')).toHaveCount(5);
  await expect(main.locator('.vote-sfb7-role')).toHaveText(['Chat finalist','Chat finalist','Conductor’s pick','Wildcard','Wildcard']);
  await expect(main.locator('#vote-results-heading')).toHaveText('First vote results');
  await page.getByRole('button',{name:'Tiebreaker',exact:true}).click();
  await expect(main.locator('#vote-phase')).toContainText('SFB7 tiebreaker');
  await page.getByRole('button',{name:'Play full demo'}).click();
  await expect(page.getByRole('button',{name:'Stop demo playback'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Requests',exact:true}).last()).toHaveAttribute('aria-pressed','true',{timeout:7000});
  await page.getByRole('button',{name:'Stop demo playback'}).click();
  const current = await (await request.get('/api/state')).json();
  expect(current).toEqual(original);
});

test('showcase runs both trailer timings without changing the live round',async ({page,request}) => {
  const original = await (await request.get('/api/state')).json();
  await page.goto('/showcase?demo=trailers');
  const preview = page.frameLocator('iframe');
  await expect(preview.locator('#stage-meta')).toHaveText('Trailer 1 / 4');
  await expect(preview.locator('#stage-vote-info')).toBeHidden();
  await expect(preview.locator('#stage-guidance')).toHaveText('Runoff after trailers.');
  await page.getByRole('button',{name:'During voting'}).click();
  await expect(preview.locator('#stage-status')).toContainText('Voting open');
  await expect(preview.locator('#stage-vote-info')).toContainText('Rank the finalists');
  await page.getByRole('button',{name:'Skip trailer',exact:true}).click();
  await expect(preview.locator('#stage-meta')).toHaveText('Trailer 2 / 4');
  await page.getByRole('button',{name:'Main ballot overlay'}).click();
  await expect(page.getByRole('combobox',{name:'Overlay'})).toBeEnabled();
  await expect(preview.locator('#voting-overlay')).toBeVisible();
  expect(await (await request.get('/api/state')).json()).toEqual(original);
});

test('viewers see commands and a chat cue only while open, never a raw poll URL',async ({page,request}) => {
  const example = async stage => (await request.get('/api/showcase?mode=requests&stage='+stage)).json();
  const collecting = {...await example('collecting'),demo:false,chat:'connected'};
  const ballot = {...await example('voting'),demo:false,chat:'connected'};
  const [poll] = ballot.polls;
  let state = collecting;
  await page.route('https://**/*',route => route.abort());
  await page.route('**/api/overlay',route => route.fulfill({json:state}));
  await page.setViewportSize({width:640,height:1080});
  await page.goto('/overlay');
  const command = page.locator('#overlay-command');
  await expect(command).toContainText('!rqmovie');
  await expect(command).toContainText('!rqshow');
  for (const chat of ['reconnecting','busy']) {
    state = {...collecting,chat};
    await expect(page.locator('#editing-overlay')).toBeVisible();
    await expect(command).not.toBeVisible();
    state = collecting;
    await expect(command).toBeVisible();
  }
  state = {...collecting,phase:'reviewing'};
  await expect(page.locator('body')).not.toContainText('!rqmovie',{useInnerText:true});
  state = ballot;
  const action = page.locator('#vote-action');
  await expect(action).toBeVisible();
  await expect(page.locator('#voting-overlay')).toContainText(/chat/i,{useInnerText:true});
  await expect(page.locator('body')).not.toContainText(/dinkdonk\.mov|https?:\/\//i,{useInnerText:true});
  state = {...ballot,polls:[{...poll,endTime:Date.now()/1000-1}]};
  await expect(action).toBeHidden();
  await expect(page.locator('#voting-overlay')).toBeVisible();
});

test('showcase previews audience instructions and stage transitions without changing the round',async ({page,request}) => {
  const original = await (await request.get('/api/state')).json();
  await page.route('https://image.tmdb.org/**',route => route.abort());
  await page.setViewportSize({width:1366,height:768});
  await page.goto('/showcase');
  const preview = page.frameLocator('iframe');
  const more = page.getByRole('combobox',{name:'More stages'});
  const command = preview.locator('#overlay-command');
  await expect(command).toContainText('!rqmovie');
  await expect(command).toContainText('!rqshow');
  const stage = await page.locator('#showcase-stage').boundingBox();
  expect(stage.y + stage.height).toBeLessThanOrEqual(768);

  await more.selectOption('tv');
  await expect(command).toContainText('!rqshow');
  await expect(command).not.toContainText('!rqmovie');
  await more.selectOption('reconnecting');
  await expect(preview.locator('#editing-overlay')).toContainText('Waiting for DGG chat to reconnect.');
  await expect(command).toBeHidden();
  await more.selectOption('queue-busy');
  await expect(preview.locator('#editing-overlay')).toContainText('Wait for the queue to clear.');

  await page.getByRole('button',{name:'First ballot',exact:true}).click();
  await expect(preview.locator('#vote-action')).toContainText('Link in chat');
  await expect(preview.locator('body')).not.toContainText(/dinkdonk\.mov\/poll/i,{useInnerText:true});
  await more.selectOption('expired');
  await expect(preview.locator('#vote-phase')).toContainText('Voting closed · Counting votes');
  await expect(preview.locator('#vote-action')).toBeHidden();

  await page.getByRole('button',{name:'Blind Booking',exact:true}).click();
  await more.selectOption('reviewing');
  await expect(preview.locator('#blind-booking-stage')).toHaveText('Requests closed');
  await expect(preview.locator('#blind-booking-command')).toBeHidden();
  await page.getByRole('button',{name:'People’s Choice',exact:true}).click();
  await page.locator('#showcase-layout').selectOption('ribbon');
  await expect(preview.locator('#ribbon-command')).toContainText('!rqchoice');
  await more.selectOption('reviewing');
  await expect(preview.locator('#ribbon-stage')).toContainText('Signups closed');
  await expect(preview.locator('#ribbon-command')).toBeHidden();

  await page.getByRole('button',{name:'Marbles',exact:true}).click();
  await more.selectOption('reopened');
  await expect(preview.locator('#marbles-overlay-stage')).toContainText('Existing racers stay in');
  await expect(preview.locator('#marbles-overlay-command')).toBeVisible();
  await page.getByRole('button',{name:'Preparing the race',exact:true}).click();
  await expect(preview.locator('#marbles-overlay-stage')).toHaveText('Signups closed');
  await expect(preview.locator('#marbles-overlay-command')).toBeHidden();

  await page.getByRole('button',{name:'Head-to-head',exact:true}).click();
  await expect(preview.locator('#vote-action')).toContainText('Pick one');
  await expect(more).toBeHidden();
  expect(await (await request.get('/api/state')).json()).toEqual(original);
});
