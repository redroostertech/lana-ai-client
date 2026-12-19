const path = require('path');

const T = require(path.join(__dirname, '../../src/automation/js/shared/trigger-sentences.js'));

describe('automation trigger sentences', () => {
  test('the won-deal letter trigger reads in plain words', () => {
    expect(T.triggerSentence('matter_intake.record_resolved')).toBe('When a won deal gets its matter.');
  });

  test('every catalog trigger has a sentence', () => {
    ['schedule.hourly', 'document.uploaded', 'connector.opportunity.changed', 'email.received',
      'document.ready', 'schedule.daily', 'calendar_event.created', 'schedule.weekly']
      .forEach((type) => {
        const sentence = T.triggerSentence(type);
        expect(sentence).not.toContain(type);
        expect(sentence).toMatch(/\.$/);
      });
  });

  test('an unknown event still reads as a sentence, never a dotted system name', () => {
    expect(T.triggerSentence('invoice.payment_overdue')).toBe('When this happens: payment overdue.');
    expect(T.triggerSentence('')).toBe('When the chosen event happens.');
    expect(T.triggerSentence(undefined)).toBe('When the chosen event happens.');
  });
});

describe('connector trigger sentences name the connector', () => {
  test.each([
    ['connector.email.created', 'When new Gmail emails sync'],
    ['connector.opportunity.changed', 'When Gmail opportunities change'],
    ['connector.calendar_event.updated', 'When Gmail calendar events are updated'],
    ['connector.synced', 'When Gmail finishes a sync'],
    ['connector.sync.failed', 'When a Gmail sync fails'],
    ['document.uploaded', 'When a document is uploaded']
  ])('%s', (eventType, sentence) => {
    expect(T.connectorTriggerSentence(eventType, 'Gmail')).toBe(sentence);
  });

  test('an unknown connector event still reads as words, never a dotted name', () => {
    const sentence = T.connectorTriggerSentence('connector.match.merged', 'Gmail');
    expect(sentence).not.toContain('connector.match');
    expect(sentence.startsWith('When')).toBe(true);
  });
});
