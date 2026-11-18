/**
 * Backend update view helpers (pure, no DOM).
 *
 * Maps the backend's /api/v1/system/update/status payload to what the
 * Software Updates page and the shell's "update required" notice show. The
 * backend decides everything that matters (which release, overdue, required,
 * who may act); this file only words and arranges it.
 *
 * Exposed as window.BackendUpdateView in the renderer and module.exports in Jest.
 */
(function (root) {
  'use strict';

  var PART_LABELS = {
    server: 'LANA server',
    pip: 'Pip engine',
    forge: 'Forge gateway',
    redactor: 'Privacy redactor'
  };

  // Mirrors release-update-state.js STEPS (backend), in apply order.
  var APPLY_STEPS = [
    { id: 'manifest', label: 'Check the release' },
    { id: 'download', label: 'Download' },
    { id: 'backup', label: 'Back up data' },
    { id: 'unpack', label: 'Unpack' },
    { id: 'migrate', label: 'Update database' },
    { id: 'parts', label: 'Switch parts' },
    { id: 'swap', label: 'Switch server' },
    { id: 'health', label: 'Check it answers' }
  ];

  var RESULT_LABELS = { applied: 'Done', failed: 'Failed', rolled_back: 'Put back', running: 'Running', queued: 'Starting' };

  function partLabel(part) {
    return PART_LABELS[part] || String(part || '');
  }

  function bytesLabel(bytes) {
    var n = Number(bytes) || 0;
    if (n >= 1024 * 1024 * 1024) return (n / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
    if (n >= 1024 * 1024) return Math.round(n / (1024 * 1024)) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' bytes';
  }

  function minutesLabel(minutes) {
    if (!minutes) return 'Unknown';
    return 'About ' + minutes + ' minute' + (minutes === 1 ? '' : 's');
  }

  function offer(status) {
    return (status && status.offer) || {};
  }

  /** "LANA 3.1.0 is ready" or "LANA 3.0.0 is up to date". */
  function offerHeading(status) {
    var o = offer(status);
    if (o.available && o.version) return 'LANA ' + o.version + ' is ready';
    return 'LANA ' + ((status && status.current_version) || '') + ' is up to date';
  }

  /** Why this release cannot wait, or '' when it can. */
  function urgencyReason(o) {
    if (!o || !o.available) return '';
    if (o.flags && o.flags.security) return 'This is a security update.';
    if (o.flags && o.flags.required) return 'This update is required.';
    if (o.overdue) return 'This update has waited more than ' + (o.deferral_days || 14) + ' days.';
    return '';
  }

  /**
   * The persistent notice for org and system admins. It shows while the
   * backend says the update must be applied and goes away once it is. It never
   * applies anything: its only action opens the Software Updates page.
   *
   * @returns {{show:boolean, heading?:string, subtitle?:string, badge?:{label:string, color:string}}}
   */
  function noticeFor(status) {
    var o = offer(status);
    if (!o.must_apply || !o.available) return { show: false };
    if (status.in_flight) return { show: false };
    var badge = o.flags && o.flags.security ? { label: 'Security update', color: 'red' }
      : (o.flags && o.flags.required ? { label: 'Required', color: 'yellow' } : { label: 'Overdue', color: 'yellow' });
    return {
      show: true,
      badge: badge,
      heading: 'LANA ' + o.version + ' needs to be installed',
      subtitle: urgencyReason(o) + ' An admin needs to apply it. Your firm\'s data is backed up first.'
    };
  }

  /** Rows for the "what changes" list. */
  function partRows(status) {
    var o = offer(status);
    var rows = (o.parts || []).map(function (p) {
      return {
        label: partLabel(p.part),
        detail: (p.from ? p.from + ' to ' : 'new: ') + p.to
      };
    });
    (o.models || []).forEach(function (m) {
      rows.push({ label: 'Model ' + m.id, detail: 'checked, downloaded if missing (' + bytesLabel(m.bytes) + ')' });
    });
    return rows;
  }

  /**
   * Stepper items for a progress record. Steps before the current one are
   * done; a failed or put-back attempt marks the step it stopped on (the
   * backend keeps `step` where it stopped and only changes `state`).
   */
  function stepperItems(progress) {
    var steps = APPLY_STEPS;
    if (progress && progress.action === 'rollback') {
      steps = [{ id: 'swap', label: 'Switch back' }, { id: 'health', label: 'Check it answers' }];
    }
    var step = progress && progress.step;
    var state = progress && progress.state;
    var idx = -1;
    for (var i = 0; i < steps.length; i++) { if (steps[i].id === step) idx = i; }
    var finished = state === 'applied';
    var stopped = state === 'failed' || state === 'rolled_back';
    return steps.map(function (s, i) {
      var st = 'upcoming';
      if (finished) st = 'done';
      else if (i < idx) st = 'done';
      else if (i === idx) st = stopped ? 'error' : 'current';
      return { id: s.id, label: s.label, state: st };
    });
  }

  /** One line for the progress card. */
  function progressSummary(progress) {
    if (!progress) return { tone: 'blue', label: 'Idle', message: '' };
    var s = progress.state;
    var tone = s === 'applied' ? 'green' : (s === 'failed' ? 'red' : (s === 'rolled_back' ? 'yellow' : 'blue'));
    return { tone: tone, label: RESULT_LABELS[s] || 'Running', message: progress.message || '' };
  }

  function isRunning(progress) {
    return Boolean(progress && progress.state && ['applied', 'failed', 'rolled_back'].indexOf(progress.state) === -1);
  }

  /**
   * History rows for a lex-table.
   * @param {Array} history - newest first
   * @param {Function} formatDate - (iso) => string
   * @param {Function} [userName] - (id) => display name
   */
  function historyRows(history, formatDate, userName) {
    return (history || []).map(function (h) {
      return {
        when: h.started_at ? formatDate(h.started_at) : '',
        action: h.action === 'rollback' ? 'Roll back' : 'Update',
        change: (h.from_version || '?') + ' to ' + (h.to_version || '?'),
        result: RESULT_LABELS[h.result] || h.result || '',
        by: userName ? userName(h.requested_by) : (h.requested_by || ''),
        detail: h.error || ''
      };
    });
  }

  /**
   * Preset schedule times in the computer's local time: tonight and tomorrow
   * night at 2:00. A preset already in the past is skipped.
   * @param {Date} now
   * @returns {Array<{value:string,label:string}>} value is a UTC ISO time
   */
  function schedulePresets(now) {
    var out = [];
    var tonight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 2, 0, 0, 0);
    var tomorrow = new Date(tonight.getTime());
    tomorrow.setDate(tomorrow.getDate() + 1);
    if (tonight.getTime() > now.getTime()) out.push({ value: tonight.toISOString(), label: 'Tonight at 2:00 AM' });
    out.push({ value: tomorrow.toISOString(), label: 'Tomorrow night at 2:00 AM' });
    return out;
  }

  /**
   * A fresh lex-banner for the notice: the reason as a Lex badge in the
   * banner's action area (the banner's own status square read as a stray
   * mark beside the heading). Built whole each time, because changing a Lex
   * host's attributes re-renders it from its first content.
   *
   * @param {Document} doc
   * @param {Object} notice - noticeFor() result with show true
   * @param {Element} [action] - an extra action (the shell's "Review update")
   * @returns {Element}
   */
  function buildNoticeBanner(doc, notice, action) {
    var banner = doc.createElement('lex-banner');
    banner.setAttribute('variant', 'light');
    banner.setAttribute('size', 'compact');
    banner.setAttribute('corners', 'false');
    banner.setAttribute('status', 'none');
    banner.setAttribute('heading', notice.heading);
    banner.setAttribute('subtitle', notice.subtitle);
    var badge = doc.createElement('lex-badge');
    badge.setAttribute('label', notice.badge.label.toUpperCase());
    badge.setAttribute('color', notice.badge.color);
    badge.setAttribute('size', 'lg');
    banner.appendChild(badge);
    if (action) banner.appendChild(action);
    return banner;
  }

  var api = {
    buildNoticeBanner: buildNoticeBanner,
    APPLY_STEPS: APPLY_STEPS,
    partLabel: partLabel,
    bytesLabel: bytesLabel,
    minutesLabel: minutesLabel,
    offerHeading: offerHeading,
    urgencyReason: urgencyReason,
    noticeFor: noticeFor,
    partRows: partRows,
    stepperItems: stepperItems,
    progressSummary: progressSummary,
    isRunning: isRunning,
    historyRows: historyRows,
    schedulePresets: schedulePresets
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.BackendUpdateView = api;
})(typeof window !== 'undefined' ? window : null);
