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
 *   - outcome(approval)                     -> { status, done, ok, text, label, viewUrl, entityType }
 *       what the decision did, for the detail page and the Ask LANA panel.
 *       Text and labels are server data: render them with textContent.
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

  // A runtime write's capability names the kind of record it made (a
  // workspace is stored as a matter row, so its ref says "matter").
  var CREATED_KINDS = { create_workspace: 'workspace', create_matter: 'matter' };

  function refViewUrl(ref) {
    var id = text(ref.id);
    if (!id) return null;
    if (ref.entity === 'matter') return '/matters/' + encodeURIComponent(id);
    if (ref.entity === 'task') return '/tasks/' + encodeURIComponent(id);
    return null;
  }

  // The engine-tool record on the approval (payload.execution).
  function fromPayloadExecution(view, execution) {
    if (execution.status === 'running') { view.text = 'Approved. LANA is making the change.'; return view; }
    view.done = true;
    var change = isObject(execution.entity_change) ? execution.entity_change : null;
    if (execution.status === 'completed' || execution.status === 'ran_elsewhere') {
      view.ok = true;
      view.label = change ? (text(change.label) || null) : null;
      view.entityType = change ? (text(change.entity_type) || null) : null;
      view.viewUrl = change ? (text(change.view_url) || null) : null;
      view.text = change && view.label
        ? 'Approved. LANA ' + (text(change.operation) || 'made') + ' the ' + humanize(view.entityType).toLowerCase() + ' "' + view.label + '".'
        : 'Approved. LANA made the change.';
      // A task assignment that shared the matter with its assignee says so.
      if (change && text(change.shared_with)) { view.text += ' It also shared this matter with ' + text(change.shared_with) + '.'; }
      return view;
    }
    view.ok = false;
    var reason = isObject(execution.error) ? text(execution.error.message) : '';
    view.text = 'Approved, but the change did not go through.' + (reason ? ' ' + reason : '');
    return view;
  }

  // What the approvals service recorded the approved work did
  // (execution_result: { status, result_refs: [{ entity, id, label }], error }).
  function fromExecutionResult(view, result, approval) {
    if (result.status === 'pending') { view.text = 'Approved. LANA is making the change.'; return view; }
    view.done = true;
    if (result.status === 'failed') {
      view.ok = false;
      var reason = isObject(result.error) ? text(result.error.message) : '';
      view.text = reason ? 'Approved, but it did not run: ' + reason : 'Approved, but it did not run.';
      return view;
    }
    view.ok = true;
    var refs = Array.isArray(result.result_refs) ? result.result_refs.filter(isObject) : [];
    var ref = refs[0] || null;
    var payload = isObject(approval.payload) ? approval.payload : {};
    var args = isObject(payload.arguments) ? payload.arguments : {};
    if (!ref) { view.text = 'Approved. LANA made the change.'; return view; }
    view.entityType = CREATED_KINDS[text(payload.capability)] || text(ref.entity) || null;
    view.label = text(ref.label) || text(args.name) || null;
    view.viewUrl = refViewUrl(ref);
    view.text = view.label
      ? 'Approved. LANA made the ' + humanize(view.entityType).toLowerCase() + ' "' + view.label + '".'
      : 'Approved. LANA made the change.';
    return view;
  }

  function outcome(approval) {
    var a = isObject(approval) ? approval : {};
    var status = text(a.status) || 'pending';
    var view = { status: status, done: false, ok: null, text: '', label: null, viewUrl: null, entityType: null };
    if (status === 'rejected') { view.done = true; view.text = 'Declined. Nothing was changed.'; return view; }
    if (status === 'expired' || status === 'cancelled') { view.done = true; view.text = 'This approval ' + status + '. Nothing was changed.'; return view; }
    if (status !== 'approved') { view.text = 'Waiting for a decision.'; return view; }
    var execution = isObject(a.payload) && isObject(a.payload.execution) ? a.payload.execution : null;
    if (execution) return fromPayloadExecution(view, execution);
    if (isObject(a.execution_result)) return fromExecutionResult(view, a.execution_result, a);
    // No outcome recorded (approvals decided before outcomes were recorded,
    // workflow and automation approvals): the decision only. Only a recorded
    // pending or running outcome says the change is under way.
    view.text = 'Approved.';
    return view;
  }

  var api = {
    AGENT_WORK: AGENT_WORK,
    outcome: outcome,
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
