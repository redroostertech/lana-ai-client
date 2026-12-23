'use strict';

/**
 * The account menus come from one builder (LexApp.buildUserMenuItems):
 * the shell sidebar drawer, the topbar settings menu and the sub-app footer
 * helper (sidebar-footer-hydrate.js) all show the same items in the same
 * order. Firm Handbook sits in it for every org member; Data Connectors and
 * Administration only for admins; Plan and billing only on LANA One.
 */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'js', rel), 'utf8');

function loadWindow(options) {
  const dom = new JSDOM('<!doctype html><body></body>', {
    url: 'http://localhost/src/voice/index.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const w = dom.window;
  if (options && options.user) w.localStorage.setItem('user', JSON.stringify(options.user));
  if (options && options.electronConfig) {
    w.electronAPI = { getConfig: () => Promise.resolve(options.electronConfig) };
  }
  ['lex/lex.core.js', 'lex/lex.icons.js', 'lex/components/layout/lex-app.js', 'sidebar-footer-hydrate.js']
    .forEach((rel) => w.eval(read(rel)));
  return w;
}

function loadLexApp() {
  return loadWindow().customElements.get('lex-app');
}

const ids = (items) => items.filter((item) => item.id).map((item) => item.id);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const CANONICAL = ['admin', 'connectors', 'firm-handbook', 'billing', 'settings', 'help', 'tour', 'signout'];
function expectedIds(showAdmin, isLanaOne) {
  return CANONICAL.filter((id) => {
    if (id === 'admin' || id === 'connectors') return showAdmin;
    if (id === 'billing') return isLanaOne;
    return true;
  });
}

const COMBOS = [
  [false, false], [false, true], [true, false], [true, true]
];

describe('lex-app account menus include Firm Handbook', () => {
  const LexApp = loadLexApp();

  test('a member sees it before Settings, with no admin entries', () => {
    const items = LexApp.buildUserMenuItems({ showAdmin: false, isLanaOne: false });
    const order = ids(items);
    expect(order).not.toContain('admin');
    expect(order).not.toContain('connectors');
    expect(order.indexOf('firm-handbook')).toBeGreaterThan(-1);
    expect(order.indexOf('firm-handbook')).toBeLessThan(order.indexOf('settings'));
    const item = items.find((entry) => entry.id === 'firm-handbook');
    expect(item).toEqual({ id: 'firm-handbook', label: 'Firm Handbook', icon: 'book-open', href: 'firm-handbook.html' });
  });

  test('an admin sees it right after Data Connectors', () => {
    const order = ids(LexApp.buildUserMenuItems({ showAdmin: true, isLanaOne: false }));
    expect(order.slice(0, 3)).toEqual(['admin', 'connectors', 'firm-handbook']);
  });

  test('on LANA One it still comes before Plan and billing and Settings', () => {
    const order = ids(LexApp.buildUserMenuItems({ showAdmin: false, isLanaOne: true }));
    expect(order.indexOf('firm-handbook')).toBeLessThan(order.indexOf('billing'));
    expect(order.indexOf('billing')).toBeLessThan(order.indexOf('settings'));
  });
});

describe('one canonical account menu', () => {
  const LexApp = loadLexApp();

  test.each(COMBOS)('shell menu for admin=%s, LANA One=%s is the canonical list in order', (showAdmin, isLanaOne) => {
    expect(ids(LexApp.buildUserMenuItems({ showAdmin, isLanaOne }))).toEqual(expectedIds(showAdmin, isLanaOne));
  });

  // Michael, 2026-12-17: Profile and Settings both opened Settings, so Settings is
  // the one entry (it opens on Profile first). Personalization is not its own item.
  test('Settings is the single entry to Settings: no Profile item, no Personalization item', () => {
    const items = LexApp.buildUserMenuItems({ showAdmin: true, isLanaOne: true });
    expect(ids(items)).not.toContain('profile');
    expect(items.filter((item) => /settings-v2\.html(#profile)?$/.test(item.href || '')).map((item) => item.label)).toEqual(['Settings']);
    expect(ids(items)).not.toContain('personalization');
  });

  test('a path prefix is applied to every link', () => {
    const items = LexApp.buildUserMenuItems({ showAdmin: true, isLanaOne: true, pathPrefix: '../' });
    const linked = items.filter((item) => item.href);
    expect(linked.length).toBe(items.length - 1);
    linked.forEach((item) => expect(item.href.indexOf('../')).toBe(0));
    expect(items.find((item) => item.id === 'signout')).toEqual({ id: 'signout', label: 'Sign Out', icon: 'log-out', action: 'signout', danger: true });
  });

  test.each(COMBOS)('topbar menu for admin=%s, LANA One=%s derives from the same list', (showAdmin, isLanaOne) => {
    const topbar = LexApp.buildTopbarMenuItems({ showAdmin, isLanaOne, pathPrefix: '../' });
    const user = LexApp.buildUserMenuItems({ showAdmin, isLanaOne, pathPrefix: '../' });
    const links = user.filter((item) => item.id !== 'signout')
      .map((item) => ({ id: item.id, label: item.label, icon: item.icon, href: item.href }));
    expect(topbar).toEqual(links.concat([
      { divider: true },
      { id: 'logout', label: 'Sign out', icon: 'log-out', variant: 'danger' }
    ]));
  });

  test('a menu link is navigated by its page path with the prefix removed', () => {
    expect(LexApp.menuNavPath('../settings-v2.html#profile', '../')).toBe('settings-v2.html#profile');
    expect(LexApp.menuNavPath('admin/index.html', '')).toBe('admin/index.html');
  });
});

describe('the sub-app footer helper uses the same builder', () => {
  const member = { email: 'member@example.test', role_name: 'user' };
  const admin = { email: 'admin@example.test', role_name: 'org_admin' };

  test.each(COMBOS)('admin=%s, LANA One=%s: same items as the shell, with the prefix', async (showAdmin, isLanaOne) => {
    const w = loadWindow({
      user: showAdmin ? admin : member,
      electronConfig: isLanaOne ? { isLanaOne: true } : { isLanaOne: false }
    });
    const sidebar = {};
    w.LanaSidebarFooter.hydrate(sidebar, { pathPrefix: '../' });
    await flush();
    await flush();
    const LexApp = w.customElements.get('lex-app');
    expect(sidebar.userMenuItems).toEqual(LexApp.buildUserMenuItems({ showAdmin, isLanaOne, pathPrefix: '../' }));
    expect(ids(sidebar.userMenuItems)).toEqual(expectedIds(showAdmin, isLanaOne));
    sidebar.userMenuItems.filter((item) => item.href).forEach((item) => expect(item.href.indexOf('../')).toBe(0));
  });

  test('a non-admin never gets Data Connectors or Administration', async () => {
    const w = loadWindow({ user: member, electronConfig: { isLanaOne: true } });
    const sidebar = {};
    w.LanaSidebarFooter.hydrate(sidebar, { pathPrefix: '../' });
    await flush();
    expect(ids(sidebar.userMenuItems)).not.toContain('connectors');
    expect(ids(sidebar.userMenuItems)).not.toContain('admin');
  });

  test('with no edition source, Plan and billing stays hidden', async () => {
    const w = loadWindow({ user: admin });
    const sidebar = {};
    w.LanaSidebarFooter.hydrate(sidebar, { pathPrefix: '../' });
    await flush();
    expect(ids(sidebar.userMenuItems)).not.toContain('billing');
  });
});
