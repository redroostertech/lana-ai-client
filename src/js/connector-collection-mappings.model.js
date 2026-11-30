/**
 * Connector viewer "Use a sheet as your CRM" panel: the backend's collection
 * mappings payload shaped for display, and the save body built back from the
 * person's picks. Pure, no DOM. Every rule (which columns exist, which fields
 * are required) is checked by the backend; this only maps shapes.
 *
 *   toPanelView(payload)                       null when the connection offers no targets,
 *                                              else { targets, sheets }
 *   columnOptions(columns)                     lex-select options for a sheet's columns
 *   buildSaveBody(sheet, targetKey, picks)     the PUT body (empty picks left out)
 *   buildRemoveBody(sheet)                     the DELETE body
 *
 * GET/PUT/DELETE /api/v1/generic-connectors/integration-sources/:id/collection-mappings
 *
 * window.LanaConnectorCollectionMappings (browser) / module.exports (tests).
 */
(function (root) {
  'use strict';

  var node = typeof module !== 'undefined' && module.exports;

  function list(value) {
    return Array.isArray(value) ? value : [];
  }

  function targetView(target) {
    return {
      key: String(target.key || ''),
      label: String(target.label || target.key || ''),
      description: target.description ? String(target.description) : '',
      fields: list(target.fields).map(function (field) {
        return { key: String(field.key), label: String(field.label || field.key), required: field.required === true };
      }),
      rules: list(target.required_one_of).map(function (rule) { return String(rule.message || ''); }).filter(Boolean)
    };
  }

  function sheetView(collection) {
    var mapping = collection.mapping && typeof collection.mapping === 'object' ? collection.mapping : null;
    return {
      key: String(collection.collection_key || ''),
      collectionId: String(collection.source_collection_id || ''),
      collectionName: String(collection.source_collection_name || ''),
      rowCount: Number(collection.row_count) || 0,
      columns: list(collection.columns).map(String),
      targetKey: mapping ? String(mapping.target || '') : '',
      picks: mapping && mapping.columns && typeof mapping.columns === 'object' ? Object.assign({}, mapping.columns) : {}
    };
  }

  function toPanelView(payload) {
    var targets = list(payload && payload.targets).map(targetView).filter(function (target) { return target.key; });
    if (targets.length === 0) { return null; }
    return {
      targets: targets,
      sheets: list(payload.collections).map(sheetView).filter(function (sheet) { return sheet.key; })
    };
  }

  function columnOptions(columns) {
    return [{ value: '', label: 'Not in this sheet' }].concat(list(columns).map(function (column) {
      return { value: column, label: column };
    }));
  }

  function buildSaveBody(sheet, targetKey, picks) {
    var columns = {};
    Object.keys(picks || {}).forEach(function (field) {
      var column = picks[field];
      if (typeof column === 'string' && column !== '') { columns[field] = column; }
    });
    return {
      source_collection_id: sheet.collectionId,
      source_collection_name: sheet.collectionName,
      target: targetKey,
      columns: columns
    };
  }

  function buildRemoveBody(sheet) {
    return { source_collection_id: sheet.collectionId, source_collection_name: sheet.collectionName };
  }

  var api = { toPanelView: toPanelView, columnOptions: columnOptions, buildSaveBody: buildSaveBody, buildRemoveBody: buildRemoveBody };
  if (node) { module.exports = api; }
  else { root.LanaConnectorCollectionMappings = api; }
})(typeof window !== 'undefined' ? window : this);
