'use strict';

const path = require('path');
const { pathToFileURL } = require('url');
const { launchChromium } = require('./helpers/chromium');

const fixture = pathToFileURL(path.resolve(__dirname, '../../qa/notifications.html')).href;
let browser, page;
beforeAll(async () => { browser = await launchChromium(); });
beforeEach(async () => {
  page = await browser.newPage();
  page.setDefaultTimeout(2500);
  await page.goto(fixture + '?filter=unread');
  await page.waitForSelector('.lana-stack-toggle');
});
afterEach(async () => { await page.close(); });
afterAll(async () => { await browser.close(); });

test('clicking the face expands without reading, and opening a member uses its own destination', async () => {
  await page.evaluate(() => {
    window.read = [];
    window.api.markNotificationRead = async id => window.read.push(id);
    window.Lex.Nav = { go: href => { window.opened = href; } };
    samples[2].action_url = '/matters/3';
  });
  const stack = page.locator('.lana-stack').first();
  await stack.click({position: {x: 70, y: 32}});
  expect(await stack.locator('.lana-stack-heading').textContent()).toBe('3 notifications, 2 unread');
  expect(await page.evaluate(() => window.read)).toEqual([]);
  await page.locator('[data-notification-id="3"]').click();
  expect(await page.evaluate(() => [window.read, window.opened])).toEqual([['3'], 'workspace-details.html?id=3']);
});

test('pagination retains expanded groups and treats titles as text', async () => {
  await page.evaluate(() => {
    const list = document.querySelector('.notif-list');
    const more = () => LanaNotifications.render(list,
      [...samples, {type:'comment_mention', id:'more', title:'<img src=x>'}], () => {});
    LanaNotifications.render(list, samples, () => {}, more);
  });
  await page.locator('.lana-stack-toggle').first().press('Enter');
  await page.locator('.lana-notice-more').click();
  const added = page.locator('[data-notification-id="more"]');
  expect(await added.isVisible()).toBe(true);
  expect(await added.locator('.lana-notice-title').textContent()).toBe('<img src=x>');
  expect(await added.locator('img').count()).toBe(0);
});

test.each([true, false])('respects muted types and deduplicates grouped delivery when focused=%s', async focused => {
  const result = await page.evaluate(async active => {
    const native = [];
    window.Notification = class {
      static permission = 'granted';
      constructor(title, options) { native.push(options); }
    };
    document.hasFocus = () => active;
    api.getNotificationPreferences = async () => ({
      preferences: { notification_types: { document_shared: { push: false } } }
    });
    api.getNotifications = async () => ({notifications: samples.slice(0, 3)});
    for (let i = 0; i < 2; i++) {
      DesktopNotifications.handleUnreadCount(0);
      DesktopNotifications.handleUnreadCount(3);
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    const tray = document.querySelector('.lana-toast-tray');
    const count = tray?.querySelector('.lana-stack-label')?.textContent;
    const titles = [...document.querySelectorAll('.lex-toast .lana-notice-title')].map(t => t.textContent);
    tray?.querySelector('.lana-stack-clear')?.click();
    return { native, count, titles, remaining: document.querySelectorAll('.lex-toast').length, read: samples[0].read };
  }, focused);
  expect(result.remaining).toBe(0);
  expect(result.read).toBe(false);
  if (focused) {
    expect(result.native).toEqual([]);
    expect(result.titles).toEqual(['Maya Chen mentioned you', 'Sam Rivera mentioned you']);
    expect(result.count).toBe('2');
  } else {
    expect(result.titles).toEqual([]);
    expect(result.native).toHaveLength(1);
    expect(result.native[0].body).toContain('+1 more');
    expect(result.native[0].data.action_url).toBe('notifications.html');
  }
});

test.each([true, false])('without OS permission, in-app popups still show and no OS banner is made (focused=%s)', async focused => {
  const result = await page.evaluate(async active => {
    const native = [];
    window.Notification = class {
      static permission = 'denied';
      constructor(title, options) { native.push(options); }
    };
    document.hasFocus = () => active;
    api.getNotificationPreferences = async () => ({ preferences: {} });
    api.getNotifications = async () => ({notifications: samples.slice(0, 1)});
    DesktopNotifications.handleUnreadCount(0);
    DesktopNotifications.handleUnreadCount(1);
    await new Promise(resolve => setTimeout(resolve, 0));
    const titles = [...document.querySelectorAll('.lex-toast .lana-notice-title')].map(t => t.textContent);
    return { native, titles };
  }, focused);
  expect(result.native).toEqual([]);
  expect(result.titles).toEqual(focused ? ['Maya Chen mentioned you'] : []);
});

test('a bell link that maps to no page opens nothing', async () => {
  const targets = await page.evaluate(() => [
    LanaNotifications.resolveTarget({ action_url: '/approvals' }),
    LanaNotifications.resolveTarget({ action_url: '/approval-detail.html?id=7' })
  ]);
  expect(targets).toEqual([null, 'approval-detail.html?id=7']);
});

test('transient messages preserve individual actions, pause on focus and expire independently', async () => {
  await page.clock.install();
  await page.evaluate(() => {
    Lex.Toast.info('A', { duration: 0, groupKey: 'save', action: {label:'Undo', onClick: () => { window.undone = true; }} });
    Lex.Toast.info('B', { duration: 1000, groupKey:'save' });
    document.querySelector('.lana-toast-tray .lana-stack-toggle').focus();
  });
  await page.clock.fastForward(2000);
  expect(await page.locator('.lex-toast').count()).toBe(2);
  await page.keyboard.press('Enter');
  await page.evaluate(() => document.activeElement.blur());
  await page.clock.fastForward(1100);
  expect(await page.locator('.lex-toast').count()).toBe(1);
  await page.locator('.lex-toast-action').click();
  expect(await page.evaluate(() => window.undone)).toBe(true);
  expect(await page.locator('.lex-toast').count()).toBe(0);
});

test('history removes only the selected unread member and preserves the remaining count', async () => {
  await page.evaluate(() => {
    document.body.insertAdjacentHTML('beforeend',
      '<div id="notificationsState"></div><div id="notificationsList"></div>' +
      '<div id="notificationsCount"></div><button data-notifications-mark-all></button>');
    api.getNotifications = async () => ({ notifications: samples.slice(0, 4), unread_count: 4 });
  });
  await page.addScriptTag({path: path.resolve(__dirname, '../../src/js/pages/notifications-page.js')});
  await page.evaluate(() => {
    document.querySelector('#notificationsList .lana-stack-toggle').click();
    document.querySelector('#notificationsList [data-notification-id="3"]').click();
  });
  expect(await page.locator('#notificationsCount').textContent()).toBe('3 notifications shown');
  expect(await page.locator('#notificationsList [data-notification-id="3"]').count()).toBe(0);
  expect(await page.locator('#notificationsList .lana-notice-unread').count()).toBe(3);
  await page.evaluate(() => document.querySelector('[data-notifications-mark-all]').click());
  expect(await page.locator('#notificationsList .lana-stack').count()).toBe(0);
});

test('records whose links name different matters never share a stack', async () => {
  const keys = await page.evaluate(() => [
    { type: 'document_shared', action_url: 'file-editor.html?id=d1&matter_id=m1' },
    { type: 'document_shared', action_url: 'file-editor.html?id=d2&matter_id=m2' },
    { type: 'document_shared', action_url: 'file-editor.html?id=d3&matter_id=m1' }
  ].map(n => LanaNotifications.key(n)));
  expect(keys[0]).not.toBe(keys[1]);
  expect(keys[0]).toBe(keys[2]);
});
