'use strict';

/**
 * Link an existing contact (ContactSearchModal): an opening for one role
 * (an engagement letter's missing client) searches for contacts not yet
 * linked with that role, defaults each result to it, and links the client as
 * primary; a plain opening keeps the old request. Fictional names only.
 */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

function load() {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
  dom.window.eval(fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'js', 'contact-search-modal.js'), 'utf8'));
  const modal = dom.window.ContactSearchModal;
  modal.currentMatterId = 'MATT-00025';
  return modal;
}

test('a plain opening: every contact on the matter left out, the link is a non-primary client', () => {
  const modal = load();
  modal.setLinkOptions({});
  expect(modal.searchPath('jordan ellis')).toBe('/api/v1/contacts/search?q=jordan%20ellis&exclude_matter_id=MATT-00025&limit=20');
  expect(modal.linkRequest('c-1')).toEqual({ contact_id: 'c-1', role: 'client' });
});

test('an opening for the client: only client links left out, and the chosen contact is the primary client', () => {
  const modal = load();
  modal.setLinkOptions({ role: 'client', isPrimary: true, onCreateNew: () => {} });
  expect(modal.searchPath('jordan')).toBe('/api/v1/contacts/search?q=jordan&exclude_matter_id=MATT-00025&limit=20&exclude_role=client');
  expect(modal.linkRequest('c-1')).toEqual({ contact_id: 'c-1', role: 'client', is_primary: true });
  expect(typeof modal.onCreateNew).toBe('function');
});

test('a person who picks another role for a result does not make it the primary client', () => {
  const modal = load();
  modal.setLinkOptions({ role: 'client', isPrimary: true });
  modal.selectRole('c-2', 'spouse');
  expect(modal.linkRequest('c-2')).toEqual({ contact_id: 'c-2', role: 'spouse' });
});

test('an opening for another role defaults to it and is not primary unless asked', () => {
  const modal = load();
  modal.setLinkOptions({ role: 'spouse' });
  expect(modal.linkRequest('c-3')).toEqual({ contact_id: 'c-3', role: 'spouse' });
  modal.setLinkOptions({});
  expect(modal.linkRole).toBeNull();
  expect(modal.onCreateNew).toBeNull();
});
