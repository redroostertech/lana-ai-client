/**
 * The servers that run on this computer for LANA's local services: Pip (the chat and search
 * models), the redactor and Docling. They follow "Work offline on this computer" (Settings, the
 * local engine switch): off stops all three so they stop using memory; on starts them again.
 * Pip also needs "Use this computer for AI" on, and Docling needs first-launch setup done.
 */
const IDLE_WAIT_MS = 15000;

/**
 * @param {Object} deps
 * @param {Function} deps.engineOn - () => the local engine switch is on
 * @param {Function} deps.localAiOn - () => "Use this computer for AI" is on
 * @param {Function} deps.doclingAllowed - () => Docling may start (set up, or provided another way)
 * @param {Object} deps.pip - { waitIdle, stop }
 * @param {Object} deps.redactor - { start, stop }
 * @param {Object} deps.docling - { start, stop }
 * @param {Function} deps.startPip - () => Promise; runs setup, whose onReady starts Pip
 * @param {Object} [deps.log] - { info, warn }
 */
function createLocalServices({ engineOn, localAiOn, doclingAllowed, pip, redactor, docling, startPip, log = { info: () => {}, warn: () => {} } }) {
  let chain = Promise.resolve();

  function allowed() {
    const on = Boolean(engineOn());
    return { pip: on && Boolean(localAiOn()), redactor: on, docling: on && Boolean(doclingAllowed()) };
  }

  const quietly = (label, run) => Promise.resolve().then(run).catch((error) => {
    log.warn(`[local-services] ${label}: ${error && error.message ? error.message : error}`);
  });

  async function stopAll() {
    await quietly('could not wait for a reply to finish', () => pip.waitIdle({ timeoutMs: IDLE_WAIT_MS }));
    await Promise.all([
      quietly('Pip did not stop', () => pip.stop()),
      quietly('the redactor did not stop', () => redactor.stop()),
      quietly('Docling did not stop', () => docling.stop())
    ]);
    log.info('[local-services] offline work is off; Pip, the redactor and Docling are stopped');
  }

  async function startAllowed() {
    const now = allowed();
    const runs = [];
    if (now.redactor) {runs.push(quietly('the redactor did not start', () => redactor.start()));}
    if (now.docling) {runs.push(quietly('Docling did not start', () => docling.start()));}
    if (now.pip) {runs.push(quietly('Pip did not start', () => startPip()));}
    await Promise.all(runs);
    log.info('[local-services] offline work is on; the local servers are starting');
  }

  /** Bring the servers in line with the switch now. Calls run one after another. */
  function apply() {
    chain = chain.then(() => (engineOn() ? startAllowed() : stopAll()));
    return chain;
  }

  return { apply, allowed, _servers: { pip, redactor, docling } };
}

module.exports = { createLocalServices, IDLE_WAIT_MS };
