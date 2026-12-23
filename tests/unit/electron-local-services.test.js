/**
 * "Work offline on this computer" (Settings, the local engine switch): off stops Pip, the
 * redactor and Docling so they stop using memory; on starts them again.
 */
const { createLocalServices } = require('../../electron-local-services');

function fakes({ engineOn = true, localAiOn = true, doclingAllowed = true } = {}) {
  const calls = [];
  const server = (name) => ({
    start: jest.fn(async () => { calls.push(`${name}:start`); }),
    stop: jest.fn(async () => { calls.push(`${name}:stop`); })
  });
  const flags = { engineOn, localAiOn, doclingAllowed };
  const pip = { ...server('pip'), waitIdle: jest.fn(async () => { calls.push('pip:waitIdle'); }) };
  const services = createLocalServices({
    engineOn: () => flags.engineOn,
    localAiOn: () => flags.localAiOn,
    doclingAllowed: () => flags.doclingAllowed,
    pip,
    redactor: server('redactor'),
    docling: server('docling'),
    startPip: jest.fn(async () => { calls.push('pip:setup'); }),
    log: { info: () => {}, warn: () => {} }
  });
  return { services, calls, flags };
}

test('off: waits for a reply in progress, then stops Pip, the redactor and Docling', async () => {
  const { services, calls, flags } = fakes();
  flags.engineOn = false;
  await services.apply();
  expect(calls[0]).toBe('pip:waitIdle');
  expect(calls.slice(1).sort()).toEqual(['docling:stop', 'pip:stop', 'redactor:stop']);
});

test('on: starts the redactor and Docling, and Pip through setup when "Use this computer for AI" is on', async () => {
  const { services, calls } = fakes();
  await services.apply();
  expect(calls.sort()).toEqual(['docling:start', 'pip:setup', 'redactor:start']);
});

test('on, with "Use this computer for AI" off or Docling not set up yet: those stay stopped', async () => {
  const { services, calls } = fakes({ localAiOn: false, doclingAllowed: false });
  await services.apply();
  expect(calls).toEqual(['redactor:start']);
});

test('allowed() is what the launch and setup paths ask before starting each server', () => {
  const { services, flags } = fakes({ localAiOn: false });
  expect(services.allowed()).toEqual({ pip: false, redactor: true, docling: true });
  flags.engineOn = false;
  flags.localAiOn = true;
  expect(services.allowed()).toEqual({ pip: false, redactor: false, docling: false });
});

test('quick toggles run one after another and end in the last state', async () => {
  const { services, calls, flags } = fakes();
  flags.engineOn = false;
  const first = services.apply();
  flags.engineOn = true;
  const second = services.apply();
  await Promise.all([first, second]);
  // Each step reads the switch when it runs: off then on before the first ran ends on.
  expect(calls.lastIndexOf('redactor:start')).toBeGreaterThan(calls.lastIndexOf('redactor:stop'));
  flags.engineOn = false;
  await services.apply();
  expect(calls.slice(-1)[0]).toMatch(/:stop$/);
});

test('a server that fails to stop does not keep the others running', async () => {
  const { services, calls, flags } = fakes();
  flags.engineOn = false;
  services._servers.redactor.stop.mockRejectedValueOnce(new Error('gone'));
  await expect(services.apply()).resolves.toBeUndefined();
  expect(calls).toEqual(expect.arrayContaining(['pip:stop', 'docling:stop']));
});
