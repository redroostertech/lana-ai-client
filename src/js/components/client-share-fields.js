/**
 * Send to client: "Mark where people sign". Shows the pages of the PDF a
 * share sends (Chef's preview) and lets the lawyer place a Signature box,
 * and if they want a Date box, for each signer: pick the person and the
 * box, then click or drag on a page. Boxes can be moved, resized and
 * removed. Geometry, request keys and words: js/shared/client-share-fields.js
 * (window.LanaClientShareFields). Styles: css/components/client-share.css.
 *
 *   LanaClientShareFieldsUI.createMarks(loadPreview) -> marks
 *     marks.boxes, marks.sha256, marks.pageCount
 *     marks.edit(signers) -> Promise<{ boxes, sha256, pageCount } | null>
 *     marks.prune(recipients), marks.reset(), marks.body(body, signOn)
 *   LanaClientShareFieldsUI.marksHtml(scope, marks, signers) -> the dialog's
 *     button and "2 places marked" line
 *   LanaClientShareFieldsUI.openPlacement({ marks, signers }) -> same promise as edit
 */
(function (global) {
  'use strict';

  function F() { return global.LanaClientShareFields; }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;')
      .split('"').join('&quot;').split("'").join('&#39;');
  }

  // Pages are drawn at this many canvas pixels per PDF point (times the
  // screen's pixel ratio); CSS scales the canvas to the dialog's width.
  var RENDER_SCALE = 1.5;
  // Arrow keys move a selected box this much of the page.
  var KEY_STEP = 0.005;

  // ── pdf.js ────────────────────────────────────────────────────

  var pdfLoading = null;

  function vendorPath(file) {
    var scripts = global.document.querySelectorAll('script[src]');
    for (var i = 0; i < scripts.length; i += 1) {
      var src = scripts[i].getAttribute('src') || '';
      if (src.indexOf('vendor/pdf.min.js') !== -1) return src.slice(0, src.lastIndexOf('/') + 1) + file;
    }
    return 'js/vendor/' + file;
  }

  // The vendored pdf.js (3.11.174): already on the matter page; loaded on
  // first use elsewhere (the File Editor).
  function loadPdfJs() {
    if (global.pdfjsLib) return Promise.resolve(global.pdfjsLib);
    if (!pdfLoading) {
      pdfLoading = new Promise(function (resolve, reject) {
        var s = global.document.createElement('script');
        s.src = 'js/vendor/pdf.min.js';
        s.onload = function () { global.pdfjsLib ? resolve(global.pdfjsLib) : reject(new Error('no pdf.js')); };
        s.onerror = function () { reject(new Error('no pdf.js')); };
        global.document.head.appendChild(s);
      }).catch(function (e) { pdfLoading = null; throw e; });
    }
    return pdfLoading;
  }

  // ── Marks kept by a dialog or a round form ────────────────────

  function createMarks(loadPreview) {
    var m = { boxes: [], sha256: '', pageCount: 0, preview: null };
    m.load = function () {
      if (!m.preview) {
        m.preview = Promise.resolve().then(loadPreview).catch(function (e) { m.preview = null; throw e; });
      }
      return m.preview;
    };
    m.prune = function (recipients) {
      m.boxes = F().keepSigners(m.boxes, recipients, m.pageCount);
      return m.boxes;
    };
    // After Chef says the document changed: the marks and the preview go.
    m.reset = function () { m.boxes = []; m.sha256 = ''; m.pageCount = 0; m.preview = null; };
    m.body = function (body, signOn) { return F().withFields(body, m.boxes, m.sha256, signOn); };
    // One placement view at a time (a double click opens one).
    m.edit = function (signers) {
      if (m.editing) return m.editing;
      m.editing = openPlacement({ marks: m, signers: signers }).then(function (result) {
        m.editing = null;
        if (result) { m.boxes = result.boxes; m.sha256 = result.sha256; m.pageCount = result.pageCount; }
        return result;
      });
      return m.editing;
    };
    return m;
  }

  function marksHtml(scope, marks, signers) {
    if (!signers.length) {
      return '<div class="cs-marks"><p class="cs-marks__help">To mark where people sign, add someone who signs, with their email.</p></div>';
    }
    var summary = F().summaryText(marks.boxes);
    return '<div class="cs-marks">'
      + '<div class="cs-marks__row"><lex-btn variant="secondary" size="sm" leading-icon="pen" data-cs-mark="' + esc(scope) + '">'
      + (summary ? 'Change marked places' : 'Mark where people sign') + '</lex-btn>'
      + (summary ? '<span class="cs-marks__summary" data-cs-marks-summary>' + esc(summary) + '</span>' : '') + '</div>'
      + '<p class="cs-marks__help">Optional. Show where each person signs. If you skip this, a place to sign is added at the end.</p>'
      + '</div>';
  }

  // ── The placement view ────────────────────────────────────────

  function boxHtml(box, index, signers, selected) {
    var label = F().boxLabel(box, signers);
    return '<div class="csf-box csf-box--' + esc(box.kind) + (selected ? ' csf-box--selected' : '') + '" data-csf-box="' + index + '"'
      + ' tabindex="0" role="group" aria-label="' + esc(label) + '">'
      + '<span class="csf-box__label">' + esc(label) + '</span>'
      + '<button type="button" class="csf-box__remove" data-csf-remove="' + index + '" aria-label="Remove ' + esc(label) + '">'
      + removeIcon() + '</button>'
      + '<span class="csf-box__handle" data-csf-handle="' + index + '" aria-hidden="true"></span>'
      + '</div>';
  }

  function removeIcon() {
    var icons = global.Lex && global.Lex.Icons;
    return icons && typeof icons.get === 'function' ? icons.get({ name: 'x', size: 'small' }) : 'x';
  }

  function placeBox(el, box) {
    el.style.setProperty('--csf-x', (box.x * 100) + '%');
    el.style.setProperty('--csf-y', (box.y * 100) + '%');
    el.style.setProperty('--csf-w', (box.width * 100) + '%');
    el.style.setProperty('--csf-h', (box.height * 100) + '%');
  }

  function openPlacement(opts) {
    var o = opts || {};
    var marks = o.marks;
    var signers = Array.isArray(o.signers) ? o.signers : [];
    var doc = global.document;
    var boxes = F().keepSigners(marks.boxes, signers.map(function (s) { return { email: s.email, name: s.name, role: 'signer' }; }), marks.pageCount);
    var preview = null;
    var pdf = null;
    var selected = -1;
    var drag = null;
    var settled = false;
    var resolveResult;
    var result = new Promise(function (resolve) { resolveResult = resolve; });

    var personOptions = signers.map(function (s) { return { value: s.email, label: s.name }; });
    var kindOptions = F().KINDS.map(function (k) { return { value: k, label: F().KIND_LABELS[k] }; });

    var modal = doc.createElement('lex-modal');
    modal.setAttribute('heading', 'Mark where people sign');
    modal.setAttribute('size', 'xl');
    modal.setAttribute('data-testid', 'client-share-fields');
    modal.setAttribute('footer-content',
      '<lex-btn type="button" variant="ghost" data-csf-clear>Remove all</lex-btn>'
      + '<lex-btn type="button" variant="secondary" data-csf-cancel>Cancel</lex-btn>'
      + '<lex-btn type="button" variant="primary" data-csf-done>Done</lex-btn>');
    modal.innerHTML = '<div class="csf" data-csf-root>'
      + '<div class="csf-tools">'
      + '<lex-select size="sm" label="Person" data-csf-person options="' + esc(JSON.stringify(personOptions)) + '" value="' + esc(signers.length ? signers[0].email : '') + '"></lex-select>'
      + '<lex-select size="sm" label="Box" data-csf-kind options="' + esc(JSON.stringify(kindOptions)) + '" value="signature"></lex-select>'
      + '<p class="csf-tools__help">Click on a page to place the box, or drag to draw it. Drag a box to move it. Drag its corner to make it bigger or smaller.</p>'
      + '</div>'
      + '<p class="cs-message" role="status" data-csf-msg></p>'
      + '<div class="csf-pages" data-csf-pages><p class="cs-muted">Loading the pages...</p></div>'
      + '</div>';
    doc.body.appendChild(modal);

    var pagesHost = modal.querySelector('[data-csf-pages]');
    var msg = modal.querySelector('[data-csf-msg]');

    function say(words, isError) {
      msg.textContent = words || '';
      msg.className = 'cs-message' + (isError ? ' cs-message--error' : '');
      msg.setAttribute('role', isError ? 'alert' : 'status');
    }

    function count() {
      say(F().summaryText(boxes) || 'Nothing marked yet.');
    }

    function pick(attr, fallback) {
      var el = modal.querySelector('[' + attr + ']');
      var v = el ? String(el.value || '') : '';
      return v || fallback;
    }

    function layerOf(page) { return pagesHost.querySelector('[data-csf-layer="' + page + '"]'); }

    function drawBoxes() {
      Array.prototype.forEach.call(pagesHost.querySelectorAll('[data-csf-layer]'), function (layer) {
        var page = Number(layer.getAttribute('data-csf-layer'));
        var html = '';
        boxes.forEach(function (box, i) { if (box.page === page) html += boxHtml(box, i, signers, i === selected); });
        layer.innerHTML = html;
        Array.prototype.forEach.call(layer.querySelectorAll('[data-csf-box]'), function (el) {
          placeBox(el, boxes[Number(el.getAttribute('data-csf-box'))]);
        });
      });
      count();
    }

    function finish(value) {
      if (settled) return;
      settled = true;
      doc.removeEventListener('pointermove', onMove);
      doc.removeEventListener('pointerup', onUp);
      if (pdf && typeof pdf.destroy === 'function') pdf.destroy();
      modal.open = false;
      if (modal.parentNode) modal.parentNode.removeChild(modal);
      resolveResult(value);
    }

    function done() {
      if (!preview) { finish(null); return; }
      finish({ boxes: boxes.slice(), sha256: preview.sha256, pageCount: preview.pageCount });
    }

    function pointIn(layer, event) {
      var rect = layer.getBoundingClientRect();
      return F().toFraction(event.clientX - rect.left, event.clientY - rect.top, rect);
    }

    // Press on a page: place (empty spot), move (a box) or resize (its corner).
    function onDown(event) {
      if (event.button !== undefined && event.button !== 0) return;
      var t = event.target && event.target.closest ? event.target : null;
      var layer = t && t.closest('[data-csf-layer]');
      if (!layer || t.closest('[data-csf-remove]')) return;
      var start = pointIn(layer, event);
      var handle = t.closest('[data-csf-handle]');
      var boxEl = t.closest('[data-csf-box]');
      event.preventDefault();
      if (handle || boxEl) {
        var index = Number((handle || boxEl).getAttribute(handle ? 'data-csf-handle' : 'data-csf-box'));
        selected = index;
        drag = { mode: handle ? 'resize' : 'move', index: index, start: start, from: boxes[index], layer: layer };
        drawBoxes();
        var el = layer.querySelector('[data-csf-box="' + index + '"]');
        if (el && typeof el.focus === 'function') el.focus();
      } else {
        if (!F().canAdd(boxes)) { say('You can mark up to ' + F().MAX_FIELDS + ' places.', true); return; }
        if (!signers.length) return;
        var ghost = doc.createElement('div');
        ghost.className = 'csf-ghost';
        layer.appendChild(ghost);
        drag = { mode: 'place', start: start, layer: layer, page: Number(layer.getAttribute('data-csf-layer')), ghost: ghost };
      }
      doc.addEventListener('pointermove', onMove);
      doc.addEventListener('pointerup', onUp);
    }

    function dragged(event) {
      var at = pointIn(drag.layer, event);
      var dx = at.x - drag.start.x;
      var dy = at.y - drag.start.y;
      if (drag.mode === 'move') return F().moveBox(drag.from, dx, dy);
      if (drag.mode === 'resize') return F().resizeBox(drag.from, dx, dy);
      return F().boxFromPress(drag.start, at, pick('data-csf-kind', 'signature'), drag.page, pick('data-csf-person', signers[0] && signers[0].email));
    }

    function onMove(event) {
      if (!drag) return;
      var box = dragged(event);
      var el = drag.mode === 'place' ? drag.ghost : drag.layer.querySelector('[data-csf-box="' + drag.index + '"]');
      if (el) placeBox(el, box);
    }

    function onUp(event) {
      doc.removeEventListener('pointermove', onMove);
      doc.removeEventListener('pointerup', onUp);
      if (!drag) return;
      var box = dragged(event);
      if (drag.mode === 'place') {
        boxes.push(box);
        selected = boxes.length - 1;
      } else {
        boxes[drag.index] = box;
      }
      drag = null;
      drawBoxes();
    }

    function remove(index) {
      boxes.splice(index, 1);
      selected = -1;
      drawBoxes();
    }

    // A box with focus: arrow keys move it, Delete or Backspace removes it.
    function onKey(event) {
      var t = event.target && event.target.closest ? event.target.closest('[data-csf-box]') : null;
      if (!t) return;
      var index = Number(t.getAttribute('data-csf-box'));
      var moves = { ArrowLeft: [-KEY_STEP, 0], ArrowRight: [KEY_STEP, 0], ArrowUp: [0, -KEY_STEP], ArrowDown: [0, KEY_STEP] };
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(index); return; }
      var step = moves[event.key];
      if (!step) return;
      event.preventDefault();
      boxes[index] = F().moveBox(boxes[index], step[0], step[1]);
      selected = index;
      drawBoxes();
      var again = pagesHost.querySelector('[data-csf-box="' + index + '"]');
      if (again) again.focus();
    }

    async function renderPages() {
      try {
        preview = await marks.load();
        var lib = await loadPdfJs();
        if (lib.GlobalWorkerOptions && !lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = vendorPath('pdf.worker.min.js');
        // pdf.js takes over the buffer it is given, so it gets a copy.
        pdf = await lib.getDocument({ data: new Uint8Array(preview.bytes.slice(0)), isEvalSupported: false }).promise;
        if (settled) { pdf.destroy(); return; }
        preview = Object.assign({}, preview, { pageCount: preview.pageCount || pdf.numPages });
        boxes = boxes.filter(function (b) { return b.page <= pdf.numPages; });
        var html = '';
        for (var n = 1; n <= pdf.numPages; n += 1) {
          html += '<section class="csf-page" aria-label="Page ' + n + ' of ' + pdf.numPages + '">'
            + '<span class="csf-page__number">Page ' + n + ' of ' + pdf.numPages + '</span>'
            + '<div class="csf-page__sheet"><canvas class="csf-page__canvas" data-csf-canvas="' + n + '"></canvas>'
            + '<div class="csf-page__layer" data-csf-layer="' + n + '"></div></div></section>';
        }
        pagesHost.innerHTML = html;
        drawBoxes();
        var ratio = global.devicePixelRatio || 1;
        for (var p = 1; p <= pdf.numPages; p += 1) {
          if (settled) return;
          var page = await pdf.getPage(p);
          var viewport = page.getViewport({ scale: RENDER_SCALE * ratio });
          var canvas = pagesHost.querySelector('[data-csf-canvas="' + p + '"]');
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          var ctx = canvas.getContext ? canvas.getContext('2d') : null;
          if (ctx) await page.render({ canvasContext: ctx, viewport: viewport }).promise;
        }
      } catch (error) {
        if (settled) return;
        pagesHost.innerHTML = '';
        say(global.LanaClientShare ? global.LanaClientShare.errorText(error) : 'The pages could not be shown. Try again.', true);
      }
    }

    modal.addEventListener('pointerdown', onDown);
    modal.addEventListener('keydown', onKey);
    modal.addEventListener('click', function (event) {
      var t = event.target && event.target.closest ? event.target : null;
      if (!t) return;
      var rm = t.closest('[data-csf-remove]');
      if (rm) { remove(Number(rm.getAttribute('data-csf-remove'))); return; }
      if (t.closest('[data-csf-done]')) { done(); return; }
      if (t.closest('[data-csf-cancel]')) { finish(null); return; }
      if (t.closest('[data-csf-clear]')) { boxes = []; selected = -1; drawBoxes(); }
    });
    modal.addEventListener('lex-close', function () { finish(null); });
    modal.open = true;
    renderPages();
    result.modal = modal;
    return result;
  }

  var api = { createMarks: createMarks, marksHtml: marksHtml, openPlacement: openPlacement, loadPdfJs: loadPdfJs };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LanaClientShareFieldsUI = api;
})(typeof window !== 'undefined' ? window : globalThis);
