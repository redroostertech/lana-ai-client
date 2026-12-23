/**
 * work-output-card.js
 * The reusable output strip and "Use output" menu on an agent's or an
 * automation's output card (E6 f, 2026-12-12): Open, Attach to task, Use in
 * an agent, Use in an automation, Save to Documents, Share.
 *
 * Thin DOM wiring only. What to show and what each action asks for come from
 * js/shared/work-output.js (LanaWorkOutput); the server decides approval,
 * access and what may be saved, and every refusal is shown in its own words.
 *
 * A host card adds LanaWorkOutputCard.markup(reference, { html, artifactKind })
 * to its markup (html: the output is a page; artifactKind: an agent artifact's
 * kind, for the plain-words reading). Cards found on the page are filled in automatically: the strip
 * reads the output from the server (POST /api/v1/work-outputs/resolve), so a
 * reload shows the same approval, unfinished work and destinations.
 *
 * Each dialog keeps one Idempotency-Key while it is open. A failed write
 * stays in the dialog, and trying again reuses that key, so a retry never
 * attaches, saves, shares or starts a run twice.
 *
 * Needs: api.js, LanaWorkOutput, lex-modal, lex-select, lex-dropdown-btn,
 * lex-toast; css/work-output-card.css.
 */
(function (global) {
  'use strict';

  var resolvedByKey = new Map();

  function wo() { return global.LanaWorkOutput; }
  function api() { return global.api; }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function unwrap(answer) {
    return answer && answer.data !== undefined ? answer.data : answer;
  }

  function toast(kind, text) {
    if (global.Lex && global.Lex.Toast && typeof global.Lex.Toast[kind] === 'function') global.Lex.Toast[kind](text);
  }

  function markup(reference, options) {
    if (!reference || !reference.kind || !reference.id || !reference.matter_id || !wo()) return '';
    var ref = wo().reference(reference.kind, reference.id, reference.matter_id);
    var items = wo().ACTIONS.map(function (action) { return { value: action.value, label: action.label }; });
    return '<div class="work-output-card" data-work-output-ref="' + esc(JSON.stringify(ref)) + '"'
      + (options && options.html ? ' data-work-output-html' : '')
      + (options && options.artifactKind ? ' data-work-output-artifact-kind="' + esc(options.artifactKind) + '"' : '') + '>'
      + '<dl class="work-output-strip" data-work-output-strip aria-live="polite"></dl>'
      + '<lex-dropdown-btn data-work-output-menu button-label="Use output" variant="secondary" align="end" floating'
      + ' options="' + esc(JSON.stringify(items)) + '"></lex-dropdown-btn>'
      + '</div>';
  }

  function hostOf(node) {
    var host = node && node.closest ? node.closest('[data-work-output-ref]') : null;
    if (!host) return null;
    try { return { host: host, reference: JSON.parse(host.getAttribute('data-work-output-ref')) }; } catch (_) { return null; }
  }

  function keyOf(reference) {
    return [reference.kind, reference.id, reference.matter_id].join(':');
  }

  function rowsHtml(resolved) {
    return wo().summaryRows(resolved).map(function (row) {
      return '<div class="work-output-row' + (row.tone ? ' work-output-row--' + esc(row.tone) : '') + '">'
        + '<dt>' + esc(row.label) + '</dt><dd>' + esc(row.value) + '</dd></div>';
    }).join('');
  }

  function paint(reference) {
    var key = keyOf(reference);
    var entry = resolvedByKey.get(key);
    document.querySelectorAll('[data-work-output-ref]').forEach(function (host) {
      var found = hostOf(host);
      if (!found || keyOf(found.reference) !== key) return;
      var strip = host.querySelector('[data-work-output-strip]');
      if (!strip || !entry) return;
      strip.classList.toggle('work-output-strip--error', Boolean(entry.error));
      strip.innerHTML = entry.error ? '<div class="work-output-row"><dd>' + esc(entry.error) + '</dd></div>' : rowsHtml(entry.output);
    });
  }

  function refresh(reference) {
    return Promise.resolve(api().resolveWorkOutput(reference)).then(function (answer) {
      var output = unwrap(answer);
      resolvedByKey.set(keyOf(reference), { output: output });
      paint(reference);
      return output;
    }, function (error) {
      resolvedByKey.set(keyOf(reference), { error: wo().errorText(error) });
      paint(reference);
      return null;
    });
  }

  function hydrate(root) {
    if (!api() || !wo()) return;
    (root || document).querySelectorAll('[data-work-output-ref]:not([data-work-output-ready])').forEach(function (host) {
      host.setAttribute('data-work-output-ready', '');
      var found = hostOf(host);
      if (!found) return;
      if (resolvedByKey.has(keyOf(found.reference))) paint(found.reference);
      else refresh(found.reference);
    });
  }

  function openOutput(found) {
    var key = keyOf(found.reference);
    var shown = function (output) {
      var body = document.createElement('div');
      body.className = 'work-output-open';
      var html = '<dl class="work-output-strip">' + rowsHtml(output) + '</dl>'
        + '<p class="work-output-note">' + esc(output.authority || '') + '</p>';
      if (found.host.hasAttribute('data-work-output-html')) {
        html += '<p class="work-output-note">This output is a page. Use View on the card to see it.</p>';
      } else {
        html += readingHtml(output, found.host.getAttribute('data-work-output-artifact-kind')) || '<pre class="work-output-content">' + esc(output.content || '') + '</pre>';
      }
      body.innerHTML = html;
      global.Lex.Modal.open({ heading: output.title || 'Output', content: body, size: 'lg' });
    };
    var cached = resolvedByKey.get(key);
    return refresh(found.reference).then(function (output) {
      if (output) shown(output);
      else toast('error', (resolvedByKey.get(key) || cached || {}).error || 'This output could not be opened.');
    });
  }

  // An agent's output is JSON: read it in plain words when the reading is on
  // the page (the agents app loads js/shared/artifact-reading.js).
  function readingHtml(output, artifactKind) {
    var reading = global.LanaArtifactReading;
    if (!reading || output.reference.kind !== 'agent_artifact') return '';
    var content;
    try { content = JSON.parse(output.content); } catch (_) { return ''; }
    return reading.html(reading.read(content, artifactKind || 'unknown', {}), esc) || '';
  }

  function loadPicker(picker, reference) {
    var client = api();
    var matter = encodeURIComponent(reference.matter_id);
    var request = picker === 'tasks' ? client.getMatterTasks(reference.matter_id)
      : picker === 'agents' ? client.get('/api/v1/agents')
        : picker === 'automations' ? client.get('/api/v1/matters/' + matter + '/automations')
          : client.getOrganizationUsers();
    return Promise.resolve(request).then(function (answer) { return wo().pickerOptions(picker, unwrap(answer)); });
  }

  function send(action, reference, value, key) {
    var client = api();
    if (action === 'attach') return client.attachWorkOutputToTask(reference, value, key);
    if (action === 'save') return client.saveWorkOutput(reference, key);
    if (action === 'share') return client.shareWorkOutput(reference, value, key);
    if (action === 'use-agent') return client.startAgentRunWithOutput(value, reference.matter_id, reference, key);
    return client.executeMatterAutomationWithOutput(reference.matter_id, value, reference, key);
  }

  function runAction(action, found) {
    var plan = wo().actionPlan(action);
    if (!plan) return openOutput(found);
    var key = wo().newKey();
    var body = document.createElement('div');
    body.className = 'work-output-dialog';
    body.innerHTML = '<p class="work-output-note">' + esc(plan.intro) + '</p>'
      + (plan.picker ? '<lex-select searchable data-work-output-pick placeholder="' + esc(plan.placeholder) + '"></lex-select>' : '')
      + '<p data-work-output-problem class="work-output-problem" role="alert" hidden></p>';
    var modal = global.Lex.Modal.open({ heading: plan.heading, content: body });
    modal.hideActions = false;
    modal.confirmText = plan.confirmText;
    modal.cancelText = 'Cancel';
    var select = body.querySelector('[data-work-output-pick]');
    var problem = body.querySelector('[data-work-output-problem]');
    var say = function (text) {
      problem.hidden = !text;
      problem.textContent = text || '';
    };
    if (select) {
      loadPicker(plan.picker, found.reference).then(function (options) {
        select.options = options;
        if (!options.length) say('There is nothing to choose here yet.');
      }, function (error) { say(wo().errorText(error)); });
    }
    var busy = false;
    modal.addEventListener('lex-confirm', function () {
      modal.keepOpen();
      if (busy) return;
      var value = select ? String(select.value || '') : '';
      if (select && !value) { say('Choose one first.'); return; }
      var label = select ? ((select.options || []).find(function (o) { return String(o.value) === value; }) || {}).label || '' : '';
      busy = true;
      say('');
      Promise.resolve(send(action, found.reference, value, key)).then(function (answer) {
        busy = false;
        toast('success', wo().successText(action, unwrap(answer) || {}, label));
        modal.open = false;
        if (typeof modal.removeAfterClose === 'function') modal.removeAfterClose();
        return refresh(found.reference);
      }, function (error) {
        busy = false;
        say(wo().errorText(error));
      });
    });
    return modal;
  }

  function onSelect(event) {
    var menu = event.target && event.target.closest ? event.target.closest('[data-work-output-menu]') : null;
    if (!menu || !wo() || !api()) return;
    var found = hostOf(menu);
    if (found) runAction(String(event.detail && event.detail.value), found);
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('lex-select', onSelect);
    var scheduled = false;
    new MutationObserver(function () {
      if (scheduled) return;
      scheduled = true;
      global.requestAnimationFrame(function () { scheduled = false; hydrate(document); });
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  global.LanaWorkOutputCard = { markup: markup, hydrate: hydrate, refresh: refresh };
})(typeof window !== 'undefined' ? window : globalThis);
