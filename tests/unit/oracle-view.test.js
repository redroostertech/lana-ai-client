'use strict';

const View = require('../../src/js/shared/oracle-view');

describe('Oracle view helpers', () => {
  test('a search request trims, de-duplicates and bounds its input', () => {
    expect(View.buildSearchRequest('  quiet title  ', ['BS', 'US', 'BS'])).toEqual({ body: { query: 'quiet title', jurisdictions: ['BS', 'US'] } });
    expect(View.buildSearchRequest('q', 'US-CA')).toEqual({ body: { query: 'q', jurisdictions: ['US-CA'] } });
    expect(View.buildSearchRequest('   ', ['US']).error).toMatch(/legal question/);
    expect(View.buildSearchRequest('q', []).error).toMatch(/at least one/);
    expect(View.buildSearchRequest('q', ['US', 'BS', 'US-CA', 'US-TX', 'US-NY']).error).toMatch(/up to 4/);
  });

  test('results show the citation, the jurisdiction by name, excerpts, and only an http(s) link', () => {
    const view = View.toResultsView({
      status: 'admitted', statement: 'Bahamian sources current to 2026-12-01.', uncovered_jurisdictions: ['US-TX'],
      results: [
        { authority_id: 'a1', citation: '[2019] UKPC 1', title: 'A v B (Bahamas)', jurisdiction: 'BS', url: 'https://example.org/a', law_status: 'in_force', excerpts: ['The Board advises.', ''] },
        { authority_id: 'a2', citation: null, title: 'Limitation Act', jurisdiction: 'BS', url: 'javascript:alert(1)', law_status: 'repealed', excerpts: [] }
      ]
    });
    expect(view.results[0]).toEqual({ id: 'a1', heading: '[2019] UKPC 1', title: 'A v B (Bahamas)', jurisdiction: 'The Bahamas', status: '', href: 'https://example.org/a', excerpts: ['The Board advises.'] });
    expect(view.results[1]).toMatchObject({ heading: 'Limitation Act', title: '', href: '', status: 'repealed' });
    expect(view.notes).toEqual(['Bahamian sources current to 2026-12-01.', 'LANA Oracle does not cover Texas yet.']);
    expect(view.empty).toBe('');
  });

  test('an empty answer says why', () => {
    expect(View.toResultsView({ status: 'admitted', results: [] }).empty).toMatch(/No sources matched/);
    expect(View.toResultsView({ status: 'pack_unavailable', results: [] }).empty).toMatch(/could not be reached/);
  });

  test.each([
    [{ status: 403, code: 'ORACLE_NOT_ENABLED' }, /not enabled for your firm/],
    [{ status: 400 }, /Check the question/],
    [{ status: 404 }, /not available on this server/],
    [{ status: 500 }, /did not finish/],
    [null, /did not finish/]
  ])('error %j reads %s', (error, message) => {
    expect(View.errorMessage(error)).toMatch(message);
  });
});
