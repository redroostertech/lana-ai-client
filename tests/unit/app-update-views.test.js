'use strict';

/** What people see while the app updates: the required update page and the shell banner. */
const { requiredView } = require('../../src/js/app-update.model');
const { bannerView } = require('../../src/js/app-update-banner');

describe('required update page', () => {
  test('downloading: the version, the percent and the progress bar', () => {
    expect(requiredView({ phase: 'downloading', version: '4.2.0', percent: 42.4 })).toMatchObject({
      title: 'LANA needs to update',
      summary: 'Your organization requires version 4.2.0 of LANA. It downloads now and LANA restarts by itself to finish.',
      percent: 42, showProgress: true, detail: 'Downloading version 4.2.0 (42%)', canRetry: false,
    });
  });

  test('ready: restarting to install', () => {
    expect(requiredView({ phase: 'ready', version: '4.2.0' })).toMatchObject({ title: 'Installing the update', percent: 100, detail: 'LANA is restarting to install version 4.2.0.' });
  });

  test('a failed download offers Try again', () => {
    expect(requiredView({ phase: 'error', version: '4.2.0', error: 'LANA could not download the update. It will try again.' }))
      .toMatchObject({ showProgress: false, tone: 'error', canRetry: true, detail: 'LANA could not download the update. It will try again.' });
  });
});

test('an install the computer refused twice: a clear error with the support line, no endless retry', () => {
  const view = requiredView({ phase: 'error', version: '4.2.0', installBlocked: true, error: 'This computer did not install LANA 4.2.0 after 2 tries. Contact your administrator or LANA support at support@redroostertec.com.' });
  expect(view).toMatchObject({ title: 'LANA could not install the update', showProgress: false, tone: 'error', canRetry: false, mark: 'idle' });
  expect(view.detail).toMatch(/support@redroostertec\.com/);
  expect(view.summary).toBe('Your organization requires version 4.2.0 of LANA. LANA stopped trying to install it by itself.');
});

describe('Restart to update banner', () => {
  test('shown only when an optional update is ready', () => {
    expect(bannerView({ phase: 'ready', version: '4.2.0' }, null)).toEqual({ visible: true, message: 'LANA 4.2.0 is ready. Restart to update.' });
    expect(bannerView({ phase: 'downloading', version: '4.2.0' }, null).visible).toBe(false);
    expect(bannerView({ phase: 'ready', version: '4.2.0', required: true }, null).visible).toBe(false);
    expect(bannerView(null, null).visible).toBe(false);
  });

  test('Later hides it for that version', () => {
    expect(bannerView({ phase: 'ready', version: '4.2.0' }, '4.2.0').visible).toBe(false);
    expect(bannerView({ phase: 'ready', version: '4.3.0' }, '4.2.0').visible).toBe(true);
  });
});
