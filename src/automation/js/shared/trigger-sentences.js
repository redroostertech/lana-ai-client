/**
 * trigger-sentences.js
 * Plain-language "what starts it" sentences for an automation's trigger,
 * used where a template's steps are listed ("How it works"). The template
 * catalog sends only trigger_event_type (e.g. matter_intake.record_resolved),
 * so the words live here. An event with no label still reads as a sentence
 * rather than a system name.
 *
 * Classic script (window.AutomationTriggerSentences) so Jest can require it,
 * like table-queries.js; the ES-module views read it from window.
 */
(function (global) {
  'use strict';

  var SENTENCES = {
    'matter_intake.record_resolved': 'When a won deal gets its matter',
    'connector.opportunity.changed': 'When a deal changes in a connected CRM',
    'email.received': 'When a new email arrives',
    'email.sent': 'When an email is sent',
    'document.uploaded': 'When a document is uploaded',
    'document.processed': 'When a document finishes processing',
    'document.ready': 'When a document is ready to read',
    'calendar_event.created': 'When a calendar event is added',
    'matter.created': 'When a new matter is created',
    'matter.updated': 'When a matter is updated',
    'matter.closed': 'When a matter is closed',
    'contact.created': 'When a new contact is created',
    'contact.linked_to_matter': 'When a contact is linked to a matter',
    'approval.requested': 'When an approval is requested',
    'approval.approved': 'When an approval is granted',
    'approval.rejected': 'When an approval is rejected',
    'task.created': 'When a task is created',
    'task.completed': 'When a task is marked complete',
    'connector.sync_completed': 'When a connector sync finishes',
    'schedule.minutes': 'Every few minutes',
    'schedule.hourly': 'Every hour',
    'schedule.daily': 'Every day',
    'schedule.weekly': 'Every week',
    'schedule.monthly': 'Every month',
    'manual': 'When a person runs it',
    'trigger': 'When a person runs it'
  };

  // "connector.opportunity.changed" -> "opportunity changed"
  function wordsOf(eventType) {
    var parts = String(eventType).split('.');
    var tail = parts.length > 1 ? parts.slice(1) : parts;
    return tail.join(' ').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  // One sentence ending in a period, for the first "How it works" step.
  function triggerSentence(eventType) {
    var key = typeof eventType === 'string' ? eventType.trim() : '';
    if (!key) return 'When the chosen event happens.';
    if (SENTENCES[key]) return SENTENCES[key] + '.';
    var words = wordsOf(key);
    return words ? 'When this happens: ' + words + '.' : 'When the chosen event happens.';
  }

  // "calendar_event" -> "calendar events", "opportunity" -> "opportunities".
  function pluralOf(entity) {
    var words = String(entity).replace(/[_-]+/g, ' ').trim();
    if (/[^aeiou]y$/.test(words)) return words.slice(0, -1) + 'ies';
    if (/(s|x|ch|sh)$/.test(words)) return words + 'es';
    return words + 's';
  }

  var CONNECTOR_SYNC_SENTENCES = {
    'connector.synced': 'When {name} finishes a sync',
    'connector.sync.started': 'When {name} starts a sync',
    'connector.sync.completed': 'When a {name} sync is done',
    'connector.sync.failed': 'When a {name} sync fails',
    'connector.entity.synced': 'When {name} syncs a batch of records',
    'connector.records.changed': 'When {name} records change'
  };

  var CONNECTOR_ENTITY_SENTENCES = {
    created: 'When new {name} {things} sync',
    updated: 'When {name} {things} are updated',
    changed: 'When {name} {things} change',
    deleted: 'When {name} {things} are deleted',
    synced: 'When {name} syncs {things}'
  };

  // A connector's event (connector.<thing>.<what>) in words that name the
  // connector: "When new Gmail emails sync". Any other event reads as
  // triggerSentence does. No period, for a list row.
  function connectorTriggerSentence(eventType, connectorName) {
    var key = typeof eventType === 'string' ? eventType.trim() : '';
    var name = String(connectorName || '').trim() || 'this connector';
    var fill = function (text, things) { return text.replace('{name}', name).replace('{things}', things || ''); };
    if (CONNECTOR_SYNC_SENTENCES[key]) return fill(CONNECTOR_SYNC_SENTENCES[key]);
    var parts = key.split('.');
    if (parts.length === 3 && parts[0] === 'connector' && CONNECTOR_ENTITY_SENTENCES[parts[2]]) {
      return fill(CONNECTOR_ENTITY_SENTENCES[parts[2]], pluralOf(parts[1]));
    }
    return triggerSentence(key).replace(/\.$/, '');
  }

  var moduleApi = { SENTENCES: SENTENCES, triggerSentence: triggerSentence, connectorTriggerSentence: connectorTriggerSentence };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = moduleApi;
  }
  if (global) {
    global.AutomationTriggerSentences = moduleApi;
  }
})(typeof window !== 'undefined' ? window : this);
