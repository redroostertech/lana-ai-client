'use strict';

// Thread auto-scroll decisions: follow the newest content (streamed text,
// approval cards, status lines) until the person scrolls up on purpose, then
// offer "Jump to latest" instead of moving them. Sending always follows.

const follow = require('../../src/js/lex/chat/lex-chat.thread');

const T = 100;
const at = (scrollTop, scrollHeight = 1627, clientHeight = 353) => ({ scrollTop, scrollHeight, clientHeight });
const bottomOf = (h, c = 353) => at(h - c, h, c);

function run(events, start) {
  let state = start || follow.initialState();
  let last;
  for (const e of events) {
    last = follow.nextFollowState(state, e, T);
    state = last.state;
  }
  return last;
}

describe('ScrollFollow near-bottom threshold', () => {
  test('measures distance from the bottom edge', () => {
    expect(follow.distanceFromBottom(at(1, 1627, 353))).toBe(1273);
    expect(follow.distanceFromBottom(bottomOf(1627))).toBe(0);
  });

  test('is near the bottom only inside the threshold', () => {
    expect(follow.isNearBottom(at(1627 - 353 - 99), T)).toBe(true);
    expect(follow.isNearBottom(at(1627 - 353 - 100), T)).toBe(false);
  });
});

describe('ScrollFollow decisions', () => {
  test('starts following and scrolls on new content', () => {
    const r = run([{ type: 'content', metrics: at(1) }]);
    expect(r.scroll).toBe(true);
    expect(r.showJump).toBe(false);
  });

  test('content that pushes the view off the bottom still scrolls while following (the reported bug)', () => {
    // At the bottom, then an approval card grows scrollHeight far past the view.
    const r = run([
      { type: 'scroll', metrics: bottomOf(900) },
      { type: 'content', metrics: at(547, 1627) }
    ]);
    expect(r.state.following).toBe(true);
    expect(r.scroll).toBe(true);
  });

  test('sending scrolls to the sent message even after the person scrolled up', () => {
    const r = run([
      { type: 'scroll', metrics: bottomOf(1627) },
      { type: 'scroll', metrics: at(200), userInitiated: true },
      { type: 'send', metrics: at(200, 1800) }
    ]);
    expect(r.state.following).toBe(true);
    expect(r.scroll).toBe(true);
    expect(r.showJump).toBe(false);
  });

  test('a deliberate scroll up stops following; new content shows Jump to latest instead', () => {
    const r1 = run([
      { type: 'scroll', metrics: bottomOf(1627) },
      { type: 'scroll', metrics: at(1200), userInitiated: true }
    ]);
    expect(r1.state.following).toBe(false);

    const r2 = follow.nextFollowState(r1.state, { type: 'content', metrics: at(1200, 1700) }, T);
    expect(r2.scroll).toBe(false);
    expect(r2.state.unseen).toBe(true);
    expect(r2.showJump).toBe(true);
  });

  test('a small scroll up near the bottom stops following but hides Jump until there is more below', () => {
    const r = run([
      { type: 'scroll', metrics: bottomOf(1627) },
      { type: 'scroll', metrics: at(1627 - 353 - 30), userInitiated: true }
    ]);
    expect(r.state.following).toBe(false);
    expect(r.showJump).toBe(false);
  });

  test('scrolling back down to the bottom resumes following and hides Jump', () => {
    const r = run([
      { type: 'scroll', metrics: bottomOf(1627) },
      { type: 'scroll', metrics: at(400), userInitiated: true },
      { type: 'content', metrics: at(400, 1700) },
      { type: 'scroll', metrics: bottomOf(1700) }
    ]);
    expect(r.state.following).toBe(true);
    expect(r.state.unseen).toBe(false);
    expect(r.showJump).toBe(false);
  });

  test('Jump to latest resumes following and scrolls', () => {
    const r = run([
      { type: 'scroll', metrics: bottomOf(1627) },
      { type: 'scroll', metrics: at(400), userInitiated: true },
      { type: 'jump', metrics: at(400) }
    ]);
    expect(r.state.following).toBe(true);
    expect(r.scroll).toBe(true);
  });

  test('layout moving scrollTop up (dock resize reflow, smooth-scroll animation) keeps following', () => {
    const r = run([
      { type: 'scroll', metrics: bottomOf(4361, 553) },
      { type: 'scroll', metrics: at(2201, 2806, 553) },
      { type: 'content', metrics: at(2201, 2900, 553) }
    ]);
    expect(r.state.following).toBe(true);
    expect(r.scroll).toBe(true);
    expect(r.showJump).toBe(false);
  });

  test('a shrink that clamps scrollTop to the bottom is not a deliberate scroll up', () => {
    const r = run([
      { type: 'scroll', metrics: bottomOf(1627) },
      { type: 'scroll', metrics: bottomOf(1500) }
    ]);
    expect(r.state.following).toBe(true);
  });

  test('scrolling down but not reaching the bottom keeps the person in control', () => {
    const r = run([
      { type: 'scroll', metrics: bottomOf(1627) },
      { type: 'scroll', metrics: at(200), userInitiated: true },
      { type: 'scroll', metrics: at(600), userInitiated: true },
      { type: 'content', metrics: at(600, 1700) }
    ]);
    expect(r.state.following).toBe(false);
    expect(r.scroll).toBe(false);
    expect(r.showJump).toBe(true);
  });

  test('reset (cleared thread) follows again without scrolling', () => {
    const r = run([
      { type: 'scroll', metrics: bottomOf(1627) },
      { type: 'scroll', metrics: at(200), userInitiated: true },
      { type: 'reset', metrics: at(0, 353) }
    ]);
    expect(r.state.following).toBe(true);
    expect(r.scroll).toBe(false);
  });
});

// A live answer taller than the view is read from its first line
// (2026-12-08, demo S01: the chat jumped to the sources and hid the answer's
// first points).
describe('ScrollFollow holds a long live answer at its top', () => {
  test('follows while the answer top stays in view', () => {
    const r = run([{ type: 'content', metrics: at(0, 600), anchorTop: 400 }]);
    expect(r.scroll).toBe(true);
    expect(r.scrollTo).toBe(null);
    expect(r.state.following).toBe(true);
  });

  test('holds at the answer top once following would scroll it away', () => {
    const r = run([{ type: 'content', metrics: at(0, 1627), anchorTop: 900 }]);
    expect(r.scroll).toBe(false);
    expect(r.scrollTo).toBe(900);
    expect(r.state.following).toBe(false);
    expect(r.showJump).toBe(true);
  });

  test('after the hold, more content does not move the view', () => {
    const r = run([
      { type: 'content', metrics: at(0, 1627), anchorTop: 900 },
      { type: 'content', metrics: at(900, 1800), anchorTop: null }
    ]);
    expect(r.scroll).toBe(false);
    expect(r.scrollTo).toBe(null);
    expect(r.showJump).toBe(true);
  });

  test('without an anchor (a loaded conversation) content follows the bottom', () => {
    const r = run([{ type: 'content', metrics: at(0, 1627), anchorTop: null }]);
    expect(r.scroll).toBe(true);
    expect(r.scrollTo).toBe(null);
  });

  test('jump to latest resumes following the bottom', () => {
    const r = run([
      { type: 'content', metrics: at(0, 1627), anchorTop: 900 },
      { type: 'jump', metrics: at(900, 1627) }
    ]);
    expect(r.scroll).toBe(true);
    expect(r.state.following).toBe(true);
  });
});

describe('ScrollFollow after a hold', () => {
  const hold = { type: 'content', metrics: at(0, 1127), anchorTop: 683 };
  test('the hold\'s own scroll near the bottom does not resume following', () => {
    const r = run([hold, { type: 'scroll', metrics: at(683, 1127) }]);
    expect(r.state.following).toBe(false);
    expect(r.showJump).toBe(true);
  });

  test('the person scrolling to the bottom resumes following', () => {
    const r = run([hold, { type: 'scroll', metrics: at(683, 1127) }, { type: 'scroll', metrics: bottomOf(1127), userInitiated: true }]);
    expect(r.state.following).toBe(true);
    expect(r.state.held).toBe(false);
  });
});
