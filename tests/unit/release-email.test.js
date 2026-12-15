/**
 * The release email (cli/lib/utils/email.js writeReleaseEmail) is the house
 * style HTML email (cli/lib/utils/email-html.js) with a plain text copy of the
 * same content and the LANA AI wordmark inline, written as a complete .eml:
 *
 *   multipart/related
 *     multipart/alternative
 *       text/plain; charset="UTF-8"   quoted-printable
 *       text/html; charset="UTF-8"    quoted-printable
 *     image/png; name="lana-ai.png"   base64, Content-ID <lanaailogo>
 *
 * That is the part tree of the pre-release email Michael sent on 2026-08-31.
 * scripts/send-release-email.js sends the .eml as it is.
 *
 * A release is published at https://releases.lanaai.io/client/<version>/<file>
 * (scripts/stage-client-release.js), so its links come from the stager's own
 * helpers. A pre-release is uploaded to GitHub, and its links stay there.
 *
 * The 4.3.0 names below are the files published at releases.lanaai.io
 * (each answered 200 on 2026-12-15, with these byte sizes).
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const mockGitLog = jest.fn(() => '');
jest.mock('../../cli/lib/utils/credentials', () => ({ load: () => ({ values: { RELEASE_EMAIL_TO: 'team@example.com' } }) }));
jest.mock('../../cli/lib/utils/git', () => ({
  tryGit: (args) => (args[0] === 'log' ? mockGitLog() : (args[0] === 'describe' ? 'v4.2.0' : '')),
}));

const { writeReleaseEmail } = require('../../cli/lib/utils/email');
const stage = require('../../scripts/stage-client-release.js');
const sender = require('../../scripts/send-release-email.js');

const LOGO = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'img', 'logo-dark.png'));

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

// Em and en dashes, arrows, check marks and emoji.
const BANNED = /[\u2013\u2014\u2190-\u21ff\u2713\u2714\u2717]|\p{Extended_Pictographic}/u;

// ---- a small MIME reader, enough for the parts this email has ---------------
function splitHead(raw) {
  const at = raw.indexOf('\r\n\r\n');
  const head = raw.slice(0, at).replace(/\r\n[ \t]+/g, ' ');
  const headers = {};
  head.split('\r\n').forEach((line) => {
    const i = line.indexOf(':');
    headers[line.slice(0, i).toLowerCase()] = line.slice(i + 1).trim();
  });
  return { headers, body: raw.slice(at + 4) };
}
function decode(part) {
  const enc = (part.headers['content-transfer-encoding'] || '').toLowerCase();
  if (enc === 'base64') return Buffer.from(part.body.replace(/\s+/g, ''), 'base64');
  if (enc === 'quoted-printable') {
    const bytes = part.body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));
    return Buffer.from(bytes.replace(/\r\n/g, '\n'), 'latin1');
  }
  return Buffer.from(part.body, 'utf8');
}
function parse(raw) {
  const part = splitHead(raw);
  const type = part.headers['content-type'] || '';
  const b = /boundary="([^"]+)"/.exec(type);
  if (b) {
    part.parts = part.body.split('--' + b[1]).slice(1, -1).map((p) => parse(p.replace(/^\r\n/, '').replace(/\r\n$/, '')));
  }
  return part;
}
const typeOf = (p) => p.headers['content-type'].split(';')[0];

let repoRoot;
beforeEach(() => { repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'release-email-')); mockGitLog.mockReturnValue(''); });
afterEach(() => { fs.rmSync(repoRoot, { recursive: true, force: true }); });

async function render(opts) {
  const out = await writeReleaseEmail(Object.assign({ repoRoot, tag: 'v4.3.0', artifacts: PUBLISHED_430 }, opts));
  const raw = fs.readFileSync(out, 'utf8');
  const top = parse(raw);
  const alt = top.parts && top.parts[0];
  const [textPart, htmlPart] = (alt && alt.parts) || [];
  return {
    out, raw, top, alt,
    text: textPart && decode(textPart).toString('utf8'),
    html: htmlPart && decode(htmlPart).toString('utf8'),
    logo: top.parts && top.parts[1],
  };
}

describe('release email: the MIME message', () => {
  test('is the part tree and part headers of the email Michael sent, with the real logo', async () => {
    const e = await render();

    expect(e.out).toMatch(/release-email-v4\.3\.0\.eml$/);
    expect(typeOf(e.top)).toBe('multipart/related');
    expect(e.top.headers['mime-version']).toBe('1.0');
    expect(e.top.parts.map(typeOf)).toEqual(['multipart/alternative', 'image/png']);
    expect(e.alt.parts.map(typeOf)).toEqual(['text/plain', 'text/html']);
    for (const p of e.alt.parts) {
      expect(p.headers['content-type']).toMatch(/; charset="UTF-8"$/);
      expect(p.headers['content-transfer-encoding']).toBe('quoted-printable');
    }
    expect(e.logo.headers).toMatchObject({
      'content-type': 'image/png; name="lana-ai.png"',
      'content-disposition': 'attachment; filename="lana-ai.png"',
      'content-transfer-encoding': 'base64',
      'content-id': '<lanaailogo>',
    });
    expect(decode(e.logo).equals(LOGO)).toBe(true);
    expect(e.html).toContain('src="cid:lanaailogo"');
    // Encoded lines stay within 76 characters (RFC 2045), so nothing is cut in transit.
    for (const p of [...e.alt.parts, e.logo]) {
      expect(Math.max(...p.body.split('\r\n').map((l) => l.length))).toBeLessThanOrEqual(76);
    }
  });

  test('the card fills the reading pane: no max width and no auto margin on the outer wrapper', async () => {
    const { html } = await render();
    const outer = /^<div style="([^"]*)"/.exec(html)[1];
    expect(outer).toContain('width: 100%');
    expect(outer).toContain('box-sizing: border-box');
    expect(outer).not.toMatch(/max-width/);
    expect(outer).not.toMatch(/margin:\s*0 auto/);
    expect(outer).toMatch(/border: 1px solid/);
    expect(outer).toMatch(/border-radius: 12px/);
    // The logo keeps the sent email's size.
    expect(html).toContain('<img src="cid:lanaailogo" alt="Lana AI" style="width: 874px; max-width: 100%;">');
  });

  test('the plain text copy opens like the HTML and mirrors its sections', async () => {
    const { text } = await render();
    expect(text.startsWith('[image: Lana AI] Desktop Client\nA new build is ready\n')).toBe(true);
    for (const section of ['Download', 'Installing', 'Good to know', 'Verify your download']) {
      expect(text).toContain('\n' + section + '\n');
    }
  });
});

describe('release email for a release (4.3.0)', () => {
  test('subject and intro are plain customer wording', async () => {
    const e = await render();
    expect(e.top.headers.subject).toBe('LANA AI v4.3.0 is available');
    expect(e.text).toContain('Version *4.3.0* is ready. Grab the build for your machine below.');
    expect(e.html).toMatch(/Version <strong[^>]*>4\.3\.0<\/strong> is ready\. Grab the build for your machine below\./);
  });

  test('every link is on releases.lanaai.io and is the stager\'s URL for a published file', async () => {
    const e = await render();
    const expected = new Set(PUBLISHED_430.map((a) => stage.publicUrl(stage.versionKey('4.3.0', a.file))));
    const htmlLinks = [...e.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    const textLinks = [...e.text.matchAll(/<(https?:[^>]+)>/g)].map((m) => m[1]);

    expect(new Set(htmlLinks)).toEqual(expected);
    expect(new Set(textLinks)).toEqual(expected);
    [...expected].forEach((u) => expect(u.startsWith('https://releases.lanaai.io/client/4.3.0/')).toBe(true));
  });

  test('every file has its sha256 and size in both parts', async () => {
    const e = await render();
    for (const a of PUBLISHED_430) {
      expect(e.text).toContain(`${a.file}\n${a.sha256}\n${a.sizeBytes} bytes (${a.sizeMB} MB)\n`);
      expect(e.html).toContain(`${a.file}<br>${a.sha256}<br>${a.sizeBytes} bytes (${a.sizeMB} MB)`);
    }
  });

  test('has no GitHub link, no pre-release wording and no test build note', async () => {
    const e = await render();
    for (const body of [e.text, e.html, e.top.headers.subject]) {
      expect(body).not.toMatch(/github\.com/i);
      expect(body).not.toMatch(/pre-?release/i);
      expect(body).not.toMatch(/test build|inside the team|let me know what breaks|full release page/i);
    }
  });

  test.each([
    ['release', {}],
    ['pre-release', { preRelease: true, tag: 'v4.3.0-pre.abc1234' }],
  ])('the %s email signs off "- Michael, Cofounder & CEO" in both parts', async (_name, opts) => {
    const e = await render(opts);
    expect(e.text.trimEnd().split('\n').pop()).toBe('- Michael, Cofounder & CEO');
    expect(e.html).toMatch(/Reply here if anything looks wrong\.<br><br>- Michael, Cofounder &amp; CEO\s*<\/p>/);
    expect(e.html).not.toMatch(/Cofounder & CEO/);
  });

  test('"Installing" has a Linux line in both parts only when the email has Linux files', async () => {
    const line = 'On Linux*, make the AppImage executable (chmod +x LanaAI--genesis--4.3.0.AppImage) and run it. '
      + 'Or install the .deb with your package manager, for example sudo apt install ./LanaAI--genesis--4.3.0.deb.';
    const withLinux = await render();
    expect(withLinux.text).toContain('*' + line);
    expect(withLinux.html).toContain('On Linux</strong>, make the AppImage executable (chmod +x LanaAI--genesis--4.3.0.AppImage) and run it.');
    expect(withLinux.html).toContain('sudo apt install ./LanaAI--genesis--4.3.0.deb.');

    const noLinux = await render({ artifacts: PUBLISHED_430.filter((a) => a.platform !== 'linux') });
    for (const body of [noLinux.text, noLinux.html]) {
      expect(body).not.toMatch(/On Linux|AppImage|apt install/);
      expect(body).toMatch(/On Windows/);
    }
  });

  test('"What\'s new" lists the changes in both parts', async () => {
    mockGitLog.mockReturnValue('fix: keep the dock chat\nAdd document library');
    const e = await render();
    expect(e.text).toContain("What's new\n\n   - *fix*: keep the dock chat\n   - Add document library\n");
    expect(e.html).toContain('<li');
    expect(e.html).toContain('Add document library');
  });
});

describe('release email for a pre-release (control)', () => {
  const pre = { preRelease: true, tag: 'v4.3.0-pre.abc1234' };
  test('keeps GitHub links, the test build note and the release page link', async () => {
    const e = await render(pre);
    expect(e.top.headers.subject).toBe('LANA AI Client v4.3.0-pre.abc1234: pre-release for testing');
    expect(e.html).toContain('https://github.com/redroostertech/lana-ai-client/releases/download/v4.3.0-pre.abc1234/LanaAI--genesis--4.3.0-setup.exe');
    expect(e.text).toContain('<https://github.com/redroostertech/lana-ai-client/releases/tag/v4.3.0-pre.abc1234>');
    expect(e.text).toContain('*This is a test build.* Please keep it inside the team.');
    expect(e.text).toContain('is up as a pre-release.');
    expect(e.html).not.toMatch(/releases\.lanaai\.io/);
  });
});

describe('no em or en dashes, arrows, check marks or emoji', () => {
  test.each([
    ['release', {}],
    ['pre-release', { preRelease: true, tag: 'v4.3.0-pre.abc1234' }],
  ])('in the %s email, headers and decoded parts', async (_name, opts) => {
    const e = await render(opts);
    expect(e.raw).not.toMatch(BANNED);
    expect(e.text).not.toMatch(BANNED);
    expect(e.html).not.toMatch(BANNED);
    // Control: the pattern does catch each kind.
    ['a \u2014 b', 'a \u2013 b', 'page \u2192', 'ok \u2713', 'done \u2705'].forEach((s) => expect(s).toMatch(BANNED));
  });

  test.each([
    'cli/lib/utils/email.js',
    'cli/lib/utils/email-html.js',
    'cli/lib/commands/builds.js',
    'scripts/send-release-email.js',
  ])('in the source of %s', (rel) => {
    expect(fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8')).not.toMatch(BANNED);
  });
});

describe('the sender sends the .eml as written', () => {
  test('adds From, Date and Message-ID; keeps the multipart body and part headers', async () => {
    const e = await render();
    const parsed = sender.parseEmailFile(e.out);
    expect(parsed).toMatchObject({ subject: 'LANA AI v4.3.0 is available', to: 'team@example.com' });

    const { message } = sender.buildMessage({ fromName: 'Michael Westbrooks', fromAddr: 'm@example.com', to: 'a@example.com', subject: parsed.subject, email: parsed });
    const sent = parse(message);
    expect(sent.headers).toMatchObject({ from: 'Michael Westbrooks <m@example.com>', to: 'a@example.com', subject: 'LANA AI v4.3.0 is available' });
    expect(sent.headers.date).toBeTruthy();
    expect(sent.headers['message-id']).toMatch(/^<.+@example\.com>$/);
    expect(typeOf(sent)).toBe('multipart/related');
    expect(sent.body).toBe(e.top.body);
  });
});

describe('the release links are the stager\'s keys for the same build', () => {
  test('one source for the names', async () => {
    const dist = path.join(repoRoot, 'dist-build');
    fs.mkdirSync(dist);
    const exe = 'LanaAI--genesis--4.3.0-setup.exe';
    fs.writeFileSync(path.join(dist, exe), 'x');
    fs.writeFileSync(path.join(dist, 'latest.yml'), `version: 4.3.0\nfiles:\n  - url: ${exe}\n    sha512: s\n    size: 1\npath: ${exe}\nsha512: s\n`);
    const key = stage.planRelease(dist, null).copies.find((c) => c.key.endsWith('/' + exe)).key;

    const e = await render({ artifacts: PUBLISHED_430.filter((a) => a.file === exe) });

    expect(e.html).toContain(`href="${stage.publicUrl(key)}"`);
    expect(stage.publicUrl(key)).toBe('https://releases.lanaai.io/client/4.3.0/' + exe);
  });
});
