/**
 * Connector viewer, Configuration tab: "Use a sheet as your CRM".
 *
 * Shows each synced sheet of the connection and lets an admin mark it as
 * holding a target the package supports (Deals) and pick which column is
 * which. The panel renders only when the backend offers targets for this
 * connection, so no connector is named here. Shapes come from
 * LanaConnectorCollectionMappings (connector-collection-mappings.model.js);
 * every rule is checked by the backend, whose message is shown as is.
 *
 *   ConnectorCollectionMappingsPanel.mount(container, { basePath, api, notify })
 *
 * window.ConnectorCollectionMappingsPanel
 */
(function (root) {
  'use strict';

  var model = root.LanaConnectorCollectionMappings;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) { node.className = className; }
    if (text !== undefined && text !== null) { node.textContent = text; }
    return node;
  }

  function button(label, variant, onClick) {
    var node = document.createElement('lex-btn');
    node.setAttribute('variant', variant);
    node.setAttribute('size', 'sm');
    node.textContent = label;
    node.addEventListener('click', onClick);
    return node;
  }

  function select(label, options, value, onChange) {
    var node = document.createElement('lex-select');
    node.setAttribute('label', label);
    node.options = options;
    node.value = value || '';
    node.addEventListener('lex-change', function (event) { onChange(event.detail ? event.detail.value : node.value); });
    return node;
  }

  function Panel(container, options) {
    this.container = container;
    this.basePath = options.basePath;
    this.api = options.api;
    this.notify = typeof options.notify === 'function' ? options.notify : function () {};
    this.view = null;
    this.drafts = {};
  }

  Panel.prototype.load = function () {
    var self = this;
    return self.api.get(self.basePath).then(function (payload) {
      self.view = model.toPanelView(payload);
      self.drafts = {};
      self.render();
    }).catch(function () {
      // A person who cannot manage this connection gets no panel.
      self.view = null;
      self.render();
    });
  };

  Panel.prototype.draftOf = function (sheet) {
    if (!this.drafts[sheet.key]) {
      this.drafts[sheet.key] = { targetKey: sheet.targetKey, picks: Object.assign({}, sheet.picks) };
    }
    return this.drafts[sheet.key];
  };

  Panel.prototype.render = function () {
    var container = this.container;
    container.textContent = '';
    if (!this.view) {
      container.classList.add('hidden');
      return;
    }
    container.classList.remove('hidden');

    var header = el('div', 'ccm-header');
    header.appendChild(el('div', 'connector-label', 'Use a sheet as your CRM'));
    header.appendChild(el('p', 'ccm-intro', 'Mark a sheet as Deals and pick which column is which. Its rows then sync as deals, so a deal marked won can make a matter.'));
    container.appendChild(header);

    if (this.view.sheets.length === 0) {
      var empty = document.createElement('lex-empty');
      empty.setAttribute('message', 'No synced sheets yet');
      empty.setAttribute('description', 'Run a sync first so LANA can read your columns.');
      container.appendChild(empty);
      return;
    }

    var self = this;
    this.view.sheets.forEach(function (sheet) { container.appendChild(self.renderSheet(sheet)); });
  };

  Panel.prototype.renderSheet = function (sheet) {
    var self = this;
    var draft = this.draftOf(sheet);
    var card = el('div', 'ccm-sheet');

    var head = el('div', 'ccm-sheet-head');
    var title = el('div', 'ccm-sheet-title');
    title.appendChild(el('div', 'ccm-sheet-name', sheet.collectionName));
    title.appendChild(el('div', 'ccm-sheet-meta', sheet.rowCount + (sheet.rowCount === 1 ? ' row' : ' rows')));
    head.appendChild(title);
    var holdsOptions = [{ value: '', label: 'Nothing (plain rows)' }].concat(this.view.targets.map(function (target) {
      return { value: target.key, label: target.label };
    }));
    head.appendChild(select('This sheet holds', holdsOptions, draft.targetKey, function (value) {
      draft.targetKey = value || '';
      self.render();
    }));
    card.appendChild(head);

    var target = this.view.targets.find(function (entry) { return entry.key === draft.targetKey; });
    if (target) {
      if (target.description) { card.appendChild(el('p', 'ccm-hint', target.description)); }
      var grid = el('div', 'ccm-fields');
      var columnOptions = model.columnOptions(sheet.columns);
      target.fields.forEach(function (field) {
        var picker = select(field.required ? field.label + ' (required)' : field.label, columnOptions, draft.picks[field.key], function (value) {
          draft.picks[field.key] = value || '';
        });
        grid.appendChild(picker);
      });
      card.appendChild(grid);
      target.rules.forEach(function (rule) { card.appendChild(el('p', 'ccm-hint', rule)); });
    }

    var actions = el('div', 'ccm-actions');
    if (target) {
      actions.appendChild(button('Save mapping', 'primary', function () { self.save(sheet, draft); }));
    }
    if (sheet.targetKey) {
      actions.appendChild(button('Stop mapping', 'secondary', function () { self.remove(sheet); }));
    }
    if (actions.childNodes.length > 0) { card.appendChild(actions); }
    return card;
  };

  Panel.prototype.save = function (sheet, draft) {
    var self = this;
    var target = self.view.targets.find(function (entry) { return entry.key === draft.targetKey; });
    var label = target ? target.label.toLowerCase() : 'mapped rows';
    return self.api.put(self.basePath, model.buildSaveBody(sheet, draft.targetKey, draft.picks)).then(function () {
      self.notify('Saved. The next sync brings this sheet in as ' + label + '.', 'success');
      return self.load();
    }).catch(function (error) {
      self.notify((error && error.message) || 'Could not save the mapping.', 'error');
    });
  };

  Panel.prototype.remove = function (sheet) {
    var self = this;
    return self.api.delete(self.basePath, model.buildRemoveBody(sheet)).then(function () {
      self.notify('Stopped. The next sync brings this sheet in as plain rows.', 'success');
      return self.load();
    }).catch(function (error) {
      self.notify((error && error.message) || 'Could not stop the mapping.', 'error');
    });
  };

  root.ConnectorCollectionMappingsPanel = {
    mount: function (container, options) {
      if (!container || !model) { return null; }
      var panel = new Panel(container, options || {});
      panel.load();
      return panel;
    }
  };
})(window);
