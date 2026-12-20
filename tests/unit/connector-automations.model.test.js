'use strict';

/**
 * Connector page Automations section (src/js/shared/connector-automations.model.js).
 * The server sends what runs and what is suggested; this only words it.
 */
require('../../src/js/time-utils.js');
const M = require('../../src/js/shared/connector-automations.model');

const NOW = Date.parse('2026-12-19T17:00:00.000Z');
const PAYLOAD = {
  success: true,
  data: {
    connector_id: 'gmail',
    connector_name: 'Gmail',
    events: ['connector.email.created', 'connector.synced'],
    default_event_type: 'connector.email.created',
    running: [
      { automation_id: 'a-1', name: 'File new mail', trigger_event_type: 'connector.email.created', is_enabled: true, is_built_in: false,
        last_executed_at: '2026-12-19T15:00:00.000Z', total_executions: 12, can_manage: true },
      { automation_id: 'a-2', name: 'Sync report', trigger_event_type: 'connector.synced', is_enabled: true, is_built_in: true,
        last_executed_at: null, total_executions: 0, can_manage: false },
      { automation_id: 'a-3', name: 'Someone else', trigger_event_type: 'connector.synced', is_enabled: false, is_built_in: false,
        last_executed_at: null, total_executions: 1, can_manage: false }
    ],
    suggested: [
      { template_key: 'won', name: 'Make a matter when a client is won', description: 'd', category: 'Intake',
        trigger_event_type: 'connector.email.created', automation_config: { automation_key: 'won', trigger: { event_type: 'connector.email.created' } } }
    ]
  }
};

describe('sectionView', () => {
  const view = M.sectionView(PAYLOAD, { now: NOW });

  test('running rows say what starts them, in words that name the connector, and when they last ran', () => {
    expect(view.running[0]).toMatchObject({ id: 'a-1', trigger: 'When new Gmail emails sync', enabled: true, canToggle: true, note: '' });
    expect(view.running[0].meta).toContain('12 runs');
    expect(view.running[0].meta.startsWith('Last run ')).toBe(true);
    expect(view.running[1]).toMatchObject({ meta: 'Not run yet', canToggle: false, note: 'Built into LANA' });
  });

  test('a row the server says the person cannot manage is read-only, with a reason', () => {
    expect(view.running[2]).toMatchObject({ enabled: false, canToggle: false, note: 'Only its owner or an admin can turn this on or off' });
  });

  test('suggested templates and the Create preset come from the server\'s event', () => {
    expect(view.suggested).toEqual([{ key: 'won', name: 'Make a matter when a client is won', description: 'd', trigger: 'When new Gmail emails sync' }]);
    expect(view.create).toEqual({ hint: 'Starts with: When new Gmail emails sync', params: { trigger: 'connector.email.created', connector: 'gmail' } });
  });

  test('a connector that sends no events offers no Create preset', () => {
    expect(M.sectionView({ data: { connector_id: 'x', events: [], default_event_type: null, running: [], suggested: [] } }).create).toBeNull();
  });
});

describe('turnOnRequest', () => {
  test('the normal create body, with the template config as sent', () => {
    expect(M.turnOnRequest(PAYLOAD, 'won')).toEqual({
      automation_name: 'Make a matter when a client is won', description: 'd', category: 'Intake',
      config: PAYLOAD.data.suggested[0].automation_config
    });
  });

  test('on the firm page an admin\'s Turn on asks for the whole firm; anyone else, or the personal panel, stays private', () => {
    const admin = { data: { ...PAYLOAD.data, can_share_with_firm: true } };
    expect(M.turnOnRequest(admin, 'won', { forFirm: true }).visibility).toBe('org_wide');
    expect(M.turnOnRequest(admin, 'won').visibility).toBeUndefined();
    expect(M.turnOnRequest(PAYLOAD, 'won', { forFirm: true }).visibility).toBeUndefined();
  });

  test('an unknown template is null', () => {
    expect(M.turnOnRequest(PAYLOAD, 'nope')).toBeNull();
  });
});

describe('the offer made once after Turn on', () => {
  const op = (extra) => ({ key: 'match_existing', label: 'Also match my existing emails', confirm_text: 'Matched in the background.', can_run: true, offer_on_turn_on: true, ...extra });
  const steps = (...operations) => ({ steps: [{ action_id: 'step-1', operations: [] }, { action_id: 'step-2', operations }] });

  test('the created automation\'s id is read from the create response', () => {
    expect(M.createdAutomationId({ success: true, automation: { automation_id: 'a-9' } })).toBe('a-9');
    expect(M.createdAutomationId({ success: true })).toBeNull();
  });

  test('a step operation that declares the offer and that the person may run is asked as a question, in the step\'s words', () => {
    expect(M.turnOnOffer(steps(op()))).toEqual({
      actionId: 'step-2', operationKey: 'match_existing', title: 'Also match my existing emails?',
      message: 'Matched in the background.', confirmText: 'Yes', cancelText: 'Not now'
    });
    expect(M.turnOnOffer({ data: steps(op({ label: 'Match now?' })) }).title).toBe('Match now?');
  });

  test.each([
    ['an operation that does not declare the offer', op({ offer_on_turn_on: undefined })],
    ['one the person may not run', op({ can_run: false })],
    ['one without a label', op({ label: '' })]
  ])('nothing is offered for %s', (_label, operation) => {
    expect(M.turnOnOffer(steps(operation))).toBeNull();
  });

  test('no steps, or no response, offer nothing', () => {
    expect(M.turnOnOffer({ steps: [] })).toBeNull();
    expect(M.turnOnOffer(null)).toBeNull();
  });
});
