/**
 * approval-detail-view.js
 * Maps GET /api/v1/approvals/:id and /:id/history to what the Approvals
 * detail page shows, in plain words. Chef answers the names (requester_name,
 * assigned_to_name, decided_by_name, matter_name, document_names,
 * history[].changed_by_name); this module only picks and words them.
 *
 * Public API (window.LanaApprovalDetailView, or module.exports in Node):
 *   - isAgentWork(approval)                 -> boolean
 *   - work(approval)                        -> { kind, content, runId } for agent work, else null
 *   - sourceWords(approval, sourceLabel)    -> 'Agent work' / 'Document release' / ...
 *   - headerTag(approval, sourceLabel)      -> 'Redline' for agent work, else the source words
 *   - decision(approval)                    -> { label, at, by } once decided, else null
 *   - detailRows(approval, fmt)             -> [{ label, value, href? }]
 *       fmt: { date(iso) -> words, sourceLabel(type) -> words|null, runHref(runId), workspaceHref(matterId) }
 *   - historyEntries(response)              -> [{ action, tone, actor, at, comment }]
 */

(function (global) {
  'use strict';

  var inNode = typeof module !== 'undefined' && module.exports;
  function reading() { return global.LanaArtifactReading || (inNode && require('./artifact-reading.js')) || null; }

  var AGENT_WORK = 'Agent work';

  var DECISION_LABELS = {
    approved: 'Approved',
    rejected: 'Rejected',
    cancelled: 'Cancelled',
    expired: 'Expired'
  };

  var HISTORY_WORDS = {
    pending: 'Requested',
    approved: 'Approved',
    rejected: 'Rejected',
    cancelled: 'Cancelled',
    expired: 'Expired',
    escalated: 'Escalated',
    reassigned: 'Reassigned'
  };

  function text(value) { return typeof value === 'string' ? value.trim() : ''; }
  function isObject(value) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }

  function capitalize(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }

  function humanize(value) {
    var r = reading();
    if (r) return r.humanize(value);
    return capitalize(String(value || '').split('_').join(' ').toLowerCase());
  }

  function sourceType(approval) {
    return String((approval && (approval.source_type || approval.sourceType)) || '').toLowerCase();
  }

  function isAgentWork(approval) {
    return sourceType(approval) === 'agent_artifact';
  }

  function work(approval) {
    if (!isAgentWork(approval) || !isObject(approval.payload)) return null;
    var p = approval.payload;
    return {
      kind: text(p.kind),
      content: isObject(p.content) ? p.content : null,
      runId: text(p.run_id)
    };
  }

  function sourceWords(approval, sourceLabel) {
    if (isAgentWork(approval)) return AGENT_WORK;
    var type = sourceType(approval);
    if (!type) return '';
    return (sourceLabel && sourceLabel(type)) || humanize(type);
  }

  function headerTag(approval, sourceLabel) {
    var w = work(approval);
    var r = reading();
    if (w && w.kind && r) return r.kindLabel(w.kind);
    return sourceWords(approval, sourceLabel);
  }

  function decision(approval) {
    var status = String((approval && approval.status) || '').toLowerCase();
    if (!status || status === 'pending') return null;
    return {
      label: DECISION_LABELS[status] || humanize(status),
      at: approval.decided_at || approval.decidedAt || approval.updated_at || '',
      by: text(approval.decided_by_name)
    };
  }

  function documentName(approval) {
    var w = work(approval);
    var names = isObject(approval.document_names) ? approval.document_names : {};
    var id = (w && w.content && w.content.document_id) || (approval.payload && approval.payload.sourceDocumentId) || '';
    if (!id) return '';
    return names[id] || names[String(id).toLowerCase()] || '';
  }

  function detailRows(approval, fmt) {
    var a = approval || {};
    var f = fmt || {};
    var date = f.date || function (iso) { return iso || ''; };
    var rows = [];
    rows.push({ label: 'Requested by', value: text(a.requester_name) || 'LANA' });
    rows.push({ label: 'Assigned to', value: text(a.assigned_to_name) || (a.assigned_role ? 'Anyone with the ' + humanize(a.assigned_role).toLowerCase() + ' role' : 'Unassigned') });
    rows.push({ label: 'Source', value: sourceWords(a, f.sourceLabel) || 'Not recorded' });

    var w = work(a);
    if (w && w.kind && reading()) rows.push({ label: 'Kind of work', value: reading().kindLabel(w.kind) });
    if (w && w.runId) rows.push({ label: 'Agent run', value: 'Open the run', href: f.runHref ? f.runHref(w.runId) : '' });

    if (text(a.matter_name)) {
      rows.push({ label: 'Workspace', value: text(a.matter_name), href: a.matter_id && f.workspaceHref ? f.workspaceHref(a.matter_id) : '' });
    }
    var doc = documentName(a);
    if (doc) rows.push({ label: 'Document', value: doc });

    rows.push({ label: 'Priority', value: humanize(a.priority || 'normal') });
    rows.push({ label: 'Created', value: date(a.created_at || a.createdAt) });

    var d = decision(a);
    if (d) {
      var when = d.at ? date(d.at) : '';
      var line = d.label + (d.by ? ' by ' + d.by : '') + (when ? ', ' + when : '');
      rows.push({ label: 'Decision', value: line });
    } else if (a.expires_at || a.expiresAt) {
      rows.push({ label: 'Expires', value: date(a.expires_at || a.expiresAt) });
    }
    return rows;
  }

  function historyEntries(response) {
    var entries = Array.isArray(response) ? response
      : (response && (response.history || response.data)) || [];
    if (!Array.isArray(entries)) return [];
    return entries.map(function (entry) {
      var to = String(entry.to_status || entry.status || entry.action || '').toLowerCase();
      var from = String(entry.from_status || '').toLowerCase();
      var action;
      if (to && from && to === from) action = 'Updated';
      else action = HISTORY_WORDS[to] || humanize(to) || 'Updated';
      return {
        action: action,
        tone: to === from ? 'updated' : (to === 'pending' ? 'created' : to),
        actor: text(entry.changed_by_name) || text(entry.actor_name) || 'LANA',
        at: entry.created_at || entry.createdAt || '',
        comment: text(entry.comments || entry.comment)
      };
    });
  }

  var api = {
    AGENT_WORK: AGENT_WORK,
    isAgentWork: isAgentWork,
    work: work,
    sourceWords: sourceWords,
    headerTag: headerTag,
    decision: decision,
    detailRows: detailRows,
    historyEntries: historyEntries
  };

  if (inNode) module.exports = api;
  global.LanaApprovalDetailView = api;
})(typeof window !== 'undefined' ? window : globalThis);
