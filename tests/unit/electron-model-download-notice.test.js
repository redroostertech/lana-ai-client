/**
 * A system notification when the local AI's download finishes (or stops), so the person does
 * not have to keep Settings open to know. Only after a real download: a launch that finds every
 * file in place, or a pause (the person turned it off), says nothing.
 */
const { createDownloadNotice } = require('../../electron-model-download-notice');

function run(statuses) {
  const shown = [];
  const notice = createDownloadNotice({ notify: (message) => shown.push(message) });
  statuses.forEach((status) => notice.observe(status));
  return shown;
}

const chat = { id: 'qwen', kind: 'chat', name: 'Qwen' };

test('a finished download of the AI says it is ready, once', () => {
  const shown = run([
    { phase: 'downloading', totalBytes: 5e9, receivedBytes: 0, current: null },
    { phase: 'downloading', totalBytes: 5e9, receivedBytes: 1e9, current: chat },
    { phase: 'ready', totalBytes: 5e9, receivedBytes: 5e9, current: null },
    { phase: 'ready', totalBytes: 5e9, receivedBytes: 5e9, current: null }
  ]);
  expect(shown).toEqual([{
    kind: 'ready',
    title: "LANA's AI is ready on this computer",
    body: 'The download finished. LANA can now answer here, even offline.'
  }]);
});

test('only Docling downloaded (the AI is off): it says document reading is ready', () => {
  const shown = run([
    { phase: 'downloading', totalBytes: 9e8, current: { id: 'docling', kind: 'docling', name: 'Docling' } },
    { phase: 'ready', totalBytes: 9e8, current: null }
  ]);
  expect(shown).toEqual([{ kind: 'ready', title: 'Document reading is ready on this computer', body: 'The download finished.' }]);
});

test('a stopped download says so and points to Settings', () => {
  const shown = run([
    { phase: 'downloading', totalBytes: 5e9, current: chat },
    { phase: 'failed', error: { code: 'network', message: 'socket hang up' } }
  ]);
  expect(shown).toEqual([{ kind: 'failed', title: "LANA's AI download stopped", body: 'Open Settings to try again.' }]);
});

test('nothing to download, or a pause, says nothing', () => {
  expect(run([{ phase: 'checking', totalBytes: 0 }, { phase: 'ready', totalBytes: 0 }])).toEqual([]);
  expect(run([{ phase: 'downloading', totalBytes: 5e9, current: chat }, { phase: 'paused' }])).toEqual([]);
});

test('a second download later gets its own notice', () => {
  const shown = run([
    { phase: 'downloading', totalBytes: 5e9, current: chat }, { phase: 'ready' },
    { phase: 'downloading', totalBytes: 5e9, current: chat }, { phase: 'ready' }
  ]);
  expect(shown).toHaveLength(2);
});

test('electron-main feeds every setup status to the notice and to the switch', () => {
  const main = require('fs').readFileSync(require('path').join(__dirname, '../../electron-main.js'), 'utf8');
  const onStatus = main.slice(main.indexOf('  onStatus: (status) => {'), main.indexOf('  },', main.indexOf('  onStatus: (status) => {')));
  expect(onStatus).toContain('modelDownloadNotice.observe(status);');
  expect(onStatus).toContain('localAi.setupChanged(status);');
  expect(main).toContain("appPageUrl('settings-v2.html#capabilities')");
});
