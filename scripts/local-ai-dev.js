'use strict';

// Opt in with npm run electron:dev -- --local-ai. The normal thin client and the
// installed app never search neighboring checkouts for programs to execute.
const path = require('path');
const fs = require('fs');
const { checkPip, pipFile } = require('./local-ai-pins');
const { resolveRedactorCommand } = require('../electron-redactor');

function localAiDevEnv(root, env, home = require('os').homedir()) {
  const out = { ...env };
  const workspace = path.resolve(root, path.basename(path.dirname(root)) === '_worktrees' ? '../..' : '..');
  if (!out.LANA_ENGINE_URL && !out.LANA_ENGINE_ROOT) {
    out.LANA_ENGINE_ROOT = path.join(workspace, 'LANA-AI');
  }
  if (!out.LANA_ENGINE_URL && !fs.existsSync(path.resolve(out.LANA_ENGINE_ROOT, 'src/engine/index.js'))) {
    throw new Error('Set LANA_ENGINE_ROOT to a backend checkout with the local engine.');
  }
  if (!out.LANA_PIP_BINARY && !(out.LANA_ENGINE_CHAT_URL && out.LANA_ENGINE_EMBEDDING_URL)) {
    const problems = checkPip({ root, platformName: process.platform, archName: process.arch, pin: require('../pip/pip-pin.json') });
    if (problems.length) {throw new Error(problems.join(' '));}
    out.LANA_PIP_BINARY = pipFile(root, process.platform);
  }
  if (out.LANA_PIP_BINARY && !fs.existsSync(path.resolve(out.LANA_PIP_BINARY))) {
    throw new Error('LANA_PIP_BINARY must point to an existing development build.');
  }
  if (!out.REDACTOR_URL) {
    if (!out.LANA_REDACTOR_BIN && !out.LANA_REDACTOR_SRC) {out.LANA_REDACTOR_SRC = path.join(workspace, 'lana-redactor');}
    if (!resolveRedactorCommand({ env: out, home, fileExists: fs.existsSync })) {
      throw new Error('Set LANA_REDACTOR_BIN or configure LANA_REDACTOR_SRC and LANA_REDACTOR_VENV.');
    }
  }
  return out;
}

module.exports = { localAiDevEnv };
