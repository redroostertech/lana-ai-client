/**
 * Connector viewer, Configuration tab: "Staff".
 *
 * Lists each staff member the connection's matters name as responsible and
 * who they are in LANA, and lets a system or org admin pick the LANA person
 * for one the email match could not place. Picking someone opens the matters
 * the provider names them on, so before saving the panel shows how many would
 * open. The panel renders only when the backend answers (admins only) and the
 * connection names staff, so no connector is named here. Shapes come from
 * LanaConnectorStaffMappings (connector-staff-mappings.model.js); every rule
 * is checked by the backend, whose message is shown as is.
 *
 *   ConnectorStaffMappingsPanel.mount(container, { basePath, api, notify })
 *
 * window.ConnectorStaffMappingsPanel
 */
(function (root) {
  'use strict';

  var model = root.LanaConnectorStaffMappings;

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

  function Panel(container, options) {
    this.container = container;
    this.basePath = options.basePath;
    this.api = options.api;
    this.notify = typeof options.notify === 'function' ? options.notify : function () {};
    this.view = null;
    this.people = [];
    this.picks = {};
    this.previews = {};
  }

  Panel.prototype.load = function () {
    var self = this;
    var staff = self.api.get(self.basePath);
    var people = self.api.get('/api/v1/users?limit=500').then(model.userOptions).catch(function () { return []; });
    return Promise.all([staff, people]).then(function (results) {
      self.view = model.toPanelView(results[0]);
      self.people = results[1];
      self.picks = {};
      self.previews = {};
      self.render();
    }).catch(function () {
      // Only system and org admins may see or change who a staff member is.
      self.view = null;
      self.render();
    });
  };

  Panel.prototype.render = function () {
    var container = this.container;
    container.textContent = '';
    if (!this.view) {
      container.classList.add('hidden');
      return;
    }
    container.classList.remove('hidden');

    var header = el('div', 'csm-header');
    header.appendChild(el('div', 'connector-label', 'Staff'));
    header.appendChild(el('p', 'csm-intro', 'LANA gives each matter to the staff member this connection names on it. Pick the LANA person for anyone LANA could not match by email.'));
    container.appendChild(header);

    var self = this;
    var rows = el('div', 'csm-rows');
    this.view.staff.forEach(function (row) { rows.appendChild(self.renderRow(row)); });
    container.appendChild(rows);
  };

  Panel.prototype.renderRow = function (row) {
    var self = this;
    var card = el('div', 'csm-row');

    var who = el('div', 'csm-who');
    who.appendChild(el('div', 'csm-name', row.name));
    if (row.email) { who.appendChild(el('div', 'csm-meta', row.email)); }
    who.appendChild(el('div', 'csm-meta', row.mattersText));
    var status = el('div', 'csm-status csm-status-' + row.status.tone);
    status.textContent = row.matchedUser ? row.status.text + ': ' + row.matchedUser.name : row.status.text;
    who.appendChild(status);
    card.appendChild(who);

    // Four fixed cells on every row (who, picker, preview, actions), so the
    // pickers and buttons line up down the list.
    var picked = Object.prototype.hasOwnProperty.call(this.picks, row.externalId)
      ? this.picks[row.externalId]
      : (row.mapped ? row.mappedUserId : '');
    var picker = document.createElement('lex-select');
    picker.setAttribute('label', 'LANA person');
    picker.setAttribute('placeholder', row.pickerPlaceholder);
    picker.options = this.people;
    picker.value = picked;
    picker.addEventListener('lex-change', function (event) {
      var value = event.detail ? event.detail.value : picker.value;
      self.pick(row, value || '');
    });
    var pickerCell = el('div', 'csm-picker');
    pickerCell.appendChild(picker);
    card.appendChild(pickerCell);

    var preview = this.previews[row.externalId];
    var previewCell = el('div', 'csm-preview');
    if (picked && picked !== row.mappedUserId) {
      previewCell.textContent = preview === undefined ? 'Counting matters...' : model.wouldOpenText(preview);
    }
    card.appendChild(previewCell);

    var actions = el('div', 'csm-actions');
    if (picked && picked !== row.mappedUserId) {
      actions.appendChild(button('Save', 'primary', function () { self.save(row, picked); }));
    }
    if (row.mapped) {
      actions.appendChild(button('Clear', 'secondary', function () { self.clear(row); }));
    }
    card.appendChild(actions);
    return card;
  };

  Panel.prototype.pick = function (row, userId) {
    var self = this;
    self.picks[row.externalId] = userId;
    delete self.previews[row.externalId];
    self.render();
    if (!userId || userId === row.mappedUserId) { return Promise.resolve(); }
    return self.api.get(model.previewPath(self.basePath, row, userId)).then(function (result) {
      if (self.picks[row.externalId] !== userId) { return; }
      self.previews[row.externalId] = result ? result.would_open : 0;
      self.render();
    }).catch(function (error) {
      self.notify((error && error.message) || 'Could not count the matters.', 'error');
    });
  };

  Panel.prototype.save = function (row, userId) {
    var self = this;
    return self.api.put(self.basePath, model.buildSetBody(row, userId)).then(function (result) {
      self.notify(model.savedText(result, false), 'success');
      return self.load();
    }).catch(function (error) {
      self.notify((error && error.message) || 'Could not save.', 'error');
    });
  };

  Panel.prototype.clear = function (row) {
    var self = this;
    return self.api.delete(self.basePath, model.buildClearBody(row)).then(function (result) {
      self.notify(model.savedText(result, true), 'success');
      return self.load();
    }).catch(function (error) {
      self.notify((error && error.message) || 'Could not clear.', 'error');
    });
  };

  root.ConnectorStaffMappingsPanel = {
    mount: function (container, options) {
      if (!container || !model) { return null; }
      var panel = new Panel(container, options || {});
      panel.load();
      return panel;
    }
  };
})(window);
