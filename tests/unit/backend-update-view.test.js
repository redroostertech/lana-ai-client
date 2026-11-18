/**
 * backend-update-view.js and backend-update-notice.js: wording and
 * arrangement for the Software Updates page and the shell's "update required"
 * notice. The backend decides; these only show what it says.
 */
const View = require('../../src/js/admin/backend-update-view');
const Notice = require('../../src/js/shared/backend-update-notice');

function status(offer, extra) {
  return Object.assign({ current_version: '3.0.0', in_flight: false, offer: Object.assign({
    version: '3.1.0', available: true, must_apply: false, overdue: false, deferral_days: 14,
    flags: { required: false, security: false, breaking: false }, parts: [], models: []
  }, offer) }, extra || {});
}

describe('offer heading', () => {
  test.each([
    [status({}), 'LANA 3.1.0 is ready'],
    [status({ available: false }), 'LANA 3.0.0 is up to date']
  ])('%#', (s, heading) => expect(View.offerHeading(s)).toBe(heading));
});

describe('noticeFor', () => {
  test('shows nothing while the backend says the update may wait (control arm)', () => {
    expect(View.noticeFor(status({ must_apply: false })).show).toBe(false);
  });

  test.each([
    [{ flags: { security: true } }, { label: 'Security update', color: 'red' }, /security update/],
    [{ flags: { required: true } }, { label: 'Required', color: 'yellow' }, /required/],
    [{ overdue: true }, { label: 'Overdue', color: 'yellow' }, /more than 14 days/]
  ])('must_apply %j asks every time and names why', (o, badge, why) => {
    const n = View.noticeFor(status(Object.assign({ must_apply: true }, o)));
    expect(n.show).toBe(true);
    expect(n.badge).toEqual(badge);
    expect(n.heading).toBe('LANA 3.1.0 needs to be installed');
    expect(n.subtitle).toMatch(why);
    expect(n.subtitle).toMatch(/An admin needs to apply it/);
  });

  test('hides while the update is already running', () => {
    expect(View.noticeFor(status({ must_apply: true, flags: { security: true } }, { in_flight: true })).show).toBe(false);
  });
});

describe('stepperItems', () => {
  test('marks earlier steps done and the current one current', () => {
    const items = View.stepperItems({ action: 'apply', state: 'running', step: 'migrate' });
    expect(items.map((i) => i.state)).toEqual(['done', 'done', 'done', 'done', 'current', 'upcoming', 'upcoming', 'upcoming']);
  });

  test('a put-back attempt marks the step it stopped on as an error', () => {
    const items = View.stepperItems({ action: 'apply', state: 'rolled_back', step: 'health' });
    expect(items[items.length - 1].state).toBe('error');
    expect(items[0].state).toBe('done');
  });

  test('applied shows every step done', () => {
    expect(View.stepperItems({ state: 'applied', step: 'done' }).every((i) => i.state === 'done')).toBe(true);
  });
});

test('partRows and historyRows read the backend shapes', () => {
  const rows = View.partRows(status({ parts: [{ part: 'server', from: '3.0.0', to: '3.1.0' }, { part: 'redactor', from: null, to: '0.3.0' }],
    models: [{ id: 'nomic', bytes: 2 * 1024 * 1024 }] }));
  expect(rows).toEqual([
    { label: 'LANA server', detail: '3.0.0 to 3.1.0' },
    { label: 'Privacy redactor', detail: 'new: 0.3.0' },
    { label: 'Model nomic', detail: 'checked, downloaded if missing (2 MB)' }
  ]);
  const h = View.historyRows([{ action: 'apply', result: 'rolled_back', from_version: '3.0.0', to_version: '3.1.1', started_at: 'T', requested_by: 'u1' }], (x) => 'at ' + x);
  expect(h[0]).toMatchObject({ when: 'at T', action: 'Update', change: '3.0.0 to 3.1.1', result: 'Put back', by: 'u1' });
});

test('schedulePresets offers future times only', () => {
  const now = new Date(2026, 10, 18, 23, 30);
  const p = View.schedulePresets(now);
  expect(p.length).toBe(2);
  p.forEach((x) => expect(new Date(x.value).getTime()).toBeGreaterThan(now.getTime()));
  expect(new Date(p[0].value).getHours()).toBe(2);
});

describe('notice audience', () => {
  test.each([
    [{ role: 'org_admin' }, true],
    [{ role: 'system_admin' }, true],
    [{ roles: [{ name: 'SYSTEM_ADMIN' }] }, true],
    [{ role: 'member' }, false],
    [{ role: 'admin' }, false],
    [null, false]
  ])('%j -> %s', (user, expected) => expect(Notice.isUpdateAdmin(user)).toBe(expected));

  test('is not shown on the updates page itself', () => {
    expect(Notice.onUpdatesPage('/app/admin/updates.html')).toBe(true);
    expect(Notice.onUpdatesPage('/app/dashboard.html')).toBe(false);
  });
});
