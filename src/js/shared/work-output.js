/**
 * work-output.js
 * What a reusable output card shows and asks for (E6 f, 2026-12-12): an
 * agent's or an automation's output opened, attached to a task, used in
 * another agent or automation, saved to Documents or shared in the firm.
 *
 * The server decides approval, access and what may be saved
 * (/api/v1/work-outputs, LANA-AI work-output.service). This module only words
 * the server's answer and names the actions; it holds no rule of its own.
 *
 * Public API (window.LanaWorkOutput, or module.exports in Node):
 *   - ACTIONS                       -> [{ value, label }] in menu order
 *   - reference(kind, id, matterId) -> { kind, id, matter_id }
 *   - approvalText(status)          -> 'Awaiting approval', ...
 *   - summaryRows(resolved)         -> [{ label, value, tone? }]
 *   - errorText(error)              -> the server's own words, or a fallback
 *   - newKey()                      -> a UUID Idempotency-Key for one action
 *   - actionPlan(action)            -> { heading, intro, picker, placeholder, confirmText } | null
 *   - pickerOptions(picker, answer) -> [{ value, label }] from a list route's answer
 *   - successText(action, result, label) -> what happened, in plain words
 */
(function (global) {
  'use strict';

  var inNode = typeof module !== 'undefined' && module.exports;

  var ACTIONS = [
    { value: 'open', label: 'Open' },
    { value: 'attach', label: 'Attach to task' },
    { value: 'use-agent', label: 'Use in an agent' },
    { value: 'use-automation', label: 'Use in an automation' },
    { value: 'save', label: 'Save to Documents' },
    { value: 'share', label: 'Share' }
  ];

  var KIND_WORDS = { agent_artifact: 'Agent output', automation_artifact: 'Automation output', workspace_artifact: 'Workspace draft' };

  var APPROVAL = {
    approved: ['Approved', 'success'],
    applied: ['Approved and applied', 'success'],
    failed_to_apply: ['Approved, applying it failed', 'warning'],
    not_required: ['No approval needed', 'neutral'],
    pending: ['Awaiting approval', 'warning'],
    awaiting_approval: ['Awaiting approval', 'warning'],
    rejected: ['Rejected', 'danger'],
    cancelled: ['Approval cancelled', 'danger'],
    expired: ['Approval expired', 'danger']
  };

  function reference(kind, id, matterId) {
    return { kind: String(kind), id: String(id), matter_id: String(matterId) };
  }

  function approvalText(status) {
    return (APPROVAL[status] || ['Approval not recorded'])[0];
  }

  function count(n, one, many) {
    return n + ' ' + (n === 1 ? one : many);
  }

  function summaryRows(resolved) {
    var output = resolved || {};
    var status = output.approval && output.approval.status;
    var kind = output.reference && output.reference.kind;
    var rows = [
      { label: 'From', value: KIND_WORDS[kind] || 'Output' },
      { label: 'Approval', value: approvalText(status), tone: (APPROVAL[status] || [null, 'neutral'])[1] }
    ];
    var left = Array.isArray(output.remaining_work) ? output.remaining_work.map(String).filter(Boolean) : [];
    if (left.length) rows.push({ label: 'Still to do', value: left.join(', ') });
    var sources = Array.isArray(output.sources) ? output.sources.length : 0;
    if (sources) rows.push({ label: 'Sources', value: count(sources, 'source', 'sources') });
    var destinations = Array.isArray(output.destinations) ? output.destinations : [];
    var tasks = destinations.filter(function (d) { return d && d.link === 'attached_to'; }).length;
    var documents = destinations.filter(function (d) { return d && d.link === 'saved_as'; }).length;
    if (tasks) rows.push({ label: 'Attached to', value: count(tasks, 'task', 'tasks') });
    if (documents) rows.push({ label: 'Saved as', value: count(documents, 'document', 'documents') });
    return rows;
  }

  function errorText(error) {
    var data = error && error.data;
    var words = data && ((data.error && data.error.message) || data.detail || data.message);
    return String(words || (error && error.message) || 'Something went wrong. Try again.');
  }

  function newKey() {
    var c = global.crypto || (inNode && require('crypto'));
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    var bytes = new Uint8Array(16);
    c.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    var hex = Array.prototype.map.call(bytes, function (b) { return (b + 0x100).toString(16).slice(1); }).join('');
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
  }

  var AGAIN = ' The new run asks for approval again before it acts: an earlier approval does not carry over.';
  var PLANS = {
    attach: { heading: 'Attach to task', intro: 'The task keeps this output with its approval state and what is still to do.', picker: 'tasks', placeholder: 'Choose a task', confirmText: 'Attach' },
    'use-agent': { heading: 'Use in an agent', intro: 'The agent starts a run on this matter that can read this output.' + AGAIN, picker: 'agents', placeholder: 'Choose an agent', confirmText: 'Start run' },
    'use-automation': { heading: 'Use in an automation', intro: 'The automation starts a run on this matter that can read this output.' + AGAIN, picker: 'automations', placeholder: 'Choose an automation', confirmText: 'Start run' },
    save: { heading: 'Save to Documents', intro: 'A copy goes into this matter\'s Documents. Saving it again keeps the same document.', picker: null, confirmText: 'Save' },
    share: { heading: 'Share', intro: 'They get one notice in LANA, if they can already open this matter.', picker: 'members', placeholder: 'Choose someone in the firm', confirmText: 'Share' }
  };

  function actionPlan(action) {
    return PLANS[action] || null;
  }

  function list(value) {
    return Array.isArray(value) ? value : [];
  }

  function personName(user) {
    var full = user.full_name || [user.first_name, user.last_name].filter(Boolean).join(' ');
    return full || 'Someone in the firm';
  }

  function pickerOptions(picker, answer) {
    var data = answer || {};
    if (picker === 'tasks') return list(data.tasks).map(function (t) { return { value: String(t.id), label: t.title || 'Untitled task' }; });
    if (picker === 'agents') return list(data.agents).map(function (a) { return { value: String(a.slug), label: a.name || a.slug }; });
    if (picker === 'automations') {
      return list(data.automations).map(function (a) { return { value: String(a.automation_id), label: a.automation_name || a.name || 'Automation' }; });
    }
    if (picker === 'members') return list(data.users).map(function (u) { return { value: String(u.id), label: personName(u) }; });
    return [];
  }

  function successText(action, result, label) {
    if (action === 'attach') return 'Attached to "' + label + '".';
    if (action === 'save') return 'Saved to Documents.';
    if (action === 'use-agent' || action === 'use-automation') return 'Started ' + label + ' with this output. It asks for approval again before acting.';
    if (action === 'share') {
      return result && result.delivered === false ? label + ' has these notices turned off, so it was not delivered.' : 'Shared with ' + label + '.';
    }
    return 'Done.';
  }

  var api = { ACTIONS: ACTIONS, reference: reference, approvalText: approvalText, summaryRows: summaryRows, errorText: errorText, newKey: newKey,
    actionPlan: actionPlan, pickerOptions: pickerOptions, successText: successText };
  if (inNode) module.exports = api;
  global.LanaWorkOutput = api;
})(typeof window !== 'undefined' ? window : globalThis);
