/**
 * The release email (cli/lib/utils/email.js writeReleaseEmail). A release is
 * published at https://releases.lanaai.io/client/<version>/<file>, laid out by
 * scripts/stage-client-release.js, so the email's links must be the stager's
 * keys, never GitHub asset URLs. Each file carries its sha256 and size, and the
 * text has no em or en dashes and no emojis.
 *
 * The 4.3.0 names below are the files published at releases.lanaai.io
 * (each answered 200 on 2026-12-15, with these byte sizes).
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../../cli/lib/utils/credentials', () => ({ load: () => ({ values: { RELEASE_EMAIL_TO: 'team@example.com' } }) }));
jest.mock('../../cli/lib/utils/git', () => ({ tryGit: () => '' }));

const { writeReleaseEmail } = require('../../cli/lib/utils/email');
const stage = require('../../scripts/stage-client-release.js');

const PUBLISHED_430 = [
  { platform: 'macos-arm64', file: 'LanaAI--genesis--4.3.0-arm64.dmg', sizeBytes: 921242464 },
  { platform: 'macos-arm64', file: 'LanaAI--genesis--4.3.0-arm64.zip', sizeBytes: 923606378 },
  { platform: 'macos-x64', file: 'LanaAI--genesis--4.3.0-x64.dmg', sizeBytes: 940542418 },
  { platform: 'windows', file: 'LanaAI--genesis--4.3.0-setup.exe', sizeBytes: 744218667 },
  { platform: 'linux', file: 'LanaAI--genesis--4.3.0.AppImage', sizeBytes: 968065643 },
  { platform: 'linux', file: 'LanaAI--genesis--4.3.0.deb', sizeBytes: 721929568 },
].map((a, i) => Object.assign({}, a, {
  sha256: String(i).repeat(64),
  sizeMB: (a.sizeBytes / (1024 * 1024)).toFixed(1),
}));

const DASH_OR_EMOJI = /[\u2013\u2014]|\p{Extended_Pictographic}/u;

let repoRoot;
beforeEach(() => { repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'release-email-')); });
afterEach(() => { fs.rmSync(repoRoot, { recursive: true, force: true }); });

async function email(opts) {
  const out = await writeReleaseEmail(Object.assign({ repoRoot, tag: 'v4.3.0', artifacts: PUBLISHED_430 }, opts));
  return fs.readFileSync(out, 'utf8');
}

describe('release email', () => {
  test('links every file at releases.lanaai.io/client/<version>/<file>, with its sha256 and size; no GitHub', async () => {
    const text = await email();

    for (const a of PUBLISHED_430) {
      expect(text).toContain(`https://releases.lanaai.io/client/4.3.0/${a.file}\n    sha256: ${a.sha256}\n    size:   ${a.sizeBytes} bytes (${a.sizeMB} MB)`);
    }
    expect(text).not.toMatch(/github\.com/);
  });

  test('the links are the stager\'s keys for the same build (one source for the names)', async () => {
    // A dist folder the stager plans from: a Windows feed and its installer.
    const dist = path.join(repoRoot, 'dist-build');
    fs.mkdirSync(dist);
    const exe = 'LanaAI--genesis--4.3.0-setup.exe';
    fs.writeFileSync(path.join(dist, exe), 'x');
    fs.writeFileSync(path.join(dist, 'latest.yml'), `version: 4.3.0\nfiles:\n  - url: ${exe}\n    sha512: s\n    size: 1\npath: ${exe}\nsha512: s\n`);
    const key = stage.planRelease(dist, null).copies.find((c) => c.key.endsWith('/' + exe)).key;

    const text = await email({ artifacts: PUBLISHED_430.filter((a) => a.file === exe) });

    expect(text).toContain(stage.publicUrl(key) + '\n');
    expect(stage.publicUrl(key)).toBe('https://releases.lanaai.io/client/4.3.0/' + exe);
  });

  test.each([
    ['release', {}],
    ['pre-release', { preRelease: true, tag: 'v4.3.0-pre.abc1234' }],
  ])('no em or en dashes and no emojis in the %s email', async (_name, opts) => {
    const text = await email(opts);
    expect(text).not.toMatch(DASH_OR_EMOJI);
    // Control: the pattern does catch them.
    expect('RedRooster \u2014 Technologies').toMatch(DASH_OR_EMOJI);
    expect('done \u2705').toMatch(DASH_OR_EMOJI);
  });

  test.each([
    ['release', {}],
    ['pre-release', { preRelease: true, tag: 'v4.3.0-pre.abc1234' }],
  ])('the %s email signs off as RedRooster Technologies (one word)', async (_name, opts) => {
    const text = await email(opts);
    expect(text.trimEnd().split('\n').pop()).toBe('RedRooster Technologies');
    expect(text).not.toMatch(/Red Rooster/);
  });

  // builds.js prints the release steps and writes the pre-release notes.
  test.each(['cli/lib/utils/email.js', 'cli/lib/commands/builds.js'])('%s has no em or en dash, check mark or emoji', (rel) => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');
    expect(src).not.toMatch(DASH_OR_EMOJI);
    expect(src).not.toMatch(/[\u2713\u2714]/);
  });

  test('a pre-release links the GitHub pre-release its files were uploaded to', async () => {
    const text = await email({ preRelease: true, tag: 'v4.3.0-pre.abc1234' });
    expect(text).toContain('https://github.com/redroostertech/lana-ai-client/releases/download/v4.3.0-pre.abc1234/LanaAI--genesis--4.3.0-setup.exe');
    expect(text).not.toMatch(/releases\.lanaai\.io/);
  });
});
