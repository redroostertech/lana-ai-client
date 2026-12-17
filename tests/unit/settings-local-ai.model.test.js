/**
 * Settings > "Use this computer for AI" (src/js/settings-local-ai.model.js): the words and
 * controls for every state of the switch, and the off choice with deleting the model files.
 * Copy says "this computer", never a brand of device.
 */

const M = require('../../src/js/settings-local-ai.model');

const GB = 1024 ** 3;

describe('the switch row', () => {
  test('on: checked, nothing busy, one short sentence explains it', () => {
    const v = M.switchView({ enabled: true, phase: 'on', error: null });
    expect(v).toMatchObject({ checked: true, disabled: false, busy: false, showRetry: false });
    expect(M.DESCRIPTION).toMatch(/this computer/);
    expect(M.DESCRIPTION).not.toMatch(/\bMac\b|Windows|Linux|PC\b/);
  });

  test('while turning off, deleting, setting up, starting or warming the switch waits', () => {
    for (const phase of ['turning_off', 'deleting', 'setting_up', 'starting', 'warming']) {
      const v = M.switchView({ enabled: phase !== 'turning_off' && phase !== 'deleting', phase, error: null });
      expect(v.busy).toBe(true);
      expect(v.status).toBeTruthy();
    }
  });

  test('off without deleting: says where chat and search run now', () => {
    const v = M.switchView({ enabled: false, phase: 'off', error: null, lastDelete: null });
    expect(v.checked).toBe(false);
    expect(v.status).toMatch(/organization's server/);
  });

  test('off after deleting: says how much space came back, and what another app still uses', () => {
    expect(M.switchView({ enabled: false, phase: 'off', lastDelete: { removedBytes: 5.2 * GB, keptSharedBytes: 0 } }).status).toMatch(/freed 5\.2 GB/);
    const shared = M.switchView({ enabled: false, phase: 'off', lastDelete: { removedBytes: 0, keptSharedBytes: 4 * GB } }).status;
    expect(shared).toMatch(/another app/);
    expect(shared).toMatch(/4\.0 GB/);
  });

  test('failed: the error in plain words and a Try again button', () => {
    const v = M.switchView({ enabled: true, phase: 'failed', error: { code: 'no_space', message: 'There is not enough free space on this computer.' } });
    expect(v).toMatchObject({ showRetry: true, tone: 'error' });
    expect(v.status).toMatch(/not enough free space/);
  });
});

describe('the off choice', () => {
  test('offers to delete the files with the space it frees', () => {
    const c = M.offChoice({ files: 3, bytes: 6.4 * GB, freeableBytes: 6.4 * GB, sharedBytes: 0 });
    expect(c.canDelete).toBe(true);
    expect(c.deleteLabel).toBe('Also delete the model files (frees 6.4 GB)');
    expect(c.note).toMatch(/download/);
  });

  test('files shared with another app: says deleting frees less, never more than it can', () => {
    const c = M.offChoice({ files: 3, bytes: 6 * GB, freeableBytes: 2 * GB, sharedBytes: 4 * GB });
    expect(c.deleteLabel).toBe('Also delete the model files (frees 2.0 GB)');
    expect(c.sharedNote).toMatch(/another app/);
  });

  test('nothing on disk: no delete choice', () => {
    expect(M.offChoice({ files: 0, bytes: 0, freeableBytes: 0, sharedBytes: 0 }).canDelete).toBe(false);
    expect(M.offChoice(null).canDelete).toBe(false);
  });
});

test('sizes read in GB with one decimal, and MB below 1 GB', () => {
  expect(M.formatBytes(1.25 * GB)).toBe('1.3 GB');
  expect(M.formatBytes(300 * 1024 * 1024)).toBe('300 MB');
  expect(M.formatBytes(0)).toBe('0 MB');
});

test('Settings loads every Lex control the switch uses (a missing one renders as nothing)', () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '../../src/settings-v2.html'), 'utf8');
  const block = html.slice(html.indexOf('id="sv2-local-ai"'), html.indexOf('id="sv2-local-ai-retry-row"'));
  const tags = [...new Set([...block.matchAll(/<(lex-[a-z-]+)/g)].map((m) => m[1]))];
  for (const tag of tags) {
    expect({ tag, loaded: new RegExp(`<script src="js/lex/components/[a-z]+/${tag}\\.js"></script>`).test(html) }).toEqual({ tag, loaded: true });
  }
});
