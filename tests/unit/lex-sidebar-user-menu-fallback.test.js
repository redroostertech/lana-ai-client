/**
 * lex-sidebar's account drawer shows only what the shell's one menu builder
 * (LexApp.buildUserMenuItems) gives it. Before that is set it shows no items,
 * never a built-in default (the old default listed Data Connectors for
 * everyone, which non-admins cannot open).
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const SRC = path.join(__dirname, '../../src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

function loadSidebar() {
  const dom = new JSDOM('<!doctype html><html><head></head><body><lex-sidebar></lex-sidebar></body></html>', {
    url: 'http://localhost/dashboard.html', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole()
  });
  ['js/lex/lex.core.js', 'js/lex/lex.icons.js', 'js/lex/components/layout/lex-sidebar.js'].forEach((rel) => dom.window.eval(read(rel)));
  return dom;
}

const tick = (dom) => new Promise((resolve) => dom.window.setTimeout(resolve, 0));
const itemActions = (bar) => Array.from(bar.querySelectorAll('.lex-sidebar-user-panel-item'))
  .map((node) => node.getAttribute('data-user-action'));

describe('lex-sidebar account drawer before the menu is set', () => {
  test('renders no items, and no Data Connectors link', async () => {
    const dom = loadSidebar();
    const bar = dom.window.document.querySelector('lex-sidebar');
    bar.userMenuOpen = true;
    await tick(dom);
    expect(bar.querySelector('.lex-sidebar-user-panel-nav')).not.toBeNull();
    expect(itemActions(bar)).toEqual([]);
    expect(bar.querySelector('.lex-sidebar-user-panel-nav a[href="data-connectors.html"]')).toBeNull();
    dom.window.close();
  });

  test('renders exactly the items it is given once they are set', async () => {
    const dom = loadSidebar();
    const bar = dom.window.document.querySelector('lex-sidebar');
    bar.userMenuItems = [
      { id: 'profile', label: 'Profile', icon: 'user', href: 'settings-v2.html#profile' },
      { id: 'signout', label: 'Sign Out', icon: 'log-out', action: 'signout', danger: true }
    ];
    bar.userMenuOpen = true;
    await tick(dom);
    expect(itemActions(bar)).toEqual(['profile', 'signout']);
    dom.window.close();
  });
});
