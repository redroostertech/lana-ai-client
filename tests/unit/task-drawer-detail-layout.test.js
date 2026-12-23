'use strict';

const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(
  path.join(__dirname, '../../src/css/task-drawer.css'),
  'utf8'
);
const pageJs = fs.readFileSync(
  path.join(__dirname, '../../src/js/tasks/task-drawer.js'),
  'utf8'
);

// The task detail layout lives in the shared task drawer: one column, like
// Jira, with the status bar sticking to the top once the title scrolls away.
describe('task drawer detail layout', () => {
  test('one column of matching section cards, no side column', () => {
    expect(pageJs).toContain('<section class="my-task-issue-section');
    expect(pageJs).not.toContain('my-task-aside-card');
    expect(pageJs).not.toContain('my-task-issue__grid');
    expect(css).toContain('.my-task-issue-section {');
    expect(css).toContain('padding: 1rem 1rem 1.125rem;');
    expect(css).not.toContain('.my-task-issue__aside');
  });

  test('the panel content fills the drawer, expanded too (no width cap)', () => {
    const rule = css.match(/\.task-detail \{[^}]*\}/)[0];
    expect(rule).toContain('width: 100%;');
    expect(rule).not.toMatch(/max-width/);
  });

    test('the status bar sticks and shows the title once stuck', () => {
    expect(css).toMatch(/\.task-detail__bar \{[^}]*position: sticky;/);
    expect(css).toMatch(/\.task-detail__bar\.is-stuck \.task-detail__bar-title \{[^}]*display: block;/);
    expect(pageJs).toContain("bar.classList.toggle('is-stuck', !!hidden)");
  });

  test('a detail row shows it can be changed on hover', () => {
    expect(css).toMatch(/\.task-field\.is-editable:hover,\n\.task-field\.is-editable:focus-visible \{[^}]*background: var\(--lex-bg-tertiary\);/);
  });
});
