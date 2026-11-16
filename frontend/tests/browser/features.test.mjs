import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { createServer } from 'vite';

let server;
let browser;
let base;
before(async () => {
 server = await createServer({ server: { host: '127.0.0.1', port: 0, strictPort: false } });
 await server.listen();
 base = server.resolvedUrls.local[0].replace(/\/$/, '');
 browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); await server?.close(); });
async function fixture(options = {}, count = 100) {
 const context = await browser.newContext({ viewport: { width: 920, height: 700 }, reducedMotion: 'reduce', ...options });
 const page = await context.newPage();
 const errors = [];
 page.on('pageerror', error => errors.push(error.message));
 await page.goto(`${base}/tests/fixtures/feature-check.html?count=${count}`);
 await page.waitForFunction(() => window.featureFixture?.ready);
 await page.evaluate(() => document.fonts.ready);
 await page.waitForFunction(value => document.querySelectorAll('.task-row').length === value, count);
 return { context, page, errors };
}
test('Japanese default, live language change, persistence, user content and errors', async () => {
 const { context, page, errors } = await fixture();
 try {
  assert.equal(await page.locator('html').getAttribute('lang'), 'ja');
  assert.equal(await page.locator('[data-task-id="fixture-0"] .task-title').innerText(), 'Настройки');
  await page.locator('[data-view="settings"]').click();
  for (const [lang, heading] of [['ru', 'НАСТРОЙКИ.'], ['en', 'SETTINGS.'], ['ja', '設定.']]) {
   await page.locator('[data-language-select]').selectOption(lang);
   await page.waitForFunction(value => document.documentElement.lang === value, lang);
   assert.equal(await page.locator('h1').innerText(), heading);
   const text = await page.locator('main').innerText();
   if (lang !== 'ru') assert.ok(!/[А-Яа-яЁё]/.test(text.replace('Русский', '')), text);
  }
  await page.locator('[data-language-select]').selectOption('en');
  await page.reload(); await page.waitForFunction(() => window.featureFixture?.ready);
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  await page.locator('[data-view="settings"]').click();
  await page.evaluate(() => window.featureFixture.setDisplayError(true));
  await page.locator('[data-language-select]').selectOption('ru');
  await page.waitForFunction(() => document.querySelector('[data-settings-error]').textContent.includes('Could not save'));
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  assert.equal(await page.locator('[data-language-select]').inputValue(), 'en');
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
});
test('settings synchronize with the overlay, including existing timer controls', async () => {
 const { context, page, errors } = await fixture();
 try {
  const overlay = await context.newPage();
  await overlay.goto(`${base}/tests/fixtures/feature-check.html?window=overlay&running=1`);
  await overlay.waitForFunction(() => window.featureFixture?.ready);
  await page.locator('[data-view="settings"]').click();
  await page.locator('[data-language-select]').selectOption('en');
  await page.locator('[data-high-contrast]').check();
  await overlay.waitForFunction(() => document.documentElement.lang === 'en' && document.documentElement.dataset.contrast === 'high');
  await overlay.waitForFunction(() => document.querySelector('[data-timer-action="pause"]')?.getAttribute('aria-label') === 'Pause');
  assert.equal(await overlay.locator('[data-overlay-open]').innerText(), 'Open list');
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
});
test('contrast, forced colors, responsive language layouts and 200 percent zoom', async () => {
 const { context, page, errors } = await fixture();
 try {
  await page.locator('[data-view="settings"]').click();
  await page.locator('[data-high-contrast]').check();
  for (const theme of ['light', 'dark']) {
   await page.waitForFunction(() => !document.querySelector('[data-high-contrast]').disabled);
   await page.locator('[data-theme-select]').selectOption(theme);
   await page.waitForFunction(value => document.documentElement.dataset.themeMode === value, theme);
   await page.waitForFunction(value => getComputedStyle(document.querySelector('main')).color === value, theme === 'light' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)');
   const color = await page.locator('main').evaluate(el => getComputedStyle(el).color);
   assert.equal(color, theme === 'light' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)');
   const scan = await new AxeBuilder({ page }).analyze();
   assert.deepEqual(scan.violations.map(v => v.id), []);
  }
  for (const lang of ['ja', 'ru', 'en']) {
   await page.locator('[data-language-select]').selectOption(lang);
   await page.setViewportSize({ width: 360, height: 480 });
   await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth);
   await page.setViewportSize({ width: 920, height: 700 });
   await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
   await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth);
   await page.evaluate(() => { document.documentElement.style.zoom = ''; });
  }
  await page.emulateMedia({ forcedColors: 'active' });
  assert.equal(await page.locator('main').evaluate(el => getComputedStyle(el).forcedColorAdjust), 'auto');
  assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id), []);
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
});
test('semantic screens, named dialogs, cancel focus and stable timer announcements', async () => {
 const { context, page, errors } = await fixture();
 try {
  for (const view of ['settings', 'history', 'today', 'timers']) {
   await page.locator(`[data-view="${view}"]`).click();
   await page.waitForTimeout(60);
   assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id), [], view);
  }
  await page.locator('[data-timer-action="start"]').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-timer-action') === 'pause');
  const status = await page.locator('#app-status').innerText();
  assert.equal(status, 'タイマーを開始しました');
  await page.waitForTimeout(1200);
  assert.equal(await page.locator('#app-status').innerText(), status);
  assert.equal(await page.locator('#app').getAttribute('aria-live'), null);
  await page.locator('[data-add-timer]').first().click();
  assert.ok(await page.locator('dialog').getAttribute('aria-labelledby'));
  assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id), []);
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('[data-add-timer]').first().evaluate(el => el === document.activeElement));
  await page.locator('[data-view="settings"]').click();
  await page.locator('[data-clear-data="tasks"]').click();
  assert.ok(await page.locator('[data-clear-cancel]').evaluate(el => el === document.activeElement));
  assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id), []);
  await page.keyboard.press('Escape');
  for (const url of ['https://taskmaster339.github.io/', 'https://github.com/TAskMAster339/taskMaster']) {
   await page.locator(`a[data-about-link][href="${url}"]`).click();
  }
  assert.equal(await page.evaluate(() => window.featureFixture.calls.filter(c => c.command === 'open_about_link').length), 2);
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
});

test('reminder preserves list position and focus beyond the first batch', async () => {
 const { context, page, errors } = await fixture();
 try {
  const last = page.locator('[data-edit-reminder="fixture-99"]');
  await last.scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const before = await page.locator('.task-list').evaluate(el => el.scrollTop);
  assert.ok(before > 1000);
  await last.click();
  await page.locator('[data-reminder-dialog]').waitFor({ state: 'visible' });
  assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id), []);
  await page.locator('[data-close-reminder]').click();
  await page.waitForFunction(() => document.querySelectorAll('.task-row').length === 100);
  const position = await page.locator('.task-list').evaluate(el => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight }));
  assert.ok(Math.abs(position.top - Math.min(before, position.max)) <= 1);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-edit-reminder')), 'fixture-99');
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
});

for (const count of [100, 5000]) test(`reminder save, clear, Escape, failure and missing task with ${count} rows`, async () => {
 const { context, page, errors } = await fixture({}, count);
 try {
  const id = `fixture-${count - 1}`;
  const button = () => page.locator(`[data-edit-reminder="${id}"]`);
  await button().scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const top = await page.locator('.task-list').evaluate(el => el.scrollTop);
  const assertPosition = async () => {
   await page.waitForFunction(value => document.querySelectorAll('.task-row').length === value, count);
   const actual = await page.locator('.task-list').evaluate(el => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight }));
   assert.ok(Math.abs(actual.top - Math.min(top, actual.max)) <= 1, JSON.stringify({ top, actual }));
   assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-edit-reminder')), id);
  };
  await button().click(); await page.keyboard.press('Escape'); await assertPosition();
  await button().click(); await page.locator('#reminder-time').fill('23:59');
  await page.locator('[data-reminder-form] button[type="submit"]').click();
  await page.locator('[data-reminder-dialog]').waitFor({ state: 'detached' });
  await assertPosition();
  assert.equal(await button().locator('time').count(), 1);
  await button().click(); await page.locator('[data-clear-reminder]').click();
  await page.locator('[data-reminder-dialog]').waitFor({ state: 'detached' });
  await assertPosition(); assert.equal(await button().locator('time').count(), 0);
  await page.evaluate(() => window.featureFixture.setReminderError(true));
  await button().click(); await page.locator('#reminder-time').fill('22:22');
  await page.locator('[data-reminder-form] button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('#reminder-time')?.getAttribute('aria-invalid') === 'true');
  assert.equal(await page.locator('#reminder-time').inputValue(), '22:22');
  assert.ok(await page.locator('[data-reminder-dialog]').isVisible());
  await page.locator('[data-close-reminder]').click(); await assertPosition();
  assert.equal(await page.evaluate(() => window.featureFixture.calls.filter(c => c.command === 'set_task_reminder').length), 2);
  await button().click();
  await page.evaluate(id => window.featureFixture.removeTask(id), id);
  await page.locator('[data-reminder-dialog]').waitFor({ state: 'detached' });
  await page.waitForFunction(value => document.querySelectorAll('.task-row').length === value, count - 1);
  assert.ok(await page.evaluate(() => document.activeElement?.classList.contains('task-list')));
  assert.ok(await page.locator('.task-list').evaluate(el => el.scrollTop > 1000));
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
});

test('new scroll input cancels deferred reminder restoration', async () => {
 const { context, page, errors } = await fixture({}, 5000);
 try {
  await page.locator('[data-edit-reminder="fixture-4999"]').scrollIntoViewIfNeeded();
  await page.locator('[data-edit-reminder="fixture-4999"]').click();
  await page.evaluate(async () => {
   await window.featureFixture.removeTask('fixture-4999');
   await new Promise(requestAnimationFrame);
   const list = document.querySelector('.task-list');
   list.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -1000 }));
   list.scrollTop = 0;
  });
  await page.waitForFunction(() => document.querySelectorAll('.task-row').length === 4999);
  assert.equal(await page.locator('.task-list').evaluate(el => el.scrollTop), 0);
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
});

test('data actions remain readable in normal light and dark themes', async () => {
 const { context, page, errors } = await fixture();
 try {
  await page.locator('[data-view="settings"]').click();
  for (const theme of ['light', 'dark']) {
   await page.locator('[data-theme-select]').selectOption(theme);
   await page.waitForFunction(value => document.documentElement.dataset.theme === value, theme);
   await page.locator('[data-clear-data="tasks"]').scrollIntoViewIfNeeded();
   const scan = await new AxeBuilder({ page }).include('[data-clear-data]').withRules(['color-contrast']).analyze();
   assert.deepEqual(scan.violations.map(v => ({ id: v.id, targets: v.nodes.map(n => n.target) })), [], theme);
  }
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
});

test('clearing tasks keeps display settings and timers', async () => {
 const { context, page, errors } = await fixture();
 try {
  await page.locator('[data-view="settings"]').click();
  await page.locator('[data-language-select]').selectOption('en');
  await page.waitForFunction(() => document.documentElement.lang === 'en' && !document.querySelector('[data-high-contrast]').disabled);
  await page.locator('[data-clear-data="tasks"]').click();
  assert.match(await page.locator('#clear-description').innerText(), /existing backups are kept/);
  await page.locator('[data-clear-dialog] button[type="submit"]').click();
  await page.locator('[data-clear-dialog]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  await page.locator('[data-view="timers"]').click();
  assert.equal(await page.locator('[data-timer-card]').count(), 1);
  await page.locator('[data-view="today"]').click();
  assert.equal(await page.locator('.task-row').count(), 0);
  assert.equal(await page.evaluate(() => window.featureFixture.resetRequested), false);
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
});

test('full reset confirms backup deletion, works with an unavailable DB, and only restarts after success', async () => {
 const { context, page, errors } = await fixture();
 try {
  await page.locator('[data-view="settings"]').click();
  await page.locator('[data-language-select]').selectOption('en');
  await page.waitForFunction(() => document.documentElement.lang === 'en' && !document.querySelector('[data-high-contrast]').disabled);
  await page.locator('[data-clear-data="allData"]').click();
  assert.ok(await page.locator('[data-clear-cancel]').evaluate(el => el === document.activeElement));
  const copy = await page.locator('#clear-description').innerText();
  for (const word of ['settings', 'logs', 'backups', 'restart', 'disabled']) assert.ok(copy.includes(word), copy);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.featureFixture.calls.filter(c => c.command === 'clear_user_data').length), 0);
  await page.evaluate(() => window.featureFixture.setDatabaseError(true));
  await page.waitForFunction(() => document.querySelector('[data-clear-data="tasks"]').disabled);
  assert.equal(await page.locator('[data-clear-data="allData"]').isDisabled(), false);
  await page.locator('[data-clear-data="allData"]').click();
  assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id), []);
  await page.evaluate(() => window.featureFixture.setResetError(true));
  await page.locator('[data-clear-dialog] button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('[data-clear-error]').textContent.includes('Could not prepare'));
  assert.equal(await page.evaluate(() => window.featureFixture.resetRequested), false);
  assert.equal(await page.locator('[data-clear-dialog] button[type="submit"]').isDisabled(), false);
  await page.evaluate(() => window.featureFixture.setResetError(false));
  await page.locator('[data-clear-dialog] button[type="submit"]').click();
  await page.waitForFunction(() => document.querySelector('[data-clear-status]').textContent === 'Restarting…');
  assert.equal(await page.evaluate(() => window.featureFixture.resetRequested), true);
  assert.equal(await page.locator('[data-clear-error]').innerText(), '');
  assert.equal(await page.locator('[data-clear-dialog] button[type="submit"]').isDisabled(), true);
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
});


test('5000-task performance fixture renders and switches views without errors', async () => {
 const page = await browser.newPage();
 try {
  await page.goto(`${base}/tests/performance/ui-check.html?count=5000`);
  await page.waitForSelector('pre');
  const result = JSON.parse(await page.locator('pre').innerText());
  assert.equal(result.renderedRows, 5000);
  assert.deepEqual(result.errors, []);
  console.log('5000-task timings:', JSON.stringify(result));
 } finally { await page.close(); }
});

test('capture stable visual reference', { skip: !process.env.TASKMASTER_VISUAL_DIR }, async () => {
 const { mkdir } = await import('node:fs/promises');
 const directory = process.env.TASKMASTER_VISUAL_DIR;
 await mkdir(directory, { recursive: true });
 const { context, page } = await fixture({}, 100);
 try {
  await page.clock.setFixedTime(new Date('2026-11-03T12:00:00+03:00'));
  for (const theme of ['light', 'dark']) {
   await page.locator('[data-view="settings"]').click();
   await page.locator('[data-theme-select]').selectOption(theme);
   for (const view of ['today', 'history', 'timers', 'settings']) {
    await page.locator(`[data-view="${view}"]`).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${directory}/${theme}-${view}.png`, animations: 'disabled' });
   }
  }
 } finally { await context.close(); }
});

test('Linux exposes desktop integration controls and reports an unavailable tray', async () => {
 const { context, page, errors } = await fixture();
 try {
  await page.goto(`${base}/tests/fixtures/feature-check.html?linux`);
  await page.waitForFunction(() => window.featureFixture?.ready);
  await page.locator('[data-view="settings"]').click();
  await page.locator('[data-language-select]').selectOption('en');
  await page.getByText('Start at sign-in').waitFor();
  assert.equal(await page.locator('[data-open-notification-settings]').count(), 0);
  assert.equal(await page.locator('[data-shortcut-form="overlay"]').count(), 0);
  assert.equal(await page.locator('code.overlay-shortcut-command').textContent(), 'taskmaster --toggle-overlay');
  const hide = page.getByRole('button', { name: 'Minimize to tray' });
  await hide.click();
  await page.getByText('Could not minimize to the system tray.').waitFor();
  await page.evaluate(() => window.featureFixture.setTrayAvailable(true));
  await hide.click();
  await page.waitForFunction(() => document.querySelector('[data-tray-status]').textContent === '');
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
});

test('Linux overlay can lock and unlock its position', async () => {
 const { context, page, errors } = await fixture();
 try {
  await page.goto(`${base}/tests/fixtures/feature-check.html?window=overlay&linux&running=1`);
  const pin = page.locator('[data-overlay-pin]');
  await pin.waitFor();
  assert.equal(await pin.getAttribute('aria-label'), 'オーバーレイの位置を固定');
  await pin.click();
  await page.locator('[data-overlay-pin].is-pinned').waitFor();
  await pin.click();
  await page.locator('[data-overlay-pin]:not(.is-pinned)').waitFor();
  assert.deepEqual(await page.evaluate(() => window.featureFixture.calls.filter(call => call.command === 'set_overlay_pinned').map(call => call.args.pinned)), [true, false]);
  assert.deepEqual(errors, []);
 } finally { await context.close(); }
});

test('a hidden timer returns to the overlay on restart or resume', async () => {
 const context = await browser.newContext();
 const page = await context.newPage();
 try {
  await page.goto(`${base}/tests/fixtures/feature-check.html?window=overlay&running=1`);
  await page.waitForFunction(() => window.featureFixture?.ready);
  const card = page.locator('[data-timer-card="fixture-timer"]');
  await card.locator('[data-hide-overlay-timer]').click();
  await card.waitFor({ state: 'detached', timeout: 3000 });
  assert.equal(await page.evaluate(async () => (await window.__TAURI_INTERNALS__.invoke('list_timers'))[0].status), 'running');

  // A reset and start in the main window can both occur between overlay polls.
  await page.evaluate(async () => {
   const invoke = window.__TAURI_INTERNALS__.invoke;
   await invoke('reset_timer', { id: 'fixture-timer' });
   await invoke('start_timer', { id: 'fixture-timer' });
  });
  await card.waitFor({ timeout: 3000 });

  // Resume while the hide animation still has a pending callback.
  await card.locator('[data-hide-overlay-timer]').click();
  await card.and(page.locator('.is-evaporating')).waitFor({ timeout: 1000 });
  await page.evaluate(async () => {
   const invoke = window.__TAURI_INTERNALS__.invoke;
   await invoke('pause_timer', { id: 'fixture-timer' });
   await invoke('start_timer', { id: 'fixture-timer' });
  });
  await card.and(page.locator(':not(.is-evaporating)')).waitFor({ timeout: 3000 });
  const callIndex = await page.evaluate(() => window.featureFixture.calls.length);
  await page.waitForFunction(index => window.featureFixture.calls.slice(index).filter(call => call.command === 'list_timers').length >= 3, callIndex, { timeout: 3000 });
  assert.equal(await card.count(), 1);
 } finally { await context.close(); }
});
