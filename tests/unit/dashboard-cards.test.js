'use strict';

/**
 * Declared dashboard cards (layout.cards, the approved trim spec): key
 * normalisation, falling back to layout.metric_keys, sizes by kind, variant
 * switching, group and funnel mapping, and the waiting rollup.
 */

const path = require('path');
const Cards = require(path.join(__dirname, '../../src/js/shared/dashboard-cards.js'));
const fixture = require(path.join(__dirname, '../fixtures/dashboard/declared-layouts.json'));

const owner = fixture.layouts['Owner Overview'];
const sales = fixture.layouts['Sales & Marketing'];
const index = Cards.indexMetrics(fixture.cards_synthetic);

describe('normalizeKey', () => {
  test('adds the legal_firm. prefix to a two-part spec key, once', () => {
    expect(Cards.normalizeKey('finance.cash_this_month')).toBe('legal_firm.finance.cash_this_month');
    expect(Cards.normalizeKey('legal_firm.finance.cash_this_month')).toBe('legal_firm.finance.cash_this_month');
    expect(Cards.normalizeKey('core.financial-performance.cash_this_month')).toBe('core.financial-performance.cash_this_month');
    expect(Cards.normalizeKey(' ')).toBe('');
    expect(Cards.normalizeKey(null)).toBe('');
  });
});

describe('normalizeLayout', () => {
  test('a link card is kept, with its visual_options target', () => {
    const layout = Cards.normalizeLayout({ cards: [
      { id: 'still_open_link', kind: 'link', visual: 'link', title: 'Still Open', metric_key: 'case_volume.active_cases_total', visual_options: { target: { slug: 'still-open' } } },
      { id: 'bad_target', kind: 'link', metric_key: 'case_volume.active_cases_total', visual_options: { target: 'still-open' } },
    ] });
    expect(layout.cards.map((card) => card.kind)).toEqual(['link', 'link']);
    expect(layout.cards[0].keys).toEqual(['legal_firm.case_volume.active_cases_total']);
    expect(layout.cards[0].options.target).toEqual({ slug: 'still-open', dashboard_id: '' });
    expect(layout.cards[1].options.target).toBeNull();
  });
  test('declared cards come back in order with full keys', () => {
    const layout = Cards.normalizeLayout(owner);
    expect(layout.mode).toBe('cards');
    expect(layout.cards.map((c) => c.kind)).toEqual(['headline', 'breakdown', 'goal', 'goal', 'goal', 'breakdown', 'worklist', 'group', 'breakdown', 'number']);
    expect(layout.cards[0]).toMatchObject({ id: 'revenue', keys: ['legal_firm.finance.gross_revenue_total'] });
    expect(layout.cards[5].variants).toEqual([
      { label: 'Next 8 weeks', key: 'legal_firm.finance.expected_cash_by_week' },
      { label: 'Next 6 months', key: 'legal_firm.finance.expected_cash_by_month' },
    ]);
  });

  test('without layout.cards the saved metric_keys are used as before', () => {
    expect(Cards.normalizeLayout({ metric_keys: ['a.b', 'legal_firm.c.d'] })).toEqual({ mode: 'keys', cards: [] });
    expect(Cards.normalizeLayout({})).toEqual({ mode: 'keys', cards: [] });
    expect(Cards.normalizeLayout(null)).toEqual({ mode: 'keys', cards: [] });
  });

  test('cards with no keys or an unknown kind are dropped, not guessed', () => {
    const layout = Cards.normalizeLayout({ cards: [{ id: 'x', kind: 'number' }, { id: 'y', kind: 'sparkle', metric_key: 'a.b' }, { id: 'z', kind: 'number', metric_key: 'a.b' }] });
    expect(layout.cards.map((c) => c.id)).toEqual(['z']);
  });

  test('an empty cards list falls back to metric_keys', () => {
    expect(Cards.normalizeLayout({ cards: [], metric_keys: ['a.b'] }).mode).toBe('keys');
  });
});

describe('requestKeys', () => {
  test('the flat union of metric_keys and every card key, variants included, with full keys', () => {
    const keys = Cards.requestKeys(sales);
    expect(keys).toContain('legal_firm.sales_intake.yearly_new_clients_by_service_offering');
    expect(keys).toContain('legal_firm.marketing.client_acquisition_cost');
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every((k) => k.startsWith('legal_firm.'))).toBe(true);
  });
  test('an old layout sends its metric_keys', () => {
    expect(Cards.requestKeys({ metric_keys: ['legal_firm.a.b', 'legal_firm.a.b', 'c.d'] })).toEqual(['legal_firm.a.b', 'legal_firm.c.d']);
  });
});

describe('metricFor', () => {
  test('finds a card by full key, or by its last part as older layouts did', () => {
    expect(Cards.metricFor(index, 'legal_firm.finance.cash_this_month').title).toBe('Cash This Month');
    const short = Cards.indexMetrics([{ metric_key: 'cash_this_month', title: 'Short' }]);
    expect(Cards.metricFor(short, 'legal_firm.finance.cash_this_month').title).toBe('Short');
    expect(Cards.metricFor(index, 'legal_firm.nope.nothing')).toBe(null);
  });
});

describe('sizes by kind', () => {
  test.each([
    ['headline', 'hero', 2], ['number', 'kpi', 1], ['goal', 'kpi', 1], ['pair', 'wide', 2],
    ['breakdown', 'chart', 2], ['group', 'chart', 2], ['worklist', 'chart', 2],
  ])('%s is %s, span %d', (kind, role, span) => {
    expect(Cards.sizeFor(kind)).toEqual({ role, span });
  });
});

describe('variants', () => {
  const card = Cards.normalizeLayout(sales).cards.find((c) => c.id === 'new_clients_by_service');
  test('the default is the card metric_key', () => {
    expect(Cards.activeVariant(card, undefined)).toEqual({ index: 1, key: 'legal_firm.sales_intake.new_clients_by_service_offering' });
  });
  test('a picked variant swaps the key, an out-of-range pick keeps the default', () => {
    expect(Cards.activeVariant(card, 3).key).toBe('legal_firm.sales_intake.yearly_new_clients_by_service_offering');
    expect(Cards.activeVariant(card, 9).index).toBe(1);
  });
  test('a card without variants uses its own key', () => {
    expect(Cards.activeVariant({ keys: ['legal_firm.a.b'], variants: [] }, 2)).toEqual({ index: -1, key: 'legal_firm.a.b' });
  });
});

describe('groupRows', () => {
  test('bars: one row per metric, labelled with its title; a waiting metric keeps its slot', () => {
    const card = Cards.normalizeLayout(sales).cards.find((c) => c.id === 'leads_by_source');
    const rows = Cards.groupRows(card, index);
    expect(rows.map((r) => [r.label, r.value, r.waiting])).toEqual([
      ['Website Leads', 64, false], ['Referral Leads', 38, false], ['Review Site Leads', null, true],
    ]);
    expect(rows.map((r) => r.pct)).toEqual([100, 59.4, 0]);
    expect(rows[0].key).toBe('legal_firm.marketing.website_lead_count');
  });

  test('funnel: steps keep their order and carry the step-to-step conversion', () => {
    const card = Cards.normalizeLayout(sales).cards.find((c) => c.id === 'funnel');
    const rows = Cards.groupRows(card, index);
    expect(rows.map((r) => r.value)).toEqual([120, 72, 54, 21]);
    expect(rows.map((r) => r.conversionPct)).toEqual([null, 60, 75, 38.9]);
  });

  test('a conversion from zero or a waiting step is not shown', () => {
    const rows = Cards.groupRows({ chart: 'funnel', keys: ['k.a', 'k.b', 'k.c'] }, Cards.indexMetrics([
      { metric_key: 'legal_firm.k.a', title: 'A', value: 0, data_state: 'ok' },
      { metric_key: 'legal_firm.k.b', title: 'B', value: 5, data_state: 'ok' },
      { metric_key: 'legal_firm.k.c', title: 'C', value: null, data_state: 'insufficient_data' },
    ]));
    expect(rows.map((r) => r.conversionPct)).toEqual([null, null, null]);
  });
});

describe('resolve and the waiting rollup', () => {
  const resolved = Cards.resolveCards(Cards.normalizeLayout(owner).cards, index);

  test('a composite with some waiting metrics stays a card; all waiting becomes one waiting card', () => {
    const payroll = resolved.find((r) => r.def.id === 'payroll');
    expect(payroll.state).toBe('mixed');
    expect(payroll.metrics.map((m) => m.waiting)).toEqual([false, true, false, false]);
    const benefit = resolved.find((r) => r.def.id === 'owner_benefit');
    expect(benefit.state).toBe('waiting');
  });

  test('a metric missing from the response counts as waiting', () => {
    const r = Cards.resolveCards([{ id: 'x', kind: 'number', keys: ['legal_firm.not.there'], variants: [] }], index);
    expect(r[0].state).toBe('waiting');
    expect(r[0].metrics[0]).toMatchObject({ key: 'legal_firm.not.there', metric: null, waiting: true });
  });

  test('waiting cards are pulled out for the strip; the rest keep their order and sizes', () => {
    const { items, waiting } = Cards.planDeclared(resolved);
    expect(waiting.map((r) => r.def.id)).toEqual(['owner_benefit']);
    // The two compact cards after the hero move up beside it, so the hero's
    // row stays short; everything else keeps the declared order.
    expect(items.map((i) => [i.resolved.def.id, i.role, i.span])).toEqual([
      ['revenue', 'hero', 2], ['revenue_target', 'kpi', 1], ['payroll', 'kpi', 1], ['revenue_by_service', 'chart', 2],
      ['cash_coming_in', 'chart', 2], ['overdue_cash', 'chart', 2], ['cases_by_service', 'chart', 2],
      ['actual_vs_needed', 'chart', 2], ['active_cases', 'kpi', 1],
    ]);
  });

  test('splitWaiting pulls stand-alone waiting cards out of an older layout too', () => {
    const { shown, waiting } = Cards.splitWaiting([{ data_state: 'ok' }, { data_state: 'insufficient_data' }, { data_state: 'ok' }]);
    expect(shown).toHaveLength(2);
    expect(waiting).toHaveLength(1);
  });
});

describe('goalFor: the ring comes from card.goal, else from metadata with attainmentPercent', () => {
  test('card.goal wins', () => {
    const g = Cards.goalFor(Cards.metricFor(index, 'legal_firm.finance.cash_this_month'));
    expect(g).toMatchObject({ source: 'goal', progress: { available: true, fillPct: 64.2, target: 50000 } });
    expect(g.details).toEqual([]);
  });

  test('metadata attainmentPercent draws the ring, with target and gap as details', () => {
    const metric = { metric_key: 'legal_firm.x.y', value: 118250, format: 'currency', data_state: 'ok', goal: null,
      metadata: { target: 150000, attainmentPercent: 78.83, revenueGap: 31750 } };
    const g = Cards.goalFor(metric);
    expect(g.source).toBe('metadata');
    expect(g.progress).toMatchObject({ available: true, fillPct: 78.8, attainmentLabel: '79%', target: 150000, band: 'neutral', statusLabel: 'Toward the target' });
    expect(g.details).toEqual([{ label: 'Target', value: 150000 }, { label: 'Gap to target', value: 31750 }]);
  });

  test('a metadata ring over 100 is met; a waiting metric or no goal gives none', () => {
    expect(Cards.goalFor({ data_state: 'ok', metadata: { target: 10, attainmentPercent: 120 } }).progress).toMatchObject({ fillPct: 100, met: true, band: 'green' });
    expect(Cards.goalFor({ data_state: 'ok', value: 3, goal: null, metadata: {} })).toBe(null);
    expect(Cards.goalFor({ data_state: 'insufficient_data', goal_input: { message: 'Set it.' } })).toBe(null);
    expect(Cards.goalFor(null)).toBe(null);
  });
});

test('a no_data_source metric counts as waiting in composites and the rollup', () => {
  const idx = Cards.indexMetrics([{ metric_key: 'legal_firm.a.b', data_state: 'no_data_source', data_state_reason: 'Connect the app that holds this data to see this number.' }]);
  const r = Cards.resolveCards([{ id: 'n', kind: 'number', keys: ['legal_firm.a.b'], variants: [] }], idx);
  expect(r[0].state).toBe('waiting');
  expect(Cards.splitWaiting([{ data_state: 'no_data_source' }]).waiting).toHaveLength(1);
});

describe('worklistColumns', () => {
  test('up to four readable columns: ids and access flags left out, empty columns dropped', () => {
    const rows = fixture.worklist_rows_synthetic;
    expect(Cards.worklistColumns(rows)).toEqual(['matter_name', 'status', 'due_date', 'amount']);
    expect(Cards.worklistColumns([{ id: 1, request_access: null, opened_at: '2026-01-01', note: '' }])).toEqual(['opened_at']);
    expect(Cards.worklistColumns([])).toEqual([]);
  });
  test('date columns are named *_at, *_date or date', () => {
    expect(['opened_at', 'due_date', 'date', 'status'].map(Cards.isDateColumn)).toEqual([true, true, true, false]);
  });
});

describe('compositeTitle', () => {
  const m = (title) => ({ metric: { title } });
  test('the declared title wins', () => {
    expect(Cards.compositeTitle({ title: 'Leads by Source' }, [m('Website Leads')])).toBe('Leads by Source');
  });
  test('otherwise the words the metric titles share, plural kept', () => {
    expect(Cards.compositeTitle({}, [m('Medicaid Case Count'), m('Medicaid Cases Won')])).toBe('Medicaid Cases');
    expect(Cards.compositeTitle({}, [m('Payment Plan Client Count'), m('Payment Plan Balance Owed')])).toBe('Payment Plan');
  });
  test('nothing shared, or a single metric, falls back to the first title', () => {
    expect(Cards.compositeTitle({}, [m('Marketing Spend'), m('Client Acquisition Cost')])).toBe('Marketing Spend');
    expect(Cards.compositeTitle({}, [m('Total Active Cases')])).toBe('Total Active Cases');
    expect(Cards.compositeTitle({}, [{ metric: null, key: 'legal_firm.a.website_lead_count' }])).toBe('Website lead count');
  });
});

describe('visual options on declared cards', () => {
  const raw = { cards: [{ id: 'cases', kind: 'group', metric_keys: ['case_volume.new_total', 'case_volume.closed_total'], visual: 'paired_columns',
    metric_keys_override: ['case_volume.new_by_service', 'case_volume.closed_by_service'], series_labels: ['New', 'Closed'], accent: 'danger',
    chips: ['finance.x'], detail: ['finance.net_revenue'], centre_key: 'finance.total', badge_key: 'finance.month', relation: 'per new client', ratio_bar: true }] };

  test('options are kept with full keys', () => {
    const card = Cards.normalizeLayout(raw).cards[0];
    expect(card.visual).toBe('paired_columns');
    expect(card.options).toMatchObject({
      metric_keys_override: ['legal_firm.case_volume.new_by_service', 'legal_firm.case_volume.closed_by_service'],
      series_labels: ['New', 'Closed'], accent: 'danger', chips: ['legal_firm.finance.x'], detail: ['legal_firm.finance.net_revenue'],
      centre_key: 'legal_firm.finance.total', badge_key: 'legal_firm.finance.month', relation: 'per new client', ratio_bar: true,
    });
  });

  test('keys named by options are requested too', () => {
    const keys = Cards.requestKeys(raw);
    ['legal_firm.case_volume.new_by_service', 'legal_firm.finance.x', 'legal_firm.finance.net_revenue', 'legal_firm.finance.total', 'legal_firm.finance.month']
      .forEach((key) => expect(keys).toContain(key));
  });

  test('an unknown accent is dropped', () => {
    expect(Cards.normalizeLayout({ cards: [{ id: 'a', kind: 'number', metric_key: 'a.b', accent: 'purple' }] }).cards[0].options.accent).toBe(null);
  });
});

test('with no compact cards to pull up, the order is unchanged', () => {
  const plan = Cards.planDeclared([
    { def: { id: 'h', kind: 'headline' }, state: 'ok' }, { def: { id: 'c', kind: 'breakdown' }, state: 'ok' }, { def: { id: 'w', kind: 'worklist' }, state: 'ok' },
  ]);
  expect(plan.items.map((i) => i.resolved.def.id)).toEqual(['h', 'c', 'w']);
});

test('only one compact card is pulled up when only one exists', () => {
  const plan = Cards.planDeclared([
    { def: { id: 'h', kind: 'headline' }, state: 'ok' }, { def: { id: 'c', kind: 'breakdown' }, state: 'ok' }, { def: { id: 'n', kind: 'number' }, state: 'ok' },
  ]);
  expect(plan.items.map((i) => i.resolved.def.id)).toEqual(['h', 'n', 'c']);
});

test('options are read from card.visual_options (the saved shape), with full keys kept', () => {
  const card = Cards.normalizeLayout({ cards: [{ id: 'p', kind: 'goal', metric_keys: ['legal_firm.finance.cash_this_month'], visual: 'ring',
    title: 'Payroll', visual_options: { chips: ['legal_firm.finance.payroll_clients_needed'], accent: 'warning', relation: 'per client', ratio_bar: true } }] }).cards[0];
  expect(card).toMatchObject({ visual: 'ring', title: 'Payroll' });
  expect(card.options).toMatchObject({ chips: ['legal_firm.finance.payroll_clients_needed'], accent: 'warning', relation: 'per client', ratio_bar: true });
  expect(Cards.requestKeys({ cards: [{ id: 'p', kind: 'goal', metric_keys: ['finance.a'], visual_options: { detail: ['finance.b'] } }] }))
    .toEqual(['legal_firm.finance.a', 'legal_firm.finance.b']);
});

describe('storyFor: the dashboard info popover text', () => {
  test('the server text wins: description_long, then layout.story', () => {
    expect(Cards.storyFor({ description_long: 'Long words.', layout: { story: 'Story.' } })).toEqual({ source: 'server', paragraphs: ['Long words.'] });
    expect(Cards.storyFor({ layout: { story: 'First.\n\nSecond.' } })).toEqual({ source: 'server', paragraphs: ['First.', 'Second.'] });
  });
  test('otherwise a plain how-to', () => {
    const story = Cards.storyFor({ name: 'Owner Overview' });
    expect(story.source).toBe('generic');
    expect(story.paragraphs.join(' ')).not.toContain('Right now');
    expect(story.paragraphs.join(' ')).toContain('waiting');
    expect(Cards.storyFor(null).source).toBe('generic');
  });
});

test('a waiting headline stays as the hero (calm), not in the strip', () => {
  const plan = Cards.planDeclared([
    { def: { id: 'h', kind: 'headline' }, state: 'waiting' }, { def: { id: 'n', kind: 'number' }, state: 'waiting' }, { def: { id: 'c', kind: 'breakdown' }, state: 'ok' },
  ]);
  expect(plan.items.map((i) => [i.resolved.def.id, i.role])).toEqual([['h', 'hero'], ['c', 'chart']]);
  expect(plan.waiting.map((r) => r.def.id)).toEqual(['n']);
});

test('groupRows never tags rows by period_scope', () => {
  const idx = Cards.indexMetrics([
    { metric_key: 'legal_firm.p.a', title: 'Probate', value: 3, data_state: 'ok', period_scope: 'flow' },
    { metric_key: 'legal_firm.p.b', title: 'Trust settlement', value: 5, data_state: 'ok', period_scope: 'snapshot' },
    { metric_key: 'legal_firm.p.c', title: 'Small estate', value: 1, data_state: 'ok', period_scope: 'flow' },
  ]);
  Cards.groupRows({ keys: ['p.a', 'p.b', 'p.c'].map(Cards.normalizeKey) }, idx).forEach((r) => expect(r).not.toHaveProperty('scopeTag'));
});

test('visual_options.note is the card note people see; the spec card note stays internal', () => {
  const cards = Cards.normalizeLayout({ cards: [
    { id: 'a', kind: 'number', metric_key: 'a.b', note: 'internal planning note', visual_options: { note: 'Closed matters only.' } },
    { id: 'b', kind: 'number', metric_key: 'a.c', note: 'internal only' },
  ] }).cards;
  expect(cards[0].options.note).toBe('Closed matters only.');
  expect(cards[1].options.note).toBe('');
});

describe('chapters', () => {
  const card = (id, kind, chapter, state) => ({ def: { id, kind, chapter: chapter || '' }, state: state || 'ok' });

  test('normalised from card.chapter', () => {
    expect(Cards.normalizeLayout({ cards: [{ id: 'a', kind: 'number', metric_key: 'a.b', chapter: 'coming_up' }] }).cards[0].chapter).toBe('coming_up');
  });

  test('labels from one map; unknown values title-cased', () => {
    expect(['now', 'attention', 'coming_up', 'wrapping_up', 'pace', 'next_steps'].map(Cards.chapterLabel))
      .toEqual(['Now', 'Needs attention', 'Coming up', 'Wrapping up', 'Pace', 'Next steps']);
  });

  test('cards group by chapter in the order chapters first appear; each section starts with its label', () => {
    const plan = Cards.planDeclared([
      card('h', 'headline', 'now'), card('n1', 'number', 'now'), card('w1', 'worklist', 'attention'),
      card('c1', 'breakdown', 'coming_up'), card('n2', 'number', 'now'), card('w2', 'worklist', 'attention'), card('p', 'number', 'pace'),
    ]);
    expect(plan.sections.map((s) => [s.label, s.items.map((i) => i.resolved.def.id)])).toEqual([
      ['Now', ['h', 'n1', 'n2']], ['Needs attention', ['w1', 'w2']], ['Coming up', ['c1']], ['Pace', ['p']],
    ]);
    expect(plan.items.map((i) => i.resolved.def.id)).toEqual(['h', 'n1', 'n2', 'w1', 'w2', 'c1', 'p']);
  });

  test('a chapter whose cards are all waiting is skipped; its cards go to the strip', () => {
    const plan = Cards.planDeclared([
      card('h', 'headline', 'now'), card('a', 'number', 'now'), card('b', 'number', 'now'),
      card('x', 'number', 'pace', 'waiting'), card('y', 'number', 'pace', 'waiting'), card('c', 'breakdown', 'coming_up'), card('d', 'number', 'coming_up'),
    ]);
    expect(plan.sections.map((s) => s.label)).toEqual(['Now', 'Coming up']);
    expect(plan.waiting.map((r) => r.def.id)).toEqual(['x', 'y']);
  });

  test('fewer than 6 cards, or no chapters at all: one section without a label', () => {
    const few = Cards.planDeclared([card('h', 'headline', 'now'), card('a', 'number', 'attention'), card('b', 'number', 'pace')]);
    expect(few.sections).toEqual([{ chapter: '', label: '', items: few.items }]);
    const none = Cards.planDeclared(Array.from({ length: 7 }, (_, i) => card('c' + i, 'number')));
    expect(none.sections).toHaveLength(1);
    expect(none.sections[0].label).toBe('');
  });
});

test('isWaiting: ok with value null waits, a real zero does not', () => {
  expect(Cards.isWaiting({ data_state: 'ok', value: null })).toBe(true);
  expect(Cards.isWaiting({ data_state: 'ok', value: 0 })).toBe(false);
  expect(Cards.isWaiting({ data_state: 'ok', value: [] })).toBe(false);
});

describe('chapters from the layout (layout.chapters)', () => {
  const card = (id, kind, chapter, state) => ({ def: { id, kind, chapter: chapter || '' }, state: state || 'ok' });
  const chapters = [
    { id: 'coming_in', title: 'Coming in', intro: 'New leads and where they came from.' },
    { id: 'booked_and_showed', title: 'Booked and showed', intro: 'Consultations booked and held.' },
    { id: 'closing', title: 'Closing', intro: '' },
    { id: 'team', title: 'Team', intro: 'Who is doing the work.' },
  ];

  test('normalizeLayout keeps the declared chapters in order', () => {
    const layout = Cards.normalizeLayout({ chapters: chapters.concat([{ title: 'no id' }, null]), cards: [{ id: 'a', kind: 'number', metric_key: 'a.b', chapter: 'team' }] });
    expect(layout.chapters.map((c) => c.id)).toEqual(['coming_in', 'booked_and_showed', 'closing', 'team']);
    expect(layout.chapters[0]).toEqual({ id: 'coming_in', title: 'Coming in', intro: 'New leads and where they came from.', owner_only: false, details: [], details_title: 'Details', list: [] });
    expect(Cards.normalizeLayout({ cards: [{ id: 'a', kind: 'number', metric_key: 'a.b' }] }).chapters).toEqual([]);
  });

  test('sections follow the declared order with title and intro; empty chapters are hidden', () => {
    const plan = Cards.planDeclared([card('t', 'number', 'team'), card('c', 'breakdown', 'coming_in'), card('k', 'number', 'closing'), card('c2', 'number', 'coming_in')], chapters);
    expect(plan.sections.map((s) => [s.chapter, s.label, s.intro, s.items.map((i) => i.resolved.def.id)])).toEqual([
      ['coming_in', 'Coming in', 'New leads and where they came from.', ['c', 'c2']],
      ['closing', 'Closing', '', ['k']],
      ['team', 'Team', 'Who is doing the work.', ['t']],
    ]);
  });

  test('declared chapters apply even with few cards; cards in no declared chapter go last', () => {
    const plan = Cards.planDeclared([card('x', 'number', 'other'), card('c', 'number', 'coming_in')], chapters);
    expect(plan.sections.map((s) => [s.chapter, s.items.map((i) => i.resolved.def.id)])).toEqual([['coming_in', ['c']], ['', ['x']]]);
    expect(plan.items.map((i) => i.resolved.def.id)).toEqual(['c', 'x']);
  });

  test('without layout.chapters the fixed chapters still work as before', () => {
    const plan = Cards.planDeclared([card('h', 'headline', 'now'), card('a', 'number', 'now'), card('b', 'number', 'attention'),
      card('c', 'number', 'pace'), card('d', 'number', 'pace'), card('e', 'number', 'now')], []);
    expect(plan.sections.map((s) => s.label)).toEqual(['Now', 'Needs attention', 'Pace']);
    expect(plan.sections[0].intro).toBe('');
  });
});

test('visual_options carry value_key, value_format, rows (a dotted path) and group_by', () => {
  const card = Cards.normalizeLayout({ cards: [{ id: 't', kind: 'breakdown', metric_key: 'a.b', visual_options: {
    rows: 'metadata.by_person', series: ['held', 'no_show', 'cancelled'], group_by: 'person', series_labels: ['Held', 'No-show', 'Cancelled'], value_key: 'open_count', value_format: 'number' } }] }).cards[0];
  expect(card.options).toMatchObject({ rows: 'metadata.by_person', group_by: 'person', value_key: 'open_count', value_format: 'number',
    series: ['held', 'no_show', 'cancelled'], series_labels: ['Held', 'No-show', 'Cancelled'] });
});

test('a card the layout marks full width keeps the flag (full_width: true or width: full)', () => {
  const cards = Cards.normalizeLayout({ cards: [
    { id: 'a', kind: 'worklist', metric_key: 'a.b', full_width: true },
    { id: 'b', kind: 'breakdown', metric_key: 'a.c', visual_options: { width: 'full' } },
    { id: 'c', kind: 'number', metric_key: 'a.d' }] }).cards;
  expect(cards.map((c) => c.options.full_width)).toEqual([true, true, false]);
});

test('a table card keeps its columns and summary fields; an unknown format reads as text and a field-less column is dropped', () => {
  const layout = Cards.normalizeLayout({ cards: [{ id: 'books', kind: 'breakdown', visual: 'table', metric_key: 'firm_financial.balance_sheet',
    visual_options: { columns: [{ field: 'label', label: 'Group' }, { field: 'value', label: 'Today', format: 'currency' }, { label: 'No field' }, { field: 'x', format: 'html' }],
      summary: [{ field: 'metadata.total_debt', label: 'Debt', format: 'currency' }] } }] });
  const { options } = layout.cards[0];
  expect(options.columns).toEqual([{ field: 'label', label: 'Group', format: 'text' }, { field: 'value', label: 'Today', format: 'currency' }, { field: 'x', label: '', format: 'text' }]);
  expect(options.summary).toEqual([{ field: 'metadata.total_debt', label: 'Debt', format: 'currency' }]);
});

describe('report layouts (layout.style report)', () => {
  const layout = {
    style: 'report',
    headline_metric: 'firm.plan_headline',
    legend: [{ source: 'Books', text: 'profit and loss' }, { text: 'no source' }],
    definitions: [{ term: 'On pace', text: 'won over needed' }, {}],
    chapters: [
      { id: 'goals', title: '' },
      { id: 'goal', title: '1. Goal tracker', visibility: 'owner', details: [{ term: '', text: 'How it works' }], details_title: 'How the goal works' },
      { id: 'data', title: '9. Data still needed', list: [{ lead: 'Balance sheet', text: 'each month' }, {}] },
      { id: 'empty', title: 'Nothing here' },
    ],
    cards: [
      { id: 'inputs', kind: 'number', visual: 'goal_inputs', metric_key: 'firm.goal_tracker', chapter: 'goals',
        visual_options: { inputs: [{ goal_key: 'annual_revenue_target', label: 'Gross revenue goal' }], save_label: 'Save goals' } },
      { id: 'tracker', kind: 'number', visual: 'stat_grid', metric_key: 'firm.goal_tracker', chapter: 'goal',
        visual_options: { width: 'two_thirds', columns: 2, progress: { value_field: 'value', target_field: 'metadata.goal', marker_field: 'metadata.pace' },
          stats: [{ field: 'value', label: 'Revenue', format: 'currency_compact', change_field: 'comparison.percent_change', change_format: 'points', change_tone: 'inverse', span: 2 },
            { metric_key: 'firm.clients_needed', field: 'value', label: 'Clients', format: 'fancy', change_format: 'odd' }, { label: 'no field' }] } },
      { id: 'table', kind: 'breakdown', visual: 'table', metric_key: 'firm.expenses', chapter: 'goal',
        visual_options: { max_height: 330, columns: [{ field: 'change', label: 'Change', format: 'percentage', tone: 'change_inverse', tone_map: { A: 'good' }, tone_field: 't', label_field: 'metadata.h' }, { field: 'x', tone: 'loud' }] } },
    ],
  };

  test('normalizeLayout carries the page head, chapter visibility, details, list, and an explicit empty title', () => {
    const declared = Cards.normalizeLayout(layout);
    expect(declared.head).toEqual({
      headline_metric: 'legal_firm.firm.plan_headline',
      legend: [{ source: 'Books', text: 'profit and loss' }],
      definitions: [{ term: 'On pace', text: 'won over needed' }],
      definitions_title: 'Definitions and data notes',
    });
    expect(declared.chapters.map((c) => [c.id, c.title, c.owner_only])).toEqual([['goals', '', false], ['goal', '1. Goal tracker', true], ['data', '9. Data still needed', false], ['empty', 'Nothing here', false]]);
    expect(declared.chapters[1]).toMatchObject({ details: [{ term: '', text: 'How it works' }], details_title: 'How the goal works' });
    expect(declared.chapters[2].list).toEqual([{ lead: 'Balance sheet', text: 'each month' }]);
  });

  test('card options: stats normalised, progress, width, inputs; columns keep tone, tone_map, tone_field and label_field; max_height', () => {
    const cards = Cards.normalizeLayout(layout).cards;
    const tracker = cards.find((c) => c.id === 'tracker').options;
    expect(tracker.stats).toHaveLength(2);
    expect(tracker.stats[0]).toMatchObject({ metric_key: '', format: 'currency_compact', change_format: 'points', change_tone: 'inverse', span: 2 });
    expect(tracker.stats[1]).toMatchObject({ metric_key: 'legal_firm.firm.clients_needed', format: 'number', change_format: 'percent', span: 1 });
    expect(tracker.stat_columns).toBe(2);
    expect(tracker.progress).toEqual({ value_field: 'value', target_field: 'metadata.goal', marker_field: 'metadata.pace' });
    expect(tracker.width).toBe('two_thirds');
    const table = cards.find((c) => c.id === 'table').options;
    expect(table.columns).toEqual([
      { field: 'change', label: 'Change', format: 'percentage', tone: 'change_inverse', tone_map: { A: 'good' }, tone_field: 't', label_field: 'metadata.h' },
      { field: 'x', label: '', format: 'text' },
    ]);
    expect(table.max_height).toBe(330);
    expect(table.stats).toEqual([]);
    expect(cards.find((c) => c.id === 'inputs').options).toMatchObject({ inputs: [{ goal_key: 'annual_revenue_target', label: 'Gross revenue goal' }], save_label: 'Save goals' });
  });

  test('requestKeys asks for the headline metric and every stat metric_key; chapterKeys names one chapter\'s keys', () => {
    const keys = Cards.requestKeys(layout);
    expect(keys).toEqual(expect.arrayContaining(['legal_firm.firm.plan_headline', 'legal_firm.firm.clients_needed', 'legal_firm.firm.goal_tracker', 'legal_firm.firm.expenses']));
    const cards = Cards.normalizeLayout(layout).cards;
    expect(Cards.chapterKeys(cards, 'goal')).toEqual(['legal_firm.firm.goal_tracker', 'legal_firm.firm.clients_needed', 'legal_firm.firm.expenses']);
    expect(Cards.chapterKeys(cards, 'none')).toEqual([]);
  });

  test('planDeclared keeps a text-only chapter, hides an empty one, and keeps goal inputs on screen while their metric waits', () => {
    const declared = Cards.normalizeLayout(layout);
    const waitingIndex = Cards.indexMetrics([{ metric_key: 'legal_firm.firm.expenses', data_state: 'ok', value: [] }]);
    const plan = Cards.planDeclared(Cards.resolveCards(declared.cards, waitingIndex), declared.chapters);
    expect(plan.sections.map((s) => [s.chapter, s.label, s.items.map((i) => i.resolved.def.id)])).toEqual([
      ['goals', '', ['inputs']], ['goal', '1. Goal tracker', ['table']], ['data', '9. Data still needed', []]]);
    expect(plan.sections[1]).toMatchObject({ owner_only: true, details_title: 'How the goal works' });
    expect(plan.waiting.map((w) => w.def.id)).toEqual(['tracker']);
  });

  test('backend template shapes: card width marks a report, formats alias, stat and chart fields, input metric keys', () => {
    const template = {
      chapters: [{ id: 'a', title: 'A' }],
      cards: [
        { id: 'goals', kind: 'goal', visual: 'goal_inputs', chapter: 'a', width: 'full', metric_keys: ['firm.tracker'],
          visual_options: { inputs: [{ goal_key: 'legal_firm.finance.goal', metric_key: 'firm.bonus', value_field: 'metadata.saved' }] } },
        { id: 'stats', kind: 'number', visual: 'stat_grid', metric_key: 'firm.tracker', chapter: 'a',
          visual_options: { progress: { value_field: 'value', target_field: 'metadata.goal' }, progress_after: 2,
            stats: [{ field: 'metadata.behind', value_field: 'metadata.captions.pace', label_suffix_field: 'metadata.quarter', change_field: 'metadata.change', change_label_field: 'metadata.change_label', format: 'currency_short' }] } },
        { id: 'chart', kind: 'breakdown', visual: 'stacked_bars', metric_key: 'firm.cash', chapter: 'a', title_field: 'metadata.title',
          visual_options: { series_field: 'metadata.series', format: 'currency', projected_label: 'Forecast', change_label: 'vs. last year', lever_value_suffix: '/yr',
            columns: [{ field: 'change', format: 'signed_currency' }, { field: 'x', format: 'currency_short' }] } },
      ],
    };
    const declared = Cards.normalizeLayout(template);
    expect(declared.report).toBe(true);
    expect(Cards.normalizeLayout({ cards: [{ id: 'n', kind: 'number', metric_key: 'a.b' }] }).report).toBe(false);
    expect(Cards.normalizeLayout({ style: 'report', cards: [{ id: 'n', kind: 'number', metric_key: 'a.b' }] }).report).toBe(true);
    const stats = declared.cards[1].options;
    expect(stats.progress_after).toBe(2);
    expect(stats.stats[0]).toMatchObject({ format: 'currency_compact', value_field: 'metadata.captions.pace', label_suffix_field: 'metadata.quarter', change_label_field: 'metadata.change_label' });
    const chart = declared.cards[2].options;
    expect(chart).toMatchObject({ series_field: 'metadata.series', format: 'currency', projected_label: 'Forecast', change_label: 'vs. last year', lever_value_suffix: '/yr', title_field: 'metadata.title' });
    expect(chart.columns.map((c) => c.format)).toEqual(['signed_currency', 'currency_compact']);
    expect(Cards.requestKeys(template)).toEqual(expect.arrayContaining(['legal_firm.firm.bonus', 'legal_firm.firm.tracker', 'legal_firm.firm.cash']));
  });
});
