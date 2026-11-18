/**
 * Software Updates - Standalone Page Controller (admin/updates.html)
 *
 * Backend half: shows the release the firm is offered ("LANA 3.1.0 is ready"),
 * its notes, the parts that change, the expected time and that the firm's data
 * is backed up first, with Apply now, Schedule, live progress, history and Roll
 * back. The backend decides which release, whether it is overdue or required,
 * and who may act; this controller renders and calls it.
 *
 * Backend contract (org_admin / system_admin):
 *   GET    /api/v1/system/update/status
 *   GET    /api/v1/system/update/progress
 *   POST   /api/v1/system/update/apply      { version }
 *   POST   /api/v1/system/update/schedule   { at, version }
 *   DELETE /api/v1/system/update/schedule
 *   POST   /api/v1/system/update/rollback
 *
 * While an update runs the backend restarts, so polls fail for a short while;
 * those errors are expected and the poll keeps going.
 *
 * All state is scoped inside the IIFE.
 */

(function () {
  'use strict';

  var View = window.BackendUpdateView;
  var POLL_MS = 3000;
  var MAX_POLL_MS = 60 * 60 * 1000;
  var _status = null;
  var _polling = false;

  // -------------------------------------------------------------------------
  // DOM helpers
  // -------------------------------------------------------------------------
  function byId(id) { return document.getElementById(id); }
  function setText(id, text) { var el = byId(id); if (el) el.textContent = text == null ? '' : String(text); }
  function setKv(id, value) { var el = byId(id); if (el) el.setAttribute('value', (value == null || value === '') ? '--' : String(value)); }
  function show(id) { var el = byId(id); if (el) el.classList.remove('hidden'); }
  function hide(id) { var el = byId(id); if (el) el.classList.add('hidden'); }
  function toggle(id, on) { if (on) show(id); else hide(id); }
  function enable(id, on) { var el = byId(id); if (!el) return; if (on) el.removeAttribute('disabled'); else el.setAttribute('disabled', 'true'); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function toast(kind, msg) {
    if (typeof Lex !== 'undefined' && Lex.Toast && typeof Lex.Toast[kind] === 'function') Lex.Toast[kind](msg);
  }

  function badge(label, color) {
    var b = document.createElement('lex-badge');
    b.setAttribute('label', String(label).toUpperCase());
    b.setAttribute('color', color);
    return b;
  }

  function formatDate(iso) {
    var d = new Date(iso);
    return (typeof Lex !== 'undefined' && Lex.Utils && Lex.Utils.formatDateTime) ? Lex.Utils.formatDateTime(d) : d.toLocaleString();
  }

  function errorMessage(err, fallback) {
    return (err && err.data && (err.data.message || err.data.error)) || (err && err.message) || fallback;
  }

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------
  function renderNotice(status) {
    var notice = View.noticeFor(status);
    toggle('mustApplyNotice', notice.show);
    if (!notice.show) return;
    var banner = byId('mustApplyBanner');
    banner.setAttribute('heading', notice.heading);
    banner.setAttribute('subtitle', notice.subtitle);
    banner.setAttribute('status', notice.status);
  }

  function renderOffer(status) {
    var o = status.offer || {};
    // Text inside the card, never the card's own heading: changing a lex-card
    // attribute re-renders it from its first content and drops these updates.
    setText('offerTitle', View.offerHeading(status));

    setKv('kvCurrentVersion', status.current_version || 'Unknown');
    setKv('kvTargetVersion', o.available ? o.version : 'None');
    setKv('kvExpectedTime', o.available ? View.minutesLabel(o.expected_minutes) : '--');
    setKv('kvDownloadSize', o.available && o.download_bytes ? View.bytesLabel(o.download_bytes) : '--');

    var flags = byId('offerFlags');
    flags.innerHTML = '';
    if (o.available) {
      if (o.flags && o.flags.security) flags.appendChild(badge('Security', 'red'));
      if (o.flags && o.flags.required) flags.appendChild(badge('Required', 'yellow'));
      if (o.overdue) flags.appendChild(badge('Overdue', 'yellow'));
      if (o.flags && o.flags.breaking) flags.appendChild(badge('Breaking change', 'purple'));
    }

    toggle('backupLine', o.available);
    var rows = o.available ? View.partRows(status) : [];
    var list = byId('partsList');
    list.innerHTML = '';
    rows.forEach(function (r) {
      var li = document.createElement('li');
      li.className = 'updates-parts__row';
      var label = document.createElement('span');
      label.className = 'updates-parts__label';
      label.textContent = r.label;
      var detail = document.createElement('span');
      detail.className = 'updates-parts__detail';
      detail.textContent = r.detail;
      li.appendChild(label);
      li.appendChild(detail);
      list.appendChild(li);
    });
    toggle('partsBlock', rows.length > 0);

    var warning = o.available && !o.manifest_verified && o.manifest_error
      ? 'The release details could not be checked yet (' + o.manifest_error + '). Applying checks the signed release again first.'
      : '';
    setText('manifestWarning', warning);
    toggle('manifestWarning', Boolean(warning));

    var notesEl = byId('releaseNotes');
    var notes = (o.notes && String(o.notes).trim()) || '';
    if (notes) notesEl.innerHTML = Lex.Markdown.toHtml(notes);
    else notesEl.textContent = 'No release notes available.';
  }

  function renderActions(status) {
    var o = status.offer || {};
    var busy = Boolean(status.in_flight) || _polling;
    var onprem = status.delivery_mode !== 'cloud';
    enable('applyBtn', o.available && !busy);
    enable('scheduleBtn', o.available && onprem && !busy);
    toggle('scheduleBtn', onprem);

    var sched = status.schedule;
    toggle('scheduleLine', Boolean(sched));
    toggle('cancelScheduleBtn', Boolean(sched));
    if (sched) setText('scheduleLine', 'Scheduled: LANA ' + sched.target_version + ' on ' + formatDate(sched.at) + '.');

    var hint;
    if (busy) hint = 'An update is running.';
    else if (!o.available) hint = 'This deployment runs the release your firm is on.';
    else if (status.delivery_mode === 'cloud') hint = 'Your LANA server restarts in the cloud; you may be briefly disconnected.';
    else hint = 'LANA restarts during the update. Nothing installs until an admin applies or schedules it.';
    setText('applyHint', hint);

    var rb = byId('rollbackBtn');
    toggle('rollbackBtn', Boolean(status.can_roll_back));
    if (rb && status.rollback_to) rb.textContent = 'Roll back to ' + status.rollback_to;
    enable('rollbackBtn', status.can_roll_back && !busy);
  }

  function renderHistory(status) {
    var table = byId('historyTable');
    if (table && typeof table.setData === 'function') table.setData(View.historyRows(status.history, formatDate));
  }

  function renderProgress(progress) {
    if (!progress) { hide('progressCard'); return; }
    show('progressCard');
    var summary = View.progressSummary(progress);
    var running = View.isRunning(progress);
    toggle('progressSpinner', running);
    var holder = byId('progressBadge');
    holder.innerHTML = '';
    holder.appendChild(badge(summary.label, summary.tone));
    setText('progressMessage', summary.message);
    var stepper = byId('progressStepper');
    if (stepper) stepper.items = View.stepperItems(progress);
  }

  function render(status) {
    _status = status;
    renderNotice(status);
    renderOffer(status);
    renderActions(status);
    renderHistory(status);
    renderProgress(status.progress);
    setText('lastUpdatedText', 'Checked ' + formatDate(LanaTime.nowDate()));
  }

  function loadStatus() {
    return api.getSystemUpdateStatus().then(function (resp) {
      var data = (resp && resp.data) || {};
      render(data);
      if (data.in_flight && !_polling) pollProgress();
      return data;
    }).catch(function (err) {
      if (err && (err.status === 401 || err.status === 403)) toast('error', 'Only org admins and system admins can manage updates.');
      else if (!_polling) toast('error', 'Failed to load update status');
      return null;
    });
  }

  // -------------------------------------------------------------------------
  // Progress polling. The backend restarts mid-update, so failed polls are
  // expected; they are retried until the attempt reaches a final state.
  // -------------------------------------------------------------------------
  function pollProgress() {
    if (_polling) return Promise.resolve();
    _polling = true;
    if (_status) renderActions(_status);
    var deadline = LanaTime.nowMs() + MAX_POLL_MS;
    function attempt() {
      return api.getSystemUpdateProgress().then(function (resp) {
        var p = resp && resp.data && resp.data.progress;
        renderProgress(p);
        return p && !View.isRunning(p) ? p : null;
      }).catch(function () {
        setText('progressMessage', 'LANA is restarting. Reconnecting...');
        return null;
      }).then(function (finished) {
        if (finished || LanaTime.nowMs() > deadline) return finished;
        return sleep(POLL_MS).then(attempt);
      });
    }
    return attempt().then(function (finished) {
      _polling = false;
      if (finished) {
        var s = View.progressSummary(finished);
        toast(finished.state === 'applied' ? 'success' : 'error', s.message);
      }
      return loadStatus();
    });
  }

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------
  function onApply() {
    var o = (_status && _status.offer) || {};
    if (!o.available) return;
    var body = 'LANA ' + o.version + ' will be installed now. ' + View.minutesLabel(o.expected_minutes)
      + '. Your firm\'s data is backed up first, and LANA restarts during the update. Continue?';
    Lex.Modal.confirm('Apply LANA ' + o.version + '?', body, function () {
      enable('applyBtn', false);
      renderProgress({ action: 'apply', state: 'queued', step: 'queued', message: 'Starting the update.' });
      api.applySystemUpdate(o.version).then(function (resp) {
        var data = (resp && resp.data) || {};
        if (data.mode === 'reprovision') {
          renderProgress({ action: 'apply', state: 'running', step: 'swap', message: 'The control plane is updating your LANA server. Reconnecting...' });
        }
        return pollProgress();
      }).catch(function (err) {
        toast('error', errorMessage(err, 'The update could not start.'));
        loadStatus();
      });
    }, { confirmText: 'Apply now' });
  }

  function selectedScheduleTime() {
    var preset = byId('schedulePreset');
    var value = preset && preset.value;
    if (value === 'custom') {
      var custom = byId('scheduleCustom');
      var local = custom && custom.value;
      return local ? new Date(local).toISOString() : null;
    }
    return value || null;
  }

  function onSchedule() {
    var o = (_status && _status.offer) || {};
    if (!o.available) return;
    var preset = byId('schedulePreset');
    var options = View.schedulePresets(LanaTime.nowDate()).concat([{ value: 'custom', label: 'Pick a time' }]);
    preset.options = options;
    preset.value = options[0].value;
    hide('scheduleCustom');
    byId('scheduleModal').open = true;
  }

  function onScheduleConfirm(event) {
    var at = selectedScheduleTime();
    var o = (_status && _status.offer) || {};
    if (!at) {
      if (event && event.target && typeof event.target.keepOpen === 'function') event.target.keepOpen();
      toast('error', 'Pick a time for the update.');
      return;
    }
    api.scheduleSystemUpdate(at, o.version).then(function () {
      toast('success', 'LANA ' + o.version + ' is scheduled for ' + formatDate(at) + '.');
      loadStatus();
    }).catch(function (err) {
      toast('error', errorMessage(err, 'The update could not be scheduled.'));
    });
  }

  function onCancelSchedule() {
    api.cancelSystemUpdateSchedule().then(function () {
      toast('info', 'The scheduled update was cancelled.');
      loadStatus();
    }).catch(function (err) { toast('error', errorMessage(err, 'Could not cancel the schedule.')); });
  }

  function onRollback() {
    if (!_status || !_status.can_roll_back) return;
    var to = _status.rollback_to;
    Lex.Modal.confirm('Roll back to LANA ' + to + '?',
      'LANA goes back to ' + to + ' and the parts it ran with. Your data stays as it is. LANA restarts during the roll back. Continue?',
      function () {
        enable('rollbackBtn', false);
        renderProgress({ action: 'rollback', state: 'queued', step: 'queued', message: 'Going back to LANA ' + to + '.' });
        api.rollbackSystemUpdate().then(function () { return pollProgress(); }).catch(function (err) {
          toast('error', errorMessage(err, 'The roll back could not start.'));
          loadStatus();
        });
      }, { confirmText: 'Roll back', variant: 'danger' });
  }

  // -------------------------------------------------------------------------
  // Client app self-update (Electron only)
  //
  // Mirrors the backend card above, but the "server" is the Electron main
  // process: check via electronAPI.checkUpdates(), install via
  // electronAPI.installUpdate() (which downloads then quits + relaunches the
  // app — there is no post-install state to render). View-state derivation
  // lives in client-app-update-state.js so it stays unit-testable.
  // -------------------------------------------------------------------------
  var _appChecking = false;
  var _appInstalling = false;
  var _lastAppCheck = null;

  function appUpdatesSupported() {
    return typeof window !== 'undefined'
      && window.electronAPI
      && typeof window.electronAPI.checkUpdates === 'function'
      && typeof window.electronAPI.installUpdate === 'function';
  }

  function renderAppState(state, currentVersion) {
    if (!state.visible) return;
    show('clientAppCard');
    setKv('kvAppCurrentVersion', currentVersion || 'Unknown');
    setKv('kvAppLatestVersion', state.latestVersion || '--');
    setKv('kvAppUpdateStatus', state.statusLabel);
    setText('appUpdateHint', state.hint);

    var installBtn = document.getElementById('installAppUpdateBtn');
    if (installBtn) {
      if (state.canInstall && !_appInstalling) installBtn.removeAttribute('disabled');
      else installBtn.setAttribute('disabled', 'true');
    }
  }

  function loadAppVersion() {
    if (typeof window.electronAPI.getVersion !== 'function') return Promise.resolve(null);
    return window.electronAPI.getVersion().then(function (v) {
      return v ? String(v).replace(/^v/, '') : null;
    }).catch(function () { return null; });
  }

  function onCheckAppUpdates(currentVersion) {
    if (_appChecking) return;
    _appChecking = true;
    var checkBtn = document.getElementById('checkAppUpdateBtn');
    if (checkBtn) checkBtn.setAttribute('loading', '');

    window.electronAPI.checkUpdates(null).then(function (result) {
      _lastAppCheck = result;
      var state = ClientAppUpdateState.fromCheckResult({
        supported: true, currentVersion: currentVersion, result: result
      });
      renderAppState(state, currentVersion);
      setKv('kvAppChannel', (result && result.updateInfo && result.updateInfo.channel) || '--');
      if (state.statusLabel === 'Check failed') toast('error', state.hint);
    }).then(function () {
      _appChecking = false;
      if (checkBtn) checkBtn.removeAttribute('loading');
    });
  }

  function onInstallAppUpdate(currentVersion) {
    if (_appInstalling) return;
    var info = (_lastAppCheck && _lastAppCheck.updateInfo) || {};
    if (!info.updateAvailable) { toast('info', 'No app update is available.'); return; }

    var target = info.version || 'the latest version';
    Lex.Modal.confirm(
      'Install app update?',
      'The app will download version ' + target + ', then restart to install it. Continue?',
      function () {
        _appInstalling = true;
        var installBtn = document.getElementById('installAppUpdateBtn');
        if (installBtn) { installBtn.setAttribute('loading', ''); installBtn.setAttribute('disabled', 'true'); }
        setText('appUpdateHint', 'Downloading update… the app will restart on its own to finish.');

        window.electronAPI.installUpdate(null).then(function (res) {
          // On success the app quits and relaunches — this code only runs on failure.
          if (res && res.success === false) {
            _appInstalling = false;
            if (installBtn) installBtn.removeAttribute('loading');
            var state = ClientAppUpdateState.fromCheckResult({
              supported: true, currentVersion: currentVersion, result: _lastAppCheck
            });
            renderAppState(state, currentVersion);
            toast('error', res.error || 'The update failed to install.');
          }
        });
      },
      { confirmText: 'Download & Install' }
    );
  }

  // -------------------------------------------------------------------------
  // Backend / Client App scope toggle
  // -------------------------------------------------------------------------
  function initScopeToggle() {
    var toggle = document.getElementById('updatesScopeToggle');
    if (!toggle) return;
    toggle.addEventListener('lex-change', function (e) {
      var scope = e && e.detail && e.detail.value;
      if (scope === 'client') { hide('backendSection'); show('clientSection'); }
      else { show('backendSection'); hide('clientSection'); }
    });
  }

  function initClientAppSection() {
    if (!appUpdatesSupported()) {
      // Browser tab: no Electron IPC, so self-update is impossible here.
      show('clientAppUnsupported');
      return;
    }

    loadAppVersion().then(function (currentVersion) {
      renderAppState(ClientAppUpdateState.fromCheckResult({ supported: true, currentVersion: currentVersion }), currentVersion);

      var checkBtn = document.getElementById('checkAppUpdateBtn');
      if (checkBtn) checkBtn.addEventListener('click', function () { onCheckAppUpdates(currentVersion); });
      var installBtn = document.getElementById('installAppUpdateBtn');
      if (installBtn) installBtn.addEventListener('click', function () { onInstallAppUpdate(currentVersion); });

      // Startup checks in the main process broadcast on this channel; reuse
      // the result so the card reflects reality without a manual click.
      if (typeof window.electronAPI.onUpdateAvailable === 'function') {
        window.electronAPI.onUpdateAvailable(function (updateInfo) {
          _lastAppCheck = { success: true, updateInfo: updateInfo || {} };
          var state = ClientAppUpdateState.fromCheckResult({
            supported: true, currentVersion: currentVersion, result: _lastAppCheck
          });
          renderAppState(state, currentVersion);
          setKv('kvAppChannel', (updateInfo && updateInfo.channel) || '--');
        });
      }
    });
  }

  // -------------------------------------------------------------------------
  // Wiring + boot
  // -------------------------------------------------------------------------
  function setupButtons() {
    var on = function (id, ev, fn) { var el = byId(id); if (el) el.addEventListener(ev, fn); };
    on('applyBtn', 'click', onApply);
    on('scheduleBtn', 'click', onSchedule);
    on('cancelScheduleBtn', 'click', onCancelSchedule);
    on('rollbackBtn', 'click', onRollback);
    on('refreshBtn', 'click', function () { loadStatus(); });
    on('scheduleModal', 'lex-confirm', onScheduleConfirm);
    on('schedulePreset', 'lex-change', function (e) {
      toggle('scheduleCustom', e && e.detail && e.detail.value === 'custom');
    });
    var icon = byId('backupIcon');
    if (icon && Lex.Icons && typeof Lex.Icons.get === 'function') icon.innerHTML = Lex.Icons.get({ name: 'shield-check', size: 'small' });
  }

  function init() {
    setupButtons();
    initScopeToggle();
    loadStatus();
    initClientAppSection();
  }

  init();

})();
