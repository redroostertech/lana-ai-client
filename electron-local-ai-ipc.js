/**
 * IPC for "Use this computer for AI" (electron-local-ai-switch.js), used by Settings.
 *   local-ai:state      - the switch's state
 *   local-ai:set        - { enabled, deleteModels }: turn it on or off (deleteModels only with off)
 *   local-ai:retry      - setup failed (a cut connection, a full disk): try it again
 *   local-ai:disk-use   - what the model files take and what deleting them frees
 *   local-ai:state-changed (event) - every change of state
 */

const CHANNELS = Object.freeze({
  state: 'local-ai:state',
  set: 'local-ai:set',
  retry: 'local-ai:retry',
  diskUse: 'local-ai:disk-use',
  stateChanged: 'local-ai:state-changed'
});

function failure(error) {
  return { success: false, error: { code: (error && error.code) || 'failed', message: (error && error.message) || 'Something went wrong.' } };
}

/**
 * @param {{ ipcMain: Object, localAi: Object, modelFiles: Object, log?: Function }} deps
 */
function registerLocalAiIpc({ ipcMain, localAi, modelFiles, log = () => {} }) {
  ipcMain.handle(CHANNELS.state, async () => ({ success: true, state: localAi.state() }));
  ipcMain.handle(CHANNELS.set, async (_event, payload) => {
    const body = payload && typeof payload === 'object' ? payload : {};
    if (typeof body.enabled !== 'boolean') {return failure({ code: 'bad_request', message: 'Say whether to turn it on or off.' });}
    try {
      return { success: true, state: await localAi.setEnabled(body.enabled, { deleteModels: body.enabled === false && body.deleteModels === true }) };
    } catch (error) {
      log(error);
      return failure(error);
    }
  });
  ipcMain.handle(CHANNELS.retry, async () => {
    try { return { success: true, state: await localAi.retry() }; } catch (error) { log(error); return failure(error); }
  });
  ipcMain.handle(CHANNELS.diskUse, async () => {
    try { return { success: true, diskUse: await modelFiles.summary() }; } catch (error) { log(error); return failure(error); }
  });
}

function broadcastLocalAiState(windows, state) {
  for (const win of windows) {
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send(CHANNELS.stateChanged, state);
    }
  }
}

module.exports = { registerLocalAiIpc, broadcastLocalAiState, CHANNELS };
