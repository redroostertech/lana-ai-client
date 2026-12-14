const path = require('path');

const mapper = require(path.join(
  __dirname,
  '../../src/js/shared/metric-goal-form-mapper.js'
));

describe('metric-goal-form-mapper', () => {
  describe('indexGoals', () => {
    test('indexes by metric_key then target_period', () => {
      const index = mapper.indexGoals([
        { metric_key: 'matters_open', target_period: 'monthly', target_value: 100 },
        { metric_key: 'matters_open', target_period: 'weekly', target_value: 25 },
        { metric_key: 'tasks_overdue', target_period: 'monthly', target_value: 0 },
      ]);

      expect(index.matters_open.monthly.target_value).toBe(100);
      expect(index.matters_open.weekly.target_value).toBe(25);
      expect(index.tasks_overdue.monthly.target_value).toBe(0);
    });

    test('defaults a missing period to monthly and ignores junk rows', () => {
      const index = mapper.indexGoals([
        { metric_key: 'm1', target_value: 5 },
        null,
        { target_value: 9 },
      ]);
      expect(index.m1.monthly.target_value).toBe(5);
      expect(Object.keys(index)).toEqual(['m1']);
    });

    test('returns empty object for non-array input', () => {
      expect(mapper.indexGoals(null)).toEqual({});
      expect(mapper.indexGoals(undefined)).toEqual({});
    });
  });

  describe('getGoal / hasAnyGoal', () => {
    const index = mapper.indexGoals([
      { metric_key: 'm1', target_period: 'monthly', target_value: 10 },
    ]);

    test('getGoal returns the matching period or null', () => {
      expect(mapper.getGoal(index, 'm1', 'monthly').target_value).toBe(10);
      expect(mapper.getGoal(index, 'm1', 'weekly')).toBeNull();
      expect(mapper.getGoal(index, 'missing', 'monthly')).toBeNull();
    });

    test('hasAnyGoal is true only when a goal exists for any period', () => {
      expect(mapper.hasAnyGoal(index, 'm1')).toBe(true);
      expect(mapper.hasAnyGoal(index, 'missing')).toBe(false);
    });
  });

  describe('buildGoalPayload', () => {
    test('builds a minimal payload from required + defaulted fields', () => {
      const result = mapper.buildGoalPayload({
        target_value: '120',
        target_type: 'static',
        target_period: 'monthly',
      });
      expect(result.ok).toBe(true);
      expect(result.payload).toEqual({
        target_value: 120,
        target_type: 'static',
        target_period: 'monthly',
      });
    });

    test('includes optional thresholds and notes only when supplied', () => {
      const result = mapper.buildGoalPayload({
        target_value: '50',
        target_type: 'growth_rate',
        target_period: 'weekly',
        green_threshold: '90',
        red_threshold: '60',
        notes: '  pace it  ',
      });
      expect(result.ok).toBe(true);
      expect(result.payload).toEqual({
        target_value: 50,
        target_type: 'growth_rate',
        target_period: 'weekly',
        green_threshold: 90,
        red_threshold: 60,
        notes: 'pace it',
      });
      expect(result.payload).not.toHaveProperty('yellow_threshold');
    });

    test('rejects a blank target_value', () => {
      const result = mapper.buildGoalPayload({ target_value: '', target_type: 'static' });
      expect(result.ok).toBe(false);
      expect(result.payload).toBeNull();
      expect(result.errors.target_value).toBeTruthy();
    });

    test('rejects a non-numeric target_value', () => {
      const result = mapper.buildGoalPayload({ target_value: 'abc' });
      expect(result.ok).toBe(false);
      expect(result.errors.target_value).toBeTruthy();
    });

    test('rejects a non-numeric optional threshold', () => {
      const result = mapper.buildGoalPayload({ target_value: '10', green_threshold: 'nope' });
      expect(result.ok).toBe(false);
      expect(result.errors.green_threshold).toBeTruthy();
    });

    test('rolling_average requires an integer window N of 1 or more', () => {
      const fraction = mapper.buildGoalPayload({
        target_value: '2.5',
        target_type: 'rolling_average',
        target_period: 'monthly',
      });
      expect(fraction.ok).toBe(false);
      expect(fraction.errors.target_value).toBeTruthy();

      const tooLow = mapper.buildGoalPayload({
        target_value: '0',
        target_type: 'rolling_average',
        target_period: 'monthly',
      });
      expect(tooLow.ok).toBe(false);
      expect(tooLow.errors.target_value).toBeTruthy();

      const ok = mapper.buildGoalPayload({
        target_value: '3',
        target_type: 'rolling_average',
        target_period: 'monthly',
      });
      expect(ok.ok).toBe(true);
      expect(ok.payload.target_value).toBe(3);
      expect(ok.payload.target_type).toBe('rolling_average');
    });

    test('falls back to static/monthly when type or period is invalid', () => {
      const result = mapper.buildGoalPayload({
        target_value: '1',
        target_type: 'bogus',
        target_period: 'fortnightly',
      });
      expect(result.ok).toBe(true);
      expect(result.payload.target_type).toBe('static');
      expect(result.payload.target_period).toBe('monthly');
    });

    // A goal can be set for a quarter or a year (the backend GOAL_EDITOR_PERIODS).
    test.each(['weekly', 'monthly', 'quarterly', 'yearly'])('keeps a %s period', (period) => {
      expect(mapper.buildGoalPayload({ target_value: '5', target_period: period }).payload.target_period).toBe(period);
    });
  });

  describe('goal editor periods', () => {
    test('the Period choices are weekly, monthly, quarterly and yearly', () => {
      expect(mapper.TARGET_PERIODS).toEqual(['weekly', 'monthly', 'quarterly', 'yearly']);
      expect(mapper.periodOptions()).toEqual([
        { value: 'weekly', label: 'Weekly' },
        { value: 'monthly', label: 'Monthly' },
        { value: 'quarterly', label: 'Quarterly' },
        { value: 'yearly', label: 'Yearly' },
      ]);
    });

    test.each([['weekly', 'wk'], ['monthly', 'mo'], ['quarterly', 'qtr'], ['yearly', 'yr']])('%s reads %s on the Goal pill', (period, label) => {
      expect(mapper.periodShortLabel(period)).toBe(label);
    });

    test('the catalog shows the monthly goal first, else weekly, quarterly, yearly', () => {
      const index = mapper.indexGoals([
        { metric_key: 'a', target_period: 'yearly', target_value: 120 },
        { metric_key: 'a', target_period: 'monthly', target_value: 10 },
        { metric_key: 'b', target_period: 'yearly', target_value: 1200 },
        { metric_key: 'c', target_period: 'quarterly', target_value: 30 },
        { metric_key: 'c', target_period: 'yearly', target_value: 120 },
      ]);
      expect(mapper.primaryGoalPeriod(index, 'a')).toBe('monthly');
      expect(mapper.primaryGoalPeriod(index, 'b')).toBe('yearly');
      expect(mapper.primaryGoalPeriod(index, 'c')).toBe('quarterly');
      expect(mapper.primaryGoalPeriod(index, 'none')).toBeNull();
    });
  });

  describe('goalInputPayload (dashboard Save goals)', () => {
    test.each([
      ['yearly', 'yearly'],
      ['quarterly', 'quarterly'],
      ['monthly', 'monthly'],
    ])('an input declaring %s saves the goal for that period', (declared, saved) => {
      expect(mapper.goalInputPayload(declared, 1250000))
        .toEqual({ target_value: 1250000, target_type: 'static', target_period: saved });
    });

    test.each([['no goal_period', ''], ['a missing attribute', null], ['an unknown period', 'fortnightly']])('%s saves monthly', (_label, declared) => {
      expect(mapper.goalInputPayload(declared, 12).target_period).toBe('monthly');
    });
  });

  describe('formatToken', () => {
    test('lowercases a string token', () => {
      expect(mapper.formatToken('Currency')).toBe('currency');
    });

    test('reads .type from a registry object', () => {
      expect(mapper.formatToken({ type: 'Percentage' })).toBe('percentage');
    });

    test('returns empty for null / unknown shapes', () => {
      expect(mapper.formatToken(null)).toBe('');
      expect(mapper.formatToken({})).toBe('');
    });
  });

  describe('targetValueLabel', () => {
    test('static carries the metric unit per format', () => {
      expect(mapper.targetValueLabel('static', 'percentage')).toBe('Target value (%)');
      expect(mapper.targetValueLabel('static', 'currency')).toBe('Target value ($)');
      expect(mapper.targetValueLabel('static', 'number')).toBe('Target value');
      expect(mapper.targetValueLabel('static', 'integer')).toBe('Target value');
      expect(mapper.targetValueLabel('static', 'days')).toBe('Target value');
      expect(mapper.targetValueLabel('static', '')).toBe('Target value');
    });

    test('growth_rate is always Growth percent regardless of format', () => {
      expect(mapper.targetValueLabel('growth_rate', 'currency')).toBe('Growth percent');
    });

    test('rolling_average is always Periods to average (N)', () => {
      expect(mapper.targetValueLabel('rolling_average', 'percentage')).toBe('Periods to average (N)');
    });
  });

  describe('formatGoalValue', () => {
    test('formats currency, percentage, integer, days, and plain numbers', () => {
      expect(mapper.formatGoalValue(25000, 'currency')).toBe('$25,000');
      expect(mapper.formatGoalValue(95, 'percentage')).toBe('95%');
      expect(mapper.formatGoalValue(12, 'integer')).toBe('12');
      expect(mapper.formatGoalValue(1, 'days')).toBe('1 day');
      expect(mapper.formatGoalValue(3, 'days')).toBe('3 days');
      expect(mapper.formatGoalValue(1.25, 'number')).toBe('1.25');
    });

    test('formats a real zero target (not treated as empty)', () => {
      expect(mapper.formatGoalValue(0, 'integer')).toBe('0');
    });

    test('returns empty for blank / non-numeric values', () => {
      expect(mapper.formatGoalValue(null, 'currency')).toBe('');
      expect(mapper.formatGoalValue('', 'currency')).toBe('');
    });
  });

  describe('buildRecommendationView', () => {
    test('shows a formatted suggestion for static with a non-null value', () => {
      const view = mapper.buildRecommendationView(
        { recommended_value: 25000, basis: 'based on your trailing 6-period average' },
        'currency',
        'static'
      );
      expect(view.show).toBe(true);
      expect(view.valueDisplay).toBe('$25,000');
      expect(view.rawValue).toBe(25000);
      expect(view.basis).toBe('based on your trailing 6-period average');
    });

    test('hides for growth_rate and rolling_average even with a value', () => {
      const rec = { recommended_value: 10, basis: 'metric template default' };
      expect(mapper.buildRecommendationView(rec, 'number', 'growth_rate').show).toBe(false);
      expect(mapper.buildRecommendationView(rec, 'number', 'rolling_average').show).toBe(false);
    });

    test('hides when the recommendation is missing or its value is null', () => {
      expect(mapper.buildRecommendationView(null, 'number', 'static').show).toBe(false);
      expect(mapper.buildRecommendationView({ recommended_value: null }, 'number', 'static').show).toBe(false);
      expect(mapper.buildRecommendationView({ recommended_value: 'x' }, 'number', 'static').show).toBe(false);
    });

    test('defaults missing targetType to static and shows the value', () => {
      const view = mapper.buildRecommendationView({ recommended_value: 12 }, 'integer');
      expect(view.show).toBe(true);
      expect(view.valueDisplay).toBe('12');
    });
  });

  describe('buildThresholdSuggestionView', () => {
    const rec = {
      recommended_value: 12,
      recommended_green: 12,
      recommended_red: 8,
      basis: 'metric template default',
    };

    test('shows the green suggestion formatted in the metric unit', () => {
      const view = mapper.buildThresholdSuggestionView(rec, 'integer', 'green');
      expect(view.show).toBe(true);
      expect(view.valueDisplay).toBe('12');
      expect(view.rawValue).toBe(12);
    });

    test('shows the red suggestion formatted in the metric unit', () => {
      const view = mapper.buildThresholdSuggestionView(rec, 'currency', 'red');
      expect(view.show).toBe(true);
      expect(view.valueDisplay).toBe('$8');
      expect(view.rawValue).toBe(8);
    });

    test('selects the field by which (green vs red are independent)', () => {
      const onlyRed = { recommended_green: null, recommended_red: 5 };
      expect(mapper.buildThresholdSuggestionView(onlyRed, 'number', 'green').show).toBe(false);
      const greenView = mapper.buildThresholdSuggestionView(onlyRed, 'number', 'red');
      expect(greenView.show).toBe(true);
      expect(greenView.rawValue).toBe(5);
    });

    test('shows regardless of target type (thresholds are absolute, not type-gated)', () => {
      // No targetType argument is consulted; the same rec yields a row.
      const greenStatic = mapper.buildThresholdSuggestionView(rec, 'integer', 'green');
      const greenAgain = mapper.buildThresholdSuggestionView(rec, 'integer', 'green');
      expect(greenStatic.show).toBe(true);
      expect(greenAgain.show).toBe(true);
    });

    test('hides when the recommendation is missing or the field is null / not finite', () => {
      expect(mapper.buildThresholdSuggestionView(null, 'number', 'green').show).toBe(false);
      expect(mapper.buildThresholdSuggestionView({ recommended_green: null }, 'number', 'green').show).toBe(false);
      expect(mapper.buildThresholdSuggestionView({ recommended_red: 'x' }, 'number', 'red').show).toBe(false);
      expect(mapper.buildThresholdSuggestionView({}, 'number', 'red').show).toBe(false);
    });

    test('formats a real zero threshold (not treated as empty)', () => {
      const view = mapper.buildThresholdSuggestionView({ recommended_green: 0 }, 'integer', 'green');
      expect(view.show).toBe(true);
      expect(view.valueDisplay).toBe('0');
      expect(view.rawValue).toBe(0);
    });
  });
});

// Metric families whose goal always evaluates 'unknown' (a breakdown, an
// amount per currency, a current snapshot) say why in the goal editor; the
// backend decides which (GET /metric-catalog/:metricKey goal_tracking).
describe('goalTrackingNotice', () => {
  test('a goal that cannot be tracked shows the backend reason', () => {
    const message = 'This metric splits paid work by practice area instead of giving one number, so LANA cannot compare it with a goal yet.';
    expect(mapper.goalTrackingNotice({ goal_tracking: { trackable: false, reason: 'distribution_goal_unavailable', message } })).toBe(message);
    expect(mapper.goalTrackingNotice({ goal_tracking: { trackable: false, reason: 'x' } })).toBe('LANA cannot track a goal for this metric yet.');
  });

  test.each([
    ['a trackable metric', { goal_tracking: { trackable: true, reason: null, message: null } }],
    ['an entry without goal_tracking', { key: 'k' }],
    ['no entry', null],
  ])('control: %s shows no notice', (_label, entry) => {
    expect(mapper.goalTrackingNotice(entry)).toBeNull();
  });
});
