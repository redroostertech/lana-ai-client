/**
 * @jest-environment node
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const read = (rel) => fs.readFileSync(path.join(__dirname, '../../src', rel), 'utf8');

function utils() {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
  ['js/time-utils.js', 'js/lex/lex.core.js', 'js/lex/lex.utils.js'].forEach((rel) => dom.window.eval(read(rel)));
  return dom.window.Lex.Utils;
}

describe('Lex.Utils.truncateAtWord', () => {
  test('cuts at the last whole word and adds ...', () => {
    const task = 'List the documents still missing for this estate plan, such as beneficiary designations, account statements and the current deed.';
    const out = utils().truncateAtWord(task, 100);
    expect(out.length).toBeLessThanOrEqual(100);
    expect(out).toBe('List the documents still missing for this estate plan, such as beneficiary designations, account...');
  });

  test('short text is unchanged', () => {
    expect(utils().truncateAtWord('Check the deed', 100)).toBe('Check the deed');
  });
});
