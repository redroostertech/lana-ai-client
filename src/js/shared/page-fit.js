/**
 * page-fit.js
 * Fits LANA editor pages (.le-page, print width) to the pane that shows them.
 * When a side column (review rail, processing panel) makes the pane narrower
 * than a page, every line used to run past the right edge and the pane
 * scrolled sideways. The page stack now scales down to the pane width; it is
 * never scaled up past its real size.
 *
 * CSS zoom (not transform) is used, set from the --le-page-fit property: Chromium lays text out again at the new
 * size, so it stays crisp, and caret placement, selection and editing keep
 * matching what is on screen.
 *
 * Public API (window.LanaPageFit, or module.exports in Node):
 *   - fitScale(paneWidth, pageWidth, gutter) -> number in (0, 1]
 *   - attach(host)                            -> { refit(), detach() }
 */

(function (global) {
  'use strict';

  var MIN_SCALE = 0.4;
  var DEFAULT_GUTTER = 32;

  /**
   * The zoom that makes a page fit the pane, keeping `gutter` px of room in
   * total. 1 when it already fits or when a width is unknown.
   */
  function fitScale(paneWidth, pageWidth, gutter) {
    var pane = Number(paneWidth);
    var page = Number(pageWidth);
    var room = Number.isFinite(Number(gutter)) ? Number(gutter) : DEFAULT_GUTTER;
    if (!Number.isFinite(pane) || !Number.isFinite(page) || pane <= 0 || page <= 0) return 1;
    var available = pane - room;
    if (available >= page) return 1;
    var scale = available / page;
    if (scale < MIN_SCALE) return MIN_SCALE;
    return Math.floor(scale * 1000) / 1000;
  }

  /** The page's unscaled width: its layout width divided by any zoom already applied. */
  function naturalPageWidth(stack) {
    var page = stack && stack.querySelector('.le-page');
    if (!page) return 0;
    var zoom = Number(stack.style.getPropertyValue('--le-page-fit')) || 1;
    return page.getBoundingClientRect().width / zoom;
  }

  function attach(host) {
    if (!host || typeof host.querySelector !== 'function') return { refit: function () {}, detach: function () {} };
    var frame = 0;

    function refit() {
      frame = 0;
      var stack = host.querySelector('.le-pagestack');
      if (!stack) return;
      var scale = fitScale(host.clientWidth, naturalPageWidth(stack));
      // The zoom itself lives in CSS (.le-pagestack { zoom: var(--le-page-fit) });
      // only the measured number is set here.
      var value = scale === 1 ? '' : String(scale);
      if (stack.style.getPropertyValue('--le-page-fit') !== value) {
        if (value) stack.style.setProperty('--le-page-fit', value);
        else stack.style.removeProperty('--le-page-fit');
      }
    }

    function schedule() {
      if (frame) return;
      frame = (global.requestAnimationFrame || setTimeout)(refit);
    }

    var resize = typeof global.ResizeObserver === 'function' ? new global.ResizeObserver(schedule) : null;
    if (resize) resize.observe(host);
    // The embed rebuilds its pages on every render; refit when they change.
    var mutation = typeof global.MutationObserver === 'function' ? new global.MutationObserver(schedule) : null;
    if (mutation) mutation.observe(host, { childList: true, subtree: true });
    schedule();

    return {
      refit: refit,
      detach: function () {
        if (resize) resize.disconnect();
        if (mutation) mutation.disconnect();
        var stack = host.querySelector('.le-pagestack');
        if (stack) stack.style.removeProperty('--le-page-fit');
      }
    };
  }

  var api = { fitScale: fitScale, attach: attach, MIN_SCALE: MIN_SCALE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LanaPageFit = api;
})(typeof window !== 'undefined' ? window : globalThis);
