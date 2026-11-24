'use strict';

/**
 * The connector page (integrations/connector-viewer.html) carries the Data
 * shape tab: hidden until the section says the feature is on, the pane and
 * container, the scripts and stylesheet, and the mount call with the
 * page's source id. The router descriptor loads the same scripts.
 */

const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', '..', 'src');
const html = fs.readFileSync(path.join(SRC, 'integrations/connector-viewer.html'), 'utf8');
const pages = fs.readFileSync(path.join(SRC, 'js/lex/lex-router.pages.js'), 'utf8');

test('a Data shape tab, hidden until the API answers, next to Configuration', () => {
  const nav = html.slice(html.indexOf('<nav id="tabNav"'), html.indexOf('</nav>', html.indexOf('<nav id="tabNav"')));
  const button = nav.split('<button').find((b) => b.includes('data-tab="data-shape"'));
  expect(button).toBeTruthy();
  expect(button).toContain('id="dataShapeTabButton"');
  expect(button).toContain(' hidden ');
  expect(button).toContain('>Data shape</button>');
  expect(nav.indexOf('data-tab="configuration"')).toBeLessThan(nav.indexOf('data-tab="data-shape"'));
  expect(html).toContain('<section id="tab-data-shape" class="connector-tabpane');
  expect(html).toContain('<div id="connectorDataShape" class="cds-host" hidden></div>');
});

test('loads the model, the section script and its stylesheet', () => {
  expect(html).toContain('<link rel="stylesheet" href="../css/connector-data-shape.css">');
  expect(html.indexOf('../js/connector-data-shape.model.js')).toBeLessThan(html.indexOf('../js/connector-data-shape.js"'));
  expect(html).toContain('<script src="../js/lex/components/foundation/lex-tabs.js"></script>');
  expect(html).toContain('<script src="../js/lex/components/form/lex-segmented.js"></script>');
});

test('mounts with the page source id, shows the tab only when available, and never names a connector', () => {
  const start = html.indexOf('function renderDataShape(');
  expect(start).toBeGreaterThan(-1);
  const body = html.slice(start, html.indexOf('\n    }\n', start));
  expect(body).toContain('LanaConnectorDataShape.mount(');
  expect(body).toContain('sourceId: state.sourceId');
  expect(body).toContain("classList.toggle('hidden', !result.available)");
  ['actionstep', 'leadly', 'clio'].forEach((name) => expect(body.toLowerCase()).not.toContain(name));
  const render = html.slice(html.indexOf('function renderViewer()'), html.indexOf('function renderViewer()') + 1500);
  expect(render).toContain('renderDataShape();');
});

test('the router descriptor loads the same scripts', () => {
  const entry = pages.slice(pages.indexOf("'integrations/connector-viewer.html': {"), pages.indexOf("'integrations/connector-crm.html'"));
  ['js/lex/components/foundation/lex-tabs.js', 'js/lex/components/form/lex-segmented.js', 'js/connector-data-shape.model.js', 'js/connector-data-shape.js']
    .forEach((s) => expect(entry).toContain("'" + s + "'"));
  expect(entry).toContain("'css/connector-data-shape.css'");
});
