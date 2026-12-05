'use strict';

// Choosing a library template ("Continue to Builder") must load the
// template's own steps. parseBuilderConfig('') returns {}, which used to count
// as an already-built config, so every template opened with "No steps yet".
// A template's AI prompt must also survive when the builder message is empty.
//
// The automation app is ES modules that Jest cannot require, so the modules are
// evaluated inside jsdom with their import statements removed.

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const AUTOMATION = path.join(__dirname, '..', '..', 'src', 'automation');
const read = (rel) => fs.readFileSync(path.join(AUTOMATION, rel), 'utf8');
const strip = (source) => source
  .replace(/^import[\s\S]*?;\s*$/gm, '')
  .replace(/^export /gm, '');

function loadBuilder() {
  const { window } = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
  const modules = ['js/constants.js', 'js/shared/utils.js', 'js/shared/ui.js', 'js/shared/connectors.js', 'js/views/builder.js']
    .map((rel) => strip(read(rel)));
  window.eval(`(function () {\n${modules.join('\n')}\nwindow.__builder = { applyTemplate, normalizeTemplate };\n})();`);
  return window.__builder;
}

const apiTemplate = {
  template_key: 'document-upload-key-dates-v1',
  template_id: 'filesystem:document-upload-key-dates-v1',
  name: 'Document Upload: Extract Key Dates',
  trigger_event_type: 'document.ready',
  builder_defaults: { message: '' },
  automation_config: {
    trigger: { event_type: 'document.ready' },
    actions: [
      { action_id: 'fetch', action_type: 'database.query', config: { table: 'documents' } },
      { action_id: 'digest', action_type: 'ai.generateText', config: { prompt: 'Summarize the dates.' } },
      { action_id: 'task', action_type: 'notification.createTask', config: { title: 'Review key dates' } }
    ]
  }
};

function apply(builder, overrides = {}) {
  const template = builder.normalizeTemplate({ ...apiTemplate, ...overrides });
  const context = { state: { builder: {}, matters: [] }, getTemplateLibrary: () => [template], scheduleOnboardingSave() {} };
  builder.applyTemplate(context, template);
  return JSON.parse(context.state.builder.customJson);
}

describe('library template to builder', () => {
  const builder = loadBuilder();

  test('keeps every step of the chosen template', () => {
    const config = apply(builder);
    expect(config.actions.map((a) => a.action_id)).toEqual(['fetch', 'digest', 'task']);
    expect(config.trigger.event_type).toBe('document.ready');
  });

  test("keeps the template's own prompt when the builder message is empty", () => {
    const config = apply(builder);
    expect(config.actions[1].config.prompt).toBe('Summarize the dates.');
  });

  test('a message the user wrote still replaces the prompt', () => {
    const config = apply(builder, { builder_defaults: { message: 'List every deadline.' } });
    expect(config.actions[1].config.prompt).toBe('List every deadline.');
  });
});

describe('builder trigger dropdown', () => {
  const { window } = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
  const modules = ['js/constants.js', 'js/shared/utils.js', 'js/shared/ui.js', 'js/shared/connectors.js', 'js/views/builder.js'].map((rel) => strip(read(rel)));
  window.eval(`(function () {\n${modules.join('\n')}\nwindow.__w = withCurrentTrigger;\n})();`);
  const withCurrentTrigger = window.__w;

  test("shows a template's trigger that is not in the short list", () => {
    expect(Array.from(withCurrentTrigger(['document.uploaded', 'connector.synced'], 'document.ready')))
      .toEqual(['document.ready', 'document.uploaded', 'connector.synced']);
  });

  test('control: a listed or empty trigger leaves the list as it is', () => {
    expect(Array.from(withCurrentTrigger(['document.uploaded'], 'document.uploaded'))).toEqual(['document.uploaded']);
    expect(Array.from(withCurrentTrigger(['document.uploaded'], ''))).toEqual(['document.uploaded']);
  });
});
