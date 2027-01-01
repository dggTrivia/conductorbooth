import {expect,test} from '@playwright/test';

test('showcase keeps race type, rush, layout and full ballot in sync',async ({page}) => {
  await page.route('https://**/*',route => route.abort());
  await page.goto('/showcase?demo=marbles');
  const preview = page.frameLocator('iframe');
  const select = id => page.locator('[data-action="'+id+'"]').click();
  await select('titles');
  await select('closed');
  await expect(preview.locator('#overlay-stage')).toHaveText('Requests closed');
  await select('marbles');
  await expect(preview.locator('#marbles-overlay-count')).toHaveText('5');
  await page.locator('#showcase-more').selectOption('reopened');
  await select('rush');
  await select('already-in');
  await select('one');
  await expect(page.locator('[data-action="rush"]')).toHaveText('Stop rush');
  await expect(preview.locator('#marbles-overlay-stage')).toContainText('Existing racers stay in');
  await expect(preview.locator('#marbles-already-in')).toBeVisible();
  await select('last-call');
  await expect(preview.locator('#marbles-overlay-stage')).toContainText('Last call');
  await page.locator('#showcase-layout').selectOption('ribbon');
  await page.locator('[data-mode="people"]').click();
  await page.locator('#showcase-more').selectOption('limit');
  await expect(preview.locator('#ribbon-stage')).toContainText(/full/i);
  await expect(preview.locator('#ribbon-command')).toBeHidden();
  await select('ballot');
  await expect(preview.locator('#vote-options .vote-option')).toHaveCount(10);
  await select('wheel');
  await expect(page.locator('#showcase-layout')).toHaveValue('1080p');
  await select('signup');
  await expect(page.locator('#showcase-layout')).toHaveValue('ribbon');
  await page.reload();
  await expect(page.locator('#showcase-layout')).toHaveValue('ribbon');
});

test('Glass keeps burst confirmations and closes a searchable 200-racer roster on last call',async ({page,request,baseURL}) => {
  const state = async () => (await request.get('/api/state')).json();
  const act = async data => {
    const response = await request.post('/api/action',{headers:{Origin:baseURL},data});
    expect(response.ok(),await response.text()).toBeTruthy();
  };
  const {rules} = await state();
  try {
    await act({action:'start-demo',rules:{...rules,marblesMode:'play'}});
    for (let i=0;i<40;i++) await act({action:'add-demo-five'});
    await page.goto('/');
    const list = page.locator('#named-choice-list');
    await expect(list.locator('li')).toHaveCount(200);
    expect(await list.evaluate(node => node.clientHeight)).toBeLessThanOrEqual(420);
    await page.locator('#roster-search').fill('@demoracer002');
    await expect(list.locator('li:visible')).toHaveCount(1);
    const overlay = await page.context().newPage();
    await overlay.setViewportSize({width:640,height:1080});
    await overlay.goto('/overlay?style=glass');
    await expect(overlay.locator('#marbles-overlay-count')).toHaveText('200');
    const repeat = overlay.locator('#marbles-already-in');
    for (const username of ['DemoRacer001','DemoRacer002']) await act({action:'demo-chat',username,command:'!play'});
    await expect(repeat).toContainText('DemoRacer001');
    await expect(repeat).toContainText('DemoRacer002');
    await list.locator('li:visible button').click();
    await expect(repeat).not.toContainText('DemoRacer002');
    await expect(page.locator('#roster-search')).toHaveValue('@demoracer002');
    await page.locator('[data-last-call="30"]').click();
    await expect(page.locator('#cancel-last-call')).toBeVisible();
    await page.locator('#cancel-last-call').click();
    await expect(page.locator('[data-last-call="15"]')).toBeVisible();
    await act({action:'demo-chat',username:'NewPlayer',command:'!play'});
    await page.locator('[data-last-call="15"]').click();
    await expect(overlay.locator('body')).toContainText(/last call|clos(es|ing) in/i,{useInnerText:true});
    await expect(overlay.locator('#marbles-overlay-stage')).toHaveText('Signups closed',{timeout:21000});
    await expect(overlay.locator('#marbles-overlay-lineup')).toBeHidden();
    await page.locator('#publish').click();
    await expect(overlay.locator('#marbles-overlay-guidance')).toHaveText('Preparing the race');
    const names = (await (await request.get('/api/marbles.csv')).text()).trim().split(/\r?\n/);
    expect(new Set(names).size).toBe(200);
    expect(names).toContain('NewPlayer');
  } finally {
    if ((await state()).demo) await act({action:'stop'});
  }
});
