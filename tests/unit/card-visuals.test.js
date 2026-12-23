'use strict';

/**
 * Card visuals (pure): which of the 15 visuals a declared card draws, the
 * fallback when its rows cannot carry it, and each visual's data mapping.
 */

const path = require('path');
const V = require(path.join(__dirname, '../../src/js/shared/card-visuals.js'));

const TODAY = '2026-11-24';

describe('visualFor', () => {
  test('the saved visual wins when it is one of the vocabulary', () => {
    expect(V.visualFor({ kind: 'group', visual: 'donut' })).toBe('donut');
    expect(V.VOCABULARY).toHaveLength(27);
    expect(V.visualFor({ kind: 'number', visual: 'month_bars' })).toBe('month_bars');
  });
  test('without one (or an unknown one), the kind decides', () => {
    expect([['headline'], ['number'], ['goal'], ['breakdown'], ['pair'], ['worklist']].map(([kind]) => V.visualFor({ kind })))
      .toEqual(['hero', 'stat', 'ring', 'columns', 'compare', 'worklist']);
    expect(V.visualFor({ kind: 'group', chart: 'funnel' })).toBe('funnel');
    expect(V.visualFor({ kind: 'group', chart: 'bars' })).toBe('ranked_bars');
    expect(V.visualFor({ kind: 'number', visual: 'sparkles' })).toBe('stat');
  });
});

describe('row fields', () => {
  test('dateField: the first field ending in _at, _date, date, scheduled or hearing that has a value', () => {
    expect(V.dateField([{ name: 'A', created_at: null, meeting_date: '2026-11-30' }])).toBe('meeting_date');
    expect(V.dateField([{ name: 'A', next_hearing: '2026-12-01' }])).toBe('next_hearing');
    expect(V.dateField([{ name: 'A', status: 'x' }])).toBe(null);
    expect(V.dateField([])).toBe(null);
  });
  test('ageField: a numeric days or age field', () => {
    expect(V.ageField([{ stage: 'x', days_in_stage: 45 }])).toBe('days_in_stage');
    expect(V.ageField([{ age: '12' }])).toBe('age');
    expect(V.ageField([{ stage: 'x' }])).toBe(null);
  });
});

describe('chooseRowsVisual: timeline and aging fall back when the rows cannot carry them', () => {
  const dated = [{ name: 'Signing', meeting_date: '2026-11-26' }, { name: 'Design', meeting_date: '2026-12-03' }, { name: 'Late', meeting_date: '2027-02-01' }];
  test('timeline with dates in the next 14 days', () => {
    const choice = V.chooseRowsVisual('timeline', dated, 'worklist', TODAY);
    expect(choice.visual).toBe('timeline');
    expect(choice.model.dots.map((d) => [d.dayIndex, d.label])).toEqual([[2, 'Signing'], [9, 'Design']]);
    expect(choice.model.dots[0].pct).toBeCloseTo((2.5 / 14) * 100, 1);
  });
  test('timeline without dates, or none in the window, uses the fallback', () => {
    expect(V.chooseRowsVisual('timeline', [{ name: 'A' }], 'worklist', TODAY).visual).toBe('worklist');
    expect(V.chooseRowsVisual('timeline', [dated[2]], 'columns', TODAY).visual).toBe('columns');
    expect(V.chooseRowsVisual('timeline', [], undefined, TODAY).visual).toBe('worklist');
  });
  test('aging from a days field or from a date', () => {
    const byDays = V.chooseRowsVisual('aging', [{ days_in_stage: 10 }, { days_in_stage: 45 }, { days_in_stage: 75 }, { days_in_stage: 200 }, { days_in_stage: 20 }], 'worklist', TODAY);
    expect(byDays.visual).toBe('aging');
    expect(byDays.model.buckets.map((b) => [b.label, b.count])).toEqual([['0 to 30 days', 2], ['31 to 60 days', 1], ['61 to 90 days', 1], ['Over 90 days', 1]]);
    expect(byDays.model.buckets[0].pct).toBe(100);
    const byDate = V.chooseRowsVisual('aging', [{ stage_started_at: '2026-11-01' }, { stage_started_at: '2026-06-01' }], 'worklist', TODAY);
    expect(byDate.model.buckets.map((b) => b.count)).toEqual([1, 0, 0, 1]);
  });
  test('aging without ages falls back to a worklist sorted oldest first', () => {
    const choice = V.chooseRowsVisual('aging', [{ name: 'B' }], 'worklist', TODAY);
    expect(choice).toMatchObject({ visual: 'worklist', sort: 'oldest_first' });
  });
  test('other visuals pass straight through', () => {
    expect(V.chooseRowsVisual('worklist', dated, null, TODAY).visual).toBe('worklist');
  });
});

describe('gaugeModel', () => {
  test('a percent becomes a needle angle from -90 to 90', () => {
    expect(V.gaugeModel(75)).toEqual({ pct: 75, angle: 45 });
    expect(V.gaugeModel(0).angle).toBe(-90);
    expect(V.gaugeModel(140)).toEqual({ pct: 100, angle: 90 });
    expect(V.gaugeModel(null)).toBe(null);
  });
});

describe('donutModel', () => {
  test('slices as share of the total with running offsets; zero rows drop out', () => {
    const m = V.donutModel([{ label: 'A', value: 50, key: 'k.a' }, { label: 'B', value: 30 }, { label: 'C', value: 20 }, { label: 'D', value: 0 }]);
    expect(m.total).toBe(100);
    expect(m.slices.map((s) => [s.label, s.pct, s.offset])).toEqual([['A', 50, 0], ['B', 30, 50], ['C', 20, 80]]);
    expect(m.slices[0].key).toBe('k.a');
  });
  test('nothing to share is null', () => {
    expect(V.donutModel([{ label: 'A', value: 0 }])).toBe(null);
    expect(V.donutModel([])).toBe(null);
  });
});

describe('rankedModel', () => {
  test('high to low, scaled to the largest; waiting rows last', () => {
    const m = V.rankedModel([{ label: 'B', value: 35 }, { label: 'W', value: null, waiting: true }, { label: 'A', value: 42 }]);
    expect(m.map((r) => [r.label, r.pct])).toEqual([['A', 100], ['B', 83.3], ['W', 0]]);
  });
});

describe('stackedModel', () => {
  test('parts as percent of the whole, rounded labels', () => {
    expect(V.stackedModel([{ label: 'Fully funded', value: 12 }, { label: 'Not fully funded', value: 4 }]).parts.map((p) => [p.label, p.pct, p.offset]))
      .toEqual([['Fully funded', 75, 0], ['Not fully funded', 25, 75]]);
    expect(V.stackedModel([{ label: 'A', value: 0 }])).toBe(null);
  });
});

describe('bulletModel', () => {
  test('actual against the goal with the gap', () => {
    expect(V.bulletModel(60, 80)).toEqual({ actualPct: 75, goalPct: 100, gap: 20, over: false });
    expect(V.bulletModel(100, 80)).toEqual({ actualPct: 100, goalPct: 80, gap: -20, over: true });
    expect(V.bulletModel(5, null)).toBe(null);
  });
});

describe('pairedSeries', () => {
  test('two lists merged by label: first list order, then labels only in the second', () => {
    const rows = V.pairedSeries(
      [{ service_label: 'Estate Planning', value: 21 }, { service_label: 'Probate', value: 3 }],
      [{ service_label: 'Probate', value: 2 }, { service_label: 'Guardianship', value: 1 }]);
    expect(rows).toEqual([
      { label: 'Estate Planning', value: 21, second: null },
      { label: 'Probate', value: 3, second: 2 },
      { label: 'Guardianship', value: null, second: 1 },
    ]);
  });
});

describe('compareModel', () => {
  test('the second as a share of the first for the ratio bar', () => {
    expect(V.compareModel(20, 5)).toEqual({ ratioPct: 25 });
    expect(V.compareModel(0, 5)).toEqual({ ratioPct: null });
    expect(V.compareModel(4, 6)).toEqual({ ratioPct: 100 });
  });
});

describe('sortRows and initials', () => {
  test('oldest first by the date field; other sorts keep the server order', () => {
    const rows = [{ n: 1, due_date: '2026-03-01' }, { n: 2, due_date: '2026-01-01' }, { n: 3, due_date: null }];
    expect(V.sortRows(rows, 'oldest_due_first').map((r) => r.n)).toEqual([2, 1, 3]);
    expect(V.sortRows(rows, 'oldest_first').map((r) => r.n)).toEqual([2, 1, 3]);
    expect(V.sortRows(rows, undefined).map((r) => r.n)).toEqual([1, 2, 3]);
  });
  test('initials from a name', () => {
    expect(V.initials('Team member A')).toBe('TA');
    expect(V.initials('Ana')).toBe('A');
    expect(V.initials('')).toBe('');
  });
});

describe('extraKeys', () => {
  test('visual options that name metrics add their keys to the request', () => {
    expect(V.extraKeys({ detail: ['finance.net_revenue'], chips: ['a.b'], metric_keys_override: ['c.d'], headline_keys: ['e.f'], centre_key: 'g.h', badge_key: 'i.j' }))
      .toEqual(['finance.net_revenue', 'a.b', 'c.d', 'e.f', 'g.h', 'i.j']);
    expect(V.extraKeys({})).toEqual([]);
  });
});

describe('shortLabels', () => {
  test('words every label starts or ends with are dropped, so bars read apart', () => {
    expect(V.shortLabels(['Upcoming Will Design Meetings', 'Upcoming Will Signing Meetings', 'Upcoming Trust Design Meetings']))
      .toEqual(['Will Design', 'Will Signing', 'Trust Design']);
    expect(V.shortLabels(['Website Leads', 'Referral Leads'])).toEqual(['Website', 'Referral']);
  });
  test('labels that would become empty, or a single label, stay whole', () => {
    expect(V.shortLabels(['Leads', 'Leads'])).toEqual(['Leads', 'Leads']);
    expect(V.shortLabels(['Total Active Cases'])).toEqual(['Total Active Cases']);
    expect(V.shortLabels(['Estate Planning', 'Probate'])).toEqual(['Estate Planning', 'Probate']);
  });
});

test('pairedSeries pairs by service_key when rows carry it, labelled by service_label', () => {
  const rows = V.pairedSeries(
    [{ service_key: 'estate_planning', service_label: 'Estate Planning', value: 21 }],
    [{ service_key: 'estate_planning', service_label: 'Estate planning', value: 6 }, { service_key: 'guardianship', service_label: 'Guardianship', value: 2 }]);
  expect(rows).toEqual([{ label: 'Estate Planning', value: 21, second: 6 }, { label: 'Guardianship', value: null, second: 2 }]);
});

test('pairedSeries keeps partial when either side of a bucket is partial', () => {
  const rows = V.pairedSeries([{ label: 'Q4', value: 2, partial: true }, { label: 'Q3', value: 4 }], [{ label: 'Q4', value: 5 }]);
  expect(rows[0].partial).toBe(true);
  expect(rows[1].partial).toBeUndefined();
});

test('pairedSeries labels rows the same generic way (no "Item N", stage with pipeline)', () => {
  const rows = V.pairedSeries([{ source: 'Referral', value: 2 }, { pipeline: 'Estate Planning', stage: 'Lead', value: 3 }], []);
  expect(rows.map((r) => r.label)).toEqual(['Referral', 'Lead (Estate Planning)']);
});

describe('topRows: the top 8 for the card, zero rows hidden', () => {
  test('sorted by value unless the server already sorted them; zeros and empties hidden; the rest counted', () => {
    const rows = [{ label: 'a', value: 0 }, { label: 'b', value: 5 }, { label: 'c', value: 9 }, { label: 'd', value: null }, { label: 'e', value: 1 }];
    expect(V.topRows(rows, 2)).toEqual({ rows: [{ label: 'c', value: 9 }, { label: 'b', value: 5 }], hidden: 1 });
    const sorted = [{ label: 'x', value: 9 }, { label: 'y', value: 9 }, { label: 'z', value: 1 }];
    expect(V.topRows(sorted, 8)).toEqual({ rows: sorted, hidden: 0 });
  });
  test('waiting rows stay', () => {
    expect(V.topRows([{ label: 'w', value: null, waiting: true }], 8).rows).toHaveLength(1);
  });
});

describe('tableModel', () => {
  const columns = [{ field: 'label', label: 'Group', format: 'text' }, { field: 'values.1', label: 'Today', format: 'currency' }, { field: 'missing', label: 'Gone', format: 'number' }];

  test('one cell per declared column, in the server\'s row order, dotted paths read; a missing field is null', () => {
    const model = V.tableModel([{ key: 'cash', label: 'Cash', values: [5, 9] }, { key: 'loans', label: 'Loans', values: [1, 2] }], columns);
    expect(model.columns).toEqual([{ label: 'Group', format: 'text', numeric: false }, { label: 'Today', format: 'currency', numeric: true }, { label: 'Gone', format: 'number', numeric: true }]);
    expect(model.rows.map((row) => [row.key, row.cells.map((cell) => cell.value)])).toEqual([['cash', ['Cash', 9, null]], ['loans', ['Loans', 2, null]]]);
  });

  test('no rows or no columns: null, so the card falls back to a list', () => {
    expect(V.tableModel([], columns)).toBeNull();
    expect(V.tableModel([{ key: 'a' }], [])).toBeNull();
    expect(V.tableModel(null, columns)).toBeNull();
  });

  test('fieldValue reads the metric too (metadata.total)', () => {
    expect(V.fieldValue({ metadata: { total: 4 } }, 'metadata.total')).toBe(4);
    expect(V.fieldValue({ metadata: null }, 'metadata.total')).toBeNull();
  });
});

describe('report visuals (pure)', () => {
  test('tableModel: row kinds, note rows, change tones (inverse, opt-out, totals plain), tone_map, tone_field, label_field', () => {
    const columns = [
      { field: 'label', label: 'Item' },
      { field: 'change', label: 'Change', format: 'currency', tone: 'change' },
      { field: 'status', label: 'Status', tone_map: { Held: 'good', Cancelled: 'muted' } },
      { field: 'pace', label: 'On pace', format: 'percentage', tone_field: 'pace_tone' },
      { field: 'values.0', label: 'Then', label_field: 'metadata.headers.0', format: 'currency' },
    ];
    const rows = [
      { label: 'Cash', change: 50, status: 'Held', pace: 107, pace_tone: 'good', values: [1] },
      { label: 'Cards', change: 50, change_tone: 'inverse', status: 'Cancelled', pace: 72, pace_tone: 'bad', values: [2] },
      { label: 'Trust', change: -20, change_tone: 'none', values: [3] },
      { label: 'Loan', change: 0, values: [4] },
      { label: 'Total', row_kind: 'total', change: -9, values: [5] },
      { row_kind: 'note', text: 'Split 40 / 60' },
      { label: 'Odd', row_kind: 'sparkly', change: -5, values: [6] },
    ];
    const model = V.tableModel(rows, columns, { metadata: { headers: ['Dec 31, 2025'] } });
    expect(model.columns.map((c) => c.label)).toEqual(['Item', 'Change', 'Status', 'On pace', 'Dec 31, 2025']);
    const tones = model.rows.map((row) => row.cells.map((cell) => cell.tone));
    expect(tones[0]).toEqual(['', 'good', 'good', 'good', '']);
    expect(tones[1]).toEqual(['', 'bad', 'muted', 'bad', '']);
    expect(tones[2][1]).toBe('muted');
    expect(tones[3][1]).toBe('muted');
    expect(tones[4][1]).toBe('');
    expect(model.rows[4].kind).toBe('total');
    expect(model.rows[5]).toEqual({ key: null, kind: 'note', text: 'Split 40 / 60', cells: [] });
    expect(model.rows[6].kind).toBe('');
    expect(tones[6][1]).toBe('bad');
    expect(model.rows[0].cells[1].signed).toBe(true);
    expect(model.rows[0].cells[0].signed).toBe(false);
    expect(V.tableModel(rows, [{ field: 'change', label: 'Change', tone: 'change_inverse' }]).rows[0].cells[0].tone).toBe('bad');
  });

  test('noteModel and partsModel: parts with known tones only, empty parts dropped, null when there is nothing', () => {
    expect(V.noteModel({ parts: [{ text: 'Down ' }, { text: '8%', tone: 'bad' }, { text: '' }, { text: 'x', tone: 'loud' }], footnote: 'Cash basis.' }))
      .toEqual({ parts: [{ text: 'Down ', tone: '' }, { text: '8%', tone: 'bad' }, { text: 'x', tone: '' }], footnote: 'Cash basis.' });
    expect(V.noteModel({ parts: [] })).toBeNull();
    expect(V.noteModel(null)).toBeNull();
    expect(V.noteModel({ footnote: 'Only a footnote' })).toEqual({ parts: [], footnote: 'Only a footnote' });
  });

  test('changeModel: signed text in percent or points, direction, tone (up good, inverse, none muted)', () => {
    expect(V.changeModel(3.33, 'percent')).toEqual({ direction: 'up', text: '+3.3%', tone: 'good' });
    expect(V.changeModel(-10.26, 'points')).toEqual({ direction: 'down', text: '-10.3 pts', tone: 'bad' });
    expect(V.changeModel(12, 'percent', 'inverse').tone).toBe('bad');
    expect(V.changeModel(-93, 'percent', 'none')).toEqual({ direction: 'down', text: '-93.0%', tone: 'muted' });
    expect(V.changeModel(0.01, 'percent')).toEqual({ direction: 'flat', text: '0.0%', tone: '' });
    expect(V.changeModel(null, 'percent')).toBeNull();
  });

  test('progressModel: fill and pace marker as a share of the target, clamped; null without a target', () => {
    expect(V.progressModel(836, 1250, 1041)).toEqual({ fillPct: 66.9, markerPct: 83.3 });
    expect(V.progressModel(1500, 1000, null)).toEqual({ fillPct: 100, markerPct: null });
    expect(V.progressModel(5, 0, 1)).toBeNull();
    expect(V.progressModel(null, 10, 1)).toBeNull();
  });

  test('niceAxis always holds 0 and starts at 0 for positive data; negatives get their own step', () => {
    expect(V.niceAxis(0, 41)).toEqual({ min: 0, max: 60, ticks: [0, 20, 40, 60] });
    expect(V.niceAxis(-21000, 120000)).toEqual({ min: -50000, max: 150000, ticks: [-50000, 0, 50000, 100000, 150000] });
    expect(V.niceAxis(0, 0)).toEqual({ min: 0, max: 1, ticks: [0] });
  });

  test('pairedModel: one value per series, pct on a shared axis, the change line and series tone', () => {
    const model = V.pairedModel([{ label: 'Last month', sub_label: 'Oct', value: 65, prior: 71, change_percent: -8.2 }],
      [{ field: 'value', label: 'This period' }, { field: 'prior', label: 'Last year', tone: 'muted' }]);
    expect(model.series).toEqual([{ label: 'This period', index: 0 }, { label: 'Last year', index: 1, tone: 'muted' }]);
    expect(model.rows[0]).toMatchObject({ label: 'Last month', sub_label: 'Oct', values: [65, 71], change: { text: '-8.2%', tone: 'bad' } });
    expect(model.axis.max).toBe(80);
    expect(model.rows[0].pcts).toEqual([81.3, 88.8]);
    expect(V.pairedModel([], [{ field: 'value' }])).toBeNull();
  });

  test('comboModel: bars and a line on one axis; a negative line point is bad', () => {
    const model = V.comboModel([{ label: 'Jun', revenue: 80, expenses: 108, net: -28 }, { label: 'Jul', revenue: 90, expenses: 70, net: 20 }],
      [{ field: 'revenue', label: 'Revenue' }, { field: 'expenses', label: 'Expenses' }], { field: 'net', label: 'Net income' });
    expect(model.rows.map((r) => [r.values, r.line, r.lineTone])).toEqual([[[80, 108], -28, 'bad'], [[90, 70], 20, '']]);
    expect(model.axis.min).toBeLessThan(0);
    expect(model.line).toEqual({ label: 'Net income' });
  });

  test('stackModel: segments in series order, totals, pct of the axis and of the largest total', () => {
    const model = V.stackModel([{ label: 'Next 30 days', sub_label: 'soon', segments: { a: 30, b: 10, c: -4 } }, { label: 'Later', segments: { b: 20 } }],
      [{ key: 'a', label: 'A' }, { key: 'b', label: 'B', tone: 'bad' }, { key: 'c', label: 'C' }]);
    expect(model.series.map((s) => s.tone || '')).toEqual(['', 'bad', '']);
    expect(model.rows[0].total).toBe(40);
    expect(model.rows[0].segments.map((s) => [s.value, s.share, s.start])).toEqual([[30, 75, 0], [10, 25, 75], [0, 0, 100]]);
    expect(model.rows[1].pctOfMax).toBe(50);
    expect(model.axis.max).toBe(40);
  });

  test('forecastModel: solid over actual rows then dashed from the last actual point; line stays solid; muted dashed; nulls break runs', () => {
    const rows = [{ label: 'Sep', revenue: 70, cash: null, exp: 60 }, { label: 'Oct', revenue: 65, cash: null, exp: 62 },
      { label: 'Nov', projected: true, revenue: 84, cash: 100, exp: 80 }, { label: 'Dec', projected: true, revenue: 80, cash: 75, exp: 80 }];
    const model = V.forecastModel(rows, [{ field: 'revenue', label: 'Revenue', style: 'solid' }, { field: 'cash', label: 'Cash', style: 'line' }, { field: 'exp', label: 'Expenses', style: 'muted' }]);
    expect(model.firstProjected).toBe(2);
    const runs = (s) => s.runs.map((run) => [run.dashed, run.points.map((p) => p.i)]);
    expect(runs(model.series[0])).toEqual([[false, [0, 1]], [true, [1, 2, 3]]]);
    expect(runs(model.series[1])).toEqual([[false, [2, 3]]]);
    expect(runs(model.series[2])).toEqual([[true, [0, 1, 2, 3]]]);
    expect(model.axis.min).toBe(0);
  });

  test('flagListModel: red flags and levers apart, value numeric or null, sources kept', () => {
    const model = V.flagListModel([{ kind: 'red_flag', title: 'Behind', text: 'x', value: '205000', sources: ['Books'] }, { kind: 'lever', title: 'Close', value: 156000 }, { kind: 'other', title: 'skip' }]);
    expect(model.red).toEqual([{ title: 'Behind', text: 'x', value: 205000, value_label: '', sources: ['Books'] }]);
    expect(model.levers.map((l) => [l.title, l.value, l.sources])).toEqual([['Close', 156000, []]]);
  });

  test('controlsModel: picked value, else default_field in the result, else default; options from options_field; unknown kinds dropped', () => {
    const result = { value: 12, metadata: { people: [{ value: 'a', label: 'Attorney A' }, { value: 'b', label: 'Attorney B' }], person: 'b' } };
    const controls = [
      { param: 'scenario', kind: 'segmented', options: [{ value: 'base', label: 'Base case' }], default: 'base' },
      { param: 'target', kind: 'slider', min: 0, max: 40, default_field: 'value', reset_label: 'Back' },
      { param: 'who', kind: 'select', options_field: 'metadata.people', default_field: 'metadata.person' },
      { param: 'x', kind: 'knob' },
    ];
    const model = V.controlsModel(controls, result, { target: '20' });
    expect(model.map((c) => [c.param, c.value, c.defaultValue])).toEqual([['scenario', 'base', 'base'], ['target', 20, 12], ['who', 'b', 'b']]);
    expect(model[2].options).toEqual([{ value: 'a', label: 'Attorney A' }, { value: 'b', label: 'Attorney B' }]);
    expect(model[1]).toMatchObject({ min: 0, max: 40, step: 1, reset_label: 'Back' });
  });

  test('parametersQuery: set values only, keys sorted; empty when none', () => {
    expect(V.parametersQuery({ scenario: 'growth', fee_change: 5, empty: '', gone: null })).toBe('{"fee_change":5,"scenario":"growth"}');
    expect(V.parametersQuery({})).toBe('');
  });

  test('compactMoney reads three significant digits; widthSpan maps declared widths to 12 columns', () => {
    expect([836000, 1250000, 9500, 50, -28000, 1000000].map((n) => V.compactMoney(n, 'USD'))).toEqual(['$836K', '$1.25M', '$9.5K', '$50', '-$28K', '$1M']);
    expect(V.compactMoney(null)).toBe('');
    expect(['full', 'two_thirds', 'half', 'third', 'quarter', 'sixth', 'huge'].map(V.widthSpan)).toEqual([12, 8, 6, 4, 3, 2, 0]);
  });
});

describe('report visuals: the backend template shapes', () => {
  test('VOCABULARY names the bare line note_line', () => {
    expect(V.VOCABULARY).toContain('note_line');
    expect(V.VOCABULARY).not.toContain('note');
  });

  test('tone_field names a status the tone_map turns into a tone, or a tone itself', () => {
    const column = { field: 'pace', label: 'On pace', tone_field: 'status', tone_map: { on_pace: 'good', behind: 'bad' } };
    const model = V.tableModel([{ pace: 108, status: 'on_pace' }, { pace: 72, status: 'behind' }, { pace: 1, status: 'muted' }, { pace: 2, status: 'odd' }], [column]);
    expect(model.rows.map((row) => row.cells[0].tone)).toEqual(['good', 'bad', 'muted', '']);
  });

  test('controlsModel: a list of names reads as options; unit percent reads as the percent format', () => {
    const model = V.controlsModel([
      { param: 'who', kind: 'select', options_field: 'metadata.people', default_field: 'metadata.person' },
      { param: 'fee', kind: 'slider', unit: 'percent', min: -20, max: 20 },
    ], { metadata: { people: ['Attorney A', 'Attorney B'], person: 'Attorney B' } }, {});
    expect(model[0].options).toEqual([{ value: 'Attorney A', label: 'Attorney A' }, { value: 'Attorney B', label: 'Attorney B' }]);
    expect(model[0].value).toBe('Attorney B');
    expect(model[1].format).toBe('percent');
  });

  test('nextParams: a scenario drops the values its preset sets; others keep; null drops the param', () => {
    const result = { metadata: { presets: { growth: { label: 'Growth', fee: 5, intake: 15 } } } };
    const scenario = { param: 'scenario', presets_field: 'metadata.presets' };
    expect(V.nextParams({ fee: 2, intake: 3, other: 1 }, scenario, result, 'growth')).toEqual({ other: 1, scenario: 'growth' });
    expect(V.nextParams({ fee: 2 }, { param: 'intake' }, result, 7)).toEqual({ fee: 2, intake: 7 });
    expect(V.nextParams({ fee: 2, intake: 7 }, { param: 'intake' }, null, null)).toEqual({ fee: 2 });
    expect(V.nextParams({ fee: 2 }, scenario, result, 'unknown')).toEqual({ fee: 2, scenario: 'unknown' });
  });
});
