'use strict';

const path = require('path');
const { fitScale, MIN_SCALE } = require(path.join(__dirname, '../../src/js/shared/page-fit.js'));

describe('page fit scale', () => {
  test('a page that already fits is shown at its real size', () => {
    expect(fitScale(1200, 816)).toBe(1);
    expect(fitScale(848, 816)).toBe(1); // exactly page + default gutter
  });

  test('a page wider than the pane scales down to the room left after the gutter', () => {
    // 1440x810 with a side column: about 600 px of pane for an 816 px page.
    expect(fitScale(600, 816)).toBe(Math.floor(((600 - 32) / 816) * 1000) / 1000);
    expect(fitScale(600, 816, 0)).toBe(Math.floor((600 / 816) * 1000) / 1000);
  });

  test('never scales up past 100 percent', () => {
    expect(fitScale(4000, 816)).toBe(1);
  });

  test('a very narrow pane stops at the minimum scale', () => {
    expect(fitScale(100, 816)).toBe(MIN_SCALE);
  });

  test('unknown widths leave the page alone', () => {
    expect(fitScale(0, 816)).toBe(1);
    expect(fitScale(600, 0)).toBe(1);
    expect(fitScale(undefined, 816)).toBe(1);
    expect(fitScale(600, NaN)).toBe(1);
  });
});
