/**
 * The Automations section of a connector page (Settings > Connectors drawer
 * and the firm connector page): view helpers for
 * GET /api/v1/automations/for-connector/:connectorId. The server decides which
 * automations run on the connector's data, who may switch each one, and which
 * templates to suggest; this only words and arranges them. Pure, no DOM.
 *
 * Trigger words come from the automation app's trigger-sentences.js
 * (window.AutomationTriggerSentences); times from LanaTime (time-utils.js).
 *
 * window.LanaConnectorAutomationsModel (browser) / module.exports (tests).
 */
(function (root) {
  'use strict';

  function sentences() {
    if (root.AutomationTriggerSentences) return root.AutomationTriggerSentences;
    if (typeof require === 'function') return require('../../automation/js/shared/trigger-sentences.js');
    return null;
  }

  function trigger(eventType, connectorName) {
    var S = sentences();
    return S ? S.connectorTriggerSentence(eventType, connectorName) : String(eventType || '');
  }

  function ago(value, now) {
    var T = root.LanaTime || {};
    return typeof T.timeAgo === 'function' ? T.timeAgo(value, { now: now, style: 'words' }) : '';
  }

  function dataOf(payload) {
    return (payload && payload.data && typeof payload.data === 'object') ? payload.data : (payload || {});
  }

  function runsText(count) {
    return count + (count === 1 ? ' run' : ' runs');
  }

  function runningView(item, connectorName, now) {
    var count = Number(item.total_executions) || 0;
    var when = item.last_executed_at ? ago(item.last_executed_at, now) : '';
    var note = '';
    if (item.is_built_in) note = 'Built into LANA';
    else if (!item.can_manage) note = 'Only its owner or an admin can turn this on or off';
    return {
      id: item.automation_id,
      name: item.name || 'Automation',
      trigger: trigger(item.trigger_event_type, connectorName),
      meta: when ? 'Last run ' + when.charAt(0).toLowerCase() + when.slice(1) + ' · ' + runsText(count) : 'Not run yet',
      enabled: item.is_enabled === true,
      canToggle: item.can_manage === true,
      note: note
    };
  }

  /**
   * @param {Object} payload - the endpoint's response ({ success, data } or data)
   * @param {{ connectorName?: string, now?: number }} [options]
   */
  function sectionView(payload, options) {
    var data = dataOf(payload);
    var name = (options && options.connectorName) || data.connector_name || '';
    var now = options && options.now;
    var running = (Array.isArray(data.running) ? data.running : []).map(function (item) {
      return runningView(item, name, now);
    });
    var suggested = (Array.isArray(data.suggested) ? data.suggested : []).map(function (item) {
      return {
        key: item.template_key,
        name: item.name || item.template_key,
        description: item.description || item.best_for || '',
        trigger: trigger(item.trigger_event_type, name)
      };
    });
    var eventType = data.default_event_type || '';
    return {
      running: running,
      suggested: suggested,
      runningEmpty: 'Nothing runs on ' + (name || 'this connector') + ' data yet.',
      create: eventType ? {
        hint: 'Starts with: ' + trigger(eventType, name),
        params: { trigger: eventType, connector: data.connector_id || '' }
      } : null
    };
  }

  /**
   * The POST /api/v1/automations body that turns on one suggested template,
   * or null. On the firm connector page (options.forFirm) it asks for the
   * whole firm (visibility org_wide) when the server says this person may;
   * otherwise it stays private. The server refuses org_wide for anyone else.
   */
  function turnOnRequest(payload, templateKey, options) {
    var data = dataOf(payload);
    var item = (Array.isArray(data.suggested) ? data.suggested : []).find(function (entry) {
      return entry && entry.template_key === templateKey;
    });
    if (!item || !item.automation_config) return null;
    var body = {
      automation_name: item.name || templateKey,
      description: item.description || '',
      category: item.category || undefined,
      config: item.automation_config
    };
    if (options && options.forFirm && data.can_share_with_firm === true) body.visibility = 'org_wide';
    return body;
  }

  /** The new automation's id from the POST /api/v1/automations response, or null. */
  function createdAutomationId(response) {
    var data = dataOf(response);
    var automation = data.automation || data;
    return (automation && (automation.automation_id || automation.id)) || null;
  }

  /**
   * What to offer once, right after a person turns an automation on: the
   * first step operation that declares offer_on_turn_on and that this person
   * may run, in the step's own words (GET /api/v1/automations/:id/steps).
   * Null when there is nothing to offer.
   */
  function turnOnOffer(stepsPayload) {
    var data = dataOf(stepsPayload);
    var steps = Array.isArray(data.steps) ? data.steps : [];
    for (var i = 0; i < steps.length; i += 1) {
      var step = steps[i] || {};
      var operations = Array.isArray(step.operations) ? step.operations : [];
      for (var j = 0; j < operations.length; j += 1) {
        var op = operations[j] || {};
        if (op.offer_on_turn_on !== true || op.can_run !== true || !op.key || !op.label || !step.action_id) continue;
        var label = String(op.label).trim();
        return {
          actionId: step.action_id,
          operationKey: op.key,
          title: /[?]$/.test(label) ? label : label + '?',
          message: op.confirm_text || '',
          confirmText: 'Yes',
          cancelText: 'Not now'
        };
      }
    }
    return null;
  }

  var api = { sectionView: sectionView, turnOnRequest: turnOnRequest, createdAutomationId: createdAutomationId, turnOnOffer: turnOnOffer };
  root.LanaConnectorAutomationsModel = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
