'use strict';

// The report bar chart (bar-chart-renderer.js): a horizontal chart keeps every
// label and names its value axis only by a real unit, never "Value".

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadRenderer() {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'js', 'visualizations', 'renderers', 'bar-chart-renderer.js'), 'utf8')
    .split('\n').filter((line) => !line.startsWith('import ')).join('\n')
    .replace('export class BarChartRenderer', 'class BarChartRenderer')
    .replace('export function createBarChart', 'function createBarChart') + '\nthis.BarChartRenderer = BarChartRenderer;';
  const color = () => '#000';
  const context = {
    console, Chart: function () {}, LanaTime: { nowMs: () => 0 }, sampleData: (d) => d, escapeHtml: (s) => s, hexToRgba: color, destroyChart: () => {},
    ChartTheme: { status: { success: color, danger: color, neutral: color }, getColors: () => ['#000'] },
    document: { getElementById: () => ({}), querySelector: () => null },
  };
  vm.runInNewContext(source, context);
  return context.BarChartRenderer;
}

const R = loadRenderer();
const data = { labels: ['A', 'B'], values: [1, 2] };

test('a horizontal chart keeps every label; a vertical one may skip', () => {
  expect(new R({}, data, { orientation: 'horizontal' })._getScalesConfig(false).y.ticks.autoSkip).toBe(false);
  expect(new R({}, data, { orientation: 'vertical' })._getScalesConfig(false).x.ticks.autoSkip).toBe(true);
});

test('the value axis is named by a unit or percent, else not at all', () => {
  const none = new R({}, data, { orientation: 'horizontal' })._getScalesConfig(false).x.title;
  expect(none.display).toBe(false);
  expect(new R({}, data, { orientation: 'horizontal', unit: 'cases' })._getScalesConfig(false).x.title).toEqual({ display: true, text: 'cases' });
  expect(new R({}, data, { orientation: 'horizontal' })._getScalesConfig(true).x.title).toEqual({ display: true, text: 'Percentage (%)' });
});
