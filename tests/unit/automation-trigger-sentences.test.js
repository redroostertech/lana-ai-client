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
