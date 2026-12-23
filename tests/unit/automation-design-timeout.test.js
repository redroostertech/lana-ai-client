'use strict';

/**
 * "Build with LANA" asks the server to draft an automation, and the server
 * gives the model up to 90 s. The builder's default 15 s fetch timeout cut the
 * request off first ("Request timed out."), so the design call sets its own.
 */

const fs = require('fs');
const path = require('path');

const builder = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'automation', 'js', 'views', 'builder.js'), 'utf8');

describe('Build with LANA design request', () => {
  test('waits longer than the server design limit', () => {
    const call = builder.slice(builder.indexOf("fetchJson('/api/v1/automations/design'"));
    const block = call.slice(0, call.indexOf('});'));
    const match = block.match(/timeoutMs:\s*(\d+)/);
    expect(match).not.toBeNull();
    expect(Number(match[1])).toBeGreaterThan(90000);
  });

  test('tells the user it can take up to a minute', () => {
    expect(builder).toContain('This can take up to a minute.');
    expect(builder).not.toContain('up to 20 seconds');
  });
});
