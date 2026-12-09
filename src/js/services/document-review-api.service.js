/**
 * Shared document review datasource for File Viewer and File Editor.
 *
 * Single source of truth for the review lineage contract:
 * - canonical source document resolution (drafts and releases hang off the
 *   source document, never a released artifact)
 * - tracked-change grouping and persistable serialization (both pages must
 *   read and write the same batch shapes)
 * - the matter-scoped edit-batch / release API calls
 *
 * The File Editor writes through this module; the File Viewer reads through
 * it. Neither page may keep a private copy of this logic.
 */
(function (global) {
  'use strict';

  // =========================================================================
  // Canonical ids and endpoints
  // =========================================================================

  function explicitSourceDocumentId(file) {
    if (!file) return '';
    var metadata = file.metadata && typeof file.metadata === 'object' ? file.metadata : {};
    return String(
      file.source_document_id ||
      file.sourceDocumentId ||
      file.original_document_id ||
      file.originalDocumentId ||
      file.parent_document_id ||
      file.parentDocumentId ||
      metadata.source_document_id ||
      metadata.sourceDocumentId ||
      metadata.original_document_id ||
      metadata.originalDocumentId ||
      ''
    );
  }

  /**
   * The document whose LANA redlines the Redlines tab lists. Chef files a
   * review under the document whose bytes it was made against (a released
   * version keeps its own reviews), so this is the document being viewed,
   * never the original it was released from.
   */
  function redlineReviewDocumentId(file) {
    return file && file.id ? String(file.id) : '';
  }

  function isReleasedArtifact(file) {
    var sourceId = explicitSourceDocumentId(file);
    var fileId = file && file.id ? String(file.id) : '';
    return Boolean(sourceId && fileId && sourceId !== fileId);
  }

  function matterEndpoint(matterId, path) {
    if (!matterId) throw new Error('This file is not associated with a workspace.');
    return '/api/v1/matters/' + encodeURIComponent(matterId) + path;
  }

  function documentBatchEndpoint(matterId, documentId, path) {
    if (!documentId) throw new Error('A source document is required for this review operation.');
    return matterEndpoint(
      matterId,
      '/documents/' + encodeURIComponent(documentId) + '/edit-batches' + (path || '')
    );
  }

  function responseData(response) {
    return response && response.data !== undefined && response.data !== null ? response.data : response;
  }

  // =========================================================================
  // Change readers
  // =========================================================================

  function reviewItemText(item) {
    if (!item) return '';
    return item.text || item.proposed_text || item.original_text || item.reviewer_notes || item.summary || '';
  }

  function reviewChangeOperation(change) {
    return String((change && change.operation) || (change && change.type) || '').toLowerCase();
  }

  function isDeletionChange(change) {
    var operation = reviewChangeOperation(change);
    return operation === 'delete' || operation === 'del' || operation === 'remove' || operation === 'removed';
  }

  function isInsertionChange(change) {
    var operation = reviewChangeOperation(change);
    return operation === 'insert' || operation === 'ins' || operation === 'add' || operation === 'added';
  }

  function isFormattingChange(change) {
    var operation = reviewChangeOperation(change);
    return operation === 'fmt' || operation === 'format' || operation === 'formatting';
  }

  /**
   * "row" or "column" when the change is a tracked table structure edit (a
   * row inserted or deleted, a column's cells inserted or deleted), read from
   * the live revision or from the persisted metadata; null otherwise.
   */
  function structureChangeKind(change) {
    if (!change) return null;
    var kind = change.structureKind || change.structure_kind ||
      (change.metadata && change.metadata.structure_change && change.metadata.structure_change.kind) || null;
    return kind === 'row' || kind === 'column' ? kind : null;
  }

  function structureChangeLabel(change) {
    var kind = structureChangeKind(change);
    if (!kind) return null;
    var noun = kind === 'row' ? 'Row' : 'Column';
    if (isDeletionChange(change)) return noun + ' deleted';
    if (isInsertionChange(change)) return noun + ' inserted';
    return null;
  }

  /** What an inserted row or column reads as when it holds no text yet. */
  function structureInsertedText(change) {
    var kind = structureChangeKind(change);
    return kind === 'row' ? 'New row' : kind === 'column' ? 'New column' : '';
  }

  var FORMAT_PROPERTY_LABELS = {
    font: 'Font',
    size: 'Size',
    bold: 'Bold',
    italic: 'Italic',
    underline: 'Underline',
    strike: 'Strikethrough',
    superscript: 'Superscript',
    subscript: 'Subscript',
    color: 'Text color',
    highlight: 'Highlight',
    alignment: 'Alignment',
    style: 'Style',
    list: 'List',
    indent: 'Indent',
    horizontalRule: 'Horizontal rule',
    columnWidths: 'Column widths',
    cellWidth: 'Cell width'
  };

  var FORMAT_PROPERTY_ORDER = [
    'font', 'size', 'bold', 'italic', 'underline', 'strike',
    'superscript', 'subscript', 'color', 'highlight', 'alignment',
    'style', 'list', 'indent', 'horizontalRule',
    'columnWidths', 'cellWidth'
  ];

  function sameFormatValue(left, right) {
    if (left === right) return true;
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
    try { return JSON.stringify(left) === JSON.stringify(right); } catch (_) { return false; }
  }

  function formatValueText(key, value) {
    if (value === null || value === undefined || value === '') return 'Default / inherited';
    if (typeof value === 'boolean') return value ? 'On' : 'Off';
    if (key === 'size') return String(value) + ' pt';
    if (key === 'indent') return String(value) + ' pt';
    if (key === 'cellWidth') return String(value) + ' pt';
    if (key === 'columnWidths' && Array.isArray(value)) {
      return value.map(function (width) { return String(width) + ' pt'; }).join(', ');
    }
    if (key === 'alignment') {
      var alignment = String(value);
      if (alignment === 'both') return 'Justified';
      return alignment.charAt(0).toUpperCase() + alignment.slice(1);
    }
    if (key === 'list' && value && typeof value === 'object') {
      return value.numId
        ? 'List ' + value.numId + ', level ' + (Number(value.level || 0) + 1)
        : 'List, level ' + (Number(value.level || 0) + 1);
    }
    return String(value);
  }

  function formatSummary(snapshot, properties) {
    var source = snapshot && typeof snapshot === 'object' ? snapshot : {};
    return (Array.isArray(properties) ? properties : []).map(function (key) {
      return FORMAT_PROPERTY_LABELS[key] + ': ' + formatValueText(key, source[key]);
    }).join('; ');
  }

  function formatChangeDetailsFromRevision(revision) {
    if (!revision) return null;
    var before = revision.formatBefore || revision.format_before || null;
    var after = revision.formatAfter || revision.format_after || null;
    var kind = revision.formatKind || revision.format_kind || null;
    if ((!before || !after) && revision.metadata && revision.metadata.format_change) {
      var persisted = revision.metadata.format_change;
      before = before || persisted.before || null;
      after = after || persisted.after || null;
      kind = kind || persisted.kind || null;
    }
    if (!before || !after) return null;
    var properties = FORMAT_PROPERTY_ORDER.filter(function (key) {
      return !sameFormatValue(before[key], after[key]);
    });
    if (!properties.length) return null;
    return {
      kind: kind === 'paragraph' ? 'paragraph' : kind === 'table' ? 'table' : 'text',
      properties: properties,
      before: before,
      after: after,
      originalText: formatSummary(before, properties),
      proposedText: formatSummary(after, properties)
    };
  }

  function changeOriginalText(change) {
    if (!change) return '';
    if (isFormattingChange(change)) {
      var formatDetails = formatChangeDetailsFromRevision(change);
      if (formatDetails) return formatDetails.originalText;
    }
    return change.original_text || (isDeletionChange(change) ? reviewItemText(change) : '');
  }

  function changeProposedText(change) {
    if (!change) return '';
    if (isFormattingChange(change)) {
      var formatDetails = formatChangeDetailsFromRevision(change);
      if (formatDetails) return formatDetails.proposedText;
    }
    var proposed = change.proposed_text || (isInsertionChange(change) ? reviewItemText(change) : '');
    if (!proposed && isInsertionChange(change)) return structureInsertedText(change);
    return proposed;
  }

  // Edit-script operation names (replaceText, insertText...) in words a person reads.
  var OPERATION_LABELS = {
    replace: 'Replacement', replacetext: 'Replacement',
    insert: 'Insertion', inserttext: 'Insertion', insertparagraph: 'New paragraph',
    delete: 'Deletion', deletetext: 'Deletion', deleteparagraph: 'Paragraph removed'
  };

  function operationLabel(operation) {
    var key = String(operation || '').replace(/[\s_-]/g, '').toLowerCase();
    if (OPERATION_LABELS[key]) return OPERATION_LABELS[key];
    var words = String(operation || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Change';
  }

  function changeLabel(item) {
    if (item && item.operation === 'replace') return 'Replacement';
    var structureLabel = structureChangeLabel(item);
    if (structureLabel) return structureLabel;
    if (isFormattingChange(item)) {
      var details = formatChangeDetailsFromRevision(item);
      // A column resize is recorded as a table property change (w:tblGridChange); it reads as one.
      if (details && details.kind === 'table') return 'Table resized';
      return details && details.properties.length === 1
        ? FORMAT_PROPERTY_LABELS[details.properties[0]]
        : 'Formatting';
    }
    if (item && item.operation) return operationLabel(item.operation);
    if (item && item.type === 'replace') return 'Replacement';
    if (item && item.type === 'del') return 'Deletion';
    if (item && item.type === 'ins') return 'Insertion';
    return 'Change';
  }

  function changeStatus(item) {
    if (item && item.released_in && item.released_in.release_number) {
      return { label: 'Released', tone: 'released' };
    }
    var status = item && item.status ? String(item.status) : 'proposed';
    if (status === 'accepted') return { label: 'Accepted', tone: 'accepted' };
    if (status === 'rejected') return { label: 'Rejected', tone: 'rejected' };
    return { label: 'Pending', tone: 'pending' };
  }

  function sourceChangesForReviewChange(change) {
    if (!change) return [];
    if (Array.isArray(change.source_changes)) return change.source_changes.filter(Boolean);
    return [change];
  }

  function editScriptKeyForChange(change) {
    var script = change && (change.edit_script || change.editScript);
    var ops = script && Array.isArray(script.ops) ? script.ops : [];
    if (!ops.length) return null;
    try {
      return JSON.stringify(ops);
    } catch (_) {
      return null;
    }
  }

  function editScriptGroupIdForChange(change) {
    var script = change && (change.edit_script || change.editScript);
    if (!script || typeof script !== 'object') return '';
    return String(
      script.group_id ||
      script.groupId ||
      script.change_group_id ||
      script.changeGroupId ||
      ''
    );
  }

  function reviewChangeIdentityKey(change) {
    if (!change) return '';
    var metadata = change.metadata || {};
    var anchor = change.anchor || {};
    return String(
      editScriptGroupIdForChange(change) ||
      change.change_group_id ||
      change.changeGroupId ||
      change.group_id ||
      change.change_id ||
      metadata.change_group_id ||
      metadata.changeGroupId ||
      metadata.group_id ||
      metadata.change_id ||
      anchor.change_group_id ||
      anchor.group_id ||
      ''
    );
  }

  function sameReviewChangeMoment(a, b) {
    if (!a || !b) return false;
    var leftIdentity = reviewChangeIdentityKey(a);
    var rightIdentity = reviewChangeIdentityKey(b);
    if (leftIdentity && rightIdentity) return leftIdentity === rightIdentity;
    var leftScriptKey = editScriptKeyForChange(a);
    var rightScriptKey = editScriptKeyForChange(b);
    return !!(leftScriptKey && rightScriptKey && leftScriptKey === rightScriptKey);
  }

  function editScriptOpsForReviewChange(change) {
    var ops = [];
    var seen = {};
    sourceChangesForReviewChange(change).forEach(function (source) {
      var script = source && (source.edit_script || source.editScript);
      var scriptOps = Array.isArray(script) ? script : (script && Array.isArray(script.ops) ? script.ops : []);
      scriptOps.forEach(function (op) {
        if (!op) return;
        var key;
        try {
          key = JSON.stringify(op);
        } catch (_) {
          key = String(ops.length);
        }
        if (seen[key]) return;
        seen[key] = true;
        ops.push(op);
      });
    });
    return ops;
  }

  // =========================================================================
  // Display grouping (adjacent fragments of one moment render as one change)
  // =========================================================================

  function mergeReviewChangeRun(run, startIndex) {
    var sources = Array.isArray(run) ? run.filter(Boolean) : [];
    if (!sources.length) return null;
    var original = '';
    var proposed = '';
    var revisionIds = [];
    var hasRemoved = false;
    var hasAdded = false;
    sources.forEach(function (source) {
      var sourceOriginal = changeOriginalText(source);
      var sourceProposed = changeProposedText(source);
      if (sourceOriginal) {
        original += sourceOriginal;
        hasRemoved = true;
      }
      if (sourceProposed) {
        proposed += sourceProposed;
        hasAdded = true;
      }
      var revisionId = source && source.anchor && source.anchor.revision_id;
      if (!revisionId && source && source.id) revisionId = source.id;
      if (revisionId && revisionIds.indexOf(String(revisionId)) === -1) revisionIds.push(String(revisionId));
    });
    var first = sources[0];
    var last = sources[sources.length - 1];
    var formattingOnly = sources.every(isFormattingChange);
    if (formattingOnly) {
      var uniqueOriginal = [];
      var uniqueProposed = [];
      sources.forEach(function (source) {
        var sourceOriginal = changeOriginalText(source);
        var sourceProposed = changeProposedText(source);
        if (sourceOriginal && uniqueOriginal.indexOf(sourceOriginal) === -1) uniqueOriginal.push(sourceOriginal);
        if (sourceProposed && uniqueProposed.indexOf(sourceProposed) === -1) uniqueProposed.push(sourceProposed);
      });
      original = uniqueOriginal.join(' · ');
      proposed = uniqueProposed.join(' · ');
    }
    var operation = formattingOnly ? 'format' : (hasRemoved && hasAdded ? 'replace' : (hasRemoved ? 'delete' : 'insert'));
    var identityKey = reviewChangeIdentityKey(first) || reviewChangeIdentityKey(last);
    var mergedOps = editScriptOpsForReviewChange({ source_changes: sources });
    var firstScript = first && (first.edit_script || first.editScript);
    var lastScript = last && (last.edit_script || last.editScript);
    var scriptAuthor = (firstScript && firstScript.author) ||
      (lastScript && lastScript.author) ||
      (first.metadata && first.metadata.author) ||
      (last.metadata && last.metadata.author) ||
      'Reviewer';
    var scriptDate = (firstScript && firstScript.date) ||
      (lastScript && lastScript.date) ||
      (first.metadata && first.metadata.date) ||
      (last.metadata && last.metadata.date) ||
      new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    var mergedScript = mergedOps.length
      ? { version: '0', author: String(scriptAuthor), date: String(scriptDate), ops: mergedOps }
      : (first.edit_script || first.editScript || null);
    if (mergedScript && identityKey) mergedScript.group_id = identityKey;
    return {
      change_key: (first.change_key || first.id || startIndex) + ':' + operation + ':merged',
      status: first.status || last.status || 'proposed',
      operation: operation,
      type: operation,
      original_text: original || null,
      proposed_text: proposed || null,
      edit_script: mergedScript,
      anchor: Object.assign({}, first.anchor || { index: startIndex }, {
        index: first && first.anchor && Number.isFinite(Number(first.anchor.index)) ? Number(first.anchor.index) : startIndex,
        revision_ids: revisionIds
      }),
      source_changes: sources,
      metadata: Object.assign({}, last.metadata || {}, first.metadata || {}, identityKey ? { change_group_id: identityKey } : {}),
      released_in: first.released_in || last.released_in || null
    };
  }

  function fragmentRunHasProposedText(run) {
    return (Array.isArray(run) ? run : []).some(function (change) {
      return !!changeProposedText(change);
    });
  }

  function adjacentDeletionFragmentRun(items, startIndex) {
    var current = items[startIndex];
    if (!isDeletionChange(current)) return null;
    var run = [current];
    var cursor = startIndex + 1;
    while (cursor < items.length && isDeletionChange(items[cursor]) && sameReviewChangeMoment(current, items[cursor])) {
      run.push(items[cursor]);
      cursor += 1;
    }
    if (cursor < items.length
      && sameReviewChangeMoment(current, items[cursor])
      && (isInsertionChange(items[cursor]) || reviewChangeOperation(items[cursor]) === 'replace')) {
      run.push(items[cursor]);
      cursor += 1;
    }
    return run.length > 1 && fragmentRunHasProposedText(run)
      ? { run: run, nextIndex: cursor }
      : null;
  }

  function adjacentIdentityRun(items, startIndex) {
    var current = items[startIndex];
    var identity = reviewChangeIdentityKey(current);
    if (!identity) return null;
    var run = [current];
    var cursor = startIndex + 1;
    while (cursor < items.length && reviewChangeIdentityKey(items[cursor]) === identity) {
      run.push(items[cursor]);
      cursor += 1;
    }
    return run.length > 1
      ? { run: run, nextIndex: cursor }
      : null;
  }

  function displayReviewChanges(changes) {
    var items = Array.isArray(changes) ? changes : [];
    var grouped = [];
    for (var i = 0; i < items.length; i++) {
      var current = items[i];
      var identityRun = adjacentIdentityRun(items, i);
      if (identityRun) {
        grouped.push(mergeReviewChangeRun(identityRun.run, i));
        i = identityRun.nextIndex - 1;
        continue;
      }
      var adjacentRun = adjacentDeletionFragmentRun(items, i);
      if (adjacentRun) {
        grouped.push(mergeReviewChangeRun(adjacentRun.run, i));
        i = adjacentRun.nextIndex - 1;
        continue;
      }
      var next = items[i + 1];
      if (isDeletionChange(current) && isInsertionChange(next) && sameReviewChangeMoment(current, next)) {
        grouped.push(mergeReviewChangeRun([current, next], i));
        i += 1;
      } else {
        if (current && !current.source_changes) {
          grouped.push(Object.assign({}, current, { source_changes: [current] }));
        } else {
          grouped.push(current);
        }
      }
    }
    return grouped;
  }

  // =========================================================================
  // Revision targeting: revert and direct-edit of unreleased changes
  // =========================================================================

  function revisionIdsForReviewChange(change) {
    var ids = [];
    sourceChangesForReviewChange(change).forEach(function (source) {
      var revisionId = source && source.anchor && source.anchor.revision_id;
      if (!revisionId && source && source.id) revisionId = source.id;
      if (revisionId && ids.indexOf(String(revisionId)) === -1) ids.push(String(revisionId));
    });
    var anchorIds = change && change.anchor && Array.isArray(change.anchor.revision_ids) ? change.anchor.revision_ids : [];
    anchorIds.forEach(function (revisionId) {
      if (revisionId && ids.indexOf(String(revisionId)) === -1) ids.push(String(revisionId));
    });
    return ids;
  }

  function liveRevisionChangesForChange(change, reviewState) {
    var ids = revisionIdsForReviewChange(change);
    if (!ids.length) return [];
    var revisions = Array.isArray(reviewState && reviewState.revisions) ? reviewState.revisions : [];
    var byId = {};
    ids.forEach(function (id) { byId[String(id)] = true; });
    return revisions.filter(function (revision) {
      return revision && revision.id && byId[String(revision.id)] && (revision.editScript || revision.edit_script);
    }).map(function (revision, index) {
      var mapped = changesFromRevisions([revision])[0];
      if (!mapped) return null;
      mapped.change_key = 'live-revision:' + revision.id;
      mapped.anchor.index = index;
      return mapped;
    }).filter(Boolean);
  }

  function editableOpsForChange(change, reviewState) {
    var liveChanges = liveRevisionChangesForChange(change, reviewState);
    if (liveChanges.length) return editScriptOpsForReviewChange({ source_changes: liveChanges });
    return editScriptOpsForReviewChange(change);
  }

  function isReplacementReviewChange(change) {
    if (!change) return false;
    if (reviewChangeOperation(change) === 'replace') return true;
    return Boolean(changeOriginalText(change) && changeProposedText(change));
  }

  function firstEditableDraftOpForChange(change, nextText, reviewState) {
    var ops = editableOpsForChange(change, reviewState);
    if (!ops.length) return null;
    var text = String(nextText || '');
    var preferredOps = [];
    if (isInsertionChange(change) && !isReplacementReviewChange(change)) {
      preferredOps = ['insertText', 'insertBlocks'];
    } else if (isDeletionChange(change) && !text) {
      preferredOps = ['deleteText'];
    } else if (isDeletionChange(change)) {
      preferredOps = ['deleteText', 'replaceText'];
    } else {
      preferredOps = ['replaceText', 'deleteText', 'insertText', 'insertBlocks'];
    }
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i] || {};
      if (preferredOps.indexOf(op.op) === -1) continue;
      if (op.op === 'replaceText' && op.range) {
        return {
          op: 'replaceText',
          range: Object.assign({}, op.range),
          text: text
        };
      }
      if (op.op === 'insertText' && op.at) {
        return {
          op: 'insertText',
          at: Object.assign({}, op.at),
          text: text
        };
      }
      if (op.op === 'insertBlocks' && op.at) {
        return {
          op: 'insertText',
          at: Object.assign({}, op.at),
          text: text
        };
      }
      if (op.op === 'deleteText' && op.range && text) {
        return {
          op: 'replaceText',
          range: Object.assign({}, op.range),
          text: text
        };
      }
    }
    return null;
  }

  function canEditDraftReviewChange(change, reviewState) {
    if (!change) return false;
    if (change.released_in) return false;
    if (!revisionIdsForReviewChange(change).length) return false;
    return !!firstEditableDraftOpForChange(change, changeProposedText(change), reviewState);
  }

  function operationTextFromRuns(runs) {
    if (!Array.isArray(runs)) return '';
    return runs.map(function (run) { return run && run.text ? String(run.text) : ''; }).join('');
  }

  function insertedTextForOperation(op, fallback) {
    if (!op) return fallback || '';
    if (typeof op.text === 'string') return op.text;
    var runText = operationTextFromRuns(op.runs);
    return runText || fallback || '';
  }

  function inverseEditOpsForReleasedChange(change) {
    var sources = sourceChangesForReviewChange(change);
    var ops = editScriptOpsForReviewChange(change);
    if (!ops.length) return [];
    var inverse = [];
    for (var i = ops.length - 1; i >= 0; i--) {
      var op = ops[i];
      var source = sources[Math.min(i, sources.length - 1)] || change;
      if (!op || !op.op) continue;
      if (op.op === 'insertText') {
        var inserted = insertedTextForOperation(op, changeProposedText(source));
        var at = op.at || {};
        if (!inserted || !Number.isFinite(Number(at.paragraph)) || !Number.isFinite(Number(at.start))) return [];
        inverse.push({
          op: 'deleteText',
          range: {
            paragraph: Number(at.paragraph),
            start: Number(at.start),
            end: Number(at.start) + inserted.length
          }
        });
      } else if (op.op === 'deleteText') {
        var range = op.range || {};
        var original = changeOriginalText(source);
        if (!original || !Number.isFinite(Number(range.paragraph)) || !Number.isFinite(Number(range.start))) return [];
        inverse.push({
          op: 'insertText',
          at: {
            paragraph: Number(range.paragraph),
            start: Number(range.start)
          },
          text: original
        });
      } else if (op.op === 'replaceText') {
        var replaceRange = op.range || {};
        var proposed = insertedTextForOperation(op, changeProposedText(source));
        var replacementOriginal = changeOriginalText(source);
        if (!replacementOriginal || !Number.isFinite(Number(replaceRange.paragraph)) || !Number.isFinite(Number(replaceRange.start))) return [];
        inverse.push({
          op: 'replaceText',
          range: {
            paragraph: Number(replaceRange.paragraph),
            start: Number(replaceRange.start),
            end: Number(replaceRange.start) + proposed.length
          },
          text: replacementOriginal
        });
      } else {
        return [];
      }
    }
    return inverse;
  }

  // =========================================================================
  // Persisted batch edit-script replay helpers
  // =========================================================================

  function dedupeEditOps(ops) {
    var items = Array.isArray(ops) ? ops : [];
    var deduped = [];
    var seenOps = {};
    for (var i = 0; i < items.length; i++) {
      var op = items[i];
      if (!op) continue;
      var opKey;
      try {
        opKey = JSON.stringify(op);
      } catch (_) {
        opKey = null;
      }
      if (opKey && seenOps[opKey]) continue;
      if (opKey) seenOps[opKey] = true;
      deduped.push(op);
    }
    return deduped;
  }

  function editOpsFromBatch(batch) {
    var changes = replayOrderedBatchChanges(batch);
    var ops = [];
    var seenScripts = {};
    for (var i = 0; i < changes.length; i++) {
      var script = changes[i] && (changes[i].edit_script || changes[i].editScript);
      var scriptOps = dedupeEditOps(script && Array.isArray(script.ops) ? script.ops : []);
      if (!scriptOps.length) continue;
      var scriptKey;
      try {
        scriptKey = JSON.stringify(scriptOps);
      } catch (_) {
        scriptKey = null;
      }
      if (scriptKey && seenScripts[scriptKey]) continue;
      if (scriptKey) seenScripts[scriptKey] = true;
      for (var j = 0; j < scriptOps.length; j++) {
        if (scriptOps[j]) ops.push(scriptOps[j]);
      }
    }
    return ops;
  }

  function replayRevisionSequence(change) {
    var revisionId = change && change.anchor && (change.anchor.revision_id || change.anchor.revisionId);
    if (revisionId === undefined || revisionId === null || revisionId === '') {
      var keyMatch = String(change && (change.change_key || change.id) || '').match(/^revision:(\d+)$/);
      revisionId = keyMatch ? keyMatch[1] : '';
    }
    return /^\d+$/.test(String(revisionId || '')) ? Number(revisionId) : null;
  }

  function replayOrderedBatchChanges(batch) {
    var changes = Array.isArray(batch && batch.changes) ? batch.changes.slice() : [];
    var sequenced = changes.map(function (change, index) {
      return { change: change, index: index, sequence: replayRevisionSequence(change) };
    });
    // Numeric revision ids are assigned monotonically by the redline engine
    // and survive the draft API. Repository created_at/id order can differ
    // after Undo/Redo deletes and recreates rows, which makes structural ops
    // replay after later insertions and fail their original anchors. Only sort
    // when every row has the durable numeric sequence; otherwise preserve the
    // server order exactly.
    if (sequenced.length && sequenced.every(function (entry) { return entry.sequence !== null; })) {
      sequenced.sort(function (left, right) {
        return left.sequence - right.sequence || left.index - right.index;
      });
    }
    return sequenced.map(function (entry) { return entry.change; });
  }

  function editScriptsFromBatch(batch) {
    var replayScripts = batch && batch.review_metadata && Array.isArray(batch.review_metadata.replay_scripts)
      ? batch.review_metadata.replay_scripts
      : [];
    // Who made each saved change, by edit group: replay scripts saved before
    // they carried an author take it from the matching change.
    var provenanceByGroup = {};
    (batch && Array.isArray(batch.changes) ? batch.changes : []).forEach(function (change) {
      var saved = change && (change.edit_script || change.editScript);
      var savedGroup = saved && (saved.group_id || saved.groupId);
      var savedAuthor = (saved && saved.author) || (change.metadata && change.metadata.author);
      if (!savedGroup || !savedAuthor || provenanceByGroup[savedGroup]) return;
      provenanceByGroup[savedGroup] = {
        author: String(savedAuthor),
        date: (saved && saved.date) || (change.metadata && change.metadata.date) || null
      };
    });
    var normalizedReplayScripts = [];
    for (var replayIndex = 0; replayIndex < replayScripts.length; replayIndex++) {
      var replayScript = replayScripts[replayIndex];
      var replayOps = replayScript && Array.isArray(replayScript.ops)
        ? replayScript.ops.filter(Boolean)
        : [];
      if (!replayOps.length) continue;
      var groupIdsInScript = [replayScript.group_id || replayScript.groupId]
        .concat(Array.isArray(replayScript.op_group_ids) ? replayScript.op_group_ids : []);
      var provenance = null;
      for (var g = 0; g < groupIdsInScript.length && !provenance; g++) {
        provenance = groupIdsInScript[g] ? provenanceByGroup[groupIdsInScript[g]] || null : null;
      }
      var normalizedReplay = { version: '0', ops: replayOps };
      // No known author: leave it out and the editor attributes it as before.
      var replayAuthor = replayScript.author || (provenance && provenance.author);
      if (replayAuthor) normalizedReplay.author = String(replayAuthor);
      var replayDate = replayScript.date || (provenance && provenance.date);
      if (replayDate) normalizedReplay.date = String(replayDate);
      var replayGroupId = replayScript.group_id || replayScript.groupId;
      if (replayGroupId) normalizedReplay.group_id = String(replayGroupId);
      if (Array.isArray(replayScript.op_group_ids) && replayScript.op_group_ids.length === replayOps.length) {
        normalizedReplay.op_group_ids = replayScript.op_group_ids.map(function (groupId) {
          return String(groupId || replayGroupId || '');
        });
      }
      var replayBaseHash = replayScript.baseDocumentHash || replayScript.base_document_hash;
      if (replayBaseHash) normalizedReplay.baseDocumentHash = String(replayBaseHash);
      normalizedReplayScripts.push(normalizedReplay);
    }
    // This is the authoritative action chronology emitted by lana-editor.
    // Older drafts do not have it and continue through the per-change fallback
    // below, preserving full backward compatibility.
    if (normalizedReplayScripts.length) return normalizedReplayScripts;

    var changes = displayReviewChanges(replayOrderedBatchChanges(batch));
    var scripts = [];
    var seenScripts = {};
    for (var i = 0; i < changes.length; i++) {
      var script = changes[i] && (changes[i].edit_script || changes[i].editScript);
      var scriptOps = dedupeEditOps(script && Array.isArray(script.ops) ? script.ops : []);
      if (!scriptOps.length) continue;
      var groupId = script && (script.group_id || script.groupId);
      var author = script && script.author
        ? String(script.author)
        : (changes[i] && changes[i].metadata && changes[i].metadata.author ? String(changes[i].metadata.author) : 'Reviewer');
      var date = script && script.date
        ? String(script.date)
        : (changes[i] && changes[i].metadata && changes[i].metadata.date ? String(changes[i].metadata.date) : new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'));
      var normalizedScript = {
        version: '0',
        author: author,
        date: date,
        ops: scriptOps
      };
      if (groupId) normalizedScript.group_id = String(groupId);
      var baseDocumentHash = script && (script.baseDocumentHash || script.base_document_hash);
      if (baseDocumentHash) normalizedScript.baseDocumentHash = String(baseDocumentHash);
      var scriptKey;
      try {
        scriptKey = JSON.stringify(normalizedScript);
      } catch (_) {
        scriptKey = null;
      }
      if (scriptKey && seenScripts[scriptKey]) continue;
      if (scriptKey) seenScripts[scriptKey] = true;
      scripts.push(normalizedScript);
    }
    return scripts;
  }

  // =========================================================================
  // Annotations: highlights, comment threads and redline notes. They live in
  // the draft batch's review_metadata.comments beside the change list, so
  // they ride with the draft, release with it and revert with it. A thread
  // carries a kind, a colour for highlights, and a structured anchor the
  // editor can draw: visible-text/1 (paragraph and offsets, the redline
  // service's own space) for DOCX, pdf-page/1 (page and rects in points) for
  // a PDF. Older comments carry only the flat text offsets and keep working.
  // =========================================================================

  var ANNOTATION_KINDS = ['comment', 'highlight', 'redline'];
  var HIGHLIGHT_COLORS = [
    { value: '#FFE066', label: 'Yellow' },
    { value: '#86EFAC', label: 'Green' },
    { value: '#93C5FD', label: 'Blue' },
    { value: '#F9A8D4', label: 'Pink' }
  ];
  var DEFAULT_HIGHLIGHT_COLOR = HIGHLIGHT_COLORS[0].value;
  var ANNOTATION_TEXT_LIMIT = 2000;

  function annotationKind(item) {
    var kind = String((item && item.kind) || 'comment').toLowerCase();
    return ANNOTATION_KINDS.indexOf(kind) === -1 ? 'comment' : kind;
  }

  /** The item's colour as #RRGGBB; a highlight without one takes the default, anything else none. */
  function annotationColor(item, kind) {
    var value = String((item && item.color) || '').trim();
    if (/^#[0-9a-f]{6}$/i.test(value)) return value.toUpperCase();
    return (kind || annotationKind(item)) === 'highlight' ? DEFAULT_HIGHLIGHT_COLOR : '';
  }

  function annotationLabel(item) {
    var kind = annotationKind(item);
    if (kind === 'highlight') return 'Highlight';
    if (kind === 'redline') return 'Suggested change';
    return 'Comment';
  }

  function nonNegativeInteger(value) {
    var number = Number(value);
    return Number.isInteger(number) && number >= 0 ? number : null;
  }

  /** A structured anchor in one of the two spaces, or null when it is not one. */
  function normalizeAnnotationAnchor(anchor) {
    if (!anchor || typeof anchor !== 'object') return null;
    if (anchor.space === 'visible-text/1' && Array.isArray(anchor.ranges)) {
      var ranges = anchor.ranges.map(function (range) {
        var paragraph = nonNegativeInteger(range && range.paragraph);
        var start = nonNegativeInteger(range && range.start);
        var end = nonNegativeInteger(range && range.end);
        return paragraph !== null && start !== null && end !== null && end > start
          ? { paragraph: paragraph, start: start, end: end }
          : null;
      }).filter(Boolean);
      if (!ranges.length) return null;
      var textAnchor = { space: 'visible-text/1', ranges: ranges };
      if (anchor.text) textAnchor.text = String(anchor.text).slice(0, ANNOTATION_TEXT_LIMIT);
      if (anchor.hash) textAnchor.hash = String(anchor.hash);
      return textAnchor;
    }
    if (anchor.space === 'pdf-page/1' && Array.isArray(anchor.rects)) {
      var page = Number(anchor.page);
      var rects = anchor.rects.map(function (rect) {
        var values = ['x', 'y', 'w', 'h'].map(function (key) { return Number(rect && rect[key]); });
        var finite = values.every(function (value) { return Number.isFinite(value); });
        return finite && values[0] >= 0 && values[1] >= 0 && values[2] > 0 && values[3] > 0
          ? { x: values[0], y: values[1], w: values[2], h: values[3] }
          : null;
      }).filter(Boolean);
      if (!Number.isInteger(page) || page < 1 || !rects.length) return null;
      return { space: 'pdf-page/1', page: page, rects: rects };
    }
    return null;
  }

  /** The threads the editor can draw: those with a structured anchor, as the embed takes them. */
  function embedAnnotationsFrom(threads) {
    return (Array.isArray(threads) ? threads : []).map(function (thread) {
      var anchor = normalizeAnnotationAnchor(thread && thread.anchor);
      if (!thread || !thread.id || !anchor) return null;
      var kind = annotationKind(thread);
      return {
        id: String(thread.id),
        kind: kind,
        color: annotationColor(thread, kind) || null,
        anchor: anchor,
        resolved: String(thread.status || '').toLowerCase() === 'resolved'
      };
    }).filter(Boolean);
  }

  /**
   * A new thread in the persisted shape: an id from the kind and the clock, the
   * author, the anchor and quote, open with no replies. A highlight may carry
   * no text; a comment or a suggested change must.
   */
  function buildAnnotationThread(input) {
    var source = input || {};
    var kind = annotationKind(source);
    var text = String(source.text || '').trim();
    if (!text && kind !== 'highlight') return null;
    var anchor = normalizeAnnotationAnchor(source.anchor);
    var quote = String(source.quote || (anchor && anchor.text) || '').trim();
    var now = source.date || new Date().toISOString();
    var id = String(source.id || (kind + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)));
    var thread = {
      id: id,
      thread_id: id,
      kind: kind,
      color: annotationColor(source, kind),
      author: source.author || 'Reviewer',
      author_id: String(source.author_id || source.authorId || ''),
      date: now,
      created_at: now,
      updated_at: now,
      text: text,
      scope: anchor || quote ? 'selection' : 'document',
      anchor_text: quote.slice(0, 500),
      anchor: anchor,
      status: 'open',
      replies: []
    };
    if (kind === 'redline') thread.proposed_text = String(source.proposed_text || source.proposedText || '').trim();
    return thread;
  }

  /**
   * The open suggested changes among a document's threads: the ones a
   * converted copy can accept as tracked edits. Each needs the suggested text
   * and something to find on the page (the text as printed, else the quote).
   */
  function openSuggestedChanges(threads) {
    return (Array.isArray(threads) ? threads : []).filter(function (thread) {
      if (!thread || annotationKind(thread) !== 'redline') return false;
      if (String(thread.status || 'open').toLowerCase() === 'resolved') return false;
      var proposed = String(thread.proposed_text || thread.proposedText || '').trim();
      var printed = String(thread.anchor_text || (thread.anchor && thread.anchor.text) || '').trim();
      return proposed.length > 0 && printed.length > 0 && !/^Page \d+$/.test(printed);
    });
  }

  /** The threads persisted on a batch. */
  function batchReviewThreads(batch) {
    var metadata = batch && batch.review_metadata;
    return metadata && Array.isArray(metadata.comments) ? metadata.comments.filter(Boolean) : [];
  }

  /** Threads shipped in released versions, read-only and stamped with their release. */
  function releasedReviewThreads(groups) {
    var out = [];
    (Array.isArray(groups) ? groups : []).forEach(function (group) {
      var release = group && group.release ? group.release : {};
      batchReviewThreads(group).forEach(function (thread) {
        out.push(Object.assign({}, thread, {
          released_in: {
            id: release.id || (group && group.release_id) || '',
            release_number: release.release_number || null,
            released_at: release.released_at || null
          },
          read_only: true
        }));
      });
    });
    return out;
  }

  /** Open or Resolved, with the same tone both pages already used for it. */
  function annotationStatusLabel(thread) {
    var resolved = String((thread && thread.status) || 'open').toLowerCase() === 'resolved';
    return { label: resolved ? 'Resolved' : 'Open', tone: resolved ? 'release' : 'draft', resolved: resolved };
  }

  /** The author line for a thread card; a thread with no author reads as "Reviewer". */
  function annotationAuthorLabel(thread) {
    return (thread && thread.author) || 'Reviewer';
  }

  /**
   * Finds the on-screen card for an annotation or comment thread, scrolls it
   * into view and pulses it with the "is-located" class both pages already
   * use for this. Both pages did this by hand under a different id attribute
   * and a different way of switching to the Comments tab first; those two
   * differences are the only reason this takes options instead of just an id.
   */
  function focusAnnotationCardInDom(options) {
    var opts = options || {};
    var id = String(opts.annotationId || '');
    if (!id) return false;
    if (typeof opts.activateTab === 'function') opts.activateTab();
    var doc = opts.document || (typeof document !== 'undefined' ? document : null);
    if (!doc || typeof doc.querySelector !== 'function') return false;
    var attribute = opts.attribute || 'data-review-annotation-id';
    // No regex: strip the two characters that would break out of the
    // attribute selector's quoted value.
    var safeId = id.split('"').join('').split('\\').join('');
    var card = doc.querySelector('[' + attribute + '="' + safeId + '"]');
    if (!card) return false;
    if (typeof card.scrollIntoView === 'function') card.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (card.classList && typeof card.classList.add === 'function') {
      card.classList.add('is-located');
      var pulseMs = Number.isFinite(opts.pulseMs) ? opts.pulseMs : 1600;
      setTimeout(function () { card.classList.remove('is-located'); }, pulseMs);
    }
    return true;
  }

  /**
   * The Display picker's option list: the scanned source (if this is a
   * converted copy), the original/editable-copy document, every other
   * editable copy of the same PDF, the current working draft, then every
   * release, newest first. A pure function of the review lineage so the
   * picker and its tests build the same list from the same inputs; the two
   * date formatters are passed in because the timezone/locale rules they
   * apply stay page-local (see the escapeHtml/confidenceLabel/formatCopyMoment
   * note in the consolidation plan for why formatCopyMoment does not move
   * here itself).
   */
  function reviewVersionSelectOptions(input) {
    var opts = input || {};
    var conversionSource = opts.conversionSource || null;
    var editableCopies = Array.isArray(opts.editableCopies) ? opts.editableCopies : [];
    var hasCurrentDraftChanges = Boolean(opts.hasCurrentDraftChanges);
    var pendingRelease = Boolean(opts.pendingRelease);
    var releases = Array.isArray(opts.releases) ? opts.releases : [];
    var formatCopyMoment = typeof opts.formatCopyMoment === 'function' ? opts.formatCopyMoment : function () { return ''; };
    var formatDate = typeof opts.formatDate === 'function' ? opts.formatDate : function () { return ''; };

    var options = [];
    if (conversionSource) {
      options.push({
        value: 'source-original',
        label: 'Original PDF',
        description: conversionSource.filename || 'Scanned source this copy was converted from',
        group: 'Document'
      });
    }
    options.push({
      value: 'original',
      label: conversionSource ? 'Editable copy' : 'Original',
      description: conversionSource ? 'DOCX converted from the PDF' : 'Source document',
      group: 'Document'
    });
    for (var c = 0; c < editableCopies.length; c++) {
      var editableCopy = editableCopies[c];
      options.push({
        value: 'editable-copy:' + editableCopy.id,
        label: c === 0 ? 'Editable copy (latest)' : 'Editable copy',
        description: 'DOCX converted from this PDF' + (editableCopy.created_at ? ' · ' + formatCopyMoment(editableCopy.created_at) : ''),
        group: 'Document'
      });
    }
    options.push({
      value: 'current',
      label: 'Current draft',
      description: pendingRelease
        ? 'Saved draft pending release approval'
        : (hasCurrentDraftChanges ? 'Live unreleased edits' : 'Current document view'),
      group: 'Working copy'
    });
    for (var i = 0; i < releases.length; i++) {
      var release = releases[i];
      var label = release.released_document_filename || ('Version ' + release.release_number);
      var releasedAt = release.released_at ? formatDate(release.released_at) : '';
      options.push({
        value: release && release.id ? 'release:' + release.id : '',
        label: label,
        description: 'Version ' + (release.release_number || '') + (releasedAt ? ' · ' + releasedAt : ''),
        group: 'Versions'
      });
    }
    return options;
  }

  // =========================================================================
  // Review session: baseline tracking + persistable serialization
  // =========================================================================

  function reviewRevisionKey(revision) {
    if (!revision) return '';
    var revisionId = revision.id || revision.revision_id || revision.revisionId || '';
    var payload = {
      id: revisionId ? String(revisionId) : '',
      type: String((revision.type || revision.operation || revision.op || '')).toLowerCase(),
      text: revision.text !== undefined ? String(revision.text) : '',
      original_text: changeOriginalText(revision),
      proposed_text: changeProposedText(revision),
      format_kind: revision.formatKind || revision.format_kind || null,
      format_before: revision.formatBefore || revision.format_before || null,
      format_after: revision.formatAfter || revision.format_after || null,
      structure_kind: structureChangeKind(revision)
    };
    try {
      return JSON.stringify(payload);
    } catch (_) {
      return '';
    }
  }

  function rawReviewRevisions(reviewState) {
    var source = reviewState || {};
    return Array.isArray(source.revisions) ? source.revisions.filter(Boolean) : [];
  }

  /** Serialize editor revisions into persistable change rows. */
  function changesFromRevisions(revisions) {
    return (Array.isArray(revisions) ? revisions : []).filter(function (revision) {
      return Boolean(revision && (revision.editScript || revision.edit_script));
    }).map(function (revision, index) {
      var id = revision && revision.id ? String(revision.id) : String(index + 1);
      var type = revision && revision.type ? String(revision.type) : 'change';
      var text = revision && revision.text ? String(revision.text) : '';
      var editScript = revision && (revision.editScript || revision.edit_script) ? (revision.editScript || revision.edit_script) : null;
      var formatDetails = type === 'fmt' ? formatChangeDetailsFromRevision(revision) : null;
      var metadata = {
        author: revision && revision.author ? revision.author : null,
        date: revision && revision.date ? revision.date : null
      };
      if (formatDetails) {
        metadata.format_change = {
          kind: formatDetails.kind,
          properties: formatDetails.properties,
          before: formatDetails.before,
          after: formatDetails.after
        };
      }
      var structureKind = structureChangeKind(revision);
      if (structureKind) metadata.structure_change = { kind: structureKind };
      return {
        change_key: 'revision:' + id,
        status: 'proposed',
        operation: type === 'del' ? 'delete' : (type === 'ins' ? 'insert' : (type === 'fmt' ? 'format' : type)),
        original_text: type === 'del' ? text : (formatDetails ? formatDetails.originalText : null),
        proposed_text: type === 'ins' ? (text || structureInsertedText(revision) || text) : (formatDetails ? formatDetails.proposedText : null),
        edit_script: editScript,
        anchor: {
          type: 'editor_revision',
          revision_id: id,
          revision_type: type,
          index: index
        },
        metadata: metadata
      };
    });
  }

  function persistableReviewChange(change, index) {
    if (!change) return null;
    var script = change.edit_script || change.editScript || null;
    var ops = script && Array.isArray(script.ops) ? dedupeEditOps(script.ops) : [];
    var groupId = script && (script.group_id || script.groupId);
    var baseDocumentHash = script && script.baseDocumentHash;
    var editScript = ops.length
      ? {
          version: '0',
          author: String(script.author || (change.metadata && change.metadata.author) || 'Reviewer'),
          date: String(script.date || (change.metadata && change.metadata.date) || new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')),
          ops: ops
        }
      : null;
    // Keep editor-issued provenance alongside the operations. In particular,
    // do not rebuild or translate the ops: Lana Editor's EditScript contract
    // includes formatting and paragraph-boundary operations in addition to
    // text edits, and the review batch must persist each wire shape exactly.
    if (editScript && groupId) editScript.group_id = String(groupId);
    if (editScript && baseDocumentHash) editScript.baseDocumentHash = String(baseDocumentHash);
    return {
      change_key: String(change.change_key || change.id || ('change:' + (index + 1))),
      status: change.status || 'proposed',
      operation: change.operation || change.type || null,
      original_text: change.original_text !== undefined ? change.original_text : null,
      proposed_text: change.proposed_text !== undefined ? change.proposed_text : null,
      edit_script: editScript,
      anchor: change.anchor || {},
      reviewer_notes: change.reviewer_notes || null,
      metadata: change.metadata || {}
    };
  }

  /**
   * Map a persisted batch change row (as returned by the edit-batches API)
   * back to the exact wire shape the API accepts. The change schema is
   * strict, so server-added fields (id, batch_id, timestamps, released_in,
   * decided_*) must be dropped; everything else passes through untouched so
   * the server's decision-material comparison sees an identical change and
   * decided rows stay decided.
   */
  function persistedDraftChangePayload(change) {
    if (!change || !change.change_key) return null;
    return {
      change_key: String(change.change_key),
      status: change.status || 'proposed',
      operation: change.operation || null,
      original_text: change.original_text !== undefined ? change.original_text : null,
      proposed_text: change.proposed_text !== undefined ? change.proposed_text : null,
      edit_script: change.edit_script || change.editScript || null,
      anchor: change.anchor || {},
      reviewer_notes: change.reviewer_notes || null,
      metadata: change.metadata || {}
    };
  }

  /**
   * Tracks which revisions were already in the document when it opened (the
   * baseline) so only new, unreleased work is serialized into the draft batch.
   */
  function createReviewSession() {
    var baselineKeyCounts = {};
    var baselineRevisionIds = [];

    function reset() {
      baselineKeyCounts = {};
      baselineRevisionIds = [];
    }

    function captureBaseline(reviewState) {
      var counts = {};
      var ids = [];
      rawReviewRevisions(reviewState).forEach(function (revision) {
        var key = reviewRevisionKey(revision);
        if (!key) return;
        counts[key] = (counts[key] || 0) + 1;
        if (revision && revision.id) ids.push(String(revision.id));
      });
      baselineKeyCounts = counts;
      baselineRevisionIds = ids;
    }

    function unreleasedRevisions(reviewState) {
      var revisions = rawReviewRevisions(reviewState);
      var keys = Object.keys(baselineKeyCounts);
      if (!keys.length) return revisions;
      var remaining = Object.assign({}, baselineKeyCounts);
      return revisions.filter(function (revision) {
        var key = reviewRevisionKey(revision);
        if (key && remaining[key] > 0) {
          remaining[key] -= 1;
          return false;
        }
        return true;
      });
    }

    function normalizeChanges(reviewState) {
      return changesFromRevisions(unreleasedRevisions(reviewState));
    }

    function persistableChanges(reviewState) {
      return displayReviewChanges(normalizeChanges(reviewState)).map(persistableReviewChange).filter(Boolean);
    }

    return {
      reset: reset,
      captureBaseline: captureBaseline,
      unreleasedRevisions: unreleasedRevisions,
      normalizeChanges: normalizeChanges,
      persistableChanges: persistableChanges,
      baselineRevisionIds: function () { return baselineRevisionIds.slice(); },
      baselineKeyCounts: function () { return Object.assign({}, baselineKeyCounts); }
    };
  }

  // =========================================================================
  // Batch selection helpers
  // =========================================================================

  function isActiveDraftBatch(batch) {
    var status = batch && batch.status ? String(batch.status) : '';
    return status === 'draft' || status === 'proposed';
  }

  function activeDraftBatchFromList(list) {
    var batches = Array.isArray(list) ? list : [];
    for (var i = 0; i < batches.length; i++) {
      if (isActiveDraftBatch(batches[i])) {
        return batches[i];
      }
    }
    return null;
  }

  function activeDraftBatchForBaseVersion(list, baseFileVersionId, requireMatch) {
    if (!requireMatch) return activeDraftBatchFromList(list);
    var expected = String(baseFileVersionId || '');
    if (!expected) return null;
    var batches = Array.isArray(list) ? list : [];
    for (var i = 0; i < batches.length; i++) {
      if (isActiveDraftBatch(batches[i]) && String(batches[i].base_file_version_id || '') === expected) {
        return batches[i];
      }
    }
    return null;
  }

  function pendingReleaseBatchFromList(list) {
    var batches = Array.isArray(list) ? list : [];
    for (var i = 0; i < batches.length; i++) {
      if (batches[i] && batches[i].status === 'pending_release') {
        return batches[i];
      }
    }
    return null;
  }

  function requiresPendingReleaseBaseline(currentDraftBatch, pendingReleaseBatch, releases) {
    if (!pendingReleaseBatch || !pendingReleaseBatch.id) return false;
    var pendingId = String(pendingReleaseBatch.id);
    var items = Array.isArray(releases) ? releases : [];
    var parentReleased = items.some(function (release) {
      return release && String(release.edit_batch_id || '') === pendingId;
    });
    if (parentReleased) return false;
    if (!currentDraftBatch) return true;
    var metadata = currentDraftBatch.review_metadata && typeof currentDraftBatch.review_metadata === 'object'
      ? currentDraftBatch.review_metadata
      : {};
    return String(metadata.base_pending_release_batch_id || '') === pendingId;
  }

  /**
   * Resolve the immutable document whose bytes a saved draft was authored
   * against. Batches created from a released artifact keep that release's
   * file-version id even though the batch itself is re-parented to the
   * canonical source document.
   */
  function draftBaseDocumentId(batch, releases, sourceDocumentId) {
    var fallback = sourceDocumentId ? String(sourceDocumentId) : '';
    var reviewMetadata = batch && batch.review_metadata && typeof batch.review_metadata === 'object'
      ? batch.review_metadata
      : {};
    var parentPendingBatchId = String(reviewMetadata.base_pending_release_batch_id || '');
    var items = Array.isArray(releases) ? releases : [];
    if (parentPendingBatchId) {
      for (var parentIndex = 0; parentIndex < items.length; parentIndex += 1) {
        var parentRelease = items[parentIndex];
        if (!parentRelease || String(parentRelease.edit_batch_id || '') !== parentPendingBatchId) continue;
        var parentReleasedDocumentId = parentRelease.released_document_id || parentRelease.document_id;
        if (parentReleasedDocumentId) return String(parentReleasedDocumentId);
      }
    }
    var baseFileVersionId = batch && batch.base_file_version_id
      ? String(batch.base_file_version_id)
      : '';
    if (!baseFileVersionId) return fallback;
    for (var i = 0; i < items.length; i++) {
      var release = items[i];
      if (!release) continue;
      if (String(release.file_version_id || '') !== baseFileVersionId) continue;
      var releasedDocumentId = release.released_document_id || release.document_id;
      if (releasedDocumentId) return String(releasedDocumentId);
    }
    return fallback;
  }

  function previousReleaseDocumentId(release, releases, originalDocumentId) {
    var exactPreviousDocumentId = release && (
      release.previous_released_document_id ||
      release.previousReleasedDocumentId
    );
    if (exactPreviousDocumentId) return String(exactPreviousDocumentId);
    var releaseNumber = Number(release && release.release_number || 0);
    var items = Array.isArray(releases) ? releases : [];
    var previous = null;
    for (var i = 0; i < items.length; i++) {
      var candidate = items[i];
      var candidateNumber = Number(candidate && candidate.release_number || 0);
      var candidateDocumentId = candidate && (candidate.released_document_id || candidate.releasedDocumentId);
      if (!candidateDocumentId || (releaseNumber > 0 && candidateNumber >= releaseNumber)) continue;
      if (!previous || candidateNumber > Number(previous.release_number || 0)) previous = candidate;
    }
    return String(
      (previous && (previous.released_document_id || previous.releasedDocumentId)) ||
      originalDocumentId ||
      ''
    );
  }

  async function hydrateBatchDetail(options) {
    var api = options && options.api;
    var matterId = options && options.matterId;
    var documentId = String(options && options.documentId || '');
    var batch = options && options.batch;
    if (!batch || !batch.id || Array.isArray(batch.changes)) {
      return { batch: batch || null, failed: false, error: null };
    }
    if (!api) throw new Error('hydrateBatchDetail requires an api client.');
    try {
      var response = await api.get(documentBatchEndpoint(
        matterId,
        documentId,
        '/' + encodeURIComponent(batch.id)
      ));
      return {
        batch: responseData(response) || batch,
        failed: false,
        error: null
      };
    } catch (error) {
      return { batch: batch, failed: true, error: error };
    }
  }

  async function loadReleaseLineage(options) {
    var api = options && options.api;
    var matterId = options && options.matterId;
    var documentId = String(options && options.documentId || '');
    var pageSize = 20;
    if (!api) throw new Error('loadReleaseLineage requires an api client.');
    if (!documentId) throw new Error('loadReleaseLineage requires a documentId.');

    var releases = [];
    var seen = {};
    var metadata = {};
    var page = 1;
    while (page <= 250) {
      var suffix = '?limit=' + pageSize + (page > 1 ? '&page=' + page : '');
      var response = await api.get(matterEndpoint(
        matterId,
        '/documents/' + encodeURIComponent(documentId) + '/releases' + suffix
      ));
      var pageRows = Array.isArray(response && response.data) ? response.data : [];
      if (page === 1 && response && response.metadata) metadata = response.metadata;
      var added = 0;
      for (var i = 0; i < pageRows.length; i++) {
        var release = pageRows[i];
        var key = release && release.id ? String(release.id) : 'page:' + page + ':row:' + i;
        if (seen[key]) continue;
        seen[key] = true;
        releases.push(release);
        added += 1;
      }
      if (pageRows.length < pageSize || added === 0) break;
      page += 1;
    }
    return { data: releases, metadata: metadata };
  }

  // =========================================================================
  // API workflows (matter-scoped)
  // =========================================================================

  /**
   * Load the review lineage for a document: releases, batches, and the active
   * draft (with its changes). `documentId` may be a released artifact; the
   * canonical source id is resolved through the releases metadata.
   */
  async function loadWorkflow(options) {
    var api = options.api;
    var matterId = options.matterId;
    var documentId = String(options.documentId || '');
    var openedDocumentId = documentId;
    if (!api) throw new Error('loadWorkflow requires an api client.');
    if (!documentId) throw new Error('loadWorkflow requires a documentId.');

    var releasesResponse = await loadReleaseLineage({ api: api, matterId: matterId, documentId: documentId });
    var sourceDocumentId = documentId;
    var currentDocumentIsRelease = false;
    var metadataSourceDocumentId = releasesResponse && releasesResponse.metadata && releasesResponse.metadata.source_document_id
      ? String(releasesResponse.metadata.source_document_id)
      : '';
    if (releasesResponse && releasesResponse.metadata && releasesResponse.metadata.current_document_is_release) {
      currentDocumentIsRelease = true;
    }
    if (metadataSourceDocumentId && metadataSourceDocumentId !== sourceDocumentId) {
      sourceDocumentId = metadataSourceDocumentId;
      releasesResponse = await loadReleaseLineage({ api: api, matterId: matterId, documentId: sourceDocumentId });
    }

    var releases = Array.isArray(releasesResponse && releasesResponse.data) ? releasesResponse.data : [];
    var openedRelease = releases.find(function (release) {
      return release && String(release.released_document_id || '') === openedDocumentId;
    }) || null;
    var currentBaseFileVersionId = openedRelease && openedRelease.file_version_id
      ? String(openedRelease.file_version_id)
      : '';
    var query = '?limit=20&sort_by=updated_at&sort_dir=desc';
    var batchesResponse = await api.get(documentBatchEndpoint(matterId, sourceDocumentId, query));
    var batches = Array.isArray(batchesResponse && batchesResponse.data) ? batchesResponse.data : [];
    var currentDraftBatch = activeDraftBatchForBaseVersion(
      batches,
      currentBaseFileVersionId,
      currentDocumentIsRelease
    );
    var pendingReleaseBatch = pendingReleaseBatchFromList(batches);
    var draftDetailFailed = false;
    var pendingDetailFailed = false;

    if (currentDraftBatch && currentDraftBatch.id && options.loadDraftDetail !== false) {
      var draftDetail = await hydrateBatchDetail({ api: api, matterId: matterId, documentId: sourceDocumentId, batch: currentDraftBatch });
      currentDraftBatch = draftDetail.batch;
      draftDetailFailed = draftDetail.failed;
    }

    if (pendingReleaseBatch && pendingReleaseBatch.id && options.loadDraftDetail !== false) {
      var pendingDetail = await hydrateBatchDetail({ api: api, matterId: matterId, documentId: sourceDocumentId, batch: pendingReleaseBatch });
      pendingReleaseBatch = pendingDetail.batch;
      pendingDetailFailed = pendingDetail.failed;
    }

    return {
      sourceDocumentId: sourceDocumentId,
      currentDocumentIsRelease: currentDocumentIsRelease,
      currentBaseFileVersionId: currentBaseFileVersionId,
      releases: releases,
      batches: batches,
      currentDraftBatch: currentDraftBatch,
      pendingReleaseBatch: pendingReleaseBatch,
      draftDetailFailed: draftDetailFailed,
      pendingDetailFailed: pendingDetailFailed
    };
  }

  /** Load each release's persisted changes (grouped per release). */
  async function loadReleaseChangeGroups(options) {
    var api = options.api;
    var matterId = options.matterId;
    var documentId = String(options.documentId || '');
    var releases = Array.isArray(options.releases) ? options.releases : [];
    var groups = new Array(releases.length);
    var cursor = 0;
    async function loadNextGroup() {
      while (cursor < releases.length) {
        var index = cursor;
        cursor += 1;
        var release = releases[index];
        if (!release || !release.edit_batch_id) {
          groups[index] = {
            release_id: release && release.id,
            release: release,
            changes: [],
            failed: Boolean(release && release.id)
          };
        } else {
          try {
            var batchResponse = await api.get(documentBatchEndpoint(matterId, documentId, '/' + encodeURIComponent(release.edit_batch_id)));
            var batch = responseData(batchResponse);
            groups[index] = {
              release_id: release.id,
              release: release,
              changes: Array.isArray(batch && batch.changes) ? batch.changes : [],
              review_metadata: batch && batch.review_metadata ? batch.review_metadata : {},
              failed: false
            };
          } catch (error) {
            groups[index] = { release_id: release.id, release: release, changes: [], failed: true };
          }
        }
      }
    }
    var workerCount = Math.min(6, releases.length);
    var workers = [];
    for (var worker = 0; worker < workerCount; worker++) workers.push(loadNextGroup());
    await Promise.all(workers);
    return groups;
  }

  /**
   * Create or update the draft batch for a document. Creates against the
   * canonical source document; patches when an active draft batch id is given.
   */
  async function saveDraftBatch(options) {
    var api = options.api;
    var matterId = options.matterId;
    var payload = options.payload || {};
    var batch = options.batch || null;
    var documentId = String(options.documentId || '');
    if (!documentId) throw new Error('saveDraftBatch requires a documentId.');
    var response;
    if (batch && batch.id && isActiveDraftBatch(batch)) {
      // The server refuses the save (409 draft_changed) when someone else
      // saved the draft after this copy was read, instead of replacing it.
      var body = batch.updated_at ? Object.assign({}, payload, { expected_updated_at: new Date(batch.updated_at).toISOString() }) : payload;
      response = await api.patch(
        documentBatchEndpoint(matterId, documentId, '/' + encodeURIComponent(batch.id)),
        body
      );
    } else {
      response = await api.post(
        documentBatchEndpoint(matterId, documentId, ''),
        payload
      );
    }
    return responseData(response);
  }

  /** True when a save was refused because someone else saved the draft first. */
  function isDraftChangedError(error) {
    var data = error && error.data;
    var details = data && ((data.error && data.error.details) || data.details);
    return Boolean(error && error.status === 409 && details && details.reason === 'draft_changed');
  }

  /**
   * Whether the document's active draft was saved by someone other than
   * `viewerId` since `known` (the batch this editor holds) was read.
   * Resolves { changed, batch } with the newest active draft.
   */
  async function draftSavedByOthers(options) {
    var response = await options.api.get(
      documentBatchEndpoint(options.matterId, String(options.documentId || ''), '?limit=5&sort_by=updated_at&sort_dir=desc')
    );
    var list = responseData(response);
    var latest = activeDraftBatchFromList(Array.isArray(list) ? list : (list && list.data) || []);
    var known = options.known || null;
    if (!latest) return { changed: false, batch: null };
    var newer = !known || String(latest.id) !== String(known.id)
      || new Date(latest.updated_at).getTime() !== new Date(known.updated_at).getTime();
    var byOther = String(latest.updated_by || '') !== String(options.viewerId || '');
    return { changed: Boolean(newer && byOther), batch: latest };
  }

  /** Request a release of the given batch with the edited document bytes. */
  async function releaseBatch(options) {
    var api = options.api;
    var matterId = options.matterId;
    var documentId = String(options.documentId || '');
    var batchId = options.batchId;
    if (!batchId) throw new Error('releaseBatch requires a batchId.');
    var response = await api.post(
      documentBatchEndpoint(matterId, documentId, '/' + encodeURIComponent(batchId) + '/release'),
      options.payload || {}
    );
    return responseData(response);
  }

  // =========================================================================
  // Release byte helpers
  // =========================================================================

  function bytesToBase64(bytes) {
    var binary = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      var chunk = bytes.subarray(i, i + 0x8000);
      binary += String.fromCharCode.apply(null, chunk);
    }
    return btoa(binary);
  }

  function bytesToUtf8(bytes) {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }

  function hasDocxZipEnvelope(bytes) {
    if (!bytes || bytes.length < 22) return false;
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;
    var min = Math.max(0, bytes.length - 65557);
    for (var i = bytes.length - 22; i >= min; i--) {
      if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
        return true;
      }
    }
    return false;
  }

  var DOCX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

  function releaseFilenameFor(filename) {
    var name = filename || 'released-document.docx';
    if (/\.docx$/i.test(name)) return name.replace(/\.docx$/i, ' - released.docx');
    var match = /^(.+?)(\.[^.]+)$/.exec(name);
    if (match) return match[1] + ' - released' + match[2];
    return name + ' - released';
  }

  /**
   * Build the release payload for edited document bytes. DOCX bytes must be a
   * valid ZIP package; text-like content is sent as UTF-8 text.
   */
  function buildReleasePayload(options) {
    var contentType = options.contentType || DOCX_CONTENT_TYPE;
    var bytes = options.bytes;
    var releaseNotes = options.releaseNotes || 'Released from LANA review workflow.';
    if (contentType === DOCX_CONTENT_TYPE && !hasDocxZipEnvelope(bytes)) {
      throw new Error('The editor did not return a valid Word document package. Reload the document and try again.');
    }
    var payload = {
      approved: false,
      filename: options.releaseFilename || releaseFilenameFor(options.filename),
      content_type: contentType,
      release_notes: releaseNotes
    };
    if (contentType.indexOf('text/') === 0 || contentType === 'text/markdown') {
      payload.content_text = bytesToUtf8(bytes);
    } else {
      payload.content_base64 = bytesToBase64(bytes);
    }
    return payload;
  }

  // =========================================================================
  // Editor UI (the embed) and clean copies
  // =========================================================================

  // The in-app editor (its embed module, fonts and pdf.js) and the document API it calls
  // (rendering a DOCX, applying redlines) run on this computer: the client ships lana-editor and
  // its main process runs the service on a loopback port (electron-editor-service.js). Document
  // bytes stay here while they are viewed and edited; saving a new version still goes to Chef.
  // The address comes from the preload bridge; the page cannot set it. Without it (the service
  // is not running) the pages fall back to read-only.
  var EDITOR_UI_UNAVAILABLE = 'The LANA document editor is not running on this computer, ' +
    'so editing is not available here. The document is still readable.';
  var CLEAN_COPY_FAILED = 'A clean copy of the document could not be prepared, so nothing was released. ' +
    'Reload the document and try again.';

  function normalizeBaseUrl(value) {
    return String(value || '').trim().replace(/\/+$/, '');
  }

  /**
   * The editor's address on this computer, from the main process (electronAPI.editorService).
   * Returns '' when the editor is not running or the page has no bridge.
   */
  function editorUiBase() {
    var bridge = global.electronAPI && global.electronAPI.editorService;
    if (!bridge || typeof bridge.getBaseUrlSync !== 'function') return '';
    try {
      return normalizeBaseUrl(bridge.getBaseUrlSync());
    } catch (_) {
      return '';
    }
  }

  /**
   * A copy of a DOCX with every tracked change accepted, made in this browser
   * by a hidden editor instance, so a released version is clean. Non-DOCX
   * bytes pass through. Refuses (and releases nothing) when any tracked change
   * is left over.
   *
   * @param {Object} options
   * @param {Uint8Array} options.bytes
   * @param {string} [options.contentType]
   * @param {string} [options.filename]
   * @param {function(HTMLElement, Object): Object} options.mountEditor - mounts an editor instance in review mode
   * @param {Document} [options.document]
   * @returns {Promise<Uint8Array>}
   */
  async function acceptAllBytes(options) {
    var bytes = options.bytes;
    var contentType = options.contentType || DOCX_CONTENT_TYPE;
    if (contentType !== DOCX_CONTENT_TYPE) return bytes;
    if (!hasDocxZipEnvelope(bytes)) {
      throw new Error('The editor did not return a valid Word document package. Reload the document and try again.');
    }
    if (typeof options.mountEditor !== 'function') throw new Error(CLEAN_COPY_FAILED);
    var doc = options.document || global.document;
    var host = doc.createElement('div');
    host.className = 'lana-editor-offscreen';
    host.setAttribute('aria-hidden', 'true');
    doc.body.appendChild(host);
    var editor = null;
    try {
      editor = options.mountEditor(host, { mode: 'review' });
      if (!editor || typeof editor.open_file !== 'function' || typeof editor.decide !== 'function' ||
          typeof editor.reviewState !== 'function' || typeof editor.bytes !== 'function') {
        throw new Error(CLEAN_COPY_FAILED);
      }
      await editor.open_file(new File([bytes], options.filename || 'document.docx', { type: contentType }));
      var revisions = (editor.reviewState() || {}).revisions;
      var ids = (Array.isArray(revisions) ? revisions : []).map(function (revision) {
        return revision && revision.id ? String(revision.id) : '';
      }).filter(Boolean);
      if (ids.length) {
        await editor.decide({ decisions: ids.map(function (id) { return { id: id, action: 'accept' }; }) });
      }
      var left = (editor.reviewState() || {}).revisions;
      if (Array.isArray(left) && left.length) throw new Error(CLEAN_COPY_FAILED);
      var acceptedBytes = editor.bytes();
      if (!hasDocxZipEnvelope(acceptedBytes)) {
        throw new Error('The editor did not return a valid Word document package. Reload the document and try again.');
      }
      return acceptedBytes;
    } finally {
      if (editor && typeof editor.shutdown === 'function') {
        try { editor.shutdown(); } catch (_) {}
      }
      if (host.parentNode) host.parentNode.removeChild(host);
    }
  }

  // =========================================================================
  // LANA redline review (Chef: /matters/:m/documents/:d/redline-batches)
  // =========================================================================
  //
  // Redlines proposed by the Document Reviewer agent. Chef builds every copy
  // and records every decision; this module only calls it and turns its
  // problem codes into plain sentences.

  function redlineBatchEndpoint(matterId, documentId, path) {
    if (!documentId) throw new Error('A source document is required for this review operation.');
    return matterEndpoint(
      matterId,
      '/documents/' + encodeURIComponent(documentId) + '/redline-batches' + (path || '')
    );
  }

  function redlineBatchPath(batchId, suffix) {
    if (!batchId) throw new Error('A redline batch is required for this review operation.');
    return '/' + encodeURIComponent(batchId) + (suffix || '');
  }

  var REDLINE_MESSAGES = {
    REDLINE_EDITOR_UNAVAILABLE: 'Redline review is not available on this server yet.',
    REDLINE_BASE_DOCUMENT_CHANGED: 'The document changed since these suggestions were made. Run the review again.',
    REDLINE_DOCUMENT_NOT_FOUND: 'This document was not found, or you do not have access to it.',
    REDLINE_BATCH_NOT_FOUND: 'These suggestions are no longer on this document. Reload to see the current ones.',
    REDLINE_CHANGE_NOT_FOUND: 'One of these changes is no longer part of the suggestions. Reload and try again.',
    REDLINE_CHANGE_ALREADY_DECIDED: 'This change was already decided the other way. A decision is recorded once.',
    REDLINE_CONFLICTING_DECISIONS: 'The same change was both accepted and rejected. Choose one.',
    REDLINE_CHANGES_UNDECIDED: 'Accept or reject every change before releasing a new version.',
    REDLINE_NOTHING_ACCEPTED: 'No change was accepted, so there is no new version to release.',
    REDLINE_BATCH_RELEASED: 'These changes were already released as a new version.',
    REDLINE_RELEASE_PENDING_APPROVAL: 'A release of these changes is waiting for approval.',
    REDLINE_RELEASE_STALE_APPROVAL: 'The changes moved after approval was requested. Request a new release.',
    REDLINE_EDITOR_REJECTED: 'The document could not take this change. Reject it, or run the review again.',
    REDLINE_INVALID_REQUEST: 'That request could not be read. Reload and try again.',
    REDLINE_CONFLICT: 'These suggestions changed while you were working. Reload and try again.'
  };

  function redlineErrorCode(error) {
    if (!error) return '';
    var data = error.data || error.body || null;
    return String(error.code || (data && (data.code || (data.error && data.error.code))) || '');
  }

  /** A plain sentence for any error a redline review call raised. */
  function redlineErrorMessage(error) {
    var code = redlineErrorCode(error);
    if (REDLINE_MESSAGES[code]) return REDLINE_MESSAGES[code];
    var status = Number(error && error.status);
    // A server older than these routes answers a plain 404.
    if (status === 404 && code.indexOf('REDLINE_') !== 0) return REDLINE_MESSAGES.REDLINE_EDITOR_UNAVAILABLE;
    if (status === 403) return 'You do not have permission to do this.';
    if (status === 0) return 'The server could not be reached. Check the connection and try again.';
    return 'Redline review did not work this time. Try again.';
  }

  function redlineError(error) {
    var plain = new Error(redlineErrorMessage(error));
    plain.code = redlineErrorCode(error) || null;
    plain.status = error && error.status !== undefined ? error.status : null;
    plain.data = error && error.data ? error.data : null;
    plain.cause = error;
    return plain;
  }

  async function redlineCall(run) {
    try {
      return await run();
    } catch (error) {
      throw redlineError(error);
    }
  }

  /** GET /redline-batches: { data: [batch], metadata }. */
  async function listRedlineBatches(options) {
    var query = [];
    if (options.page) query.push('page=' + encodeURIComponent(options.page));
    if (options.limit) query.push('limit=' + encodeURIComponent(options.limit));
    if (options.status) query.push('status=' + encodeURIComponent(options.status));
    var endpoint = redlineBatchEndpoint(options.matterId, options.documentId, query.length ? '?' + query.join('&') : '');
    var response = await redlineCall(function () { return options.api.get(endpoint); });
    return {
      data: Array.isArray(response && response.data) ? response.data : [],
      metadata: (response && response.metadata) || {}
    };
  }

  /** GET /redline-batches/:id: the batch with its changes. */
  async function getRedlineBatch(options) {
    var endpoint = redlineBatchEndpoint(options.matterId, options.documentId, redlineBatchPath(options.batchId));
    return responseData(await redlineCall(function () { return options.api.get(endpoint); }));
  }

  /**
   * POST /decisions. Returns { batch, applied, unchanged }: `applied` were
   * recorded now, `unchanged` already had that decision.
   */
  async function decideRedlineChanges(options) {
    var decisions = (options.decisions || []).map(function (decision) {
      return { change_id: String(decision.change_id), action: decision.action === 'reject' ? 'reject' : 'accept' };
    });
    if (!decisions.length) throw new Error('Choose a change to accept or reject.');
    var endpoint = redlineBatchEndpoint(options.matterId, options.documentId, redlineBatchPath(options.batchId, '/decisions'));
    var data = responseData(await redlineCall(function () {
      return options.api.post(endpoint, { decisions: decisions });
    })) || {};
    return {
      batch: data.batch || null,
      applied: Array.isArray(data.applied) ? data.applied.map(String) : [],
      unchanged: Array.isArray(data.unchanged) ? data.unchanged.map(String) : []
    };
  }

  /**
   * POST /release. 201 is { outcome: 'released', release, document, ingestion };
   * 202 is { outcome: 'approval_required', approval_id, approval, batch }.
   */
  async function releaseRedlineBatch(options) {
    var body = {};
    if (options.releaseNotes) body.release_notes = String(options.releaseNotes);
    if (options.filename) body.filename = String(options.filename);
    if (options.retryApproval) body.retry_approval = true;
    var endpoint = redlineBatchEndpoint(options.matterId, options.documentId, redlineBatchPath(options.batchId, '/release'));
    var data = responseData(await redlineCall(function () { return options.api.post(endpoint, body); })) || {};
    if (data.approval_required) {
      return {
        outcome: 'approval_required',
        approval_id: data.approval_id || (data.approval && data.approval.id) || null,
        approval: data.approval || null,
        batch: data.batch || null
      };
    }
    return {
      outcome: 'released',
      release: data.release || null,
      document: data.document || null,
      ingestion: data.ingestion || null
    };
  }

  /**
   * GET /document?view=redline|accepted: the DOCX bytes Chef built. Uses the
   * API client's address and sign-in; errors are read as problem+json.
   * @returns {Promise<{bytes: Uint8Array, view: string, changeCount: number}>}
   */
  async function fetchRedlineDocument(options) {
    var api = options.api;
    var view = options.view === 'accepted' ? 'accepted' : 'redline';
    var endpoint = redlineBatchEndpoint(options.matterId, options.documentId,
      redlineBatchPath(options.batchId, '/document?view=' + view));
    var fetchImpl = options.fetch || global.fetch;
    var headers = { Accept: DOCX_CONTENT_TYPE + ', application/problem+json' };
    if (api && api.token) headers.Authorization = 'Bearer ' + api.token;
    var response;
    try {
      response = await fetchImpl(String((api && api.baseUrl) || '') + endpoint, { method: 'GET', headers: headers, cache: 'no-store' });
    } catch (error) {
      throw redlineError({ status: 0, cause: error });
    }
    if (!response.ok) {
      var problem = null;
      try { problem = JSON.parse(await response.text()); } catch (_) { problem = null; }
      throw redlineError({ status: response.status, data: problem, code: problem && problem.code });
    }
    var bytes = new Uint8Array(await response.arrayBuffer());
    var headerValue = function (name) {
      return response.headers && typeof response.headers.get === 'function' ? response.headers.get(name) : null;
    };
    return {
      bytes: bytes,
      view: headerValue('X-Lana-Redline-View') || view,
      changeCount: Number(headerValue('X-Lana-Redline-Change-Count') || 0) || 0
    };
  }

  // =========================================================================
  // Dates
  // =========================================================================

  /**
   * The moment the document lineage last changed: the newest of the document
   * record's dates and the active draft batch's dates. Returns '' when none
   * parse.
   */
  function latestActivityIso(document, batch) {
    var candidates = [
      document && document.updated_at,
      document && document.created_at,
      batch && batch.updated_at,
      batch && batch.created_at
    ];
    var best = null;
    for (var i = 0; i < candidates.length; i++) {
      if (!candidates[i]) continue;
      var time = Date.parse(candidates[i]);
      if (!Number.isFinite(time)) continue;
      if (best === null || time > best) best = time;
    }
    return best === null ? '' : new Date(best).toISOString();
  }

  var api = {
    explicitSourceDocumentId: explicitSourceDocumentId,
    redlineReviewDocumentId: redlineReviewDocumentId,
    isReleasedArtifact: isReleasedArtifact,
    matterEndpoint: matterEndpoint,
    reviewItemText: reviewItemText,
    reviewChangeOperation: reviewChangeOperation,
    isDeletionChange: isDeletionChange,
    isInsertionChange: isInsertionChange,
    isFormattingChange: isFormattingChange,
    formatValueText: formatValueText,
    formatSummary: formatSummary,
    formatChangeDetailsFromRevision: formatChangeDetailsFromRevision,
    structureChangeKind: structureChangeKind,
    changeOriginalText: changeOriginalText,
    changeProposedText: changeProposedText,
    changeLabel: changeLabel,
    changeStatus: changeStatus,
    annotationKind: annotationKind,
    annotationColor: annotationColor,
    annotationLabel: annotationLabel,
    normalizeAnnotationAnchor: normalizeAnnotationAnchor,
    embedAnnotationsFrom: embedAnnotationsFrom,
    buildAnnotationThread: buildAnnotationThread,
    openSuggestedChanges: openSuggestedChanges,
    batchReviewThreads: batchReviewThreads,
    releasedReviewThreads: releasedReviewThreads,
    annotationStatusLabel: annotationStatusLabel,
    annotationAuthorLabel: annotationAuthorLabel,
    focusAnnotationCardInDom: focusAnnotationCardInDom,
    reviewVersionSelectOptions: reviewVersionSelectOptions,
    HIGHLIGHT_COLORS: HIGHLIGHT_COLORS.map(function (color) { return Object.assign({}, color); }),
    DEFAULT_HIGHLIGHT_COLOR: DEFAULT_HIGHLIGHT_COLOR,
    sourceChangesForReviewChange: sourceChangesForReviewChange,
    editScriptKeyForChange: editScriptKeyForChange,
    editScriptGroupIdForChange: editScriptGroupIdForChange,
    reviewChangeIdentityKey: reviewChangeIdentityKey,
    sameReviewChangeMoment: sameReviewChangeMoment,
    editScriptOpsForReviewChange: editScriptOpsForReviewChange,
    mergeReviewChangeRun: mergeReviewChangeRun,
    adjacentDeletionFragmentRun: adjacentDeletionFragmentRun,
    adjacentIdentityRun: adjacentIdentityRun,
    displayReviewChanges: displayReviewChanges,
    revisionIdsForReviewChange: revisionIdsForReviewChange,
    liveRevisionChangesForChange: liveRevisionChangesForChange,
    editableOpsForChange: editableOpsForChange,
    isReplacementReviewChange: isReplacementReviewChange,
    firstEditableDraftOpForChange: firstEditableDraftOpForChange,
    canEditDraftReviewChange: canEditDraftReviewChange,
    inverseEditOpsForReleasedChange: inverseEditOpsForReleasedChange,
    dedupeEditOps: dedupeEditOps,
    editOpsFromBatch: editOpsFromBatch,
    replayOrderedBatchChanges: replayOrderedBatchChanges,
    editScriptsFromBatch: editScriptsFromBatch,
    reviewRevisionKey: reviewRevisionKey,
    rawReviewRevisions: rawReviewRevisions,
    changesFromRevisions: changesFromRevisions,
    persistableReviewChange: persistableReviewChange,
    persistedDraftChangePayload: persistedDraftChangePayload,
    createReviewSession: createReviewSession,
    isActiveDraftBatch: isActiveDraftBatch,
    activeDraftBatchFromList: activeDraftBatchFromList,
    activeDraftBatchForBaseVersion: activeDraftBatchForBaseVersion,
    pendingReleaseBatchFromList: pendingReleaseBatchFromList,
    requiresPendingReleaseBaseline: requiresPendingReleaseBaseline,
    draftBaseDocumentId: draftBaseDocumentId,
    previousReleaseDocumentId: previousReleaseDocumentId,
    hydrateBatchDetail: hydrateBatchDetail,
    loadReleaseLineage: loadReleaseLineage,
    loadWorkflow: loadWorkflow,
    loadReleaseChangeGroups: loadReleaseChangeGroups,
    saveDraftBatch: saveDraftBatch,
    isDraftChangedError: isDraftChangedError,
    draftSavedByOthers: draftSavedByOthers,
    releaseBatch: releaseBatch,
    bytesToBase64: bytesToBase64,
    bytesToUtf8: bytesToUtf8,
    hasDocxZipEnvelope: hasDocxZipEnvelope,
    releaseFilenameFor: releaseFilenameFor,
    buildReleasePayload: buildReleasePayload,
    acceptAllBytes: acceptAllBytes,
    editorUiBase: editorUiBase,
    EDITOR_UI_UNAVAILABLE: EDITOR_UI_UNAVAILABLE,
    CLEAN_COPY_FAILED: CLEAN_COPY_FAILED,
    redlineBatchEndpoint: redlineBatchEndpoint,
    redlineErrorMessage: redlineErrorMessage,
    REDLINE_MESSAGES: Object.assign({}, REDLINE_MESSAGES),
    listRedlineBatches: listRedlineBatches,
    getRedlineBatch: getRedlineBatch,
    decideRedlineChanges: decideRedlineChanges,
    releaseRedlineBatch: releaseRedlineBatch,
    fetchRedlineDocument: fetchRedlineDocument,
    latestActivityIso: latestActivityIso,
    DOCX_CONTENT_TYPE: DOCX_CONTENT_TYPE
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LanaDocumentReview = api;
})(typeof window !== 'undefined' ? window : globalThis);
