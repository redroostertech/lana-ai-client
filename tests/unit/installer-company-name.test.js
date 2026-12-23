/**
 * Where customers see a company name in the installers, it is "LANA AI"
 * (Michael's decision, 2026-12-15). The copyright keeps naming the legal
 * owner, RedRooster Technologies Inc., until LANA AI is incorporated. electron-builder takes it from
 * package.json author.name (its AppInfo.companyName) and the config's
 * copyright, and puts it in:
 *   Windows  exe CompanyName and LegalCopyright, NSIS COMPANY_NAME (the
 *            Publisher shown in installed apps), winPackager / NsisTarget
 *   Linux    .deb maintainer and vendor, "<author.name> <<author.email>>"
 *            unless linux.maintainer / linux.vendor are set (FpmTarget)
 *   macOS    NSHumanReadableCopyright (the copyright)
 * The test asks electron-builder's own AppInfo, so it follows its rules.
 */
'use strict';

const { AppInfo } = require('app-builder-lib/out/appInfo');
const pkg = require('../../package.json');
const config = require('../../electron-builder.client.json');

function appInfo(platformOptions) {
  const info = { metadata: pkg, devMetadata: pkg, config, framework: { defaultAppIdPrefix: 'com.electron.' }, isPrepackedAppAsar: false };
  return new AppInfo(info, null, platformOptions);
}

describe('installer company name', () => {
  test.each([['mac'], ['win'], ['linux']])('%s: the company name is LANA AI; the copyright names the legal owner', (platform) => {
    const a = appInfo(config[platform]);
    expect(a.companyName).toBe('LANA AI');
    expect(a.copyright).toBe('Copyright \u00a9 2026 RedRooster Technologies Inc.');
  });

  test('the Linux packages take the maintainer and vendor from author (no override names someone else)', () => {
    const linux = config.linux || {};
    expect(linux.maintainer).toBeUndefined();
    expect(linux.vendor).toBeUndefined();
    expect(`${pkg.author.name} <${pkg.author.email}>`).toBe('LANA AI <support@redroostertec.com>');
  });

  test('no installer setting but the copyright names Red Rooster in either spelling', () => {
    const shown = JSON.stringify({ author: pkg.author.name, win: config.win, nsis: config.nsis, linux: config.linux, mac: config.mac, dmg: config.dmg });
    expect(shown).not.toMatch(/red ?rooster tech/i);
    // Control: the pattern catches both spellings.
    expect('Red Rooster Technologies').toMatch(/red ?rooster tech/i);
    expect('RedRooster Technologies Inc.').toMatch(/red ?rooster tech/i);
  });
});
