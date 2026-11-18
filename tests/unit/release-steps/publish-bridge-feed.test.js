'use strict';

/**
 * The one-time bridge feed (scripts/release-steps/publish-bridge-feed.js). Apps released
 * before the pinned updater read client/latest*.yml; the bridge pins those feeds to the
 * first app version that has the pinned updater, once. Temporary folders only; nothing
 * is uploaded.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const bridge = require('../../../scripts/release-steps/publish-bridge-feed');

const V = '4.2.0';
let root;

function stageFeeds(version, feeds) {
  const dir = path.join(root, 'r2', 'client', version, 'feeds');
  fs.mkdirSync(dir, { recursive: true });
  Object.entries(feeds).forEach(([name, body]) => fs.writeFileSync(path.join(dir, name), yaml.dump(body)));
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-feed-'));
  stageFeeds(V, {
    'latest-mac.yml': { version: V, files: [{ url: `${V}/LanaAI--genesis--${V}-arm64.zip`, sha512: 'm', size: 1 }], path: `${V}/LanaAI--genesis--${V}-arm64.zip` },
    'latest.yml': { version: V, files: [{ url: `${V}/LanaAI--genesis--${V}-setup.exe`, sha512: 'w', size: 1 }], path: `${V}/LanaAI--genesis--${V}-setup.exe` }
  });
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

test('writes client/latest*.yml pinned to the given version, plus the bridge record', () => {
  const out = path.join(root, 'bridge');
  const result = bridge.writeBridge({ version: V, stage: path.join(root, 'r2'), out });
  expect(result.keys.sort()).toEqual(['client/BRIDGE.json', 'client/latest-mac.yml', 'client/latest.yml']);
  const mac = yaml.load(fs.readFileSync(path.join(out, 'client/latest-mac.yml'), 'utf8'));
  expect(mac.version).toBe(V);
  expect(mac.files[0].url).toBe(`${V}/LanaAI--genesis--${V}-arm64.zip`);
  expect(JSON.parse(fs.readFileSync(path.join(out, 'client/BRIDGE.json'), 'utf8'))).toMatchObject({ version: V });
});

test('refuses a feed whose version is not the pinned one', () => {
  stageFeeds('4.3.0', { 'latest.yml': { version: '4.2.9', files: [{ url: 'x', sha512: 'a', size: 1 }] } });
  expect(() => bridge.writeBridge({ version: '4.3.0', stage: path.join(root, 'r2'), out: path.join(root, 'b') })).toThrow(/4\.2\.9.*not 4\.3\.0/);
});

test('the bridge is one-time: an existing bridge for another version stops it', () => {
  const out = path.join(root, 'bridge');
  bridge.writeBridge({ version: V, stage: path.join(root, 'r2'), out });
  stageFeeds('4.3.0', { 'latest.yml': { version: '4.3.0', files: [{ url: '4.3.0/x.exe', sha512: 'a', size: 1 }] } });
  expect(() => bridge.writeBridge({ version: '4.3.0', stage: path.join(root, 'r2'), out })).toThrow(/already pinned to 4\.2\.0/);
});

test('no staged feeds for the version: stops, never writes an empty bridge', () => {
  expect(() => bridge.writeBridge({ version: '9.9.9', stage: path.join(root, 'r2'), out: path.join(root, 'b') })).toThrow(/No staged feeds/);
});

test('the printed upload is not run and puts the feeds after the record', () => {
  const lines = [];
  bridge.printUpload({ out: '/tmp/x', keys: ['client/BRIDGE.json', 'client/latest.yml'] }, (l) => lines.push(l));
  expect(lines.join('\n')).toMatch(/NOT run/);
});
