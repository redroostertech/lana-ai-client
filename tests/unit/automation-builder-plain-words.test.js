'use strict';

// The automation builder speaks plain words: Build with Lana's draft reads as
// a name, a "when" sentence and numbered steps (never the server's markdown
// preview with step ids), step cards show what a step does instead of its
// action code, trigger descriptions read as sentences, and the step counts
// agree because they all count steps.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', '..', 'src');
const builder = fs.readFileSync(path.join(SRC, 'automation/js/views/builder.js'), 'utf8');

function loadHumanizer() {
  const code = fs.readFileSync(path.join(SRC, 'automation/js/shared/step-humanizer.js'), 'utf8')
    .replace(/^export /gm, '');
  const sandbox = {};
  vm.runInNewContext(`${code}\nthis.api = { humanizeActionType, describeStep };`, sandbox);
  return sandbox.api;
}

function loadEventCatalog() {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(SRC, 'js/shared/event-catalog.js'), 'utf8'), sandbox);
  return sandbox.window.LanaEventCatalog;
}

describe('automation builder plain words', () => {
  test('approval and email steps have plain names and summaries', () => {
    const H = loadHumanizer();
    expect(H.humanizeActionType('approval')).toBe('Wait for Approval');
    expect(H.humanizeActionType('communications.draftEmail')).toBe('Draft an Email');
    expect(H.describeStep({ action_type: 'approval', config: {} }).summary)
      .toBe('Pauses the run until you approve or reject it');
  });

  test('trigger descriptions read as sentences', () => {
    const catalog = loadEventCatalog();
    expect(catalog.getEventMeta('matter.created').description).toBe('Runs when a new matter is opened.');
    expect(catalog.getEventMeta('matter.closed').description).toBe('Runs when a matter is closed.');
    expect(catalog.getEventMeta('made.up.event').description).toBe('Runs on the Made Up Event event.');
    expect(catalog.getEventMeta('matter.updated').description).not.toMatch(/occurs/);
  });

  test('the draft summary is built from the draft, not the markdown preview', () => {
    expect(builder).toContain('export function summarizeDesign(data)');
    expect(builder).toContain('designSummary: summarizeDesign(data)');
    expect(builder).not.toContain('designPreview');
  });

  test('step cards show what a step does, not its action code', () => {
    expect(builder).not.toContain('<small><code>${escapeHtml(step.type)}</code></small>');
    expect(builder).toContain('<strong>${escapeHtml(step.title)}</strong>');
  });

  test('every step count counts steps', () => {
    expect(builder).toContain("stepSummary: `${actionCount} step${actionCount === 1 ? '' : 's'}`");
    expect(builder).not.toMatch(/actionCount \+ triggerCount \+ conditionCount/);
  });

  test('the new-automation banner and notes use plain words', () => {
    expect(builder).not.toContain('multi-step automated automation');
    expect(builder).not.toContain('pg-boss');
    expect(builder).toContain("'New automation'");
  });
});

describe('step titles', () => {
  test('template values in a title read as words', () => {
    const fn = builder.slice(builder.indexOf('function plainTemplateText'), builder.indexOf('// A step\'s name in plain words'));
    const sandbox = {};
    vm.runInNewContext(`${fn}\nthis.f = plainTemplateText;`, sandbox);
    expect(sandbox.f('Schedule Design Meeting for {{matter.name}}')).toBe('Schedule Design Meeting for the matter');
    expect(sandbox.f('Welcome {{matter.client_name}}')).toBe('Welcome the client');
    expect(sandbox.f('Review {{trigger.document_id}}')).toBe('Review');
    expect(sandbox.f('Call about {{x.y}}')).toBe('Call about');
  });
});

describe('publishing a drafted automation', () => {
  test('a drafted rule runs firm-wide and the dialog names it in plain words', () => {
    const merge = builder.slice(builder.indexOf('designSummary: summarizeDesign(data)'), builder.indexOf("matterId: ''") + 20);
    expect(merge).toContain("scopeType: 'organization'");
    expect(builder).toContain("{ label: 'Trigger', value: triggerLabel(context.state.builder.triggerEvent) }");
    expect(builder).toContain("? { label: 'Name', value: context.state.builder.name }");
  });
});

describe('step wording', () => {
  const load = (start, end) => {
    const sandbox = { humanizeActionType: (t) => (t === 'ai.generateText' ? 'Write with LANA' : t) };
    vm.runInNewContext(`${builder.slice(builder.indexOf(start), builder.indexOf(end))}\nthis.stepTitle = typeof stepTitle === 'function' ? stepTitle : null; this.placeholderText = typeof placeholderText === 'function' ? placeholderText : null;`, sandbox);
    return sandbox;
  };
  const fns = load('function plainTemplateText', 'function summarizeActionStep');

  test('a writing step names what it writes', () => {
    expect(fns.stepTitle({ action_id: 'generate_welcome_letter', action_type: 'ai.generateText' })).toBe('Write with LANA: welcome letter');
    expect(fns.stepTitle({ action_id: 'step_1', action_type: 'ai.generateText' })).toBe('Write with LANA');
  });

  test('templates in a summary read as placeholders', () => {
    expect(fns.placeholderText('Creates task: "Meet for {{matter.name}}"')).toBe('Creates task: "Meet for [matter name]"');
    expect(fns.placeholderText('Dear {{matter.client_name}}')).toBe('Dear [matter client name]');
    expect(fns.placeholderText('{{actions.letter.text}}')).toBe('[text]');
  });
});

describe('new automation and screen changes', () => {
  const app = fs.readFileSync(path.join(__dirname, '../../src/automation/app.js'), 'utf8');

  test('a fresh New automation starts blank', () => {
    expect(app).toContain('clearBuilderToBlank(state.builder);');
    expect(app).toContain("if (automateViewButton.dataset.automateView === 'builder') gotoBuilder();");
    const start = builder.indexOf('export function clearBuilderToBlank');
    const sandbox = { parseBuilderConfig: (j) => JSON.parse(j) };
    vm.runInNewContext(`${builder.slice(start, builder.indexOf('export function clampBuilderStep')).replace('export ', '')}\nthis.clear = clearBuilderToBlank;`, sandbox);
    const b = { name: 'Document Intake Audit', description: 'x', customJson: JSON.stringify({ trigger: { event: 'document.uploaded' }, actions: [{ action_type: 'notification.logActivity' }] }) };
    sandbox.clear(b);
    expect(b.name).toBe('');
    expect(JSON.parse(b.customJson)).toEqual({ trigger: { event: 'document.uploaded' }, actions: [] });
  });

  test('the readiness panel uses plain words and screens open at the top', () => {
    expect(builder).not.toMatch(/MX Health|Parseability|Intent Clarity/);
    expect(app).toContain("if (changedView) document.getElementById('lex-main-content')?.scrollTo?.(0, 0);");
  });
});
