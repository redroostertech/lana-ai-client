/* Lex UI - Connect Wizard
   Guided Connect: walks a user through a connector's setup guide, saves and
   tests the credentials (or runs OAuth), offers auto sync, and hands off to
   the connector viewer. Shown inside a lex-drawer by Lex.ConnectWizard.open
   (js/connect-wizard.js), which also supplies the backend calls.

   The steps come from ConnectWizardModel (js/connect-wizard.model.js). This
   component renders the current step and runs the connect flow; it holds the
   typed values only in memory and never logs them.

   Usage (through the opener):
     Lex.ConnectWizard.open({ connectorType: 'stripe', onDone: refresh });

   Direct:
     const wizard = document.createElement('lex-connect-wizard');
     wizard.start({ input, services, onAdvanced, onOpenConnector, onClose });

   Styles: css/components/connect-wizard.css
   Events: none (callbacks on the start context).
*/

(function () {
  'use strict';

  var _lex = window.Lex;
  var LexElement = _lex.LexElement;
  var defineLex = _lex.defineLex;

  var POLL_INTERVAL_MS = 2000;
  var POLL_LIMIT_MS = 120000;
  var TITLE_SEQUENCE = 0;

  function Model() {
    return window.ConnectWizardModel;
  }

  class LexConnectWizard extends LexElement {
    constructor() {
      super();
      this._ctx = null;
      this._model = null;
      this._options = {};
      this._values = {};
      this._index = 0;
      this._furthest = 0;
      this._error = null;
      this._busy = false;
      this._result = null;
      this._sourceId = '';
      this._createdInstanceId = '';
      this._oauth = null;
      this._syncFrequency = 'daily';
      this._pickOptions = {};
      this._pickLoading = '';
      this._copyValues = [];
      this._links = [];
      this._focusTitle = false;
      this._titleId = 'lex-cw-title-' + (++TITLE_SEQUENCE);
    }

    // ── Public API ────────────────────────────────────────────────────

    /**
     * @param {Object} ctx
     * @param {Object} ctx.input - ConnectWizardModel.buildWizard input (no options)
     * @param {Object} ctx.services - backend calls (see connect-wizard.js)
     * @param {Function} [ctx.onAdvanced] - ({ sourceId }) open the connector viewer
     * @param {Function} [ctx.onOpenConnector] - ({ sourceId }) after done
     * @param {Function} [ctx.onClose] - close the wizard
     * @param {Function} [ctx.onAccountChanged] - a sign-in used a different account and a choice is waiting ({ pending, message })
     * @param {Function} [ctx.onSignedIn] - a sign-in finished ({ sourceId })
     * @param {String} [ctx.startStep] - step id to open on (for example 'pick'
     *   when health says setup is needed); unknown ids start at the first step
     * @param {String} [ctx.pickField] - on the pick step, load this field's choices
     */
    start(ctx) {
      this._ctx = ctx || {};
      this._options = Object.assign({}, (ctx && ctx.options) || {});
      this._buildModel();
      this._sourceId = this._model.sourceId || '';
      Object.assign(this._values, Model().savedPicks(this._model));
      var startIndex = this._ctx.startStep ? Model().stepIndex(this._model, this._ctx.startStep) : -1;
      this._index = startIndex === -1 ? 0 : startIndex;
      this._furthest = this._index;
      this._scheduleUpdate();
      if (startIndex !== -1 && this.currentStep.kind === 'pick' && this._ctx.pickField) {
        this._discover(String(this._ctx.pickField));
      }
    }

    get model() {
      return this._model;
    }

    get currentStep() {
      return this._model ? this._model.steps[this._index] : null;
    }

    // ── Lifecycle ─────────────────────────────────────────────────────

    disconnected() {
      this._stopOAuth();
    }

    render() {
      if (!this._model) {
        return '<div class="lex-cw"><lex-spinner size="sm" label="Loading setup guide..."></lex-spinner></div>';
      }
      var step = this.currentStep;
      this._copyValues = [];
      this._links = [];

      return '<div class="lex-cw">' +
        '<lex-stepper class="lex-cw-stepper"></lex-stepper>' +
        '<section class="lex-cw-step" aria-labelledby="' + this._titleId + '">' +
          '<h4 class="lex-cw-title" id="' + this._titleId + '" tabindex="-1">' + this.escapeHtml(step.title) + '</h4>' +
          this._renderStep(step) +
        '</section>' +
        this._renderError() +
        this._renderFooter(step) +
      '</div>';
    }

    updated() {
      if (!this._model) return;
      var self = this;

      var stepper = this.querySelector('lex-stepper');
      if (stepper) {
        stepper.items = Model().buildStepperItems(
          this._model.steps,
          this._index,
          this._error ? this._index : -1,
          this._furthest
        );
      }

      this.querySelectorAll('[data-cw-field]').forEach(function (el) {
        var name = el.getAttribute('data-cw-field');
        var field = self._model.fields[name];
        if (field && field.input === 'select') el.options = field.options;
        if (!Object.prototype.hasOwnProperty.call(self._values, name)) return;
        if (field && field.input === 'toggle') el.checked = !!self._values[name];
        else el.value = self._values[name];
      });

      var frequency = this.querySelector('[data-cw-sync-frequency]');
      if (frequency) {
        frequency.options = this._model.steps[this._index].frequencies || [];
        frequency.value = this._syncFrequency;
      }

      var method = this.querySelector('[data-cw-method]');
      if (method) {
        method.options = this.currentStep.options || [];
        method.value = this._model.method;
      }

      this.querySelectorAll('[data-cw-pick]').forEach(function (el) {
        var name = el.getAttribute('data-cw-pick');
        el.options = self._pickOptions[name] || [];
        if (Object.prototype.hasOwnProperty.call(self._values, name)) el.value = self._values[name];
      });

      var ownApp = this.querySelector('[data-cw-own-app]');
      if (ownApp) ownApp.checked = !!this._model.useOwnApp;

      this.delegate('lex-input', '[data-cw-field]', this._onFieldInput);
      this.delegate('lex-change', '[data-cw-field]', this._onFieldInput);
      this.delegate('lex-change', '[data-cw-pick]', this._onPickChange);
      this.delegate('click', '[data-cw-discover]', this._onDiscover);
      this.delegate('lex-change', '[data-cw-method]', this._onMethodChange);
      this.delegate('lex-change', '[data-cw-own-app]', this._onOwnAppChange);
      this.delegate('lex-change', '[data-cw-sync-frequency]', function (event) {
        this._syncFrequency = String((event.detail && event.detail.value) || 'daily');
      });
      this.delegate('click', '[data-cw-nav]', this._onNav);
      this.delegate('click', '[data-cw-copy]', this._onCopy);
      this.delegate('click', '[data-cw-link]', this._onLink);
      this.listen(stepper, 'lex-step-select', function (event) {
        self._goTo(event.detail.index);
      });

      if (this._focusTitle) {
        this._focusTitle = false;
        var title = this.querySelector('.lex-cw-title');
        if (title && typeof title.focus === 'function') title.focus();
      }
    }

    // ── Rendering ─────────────────────────────────────────────────────

    _renderStep(step) {
      switch (step.kind) {
        case 'before_you_start': return this._renderIntro(step);
        case 'choose_method': return this._renderMethod();
        case 'guide': return this._renderGuide(step);
        case 'secure_it': return this._renderSecure(step);
        case 'details': return this._renderDetails(step);
        case 'connect': return this._renderConnect(step);
        case 'result': return this._renderResult();
        case 'pick': return this._renderPick(step);
        case 'sync': return this._renderSync();
        case 'done': return this._renderDone();
        default: return '';
      }
    }

    _p(text, cls) {
      return text ? '<p class="' + (cls || 'lex-cw-text') + '">' + this.escapeHtml(text) + '</p>' : '';
    }

    _callout(kind, text) {
      if (!text) return '';
      var label = kind === 'warning' ? 'Warning' : (kind === 'danger' ? 'Error' : 'Tip');
      return '<div class="lex-cw-callout lex-cw-callout--' + kind + '" role="' + (kind === 'danger' ? 'alert' : 'note') + '">' +
        '<span class="lex-cw-callout-label">' + label + '</span>' +
        '<p class="lex-cw-callout-text">' + this.escapeHtml(text) + '</p>' +
      '</div>';
    }

    _copyBlock(label, value, cls) {
      var index = this._copyValues.push(String(value)) - 1;
      return '<div class="lex-cw-copy ' + (cls || '') + '">' +
        (label ? '<span class="lex-cw-copy-label">' + this.escapeHtml(label) + '</span>' : '') +
        '<div class="lex-cw-copy-row">' +
          '<pre class="lex-cw-code"><code>' + this.escapeHtml(value) + '</code></pre>' +
          '<lex-btn variant="secondary" size="sm" leading-icon="clipboard" data-cw-copy="' + index + '">Copy</lex-btn>' +
        '</div>' +
      '</div>';
    }

    _renderIntro(step) {
      var html = this._p(step.intro) + this._p(step.audienceNote, 'lex-cw-text lex-cw-muted');
      if (step.prerequisites && step.prerequisites.length) {
        html += '<h5 class="lex-cw-subtitle">You will need</h5><ul class="lex-cw-list">' +
          step.prerequisites.map(function (item) { return '<li>' + this.escapeHtml(item) + '</li>'; }, this).join('') +
        '</ul>';
      }
      if (step.blocked) {
        html += this._callout('warning', step.blocked.reason);
      }
      if (!step.blocked && this._model.canUseOwnApp) {
        html += '<div class="lex-cw-managed">' +
          this._p('LANA already has an app for ' + this._model.connectorName + ', so there is nothing to create. If your firm uses its own app, turn this on to follow its setup steps.') +
          '<lex-toggle data-cw-own-app label="Use your own app"></lex-toggle>' +
        '</div>';
      }
      return html;
    }

    _renderMethod() {
      return '<lex-radio data-cw-method name="cw-method" label="How do you want to connect?"></lex-radio>';
    }

    _renderGuide(step) {
      var self = this;
      var html = this._p(step.body);
      if (step.instructions.length) {
        html += '<ol class="lex-cw-list lex-cw-list--numbered">' +
          step.instructions.map(function (line) { return '<li>' + self.escapeHtml(line) + '</li>'; }).join('') +
        '</ol>';
      }
      if (step.link) {
        var linkIndex = this._links.push(step.link.url) - 1;
        html += '<div class="lex-cw-link-row">' +
          '<lex-btn variant="secondary" size="sm" trailing-icon="external-link" data-cw-link="' + linkIndex + '">' +
            this.escapeHtml(step.link.label) +
          '</lex-btn>' +
        '</div>';
      }
      if (step.image) {
        html += '<img class="lex-cw-image" src="' + this.escapeHtml(step.image.url) + '" alt="' + this.escapeHtml(step.image.alt) + '" loading="lazy">';
      }
      if (step.code) html += this._copyBlock(step.code.label, step.code.value);
      if (step.showRedirectUri) html += this._copyBlock('Redirect URL', this._model.redirect.uri, 'lex-cw-copy--redirect');
      if (step.redirectUnavailable) {
        html += this._callout('warning', 'Ask an admin for the LANA redirect URL. Only admins can see it.');
      }
      html += this._callout('tip', step.tip) + this._callout('warning', step.warning);
      html += this._renderFields(step.fields);
      return html;
    }

    _renderSecure(step) {
      var self = this;
      return this._p(step.body) +
        (step.points && step.points.length
          ? '<ul class="lex-cw-list">' + step.points.map(function (p) { return '<li>' + self.escapeHtml(p) + '</li>'; }).join('') + '</ul>'
          : '');
    }

    _renderDetails(step) {
      return this._p(step.body) + this._renderFields(step.fields);
    }

    _renderFields(fields) {
      var self = this;
      if (!fields || !fields.length) return '';
      return '<div class="lex-cw-fields">' + fields.map(function (field) {
        var common = ' data-cw-field="' + self.escapeHtml(field.name) + '"' +
          ' name="' + self.escapeHtml(field.name) + '"' +
          ' label="' + self.escapeHtml(field.label) + '"' +
          (field.help ? ' help="' + self.escapeHtml(field.help) + '"' : '') +
          (field.required ? ' required' : '');
        if (field.input === 'select') return '<lex-select' + common + '></lex-select>';
        if (field.input === 'toggle') return '<lex-toggle' + common + '></lex-toggle>';
        return '<lex-input' + common +
          ' type="' + self.escapeHtml(field.input) + '"' +
          (field.placeholder ? ' placeholder="' + self.escapeHtml(field.placeholder) + '"' : '') +
          (field.secret ? ' autocomplete="off"' : '') +
        '></lex-input>';
      }).join('') + '</div>';
    }

    _renderConnect(step) {
      var name = this._model.connectorName;
      if (this._oauth && this._oauth.waiting) {
        return this._p('Finish signing in to ' + name + ' in your browser. This step moves on by itself when you are done.') +
          '<div class="lex-cw-waiting"><lex-spinner size="sm" label="Waiting for ' + this.escapeHtml(name) + '"></lex-spinner></div>' +
          '<div class="lex-cw-link-row"><lex-btn variant="ghost" size="sm" data-cw-nav="reopen-oauth">Open the sign in page again</lex-btn></div>';
      }
      if (step.branch === 'oauth') {
        return this._p('LANA opens ' + name + ' in your browser. Sign in there and approve access, then come back here.');
      }
      if (step.branch === 'none') {
        return this._p('LANA saves these settings for ' + name + '.');
      }
      if (this._model.serverConnect) {
        return this._p('LANA saves the details of your firm\'s ' + name + ' app, connects with them, then checks that they work. There is no sign in page.');
      }
      return this._p('LANA saves your details for ' + name + ', then checks that they work.');
    }

    _renderResult() {
      var result = this._result || { outcome: 'unverified', message: '' };
      var html = '';
      if (result.outcome === 'connected') {
        html += '<p class="lex-cw-result lex-cw-result--ok">' + this.escapeHtml(this._model.connectorName + ' is connected.') + '</p>';
        if (result.identity) {
          html += '<p class="lex-cw-text">' + this.escapeHtml(result.identity.label + ' ' + result.identity.value) + '</p>';
        }
      } else {
        html += '<p class="lex-cw-result">' + this.escapeHtml(result.message || 'Saved.') + '</p>';
      }
      return html;
    }

    _renderPick(step) {
      var self = this;
      return this._p('Now that ' + this._model.connectorName + ' is signed in, choose what LANA should connect to.') +
        '<div class="lex-cw-fields">' + step.pickers.map(function (picker) {
          var name = self.escapeHtml(picker.name);
          var options = self._pickOptions[picker.name];
          var loading = self._pickLoading === picker.name;
          var list = '';
          if (options && options.length) {
            list = '<lex-select data-cw-pick="' + name + '" name="' + name + '"' +
              ' label="' + self.escapeHtml(picker.label) + '"' +
              (picker.help ? ' help="' + self.escapeHtml(picker.help) + '"' : '') +
              (picker.required ? ' required' : '') +
              (picker.multiple ? ' multiple="true"' : '') +
              ' searchable="true"></lex-select>';
          } else if (options) {
            list = self._p('Nothing was found to choose from. Check access in ' + self._model.connectorName + ', then try again.', 'lex-cw-text lex-cw-muted');
          }
          return '<div class="lex-cw-picker">' +
            '<h5 class="lex-cw-subtitle">' + self.escapeHtml(picker.label) + (picker.required ? '' : ' (optional)') + '</h5>' +
            '<div class="lex-cw-link-row">' +
              '<lex-btn variant="secondary" size="sm" data-cw-discover="' + name + '"' +
                (loading ? ' loading' : '') + (self._busy && !loading ? ' disabled' : '') + '>' +
                self.escapeHtml(picker.buttonLabel) +
              '</lex-btn>' +
            '</div>' +
            list +
          '</div>';
        }).join('') + '</div>';
    }

    _renderSync() {
      return this._p('LANA can keep ' + this._model.connectorName + ' up to date on its own. Until you turn this on, LANA syncs only when you ask it to.') +
        '<lex-select data-cw-sync-frequency name="cw-sync-frequency" label="How often"></lex-select>';
    }

    _renderDone() {
      return this._p(this._model.connectorName + ' is set up. Open the connector to see its data, change settings or run a sync.');
    }

    _renderError() {
      if (!this._error) return '';
      var back = typeof this._error.backIndex === 'number' && this._error.backIndex >= 0 && this._error.backIndex !== this._index
        ? '<lex-btn variant="secondary" size="sm" data-cw-nav="error-back">Back to step ' + (this._error.backIndex + 1) + '</lex-btn>'
        : '';
      return '<div class="lex-cw-error" role="alert">' +
        '<p class="lex-cw-error-text">' + this.escapeHtml(this._error.message) + '</p>' +
        back +
      '</div>';
    }

    _renderFooter(step) {
      var busy = this._busy ? ' loading' : '';
      var buttons = '';
      var first = this._index === 0;
      var waiting = this._oauth && this._oauth.waiting;

      if (!first && step.kind !== 'done' && step.kind !== 'result' && !waiting) {
        buttons += '<lex-btn variant="secondary" data-cw-nav="back"' + (this._busy ? ' disabled' : '') + '>Back</lex-btn>';
      }

      if (step.kind === 'connect') {
        buttons += waiting
          ? '<lex-btn variant="secondary" data-cw-nav="cancel-oauth">Cancel</lex-btn>'
          : '<lex-btn variant="primary" data-cw-nav="connect"' + busy + '>' + this.escapeHtml(step.buttonLabel) + '</lex-btn>';
      } else if (step.kind === 'sync') {
        buttons += '<lex-btn variant="secondary" data-cw-nav="sync-later"' + (this._busy ? ' disabled' : '') + '>Not now</lex-btn>' +
          '<lex-btn variant="primary" data-cw-nav="sync-on"' + busy + '>Turn on auto sync</lex-btn>';
      } else if (step.kind === 'done') {
        buttons += '<lex-btn variant="secondary" data-cw-nav="close">Close</lex-btn>' +
          '<lex-btn variant="primary" data-cw-nav="open-connector">Open connector</lex-btn>';
      } else if (!(step.kind === 'before_you_start' && step.blocked)) {
        buttons += '<lex-btn variant="primary" data-cw-nav="next">Next</lex-btn>';
      }

      return '<div class="lex-cw-footer">' +
        '<lex-btn variant="ghost" size="sm" class="lex-cw-advanced" data-cw-nav="advanced">Advanced setup</lex-btn>' +
        '<div class="lex-cw-footer-actions">' + buttons + '</div>' +
      '</div>';
    }

    // ── Events ────────────────────────────────────────────────────────

    _onFieldInput(event, el) {
      var name = el.getAttribute('data-cw-field');
      var detail = event.detail || {};
      this._values[name] = detail.value;
    }

    _onPickChange(event, el) {
      var name = el.getAttribute('data-cw-pick');
      var value = event.detail && event.detail.value;
      if (this._values[name] === value) return;
      this._values[name] = value;
      // A later source may depend on this pick: its options and value go stale.
      var pickers = this._model.pickers;
      var at = pickers.map(function (p) { return p.name; }).indexOf(name);
      var cleared = false;
      for (var i = at + 1; i > 0 && i < pickers.length; i++) {
        var later = pickers[i].name;
        if (this._pickOptions[later] || Object.prototype.hasOwnProperty.call(this._values, later)) cleared = true;
        delete this._pickOptions[later];
        delete this._values[later];
      }
      if (cleared) this._scheduleUpdate();
    }

    _onDiscover(event, el) {
      this._discover(el.getAttribute('data-cw-discover'));
    }

    _discover(name) {
      var self = this;
      var request = Model().discoveryRequest(this._model, this._values, name);
      if (!request || this._busy) return;
      if (!this._sourceId) {
        this._showError('LANA could not find the connection to look up. Use Advanced setup to finish.', -1);
        return;
      }
      this._busy = true;
      this._pickLoading = name;
      this._error = null;
      this._scheduleUpdate();
      this._services().discover(this._sourceId, request.sourceName, request.config).then(function (res) {
        self._busy = false;
        self._pickLoading = '';
        self._pickOptions[name] = ((res && res.options) || []).filter(function (o) { return o && o.value != null; }).map(function (o) {
          return { value: String(o.value), label: String(o.label == null ? o.value : o.label) };
        });
        self._scheduleUpdate();
      }).catch(function (error) {
        self._pickLoading = '';
        self._showError(self._errorMessage(error, 'Could not load the choices.'), -1);
      });
    }

    _savePicks() {
      var self = this;
      var M = Model();
      var missing = M.missingPicks(this._model, this._values);
      if (missing.length) {
        this._showError('Choose ' + this._pickLabels(missing) + ' to finish connecting.', -1);
        return;
      }
      var over = M.overLimitPicks(this._model, this._values)[0];
      if (over) {
        this._showError('Choose up to ' + over.maxItems + ' for ' + over.label + '.', -1);
        return;
      }
      var config = M.buildPickPayload(this._model, this._values, null, this._pickOptions);
      if (!Object.keys(config).length) {
        this._goTo(this._index + 1);
        return;
      }
      this._busy = true;
      this._error = null;
      this._scheduleUpdate();
      this._services().patchConfig(this._sourceId, config).then(function () {
        self._busy = false;
        self._goTo(self._index + 1);
      }).catch(function (error) {
        self._showError(self._errorMessage(error, 'Could not save your choice.'), -1);
      });
    }

    _pickLabels(names) {
      var pickers = this._model.pickers;
      return names.map(function (n) {
        var picker = pickers.filter(function (p) { return p.name === n; })[0];
        return picker ? picker.label : n;
      }).join(', ');
    }

    _onMethodChange(event) {
      var value = event.detail && event.detail.value;
      if (!value || value === this._model.method) return;
      this._options.method = String(value);
      this._rebuild();
    }

    _onOwnAppChange(event) {
      this._options.useOwnApp = !!(event.detail && event.detail.value);
      this._rebuild();
    }

    _onCopy(event, el) {
      var value = this._copyValues[Number(el.getAttribute('data-cw-copy'))];
      if (value == null) return;
      var clipboard = window.navigator && window.navigator.clipboard;
      var done = function () { if (window.Lex.Toast) window.Lex.Toast.success('Copied.'); };
      if (clipboard && typeof clipboard.writeText === 'function') {
        clipboard.writeText(value).then(done).catch(function () {
          if (window.Lex.Toast) window.Lex.Toast.error('Could not copy. Select the text and copy it instead.');
        });
      }
    }

    _onLink(event, el) {
      var url = this._links[Number(el.getAttribute('data-cw-link'))];
      if (url) this._services().openExternal(url);
    }

    _onNav(event, el) {
      var action = el.getAttribute('data-cw-nav');
      if (this._busy && action !== 'advanced') return;
      switch (action) {
        case 'back': this._goTo(this._index - 1); break;
        case 'next': this._next(); break;
        case 'error-back': this._goTo(this._error.backIndex); break;
        case 'connect': this._connect(); break;
        case 'reopen-oauth': if (this._oauth && this._oauth.handle) this._oauth.handle.reopen(); break;
        case 'cancel-oauth': this._stopOAuth(); this._scheduleUpdate(); break;
        case 'sync-on': this._saveSync(true); break;
        case 'sync-later': this._saveSync(false); break;
        case 'open-connector': this._call('onOpenConnector', { sourceId: this._sourceId }); break;
        case 'close': this._call('onClose', {}); break;
        case 'advanced': this._advanced(); break;
        default: break;
      }
    }

    // ── Navigation ────────────────────────────────────────────────────

    _services() {
      return (this._ctx && this._ctx.services) || {};
    }

    _call(name, detail) {
      var fn = this._ctx && this._ctx[name];
      if (typeof fn === 'function') fn(Object.assign({ connectorType: this._model.connectorType, scope: this._model.scope }, detail));
    }

    _buildModel() {
      var input = Object.assign({}, this._ctx.input || {}, { options: this._options });
      this._model = Model().buildWizard(input);
    }

    _rebuild() {
      var currentId = this.currentStep && this.currentStep.id;
      this._buildModel();
      var index = Model().stepIndex(this._model, currentId);
      this._index = index === -1 ? Math.min(this._index, this._model.steps.length - 1) : index;
      this._furthest = Math.min(this._furthest, this._model.steps.length - 1);
      this._error = null;
      this._scheduleUpdate();
    }

    _goTo(index) {
      if (!this._model || index < 0 || index >= this._model.steps.length) return;
      this._index = index;
      this._furthest = Math.max(this._furthest, index);
      this._error = null;
      this._focusTitle = true;
      this._scheduleUpdate();
    }

    _next() {
      var step = this.currentStep;
      if (step.kind === 'pick') {
        this._savePicks();
        return;
      }
      var missing = Model().missingRequiredFields(this._model, this._values, [step.id]);
      if (missing.length) {
        this._showError('Fill in ' + this._fieldLabels(missing) + ' to continue.', -1);
        return;
      }
      this._goTo(this._index + 1);
    }

    _fieldLabels(names) {
      var fields = this._model.fields;
      return names.map(function (n) { return fields[n] ? fields[n].label : n; }).join(', ');
    }

    _showError(message, backIndex) {
      this._busy = false;
      this._error = { message: String(message || 'Something went wrong.'), backIndex: backIndex };
      this._scheduleUpdate();
    }

    _errorMessage(error, fallback) {
      return (error && error.message) || fallback;
    }

    // ── Connect ───────────────────────────────────────────────────────

    _connect() {
      var M = Model();
      var missing = M.missingRequiredFields(this._model, this._values);
      if (missing.length) {
        this._showError('Fill in ' + this._fieldLabels(missing) + ' first.', M.stepIndexForField(this._model, missing[0]));
        return;
      }
      if (this._model.saveMode === 'create_instance' && !this._createdInstanceId) {
        var key = M.normalizeInstanceKey(this._values.instance_key);
        if (!M.isValidInstanceKey(key)) {
          this._showError('Use only letters, numbers and dashes for the instance name, and do not use "default".',
            M.stepIndexForField(this._model, 'instance_key'));
          return;
        }
      }
      this._busy = true;
      this._error = null;
      this._scheduleUpdate();

      var run = this._model.saveMode === 'user_oauth'
        ? this._runUserOAuth()
        : (this._model.branch === 'oauth' ? this._runOrgOAuth() : this._runCredentials());
      var self = this;
      run.catch(function (error) {
        self._showError(self._errorMessage(error, 'Could not connect.'), M.firstFieldStepIndex(self._model));
      });
    }

    _save() {
      var M = Model();
      var services = this._services();
      var config = M.buildConfigPayload(this._model, this._values);
      var self = this;
      var mode = this._model.saveMode;

      if (mode === 'configure') {
        return services.configure(config).then(function (res) {
          self._sourceId = (res && res.connector_id) || self._sourceId;
          if (!self._sourceId) throw new Error('The connector was not saved. Try again.');
          return self._sourceId;
        });
      }
      if (mode === 'patch_existing') {
        return services.patchConfig(this._model.sourceId, config).then(function () {
          self._sourceId = self._model.sourceId;
          return self._sourceId;
        });
      }
      if (mode === 'create_instance') {
        var created = this._createdInstanceId
          ? Promise.resolve(this._createdInstanceId)
          : services.createInstance(M.normalizeInstanceKey(this._values.instance_key)).then(function (res) {
            var id = res && res.data && res.data.id;
            if (!id) throw new Error('The new instance was not created. Try again.');
            self._createdInstanceId = id;
            return id;
          });
        return created.then(function (id) {
          return services.patchConfig(id, config).then(function () {
            self._sourceId = id;
            return id;
          });
        });
      }
      return Promise.reject(new Error('This connector cannot be saved here. Use Advanced setup.'));
    }

    _runCredentials() {
      var M = Model();
      var self = this;
      var services = this._services();
      return this._save().then(function (sourceId) {
        if (!self._model.serverConnect) return sourceId;
        return services.connectServer(sourceId).then(function () { return sourceId; });
      }).then(function (sourceId) {
        if (self._model.branch === 'none' || self._model.testKind === 'none') {
          return { code: 'TEST_NOT_DEFINED' };
        }
        return services.test(sourceId);
      }).then(function (res) {
        var outcome = M.interpretTestResult(res);
        if (outcome.outcome === 'failed') {
          self._showError(outcome.message, M.firstFieldStepIndex(self._model));
          return;
        }
        self._succeed(outcome);
      });
    }

    _runOrgOAuth() {
      var self = this;
      var services = this._services();
      // A reconnect starts from a connection that already works: its status says connected
      // whatever this sign-in's outcome (a refused one keeps the old tokens), so only the
      // sign-in result (callback and exchange) decides. A first sign-in may also finish on
      // the poll, for when the callback never reaches the app.
      var reconnect = false;
      return this._save().then(function (sourceId) {
        return services.authStatus(sourceId).then(function (status) {
          reconnect = Model().isAuthorized(status);
        }, function () { /* unknown: treat as a first sign-in */ }).then(function () {
          return services.authorize(sourceId);
        });
      }).then(function (auth) {
        var url = auth && auth.authorization_url;
        if (!url) throw new Error('The sign in link was not returned. Try again.');
        self._beginOAuth({
          url: url,
          expectedState: window.ConnectorOAuth ? window.ConnectorOAuth.stateFromAuthorizationUrl(url) : '',
          onCallback: function (data) {
            return services.exchange(data, auth.redirect_uri).then(function () {
              return services.authStatus(self._sourceId);
            }).then(function (status) {
              return Model().isAuthorized(status) ? { sourceId: self._sourceId } : null;
            });
          },
          poll: function () {
            if (reconnect) return Promise.resolve(null);
            return services.authStatus(self._sourceId).then(function (status) {
              return Model().isAuthorized(status) ? { sourceId: self._sourceId } : null;
            });
          }
        });
      });
    }

    _runUserOAuth() {
      var self = this;
      var services = this._services();
      var type = this._model.connectorType;
      // A reconnect starts with a row that is already connected, so the poll
      // only counts a row that changed after sign in began.
      var before = {};
      function connectedRows(payload) {
        var list = (payload && payload.connections) || [];
        return list.filter(function (row) {
          return row && row.connector_id === type && Model().isAuthorized(row);
        });
      }
      return services.userConnections().then(function (payload) {
        connectedRows(payload).forEach(function (row) { before[row.id] = row.updated_at || ''; });
      }, function () { /* no snapshot: the deep link callback still finishes */ }).then(function () {
        return services.userConnect();
      }).then(function (res) {
        var data = (res && res.data) || res || {};
        if (!data.authorizationUrl) throw new Error('The sign in link was not returned. Try again.');
        self._beginOAuth({
          url: data.authorizationUrl,
          expectedState: data.state || '',
          onCallback: function (callback) {
            return services.userComplete({ code: callback.code, state: callback.state }).then(function (done) {
              var payload = (done && done.data) || done || {};
              return { sourceId: payload.integrationSourceId || '' };
            });
          },
          poll: function () {
            return services.userConnections().then(function (payload) {
              var rows = connectedRows(payload);
              for (var i = 0; i < rows.length; i++) {
                var row = rows[i];
                if (!row.id) continue;
                if (!Object.prototype.hasOwnProperty.call(before, row.id)) return { sourceId: row.id };
                if ((row.updated_at || '') !== before[row.id]) return { sourceId: row.id };
              }
              return null;
            });
          }
        });
      });
    }

    _beginOAuth(flow) {
      var self = this;
      var services = this._services();
      this._stopOAuth();
      // The waiting logic (callback match, poll, time limit) is shared with
      // the MCP server screens: ConnectorOAuth.waitForSignIn.
      var oauth = { waiting: true, url: flow.url, handle: null };
      this._oauth = oauth;
      oauth.handle = window.ConnectorOAuth.waitForSignIn({
        url: flow.url,
        expectedState: flow.expectedState,
        subscribe: services.subscribeOAuth,
        openExternal: function (url) { services.openExternal(url); },
        intervalMs: POLL_INTERVAL_MS,
        limitMs: POLL_LIMIT_MS,
        onCallback: flow.onCallback,
        poll: flow.poll,
        onFinished: function (result) {
          if (self._oauth !== oauth) return;
          self._oauthConnected((result && result.sourceId) || '');
        },
        onError: function (error) {
          if (self._oauth !== oauth) return;
          self._stopOAuth();
          // A different account with a choice waiting (account_change_id): the host
          // opens the choice (js/shared/connector-account-change.js).
          var changes = window.LanaAccountChangeModel;
          var pending = window.ConnectorOAuth.isAccountChanged(error) && changes ? changes.fromConflict(error) : null;
          // Only where the choice screens are loaded; elsewhere the message stays.
          if (pending && window.LanaAccountChange && self._ctx && typeof self._ctx.onAccountChanged === 'function') {
            self._call('onAccountChanged', { pending: pending, message: self._errorMessage(error, '') });
            return;
          }
          // A different account than the connection holds: its message as is, and the
          // person stays where they are (nothing about the connection changed).
          self._showError(self._errorMessage(error, 'Could not finish signing in.'), window.ConnectorOAuth.isAccountChanged(error) ? -1 : Model().firstFieldStepIndex(self._model));
        },
        onTimeout: function () {
          if (self._oauth !== oauth) return;
          self._stopOAuth();
          self._showError('LANA did not hear back from ' + self._model.connectorName + '. If you finished signing in, connect again to check.', -1);
        }
      });
      this._busy = false;
      this._scheduleUpdate();
    }

    _stopOAuth() {
      if (!this._oauth) return;
      var oauth = this._oauth;
      this._oauth = null;
      if (oauth.handle) oauth.handle.stop();
    }

    _oauthConnected(sourceId) {
      this._stopOAuth();
      if (sourceId) this._sourceId = sourceId;
      // The host asks the server whether a different account is waiting on a choice.
      this._call('onSignedIn', { sourceId: this._sourceId || '' });
      this._succeed({ outcome: 'connected', message: '', identity: null });
    }

    _succeed(outcome) {
      this._busy = false;
      this._result = outcome;
      this._goTo(Model().stepIndex(this._model, 'result'));
    }

    // ── Sync ──────────────────────────────────────────────────────────

    _saveSync(turnOn) {
      var self = this;
      var services = this._services();
      var userScope = this._model.saveMode === 'user_oauth';
      var doneIndex = Model().stepIndex(this._model, 'done');
      var settings = { sync_frequency: turnOn ? this._syncFrequency : 'manual' };
      if (turnOn && (settings.sync_frequency === 'daily' || settings.sync_frequency === 'weekly')) {
        settings.scheduled_sync_time = '08:00:00';
      }

      // Org rows from the wizard already start on manual sync.
      if (!turnOn && !userScope) {
        this._goTo(doneIndex);
        return;
      }
      if (!this._sourceId) {
        this._showError('LANA could not find the connection to update. Use Advanced setup to set sync.', -1);
        return;
      }
      this._busy = true;
      this._scheduleUpdate();
      var call = userScope ? services.userSync(this._sourceId, settings) : services.updateSync(this._sourceId, settings);
      call.then(function () {
        self._busy = false;
        self._goTo(doneIndex);
      }).catch(function (error) {
        self._showError(self._errorMessage(error, 'Could not save the sync setting.'), -1);
      });
    }

    // ── Advanced setup ────────────────────────────────────────────────

    _advanced() {
      var self = this;
      var sourceId = this._sourceId || this._model.sourceId;
      this._stopOAuth();
      if (sourceId || this._model.blocked || this._model.saveMode !== 'configure') {
        this._call('onAdvanced', { sourceId: sourceId || '' });
        return;
      }
      // No row yet: create one on manual sync so the viewer has a source.
      this._busy = true;
      this._scheduleUpdate();
      this._services().configure({}).then(function (res) {
        self._busy = false;
        self._sourceId = (res && res.connector_id) || '';
        self._call('onAdvanced', { sourceId: self._sourceId });
      }).catch(function (error) {
        self._showError(self._errorMessage(error, 'Could not open the connector page.'), -1);
      });
    }
  }

  defineLex('lex-connect-wizard', LexConnectWizard);
})();
