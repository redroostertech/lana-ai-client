'use strict';

/**
 * Mini charts: the small SVG marks drawn inside dashboard tiles. Sizes are
 * SVG attributes in a 0 to 100 box (CSS sizes the box), never inline styles.
 */

const path = require('path');
const View = require(path.join(__dirname, '../../src/js/shared/metric-card-view.js'));
const Charts = require(path.join(__dirname, '../../src/js/shared/mini-charts.js'));

const fmt = (n) => (n === null ? 'n/a' : String(n));

test('no sparkline model draws nothing', () => {
  expect(Charts.sparklineSvg(null)).toBe('');
});

test('a sparkline is one line and a soft area, coloured by trend', () => {
  const svg = Charts.sparklineSvg(View.sparkline([{ value_numeric: 1, period_start: 'a' }, { value_numeric: 3, period_start: 'b' }], 100, 24));
  expect(svg).toContain('class="mini-spark mini-spark--up"');
  expect(svg).toContain('<polyline class="mini-spark__line" pathLength="100" points="0,22 100,2"');
  expect(svg).toContain('points="0,22 100,2 100,24 0,24"');
  expect(svg).not.toContain('style=');
});

test('bars carry their width as an SVG attribute and escape labels', () => {
  const html = Charts.barsHtml(View.listBars([{ service_label: '<Estate>', value: 21 }, { service_label: 'Probate', value: 7 }]), fmt);
  expect(html).toContain('&lt;Estate&gt;');
  expect(html).toContain('<rect class="mini-bars__fill" x="0" y="0" width="100" height="6"');
  expect(html).toContain('width="33.3"');
  expect(html).not.toContain('style=');
  expect(html).not.toContain('mini-bars__legend');
});

test('paired bars show both series with a legend', () => {
  const html = Charts.barsHtml(View.listBars([{ service_label: 'Estate Planning', actual_count: 12, needed_count: 20 }]), fmt);
  expect(html).toContain('mini-bars--paired');
  expect(html).toContain('Actual');
  expect(html).toContain('Needed');
  expect(html).toContain('mini-bars__fill--second');
  expect(html).toContain('12 of 20');
});

test('a row with no needed count has one bar and no "of null"', () => {
  const html = Charts.barsHtml(View.listBars([{ service_label: 'A', actual_count: 4, needed_count: 8 }, { service_label: 'B', actual_count: 2, needed_count: null }]), fmt);
  expect(html.split('mini-bars__fill--second').length - 1).toBe(1);
  expect(html).not.toContain('of null');
  expect(html).not.toContain('of n/a');
  expect(html).toContain('>2<');
});

test('hidden rows are counted in plain words', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ label: 'R' + i, value: i }));
  expect(Charts.barsHtml(View.listBars(rows, 8), fmt)).toContain('And 2 more');
});

test('the goal ring fills to attainment and marks the pace', () => {
  const progress = View.goalProgress({ target_value_resolved: 50000, attainment_pct: 64.2, status: 'yellow',
    pacing: { expected_to_date: 38500, pace_status: 'behind' } });
  const html = Charts.ringHtml(progress, { value: '$32,100', target: '$50,000' });
  expect(html).toContain('mini-ring--yellow');
  expect(html).toContain('stroke-dashoffset="35.8"');
  expect(html).toContain('transform="rotate(277.2 18 18)"');
  expect(html).toContain('$32,100');
  expect(html).toContain('of $50,000');
  expect(html).toContain('Behind');
  expect(html).not.toContain('style=');
});

test('an unavailable goal or no goal draws no ring', () => {
  expect(Charts.ringHtml(View.goalProgress({ status: 'unknown', reason: 'unsupported_goal_type' }), {})).toBe('');
  expect(Charts.ringHtml(null, {})).toBe('');
});

describe('countUp', () => {
  function node() { return { textContent: '' }; }

  test('reduced motion sets the final text at once', () => {
    const el = node();
    Charts.countUp(el, '$549,420', { reduceMotion: true, raf: () => { throw new Error('should not animate'); } });
    expect(el.textContent).toBe('$549,420');
  });

  test('text without a number is set at once', () => {
    const el = node();
    Charts.countUp(el, 'View details', { reduceMotion: false, raf: () => { throw new Error('should not animate'); } });
    expect(el.textContent).toBe('View details');
  });

  test('a number counts up and lands exactly on the final text', () => {
    const el = node();
    const frames = [];
    let now = 0;
    Charts.countUp(el, '$1,000', { reduceMotion: false, duration: 600, now: () => now, raf: (fn) => frames.push(fn) });
    expect(el.textContent).toBe('$0');
    now = 300; frames.shift()();
    const mid = Number(el.textContent.slice(1).split(',').join(''));
    expect(mid).toBeGreaterThan(500);
    expect(mid).toBeLessThan(1000);
    now = 700; frames.shift()();
    expect(el.textContent).toBe('$1,000');
    expect(frames).toHaveLength(0);
  });

  test('a new value counts from the value shown before', () => {
    const el = node();
    const frames = [];
    let now = 0;
    Charts.countUp(el, '$2,000', { from: '$1,000', reduceMotion: false, duration: 600, now: () => now, raf: (fn) => frames.push(fn) });
    expect(el.textContent).toBe('$1,000');
    now = 300; frames.shift()();
    const mid = Number(el.textContent.slice(1).split(',').join(''));
    expect(mid).toBeGreaterThan(1500);
    expect(mid).toBeLessThan(2000);
  });

  test('a previous value in another unit is ignored', () => {
    const el = node();
    const frames = [];
    Charts.countUp(el, '$2,000', { from: '45%', reduceMotion: false, now: () => 0, raf: (fn) => frames.push(fn) });
    expect(el.textContent).toBe('$0');
  });
});

describe('breakdownHtml: columns for up to 12 rows, horizontal bars beyond', () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ service_label: 'Service ' + (i + 1), value: i + 1 }));

  test('a short list draws rounded columns with value and axis labels', () => {
    const html = Charts.breakdownHtml(View.listBars([{ service_label: 'Estate Planning', value: 6 }, { service_label: 'Guardianship', value: 2 }], 12), fmt);
    expect(html).toContain('class="mini-cols"');
    expect(html.split('class="mini-cols__bar"').length - 1).toBe(2);
    expect(html).toContain('rx="');
    expect(html).toContain('>6</text>');
    expect(html).toContain('data-tip="Estate Planning · 6"');
    expect(html).toContain('mini-cols__grid');
    expect(html).not.toContain('style=');
  });

  test('columns scale to the largest value', () => {
    const html = Charts.breakdownHtml(View.listBars([{ label: 'A', value: 10 }, { label: 'B', value: 5 }], 12), fmt);
    expect(html).toContain('height="86"');
    expect(html).toContain('height="43"');
  });

  test('long labels are shortened to fit, the full label stays in the tooltip', () => {
    const html = Charts.breakdownHtml(View.listBars(rows(12).map((r) => Object.assign(r, { service_label: 'A very long service offering name' })), 12), fmt);
    expect(html).toContain('data-tip="A very long service offering name · 1"');
    expect(html).toContain('...</text>');
  });

  test('more than 12 rows fall back to horizontal bars', () => {
    const html = Charts.breakdownHtml(View.listBars(rows(13), 12), fmt);
    expect(html).not.toContain('mini-cols');
    expect(html).toContain('mini-bars');
  });

  test('paired columns draw actual and needed side by side with a legend; a null needed draws one', () => {
    const html = Charts.breakdownHtml(View.listBars([{ service_label: 'A', actual_count: 4, needed_count: 8 }, { service_label: 'B', actual_count: 2, needed_count: null }], 12), fmt);
    expect(html.split('mini-cols__bar--second').length - 1).toBe(1);
    expect(html).toContain('mini-bars__legend');
    expect(html).toContain('data-tip="A · Actual 4 · Needed 8"');
    expect(html).toContain('data-tip="B · 2"');
  });

  test('an empty model draws nothing', () => {
    expect(Charts.breakdownHtml(View.listBars([], 12), fmt)).toBe('');
    expect(Charts.breakdownHtml(null, fmt)).toBe('');
  });
});

describe('deltaChip', () => {
  test('an up chip with an arrow and the comparison words', () => {
    const html = Charts.deltaChip(View.comparisonArrow({ direction: 'up', percent_change: 14.6 }), 'vs previous period');
    expect(html).toContain('mini-delta mini-delta--up');
    expect(html).toContain('<svg');
    expect(html).toContain('+14.6%');
    expect(html).toContain('vs previous period');
    expect(html).toContain('title="Up 14.6% from the previous period"');
  });
  test('down and flat', () => {
    expect(Charts.deltaChip(View.comparisonArrow({ direction: 'down', percent_change: -85.06 }), 'x')).toContain('mini-delta--down');
    const flat = Charts.deltaChip(View.comparisonArrow({ direction: 'flat', percent_change: 0 }), 'x');
    expect(flat).toContain('mini-delta--flat');
    expect(flat).not.toContain('<svg');
  });
  test('no comparison, no chip', () => {
    expect(Charts.deltaChip(null, 'x')).toBe('');
  });
});

test('the sparkline area fades with its own gradient', () => {
  const line = View.sparkline([{ value_numeric: 1, period_start: 'a' }, { value_numeric: 3, period_start: 'b' }], 100, 24);
  const a = Charts.sparklineSvg(line);
  const b = Charts.sparklineSvg(line);
  const id = a.split('<linearGradient id="')[1].split('"')[0];
  expect(a).toContain('fill="url(#' + id + ')"');
  expect(b).not.toContain('id="' + id + '"');
});

describe('groupHtml: one bar per metric, each opening its own records', () => {
  const rows = [
    { key: 'k.a', label: 'Potential New Clients', value: 120, waiting: false, pct: 100, conversionPct: null },
    { key: 'k.b', label: 'Truth Talks Scheduled', value: 72, waiting: false, pct: 60, conversionPct: 60 },
    { key: 'k.c', label: 'Review <Site>', value: null, waiting: true, pct: 0, conversionPct: null },
  ];
  const opts = (extra) => Object.assign({ format: (r) => String(r.value), href: (key) => 'detail?' + key, waitingLabel: () => 'Waiting' }, extra);

  test('bars: a label button per metric with its own drilldown, escaped', () => {
    const html = Charts.groupHtml(rows, opts());
    expect(html).toContain('data-metric-detail-link="detail?k.a"');
    expect(html).toContain('data-metric-detail-link="detail?k.c"');
    expect(html).toContain('Review &lt;Site&gt;');
    expect(html).toContain('<rect class="mini-group__fill" x="0" y="0" width="60" height="8"');
    expect(html).not.toContain('style=');
  });

  test('a waiting metric keeps its slot with a waiting chip and no bar', () => {
    const html = Charts.groupHtml(rows, opts());
    const third = html.split('<li class="mini-group__row')[3];
    expect(third).toContain('mini-group__waiting');
    expect(third).toContain('Waiting');
    expect(third).not.toContain('mini-group__fill');
  });

  test('funnel: centred steps with the step-to-step conversion between them', () => {
    const html = Charts.groupHtml(rows, opts({ funnel: true }));
    expect(html).toContain('mini-group--funnel');
    expect(html).toContain('<rect class="mini-group__fill" x="20" y="0" width="60" height="8"');
    expect(html).toContain('60% of the step before');
  });

  test('no rows, nothing drawn', () => {
    expect(Charts.groupHtml([], opts())).toBe('');
  });
});

describe('the visual vocabulary drawings', () => {
  const V = require(path.join(__dirname, '../../src/js/shared/card-visuals.js'));
  const href = (key) => 'detail?' + key;
  const noStyle = (html) => expect(html).not.toContain('style=');

  test('gauge: a semicircle and a needle turned to the value', () => {
    const html = Charts.gaugeHtml(V.gaugeModel(75), '75%');
    expect(html).toContain('class="mini-gauge"');
    expect(html).toContain('stroke-dashoffset="25"');
    expect(html).toContain('transform="rotate(45 50 50)"');
    expect(html).toContain('>75%<');
    expect(Charts.gaugeHtml(null, '')).toBe('');
    noStyle(html);
  });

  test('donut: one clickable slice per part, total in the centre, legend with values', () => {
    const model = V.donutModel([{ label: 'Website', value: 9, key: 'k.a' }, { label: 'Referral', value: 3, key: 'k.b' }]);
    const html = Charts.donutHtml(model, { centre: '12', centreLabel: 'Total', format: (v) => String(v), href });
    expect(html.split('class="mini-donut__slice').length - 1).toBe(2);
    expect(html).toContain('stroke-dasharray="75 25"');
    expect(html).toContain('stroke-dashoffset="-75"');
    expect(html).toContain('data-metric-detail-link="detail?k.a"');
    expect(html).toContain('>12<');
    expect(html).toContain('Website');
    noStyle(html);
  });

  test('ranked bars: high to low, value at the end, initials when asked, each row clickable', () => {
    const rows = V.rankedModel([{ label: 'Team member B', value: 35, key: 'k' }, { label: 'Team member A', value: 42, key: 'k' }]);
    const html = Charts.rankedHtml(rows, { format: (r) => r.value + '%', href, initials: true });
    expect(html.indexOf('Team member A')).toBeLessThan(html.indexOf('Team member B'));
    expect(html).toContain('>TA<');
    expect(html).toContain('42%');
    expect(html).toContain('data-metric-detail-link="detail?k"');
    noStyle(html);
  });

  test('stacked bar: parts with percent labels', () => {
    const html = Charts.stackedHtml(V.stackedModel([{ label: 'Fully funded', value: 12, key: 'a' }, { label: 'Not fully funded', value: 4, key: 'b' }]), { href, format: String });
    expect(html).toContain('x="75" y="0" width="25"');
    expect(html).toContain('75%');
    expect(html).toContain('Not fully funded');
    noStyle(html);
  });

  test('bullet: the actual bar, the goal mark and the gap in words', () => {
    const html = Charts.bulletHtml(V.bulletModel(60, 80), { actual: '$60', goal: '$80', gap: '$20' });
    expect(html).toContain('width="75"');
    expect(html).toContain('x1="100"');
    expect(html).toContain('$20 to go');
    expect(Charts.bulletHtml(V.bulletModel(100, 80), { actual: 'a', goal: 'g', gap: '20' })).toContain('Goal met');
    expect(Charts.bulletHtml(null, {})).toBe('');
  });

  test('timeline: 14 days with a dot on each item date', () => {
    const choice = V.chooseRowsVisual('timeline', [{ name: 'Signing', meeting_date: '2026-11-26' }], 'worklist', '2026-11-24');
    const html = Charts.timelineHtml(choice.model, { href: 'detail?x', dayLabel: (i) => 'D' + i });
    expect(html).toContain('class="mini-timeline"');
    expect(html.split('<g class="mini-timeline__dot ').length - 1).toBe(1);
    expect(html).toContain('<title>Signing</title>');
    expect(html).toContain('data-metric-detail-link="detail?x"');
    noStyle(html);
  });

  test('aging: one column per age bucket, labelled', () => {
    const choice = V.chooseRowsVisual('aging', [{ days_in_stage: 10 }, { days_in_stage: 100 }], 'worklist', '2026-11-24');
    const html = Charts.agingHtml(choice.model, { href: 'detail?x' });
    expect(html).toContain('0 to 30 days');
    expect(html).toContain('Over 90 days');
    expect(html).toContain('data-metric-detail-link="detail?x"');
  });

  test('columns can open each row\'s metric', () => {
    const model = View.listBars([{ label: 'A', value: 2 }], 12);
    model.rows[0].key = 'k.a';
    expect(Charts.breakdownHtml(model, fmt, { href })).toContain('data-metric-detail-link="detail?k.a"');
  });
});

test('a muted (Not mapped) column is styled apart and opens its own link', () => {
  const model = View.listBars([{ label: 'A', value: 2 }, { service_key: 'not_mapped', value: 1 }], 12);
  model.rows[1].linkHref = 'settings-v2.html#mappings';
  const html = Charts.breakdownHtml(model, fmt, { href: () => 'detail' });
  expect(html).toContain('mini-cols__group mini-cols__group--muted');
  expect(html).toContain('data-metric-detail-link="settings-v2.html#mappings"');
});

describe('server labels in place of bars', () => {
  const fmtPct = (n) => (n === null ? 'n/a' : n + '%');
  test('columns show "Too few to rate" in muted text and no bar, never a 0 bar', () => {
    const model = View.listBars([{ label: 'Referral', value: 40 }, { label: 'Web', value: null, value_label: 'Too few to rate' }], 12);
    const html = Charts.breakdownHtml(model, fmtPct, {});
    const web = html.split('<g class="mini-cols__group').find((g) => g.includes('Web'));
    expect(web).toContain('Too few to rate');
    expect(web).toContain('mini-cols__value--note');
    expect(web).not.toContain('class="mini-cols__bar');
    expect(web).not.toContain('n/a');
  });
  test('horizontal bars do the same', () => {
    const rows = Array.from({ length: 13 }, (_, i) => ({ label: 'R' + i, value: i + 1 }));
    rows[2] = { label: 'Thin', value: null, value_label: 'Too few to rate' };
    const model = View.listBars(rows, 8);
    const html = Charts.breakdownHtml(model, fmtPct, {});
    const thin = html.split('<li class="mini-bars__row').find((li) => li.includes('Thin'));
    expect(thin).toContain('Too few to rate');
    expect(thin).not.toContain('mini-bars__fill');
  });
});

describe('partial buckets are marked quietly', () => {
  test('columns: a lighter bar and "(partial)" in the tooltip', () => {
    const model = View.listBars([{ label: 'Q3', value: 4 }, { label: 'Q4', value: 2, partial: true }], 12);
    const html = Charts.breakdownHtml(model, fmt, {});
    const q4 = html.split('<g class="mini-cols__group').find((g) => g.includes('Q4'));
    expect(q4.startsWith(' mini-cols__group--partial')).toBe(true);
    expect(q4).toContain('data-tip="Q4 (partial) · 2"');
    expect(q4).toContain('mini-cols__bar mini-cols__bar--partial');
    const q3 = html.split('<g class="mini-cols__group').find((g) => g.includes('Q3'));
    expect(q3).not.toContain('partial');
  });
  test('horizontal bars: a lighter bar and "(partial)" after the label', () => {
    const rows = Array.from({ length: 13 }, (_, i) => ({ label: 'R' + i, value: i + 1 }));
    rows[0] = { label: 'This week', value: 3, partial: true };
    const html = Charts.breakdownHtml(View.listBars(rows, 8), fmt, {});
    const row = html.split('<li class="mini-bars__row').find((li) => li.includes('This week'));
    expect(row).toContain('mini-bars__partial">(partial)</span>');
    expect(row).toContain('mini-bars__fill mini-bars__fill--partial');
  });
});

describe('a daily series draws as compact columns', () => {
  const days = Array.from({ length: 30 }, (_, i) => ({ period_start: '2026-10-' + String(i + 1).padStart(2, '0'), value: i % 4 }));
  test('30 days: every day a column, a few date labels, no value text crowding, no blank list', () => {
    const model = View.listBars(days, 62);
    model.series = true;
    const html = Charts.breakdownHtml(model, String, {});
    expect(html).toContain('class="mini-cols');
    expect(html).not.toContain('mini-bars');
    expect(html.split('<g class="mini-cols__group').length - 1).toBe(30);
    const labels = html.split('class="mini-cols__label"').length - 1;
    expect(labels).toBeGreaterThan(3);
    expect(labels).toBeLessThan(10);
    expect(html.split('class="mini-cols__value"').length - 1).toBe(0);
    expect(html).toContain('data-tip="Oct 2, 2026 · 1"');
  });
});

test('ranked bars: initials from the name only, status as a muted suffix', () => {
  const html = Charts.rankedHtml([{ label: 'Taylor Vance', status: 'Owner', value: 3, pct: 100 }, { label: 'Unassigned', value: 2, pct: 50 }], { initials: true, format: (r) => String(r.value) });
  expect(html).toContain('>TV<');
  expect(html).toContain('Taylor Vance</button> <span class="mini-rank__status">Owner</span>');
  expect(html).toContain('>U<');
});

test('compact date columns: short day labels that fit, never an ellipsis', () => {
  const days = Array.from({ length: 30 }, (_, i) => ({ period_start: new Date(Date.UTC(2026, 9, 29) + i * 86400000).toISOString().slice(0, 10), value: 1 }));
  const model = View.listBars(days, 62);
  model.series = true;
  const html = Charts.breakdownHtml(model, String, {});
  const labels = html.split('class="mini-cols__label"').slice(1).map((p) => p.split('>')[1].split('<')[0]);
  expect(labels[0]).toBe('Oct 29');
  expect(labels.every((l) => l.indexOf('...') === -1 && l.indexOf('…') === -1)).toBe(true);
  expect(labels.some((l) => l.startsWith('Nov '))).toBe(true);
});

test('grouped columns draw up to 3 series per row with a legend', () => {
  const model = { empty: false, grouped: true, seriesLabels: ['Held', 'No-show', 'Cancelled'], hiddenCount: 0,
    rows: [{ label: 'Avery Stone', values: [29, 30, 8], pcts: [96.7, 100, 26.7] }, { label: 'Blake Ross', values: [10, 1, 1], pcts: [33.3, 3.3, 3.3] }] };
  const html = Charts.breakdownHtml(model, String, {});
  expect(html).toContain('>Held<');
  expect(html).toContain('>No-show<');
  expect(html).toContain('>Cancelled<');
  const avery = html.split('<g class="mini-cols__group').find((g) => g.includes('Avery'));
  expect(avery.split('class="mini-cols__bar ').length - 1).toBe(3);
  expect(avery).toContain('mini-cols__bar--s2');
  expect(avery).toContain('data-tip="Avery Stone · Held 29 · No-show 30 · Cancelled 8"');
});

test('month columns: short ticks, every one when they fit, every few when not, never an ellipsis; the tooltip keeps the full label', () => {
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ label: names[i % 12] + ' ' + (2025 + Math.floor(i / 12)), tick: i === 0 ? 'Older' : names[i % 12],
    value: i + 1, pct: 50, second: null, secondPct: 0, tip: 'Full ' + i }));
  const labels = (html) => html.split('class="mini-cols__label"').length - 1;
  const thirteen = Charts.columnsHtml({ rows: rows(13), paired: false, seriesLabels: [], allLabels: true }, String, {});
  expect(labels(thirteen)).toBe(13);
  expect(thirteen).toContain('>Older<');
  expect(thirteen).toContain('>Feb<');
  expect(thirteen).not.toContain('...');
  expect(thirteen).toContain('data-tip="Full 1"');
  const wide = Charts.columnsHtml({ rows: rows(24), paired: false, seriesLabels: [], allLabels: true }, String, {});
  expect(labels(wide)).toBeLessThan(24);
  expect(labels(wide)).toBeGreaterThan(5);
  expect(wide).not.toContain('...');
});

test('date axes: monthly labels read as three letters, days as "Oct 29", never cut with an ellipsis', () => {
  const series = (labels) => ({ rows: labels.map((label, i) => ({ label, value: i + 1, pct: 50, second: null, secondPct: 0 })), paired: false, seriesLabels: [], series: true });
  const months = Charts.columnsHtml(series(['September 2026', 'October 2026', 'November 2026', 'December 2026', 'January 2027', 'February 2027', 'March 2027', 'April 2027', 'May 2027', 'June 2027']), String, {});
  expect(months).toContain('>Sep<');
  expect(months).toContain('>Jan<');
  expect(months).not.toContain('...');
  expect(months).toContain('data-tip="January 2027 · 5"');
  const shortMonths = Charts.columnsHtml(series(['Oct 2026', 'Nov 2026', '2026-12']), String, {});
  expect(shortMonths).toContain('>Oct<');
  expect(shortMonths).toContain('>Dec<');
  const days = Charts.columnsHtml(series(['Oct 29, 2026', 'Oct 30, 2026', 'Oct 31, 2026']), String, {});
  expect(days).toContain('>Oct 29<');
  expect(days).not.toContain('...');
  expect(Charts.dateTick('Estate Planning')).toBeNull();
});

describe('column charts: y axis, x baseline, and a value on hover or focus', () => {
  const col = (label, value, max) => ({ label, value, pct: Math.round((value / max) * 1000) / 10, second: null, secondPct: 0 });
  const ticks = (html) => html.split('class="mini-cols__tick"').slice(1).map((p) => p.split('>')[1].split('<')[0]);
  test('a thin y axis with 3 to 4 ticks from 0, gridlines only at the ticks, counts like "1,000"', () => {
    const html = Charts.columnsHtml({ rows: [col('A', 42, 42), col('B', 18, 42)], paired: false, seriesLabels: [] }, String, { axis: 'number' });
    expect(html).toContain('class="mini-cols__axis"');
    expect(ticks(html)).toEqual(['0', '20', '40', '60']);
    expect(html.split('class="mini-cols__gridline"').length - 1).toBe(3);
    expect(html).toContain('class="mini-cols__baseline"');
    const big = Charts.columnsHtml({ rows: [col('A', 2600, 2600)], paired: false, seriesLabels: [] }, String, { axis: 'number' });
    expect(ticks(big)).toContain('1,000');
  });
  test('money ticks in short form, averages with their unit', () => {
    const money = Charts.columnsHtml({ rows: [col('A', 2100000, 2100000), col('B', 120000, 2100000)], paired: false, seriesLabels: [] }, String, { axis: 'currency' });
    expect(ticks(money)).toEqual(['0', '$1M', '$2M', '$3M']);
    const small = Charts.columnsHtml({ rows: [col('A', 1400000, 1400000)], paired: false, seriesLabels: [] }, String, { axis: 'currency' });
    expect(ticks(small)).toContain('$500K');
    const days = Charts.columnsHtml({ rows: [col('A', 53, 53)], paired: false, seriesLabels: [] }, String, { axis: 'days' });
    expect(ticks(days)).toContain('20 days');
  });
  test('bars are drawn against the axis top, not the largest bar', () => {
    const html = Charts.columnsHtml({ rows: [col('A', 42, 42)], paired: false, seriesLabels: [] }, String, { axis: 'number' });
    // 42 of an axis to 60 on an 86-unit plot.
    expect(html).toContain('height="60.2"');
  });
  test('every column is a hover and focus target with its full words, even a 1 px bar', () => {
    const html = Charts.columnsHtml({ rows: [col('October 2026', 400, 400), Object.assign(col('November 2026', 1, 400), { tip: 'November 2026 · 1 matter' })], paired: false, seriesLabels: [] }, String, { axis: 'number' });
    expect(html).not.toContain('<title>');
    expect(html).toContain('data-tip="November 2026 · 1 matter"');
    expect(html).toContain('aria-label="November 2026 · 1 matter"');
    const nov = html.split('<g class="mini-cols__group').find((g) => g.includes('November 2026'));
    expect(nov).toContain('tabindex="0"');
    expect(nov).toContain('class="mini-cols__hit"');
    expect(nov.split('class="mini-cols__hit"')[1]).toContain('height="90"');
  });
  test('value text over a column only when it fits; hover keeps the value', () => {
    const many = Array.from({ length: 13 }, (_, i) => col('M' + i, 1900000, 1900000));
    const html = Charts.columnsHtml({ rows: many, paired: false, seriesLabels: [], allLabels: true }, (n) => '$' + n.toLocaleString('en-US'), { axis: 'currency' });
    expect(html).not.toContain('class="mini-cols__value"');
    const few = Charts.columnsHtml({ rows: [col('A', 42, 42), col('B', 18, 42)], paired: false, seriesLabels: [] }, String, { axis: 'number' });
    expect(few).toContain('>42</text>');
  });
  test('no axis when every value is 0 or the caller turns it off', () => {
    expect(Charts.columnsHtml({ rows: [col('A', 0, 1)], paired: false, seriesLabels: [] }, String, { axis: 'number' })).not.toContain('mini-cols__axis');
    expect(Charts.columnsHtml({ rows: [col('A', 5, 5)], paired: false, seriesLabels: [] }, String, { axis: false })).not.toContain('mini-cols__axis');
  });
});

describe('bindTips: the hover and focus tooltip', () => {
  const { JSDOM } = require('jsdom');
  test('hovering or focusing a column shows its words; leaving hides them', () => {
    const dom = new JSDOM('<!doctype html><body><div id="root"><div class="mini-cols"><svg><g class="mini-cols__group" tabindex="0" data-tip="October 2026 · 12 deals"><rect></rect></g></svg></div></div></body>');
    const w = dom.window;
    const root = w.document.getElementById('root');
    Charts.bindTips(root);
    const group = root.querySelector('.mini-cols__group');
    group.dispatchEvent(new w.MouseEvent('mouseover', { bubbles: true }));
    const tip = root.querySelector('.mini-tip');
    expect(tip.textContent).toBe('October 2026 · 12 deals');
    expect(tip.hidden).toBe(false);
    expect(tip.getAttribute('role')).toBe('tooltip');
    group.dispatchEvent(new w.MouseEvent('mouseout', { bubbles: true }));
    expect(tip.hidden).toBe(true);
    group.dispatchEvent(new w.FocusEvent('focusin', { bubbles: true }));
    expect(tip.hidden).toBe(false);
    group.dispatchEvent(new w.FocusEvent('focusout', { bubbles: true }));
    expect(tip.hidden).toBe(true);
    // Binding twice adds no second set of listeners.
    Charts.bindTips(root);
    expect(root.querySelectorAll('.mini-tip').length).toBe(1);
  });
});

test('axis and tooltip styles: light axis on the hero card, tokens for dark mode, a tooltip box', () => {
  const fs = require('fs');
  const css = fs.readFileSync(path.join(__dirname, '../../src/css/mini-charts.css'), 'utf8');
  const dash = fs.readFileSync(path.join(__dirname, '../../src/css/admin/insights-dashboard.css'), 'utf8');
  for (const cls of ['.mini-cols__axis', '.mini-cols__tick', '.mini-cols__gridline', '.mini-cols__hit', '.mini-tip']) expect(css).toContain(cls + ' {');
  expect(dash).toContain('.dash-metric-card--hero .mini-cols__axis');
  expect(dash).toContain('.dash-metric-card--hero .mini-cols__tick');
});

describe('report charts', () => {
  const V = require(path.join(__dirname, '../../src/js/shared/card-visuals.js'));
  const money = (v) => '$' + v;

  test('paired columns: a column per series with its value, the sub label and the toned change line', () => {
    const html = MiniCharts.pairedColumnsHtml(V.pairedModel([{ label: 'Last <month>', sub_label: 'Oct', value: 65, prior: 71, change_percent: -8.2 }],
      [{ field: 'value', label: 'This period' }, { field: 'prior', label: 'Last year', tone: 'muted' }]), { format: money, changeLabel: 'vs. last year' });
    expect(html).toContain('vz-s0');
    expect(html).toContain('vz-tone--muted');
    expect(html).toContain('>$65<');
    expect(html).toContain('>Oct<');
    expect(html).toContain('class="vz-change vz-text--bad"');
    expect(html).toContain('-8.2% vs. last year');
    expect(html).toContain('Last &lt;month&gt;');
    expect(MiniCharts.pairedColumnsHtml(null)).toBe('');
  });

  test('combo: bars per series, one line path, a loss point marked', () => {
    const html = MiniCharts.comboHtml(V.comboModel([{ label: 'Jun', r: 80, e: 108, n: -28 }, { label: 'Jul', r: 90, e: 70, n: 20 }],
      [{ field: 'r', label: 'Revenue' }, { field: 'e', label: 'Expenses' }], { field: 'n', label: 'Net income' }), { format: money });
    expect((html.match(/<path class="vz-line vz-line--combo"/g) || []).length).toBe(1);
    expect((html.match(/vz-dot--bad/g) || []).length).toBe(1);
    expect(html).toContain('vz-legend__key--line');
  });

  test('stacked bars: name and sub label left, the total at the bar end, toned segments', () => {
    const html = MiniCharts.stackedBarsHtml(V.stackModel([{ label: 'Probate', sub_label: '60% over 90 days', segments: { cur: 40, late: 60 } }],
      [{ key: 'cur', label: 'Current', tone: 'good' }, { key: 'late', label: '90+ days', tone: 'bad' }]), { format: money });
    expect(html).toContain('>Probate<');
    expect(html).toContain('>60% over 90 days<');
    expect(html).toContain('class="vz-total"');
    expect(html).toContain('>$100<');
    expect(html).toContain('vz-tone--good vz-seg');
    expect(html).toContain('vz-tone--bad vz-seg');
  });

  test('stacked columns: one rect per positive segment and a tip with the total', () => {
    const html = MiniCharts.stackedColumnsHtml(V.stackModel([{ label: 'Jan', segments: { a: 3, b: 0 } }], [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }]), { format: String });
    expect((html.match(/vz-seg"/g) || []).length).toBe(1);
    expect(html).toContain('Total 3');
  });

  test('forecast: a shaded forecast region, solid then dashed runs, a muted dashed series without dots', () => {
    const rows = [{ label: 'Sep', rev: 70, exp: 60 }, { label: 'Oct', rev: 65, exp: 62 }, { label: 'Nov', projected: true, rev: 84, exp: 80 }];
    const html = MiniCharts.forecastHtml(V.forecastModel(rows, [{ field: 'rev', label: 'Revenue', style: 'solid' }, { field: 'exp', label: 'Expenses', style: 'muted' }]), { format: money });
    expect(html).toContain('class="vz-region"');
    expect(html).toContain('>Forecast<');
    expect((html.match(/class="vz-line vz-s0"/g) || []).length).toBe(1);
    expect((html.match(/class="vz-line vz-s0 vz-line--dashed"/g) || []).length).toBe(1);
    expect(html).toContain('vz-line--muted');
    expect((html.match(/<circle class="vz-dot vz-tone--muted/g) || []).length).toBe(0);
    expect(html).toContain('Nov (projected)');
  });
});
