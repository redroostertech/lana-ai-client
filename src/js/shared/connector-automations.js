/**
 * The Automations section of a connector page: what LANA does with this
 * connector's data, templates to turn on, and Create automation. Used by the
 * Settings > Connectors drawer (pages/settings-connectors.js) and the firm
 * connector page (integrations/connector-viewer.html, Automations tab).
 *
 *   GET  /api/v1/automations/for-connector/:connectorId   what runs and what is suggested
 *   POST /api/v1/automations/:id/activate | /deactivate     the on/off switch
 *   POST /api/v1/automations                                Turn on a suggested template
 *   GET  /api/v1/automations/:id/steps                      after Turn on: an operation to offer once
 *   POST /api/v1/automations/:id/steps/:step/operations/:op  its Yes
 *
 * Words and arrangement: connector-automations.model.js
 * (window.LanaConnectorAutomationsModel). Styles: css/connector-automations.css.
 *
 * window.LanaConnectorAutomations.mount(container, { connectorId, connectorName, forFirm })
 * forFirm: the firm connector page, where an admin's Turn on is for the whole firm.
 */
(function () {
  'use strict';

  function esc(value) { return window.Lex.Utils.escapeHtml(value == null ? '' : String(value)); }
  function model() { return window.LanaConnectorAutomationsModel; }

  function runningMarkup(item) {
    return '<li class="conn-auto-row">' +
      '<div class="conn-auto-main">' +
        '<span class="conn-auto-name">' + esc(item.name) + '</span>' +
        '<span class="conn-auto-trigger">' + esc(item.trigger) + '</span>' +
        '<span class="conn-auto-meta">' + esc(item.meta) + (item.note ? ' · ' + esc(item.note) : '') + '</span>' +
      '</div>' +
      '<lex-toggle class="conn-auto-switch" data-automation-id="' + esc(item.id) + '"' +
        (item.enabled ? ' checked' : '') + (item.canToggle ? '' : ' disabled') +
        ' aria-label="' + esc((item.enabled ? 'Turn off ' : 'Turn on ') + item.name) + '"></lex-toggle>' +
    '</li>';
  }

  function suggestedMarkup(item) {
    return '<li class="conn-auto-row">' +
      '<div class="conn-auto-main">' +
        '<span class="conn-auto-name">' + esc(item.name) + '</span>' +
        '<span class="conn-auto-trigger">' + esc(item.trigger) + '</span>' +
        (item.description ? '<span class="conn-auto-meta">' + esc(item.description) + '</span>' : '') +
      '</div>' +
      '<lex-btn size="sm" variant="secondary" leading-icon="power" data-conn-auto-action="turn-on"' +
        ' data-template-key="' + esc(item.key) + '">Turn on</lex-btn>' +
    '</li>';
  }

  function sectionMarkup(view) {
    var html = '<div class="conn-auto">' +
      '<div class="conn-auto-head"><h3 class="conn-auto-h">Automations</h3>' +
      '<p class="conn-auto-sub">What LANA does with this data.</p></div>' +
      '<h4 class="conn-auto-h4">Running on this data</h4>';
    html += view.running.length
      ? '<ul class="conn-auto-list">' + view.running.map(runningMarkup).join('') + '</ul>'
      : '<p class="conn-auto-empty">' + esc(view.runningEmpty) + '</p>';
    if (view.suggested.length) {
      html += '<h4 class="conn-auto-h4">Suggested</h4>' +
        '<ul class="conn-auto-list">' + view.suggested.map(suggestedMarkup).join('') + '</ul>';
    }
    if (view.create) {
      html += '<div class="conn-auto-create">' +
        '<lex-btn size="sm" variant="primary" leading-icon="plus" data-conn-auto-action="create">Create automation</lex-btn>' +
        '<span class="conn-auto-meta">' + esc(view.create.hint) + '</span>' +
      '</div>';
    }
    return html + '</div>';
  }

  function mount(container, options) {
    if (!container || !options || !options.connectorId || !window.api || !model()) return;
    var payload = null;
    var view = null;

    function render() {
      view = model().sectionView(payload, { connectorName: options.connectorName, now: Date.now() });
      container.innerHTML = sectionMarkup(view);
    }

    function load() {
      container.innerHTML = '<div class="conn-auto-loading"><lex-spinner size="sm" label="Loading automations"></lex-spinner></div>';
      return window.api.getConnectorAutomations(options.connectorId).then(function (result) {
        payload = result;
        render();
      }).catch(function (error) {
        container.innerHTML = '<lex-empty icon="zap" message="Automations could not be loaded." description="' +
          esc((error && error.message) || 'Try again.') + '"></lex-empty>';
      });
    }

    function toggle(target) {
      var id = target.getAttribute('data-automation-id');
      var enabled = target.checked === true;
      target.disabled = true;
      window.api.setAutomationEnabled(id, enabled).then(function () {
        window.Lex.Toast.success(enabled ? 'Automation turned on.' : 'Automation turned off.');
        return load();
      }).catch(function (error) {
        target.checked = !enabled;
        target.disabled = false;
        window.Lex.Toast.error((error && error.message) || 'LANA could not change this automation. Try again.');
      });
    }

    function turnOn(target) {
      var body = model().turnOnRequest(payload, target.getAttribute('data-template-key'), { forFirm: options.forFirm === true });
      if (!body) return;
      target.loading = true;
      window.api.createAutomation(body).then(function (created) {
        window.Lex.Toast.success(body.automation_name + (body.visibility === 'org_wide' ? ' is on for your firm.' : ' is on.'));
        offerOnce(model().createdAutomationId(created));
        return load();
      }).catch(function (error) {
        target.loading = false;
        window.Lex.Toast.error((error && error.message) || 'LANA could not turn this on. Try again.');
      });
    }

    // Once, right after Turn on: a step may offer an operation (for the
    // email and meeting templates, matching the person's existing records).
    // Its own result reaches the person as an in-app alert.
    function offerOnce(automationId) {
      if (!automationId || !window.api.getAutomationSteps) return;
      window.api.getAutomationSteps(automationId).then(function (steps) {
        var offer = model().turnOnOffer(steps);
        if (!offer) return null;
        return window.Lex.Modal.confirmAsync(offer.title, offer.message, {
          confirmText: offer.confirmText,
          cancelText: offer.cancelText
        }).then(function (yes) {
          if (!yes) return null;
          return window.api.runAutomationStepOperation(automationId, offer.actionId, offer.operationKey).then(function () {
            window.Lex.Toast.success('Started. LANA lets you know when it is done.');
          });
        });
      }).catch(function (error) {
        window.Lex.Toast.error((error && error.message) || 'LANA could not start this. You can start it from the automation.');
      });
    }

    function create() {
      if (!view || !view.create) return;
      window.Lex.Nav.go('automation/index.html', { params: view.create.params });
    }

    container.addEventListener('lex-change', function (e) {
      var target = e.target && e.target.closest ? e.target.closest('.conn-auto-switch') : null;
      if (target) toggle(target);
    });
    container.addEventListener('click', function (e) {
      var target = e.target && e.target.closest ? e.target.closest('[data-conn-auto-action]') : null;
      if (!target) return;
      var action = target.getAttribute('data-conn-auto-action');
      if (action === 'turn-on') turnOn(target);
      else if (action === 'create') create();
    });
    load();
  }

  window.LanaConnectorAutomations = { mount: mount };
})();
