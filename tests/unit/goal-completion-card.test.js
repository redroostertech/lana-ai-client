'use strict';

// The chat card for an agent-mode turn that ended with work left (E2,
// 2026-12-12). The backend's agentic_complete frame says status 'incomplete'
// and carries the completion ledger while any requested item is awaiting
// approval, blocked or not started; the card shows "Not finished" and each
// item. A finished turn (status 'completed') gets no card.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');
const model = require('../../src/js/lex/chat/goal-completion-card.model.js');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', rel), 'utf8');

const LEDGER = { status: 'incomplete', items: [
  { id: 'r1', requirement: 'Review the agreement', status: 'completed', next_action: null },
  { id: 'r2', requirement: 'Create the follow-up tasks', status: 'awaiting_approval', next_action: 'Review the pending approval.' },
  { id: 'r3', requirement: 'Send the memo', status: 'blocked', next_action: 'Resolve this step before continuing dependent work.' },
  { id: 'r4', requirement: 'Draft the client letter', status: 'remaining', next_action: 'Continue this unfinished outcome.' }
] };

describe('model', () => {
  test('an incomplete frame becomes a goal_completion card with every item, labelled', () => {
    const descriptor = model.cardDescriptor({ status: 'incomplete', completion: LEDGER });
    expect(descriptor.card_type).toBe('goal_completion');
    const view = model.cardView(descriptor.completion);
    expect(view.title).toBe('Not finished');
    expect(view.summary).toBe('3 items still need attention.');
    expect(view.items.map((item) => [item.statusLabel, item.nextAction])).toEqual([
      ['Done', ''],
      ['Awaiting approval', 'Review the pending approval.'],
      ['Blocked', 'Resolve this step before continuing dependent work.'],
      ['Not started', 'Continue this unfinished outcome.']
    ]);
  });

  test('a completed frame gets no card, even if it carries a ledger (control)', () => {
    expect(model.cardDescriptor({ status: 'completed' })).toBeNull();
    expect(model.cardDescriptor({ status: 'completed', completion: LEDGER })).toBeNull();
  });

  test('a missing, unreadable or empty ledger gets no card, and unknown statuses are dropped', () => {
    expect(model.cardDescriptor({ status: 'incomplete' })).toBeNull();
    expect(model.cardView('{not json')).toBeNull();
    expect(model.cardDescriptor({ status: 'incomplete', completion: { status: 'incomplete', items: [{ requirement: 'x', status: 'exploded' }] } })).toBeNull();
    expect(model.cardView(JSON.stringify({ status: 'incomplete', items: [
      { requirement: 'Kept', status: 'blocked', next_action: 'Fix it.' }, { requirement: 'Dropped', status: 'unknown' }
    ] })).items.map((item) => item.requirement)).toEqual(['Kept']);
  });
});

describe('SSE mapping', () => {
  function source() {
    const context = { console, TextDecoder, AbortController, Intl, setTimeout, clearTimeout,
      localStorage: { getItem: () => null }, crypto: { randomUUID: () => 'u' }, fetch: jest.fn(), api: null, Lex: {} };
    context.window = context;
    context.globalThis = context;
    for (const rel of ['js/time-utils.js', 'js/lex/chat/lex-chat.conversations-api.js', 'js/lex/chat/lex-chat.source.js']) {
      vm.runInNewContext(read(rel), context, { filename: rel });
      if (rel === 'js/time-utils.js') context.LanaTime = context.window.LanaTime;
    }
    return new context.Lex.Chat.SSEChatSource({ api: null });
  }

  test('agentic_complete keeps the status and the ledger; an older frame reads as completed', () => {
    const s = source();
    expect(s._mapEvent('agentic_complete', { status: 'incomplete', completion: LEDGER, artifacts: [] }))
      .toEqual({ type: 'agentic_complete', artifacts: [], status: 'incomplete', completion: LEDGER });
    expect(s._mapEvent('agentic_complete', { artifacts: [] }))
      .toEqual({ type: 'agentic_complete', artifacts: [], status: 'completed', completion: null });
  });
});

describe('<lex-goal-completion-card> through LexDynamicCardRenderer', () => {
  const windows = [];
  afterEach(() => { while (windows.length) windows.pop().close(); });
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  function boot() {
    const dom = new JSDOM('<!doctype html><head></head><body><div id="thread"></div></body>', {
      url: 'http://localhost/src/index.html', runScripts: 'outside-only', pretendToBeVisual: true
    });
    const { window } = dom;
    for (const rel of ['js/lex/lex.core.js', 'js/lex/chat/lex-dynamic-card.renderer.js',
      'js/lex/chat/goal-completion-card.model.js', 'js/lex/chat/lex-goal-completion-card.js']) {
      window.eval(read(rel));
    }
    windows.push(window);
    return { window, container: window.document.getElementById('thread') };
  }

  test('renders "Not finished" and each item with its status and next action, escaped', async () => {
    const env = boot();
    const ledger = { status: 'incomplete', items: [...LEDGER.items, { id: 'r5', requirement: '<img src=x onerror=alert(1)>', status: 'remaining', next_action: 'Continue.' }] };
    const el = env.window.LexDynamicCardRenderer.renderCard(model.cardDescriptor({ status: 'incomplete', completion: ledger }), env.container);
    await flush();
    await flush();
    expect(el.tagName.toLowerCase()).toBe('lex-goal-completion-card');
    expect(el.getAttributeNames().sort()).toEqual(['card-type', 'completion']);
    expect(el.querySelector('.lex-gcc__title').textContent).toBe('Not finished');
    const rows = [...el.querySelectorAll('.lex-gcc__item')];
    expect(rows.map((row) => row.querySelector('.lex-gcc__status').getAttribute('data-status')))
      .toEqual(['completed', 'awaiting_approval', 'blocked', 'remaining', 'remaining']);
    expect(rows[1].textContent).toContain('Review the pending approval.');
    expect(rows[0].querySelector('.lex-gcc__next')).toBeNull();
    expect(el.querySelector('img')).toBeNull();
    expect(el.innerHTML).not.toContain('style=');
  });
});

