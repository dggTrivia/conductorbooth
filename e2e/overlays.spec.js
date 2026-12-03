import {expect,test} from '@playwright/test';

test.beforeEach(async ({page}) => {
  await page.context().route('https://image.tmdb.org/**',route => route.abort());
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
