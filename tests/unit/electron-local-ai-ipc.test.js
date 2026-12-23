/**
 * IPC for "Use this computer for AI" (electron-local-ai-ipc.js): the switch is turned on and off
 * only with a real true or false, models are deleted only when turning off, and errors come
 * back as plain failures.
 */

const { registerLocalAiIpc, broadcastLocalAiState, CHANNELS } = require('../../electron-local-ai-ipc');

function setup() {
  const handlers = {};
  const localAi = {
    state: jest.fn(() => ({ enabled: true, phase: 'on' })),
    setEnabled: jest.fn(async (enabled) => ({ enabled, phase: enabled ? 'starting' : 'off' })),
    retry: jest.fn(async () => ({ enabled: true, phase: 'starting' }))
  };
  const modelFiles = { summary: jest.fn(async () => ({ files: 2, bytes: 10, freeableBytes: 10, sharedBytes: 0 })) };
  registerLocalAiIpc({ ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } }, localAi, modelFiles });
  return { handlers, localAi, modelFiles };
}

test('turning off can delete the models; turning on never deletes', async () => {
  const { handlers, localAi } = setup();
  await handlers[CHANNELS.set]({}, { enabled: false, deleteModels: true });
  expect(localAi.setEnabled).toHaveBeenLastCalledWith(false, { deleteModels: true });
  await handlers[CHANNELS.set]({}, { enabled: true, deleteModels: true });
  expect(localAi.setEnabled).toHaveBeenLastCalledWith(true, { deleteModels: false });
});

test('anything but a real true or false is refused', async () => {
  const { handlers, localAi } = setup();
  for (const payload of [null, {}, { enabled: 'false' }, { enabled: 0 }]) {
    expect(await handlers[CHANNELS.set]({}, payload)).toMatchObject({ success: false, error: { code: 'bad_request' } });
  }
  expect(localAi.setEnabled).not.toHaveBeenCalled();
});

test('state, retry and disk use answer', async () => {
  const { handlers } = setup();
  expect(await handlers[CHANNELS.state]()).toEqual({ success: true, state: { enabled: true, phase: 'on' } });
  expect(await handlers[CHANNELS.retry]()).toMatchObject({ success: true, state: { phase: 'starting' } });
  expect(await handlers[CHANNELS.diskUse]()).toMatchObject({ success: true, diskUse: { files: 2 } });
});

test('a failure comes back plainly', async () => {
  const { handlers, modelFiles } = setup();
  modelFiles.summary.mockRejectedValueOnce(Object.assign(new Error('Could not read the folder.'), { code: 'EACCES' }));
  expect(await handlers[CHANNELS.diskUse]()).toEqual({ success: false, error: { code: 'EACCES', message: 'Could not read the folder.' } });
});

test('state changes reach every open window', () => {
  const send = jest.fn();
  const win = { isDestroyed: () => false, webContents: { isDestroyed: () => false, send } };
  const closed = { isDestroyed: () => true };
  broadcastLocalAiState([win, closed], { phase: 'off' });
  expect(send).toHaveBeenCalledWith('local-ai:state-changed', { phase: 'off' });
});
