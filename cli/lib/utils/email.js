'use strict';

const fs = require('fs');
const path = require('path');
const { tryGit } = require('./git');
const credsUtil = require('./credentials');
const { versionKey, publicUrl } = require('../../../scripts/stage-client-release');
const { renderReleaseEmailHtml, releaseEmailContent } = require('./email-html');

// The LANA AI wordmark, inline in the HTML as cid:lanaailogo.
const LOGO_PATH = path.join(__dirname, '..', '..', '..', 'src', 'img', 'logo-dark.png');
const LOGO_CID = 'lanaailogo';

const REPO_OWNER = 'redroostertech';
const REPO_NAME = 'lana-ai-client';

function releaseUrl(tag) {
  return `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/tag/${tag}`;
}

// A release is published at releases.lanaai.io under the stager's layout.
function releaseFileUrl(tag, fileName) {
  return publicUrl(versionKey(tag.replace(/^v/, ''), fileName));
}

// A pre-release's files are uploaded to its GitHub pre-release (builds.js).
function assetUrl(tag, fileName) {
  return `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/download/${tag}/${encodeURIComponent(
    fileName
  )}`;
}

/** Commit subjects since the previous tag, newest first. */
function changelogSince(prevTag, tag, cwd) {
  if (!prevTag) return [];
  const log = tryGit(
    ['log', `${prevTag}..${tag}`, '--pretty=format:%s', '--no-merges'],
    { cwd }
  );
  if (!log) return [];
  return log.split('\n').filter(Boolean);
}

function previousTag(tag, cwd) {
  return tryGit(['describe', '--tags', '--abbrev=0', `${tag}^`], { cwd });
}

/**
 * The plain text part: the same content as the HTML, laid out the way Gmail
 * turns that HTML into text (bold as *word*, links as <url>).
 *
 * @param {object} content  releaseEmailContent's result
 * @returns {string}
 */
function renderReleaseEmailText(content) {
  const inline = (segments) =>
    segments.map((seg) => (typeof seg === 'string' ? seg : seg.strong ? `*${seg.strong}*` : seg.code)).join('');
  const rule = '------------------------------';
  const out = ['[image: Lana AI] Desktop Client', content.heading, '', inline(content.intro), '', 'Download', ''];
  for (const card of content.cards) {
    out.push(card.name, '', card.blurb, card.primary.label, `<${card.primary.url}>`);
    for (const o of card.others) out.push(`or ${o.text}`, `<${o.url}>`);
    out.push('');
  }
  out.push('Installing', '');
  content.installing.forEach((l) => out.push(`*${l.lead}*${l.rest}`));
  out.push('', 'Good to know', '');
  content.notes.forEach((n) => out.push(`*${n.lead}* ${n.rest}`, ''));
  if (content.changes.length) {
    out.push(rule, '', "What's new", '');
    content.changes.forEach((c) => out.push(`   - ${c.area ? `*${c.area}*` : ''}${c.text}`));
    out.push('');
  }
  out.push(rule, '', 'Verify your download', '', inline(content.verifyIntro), '');
  content.checksums.forEach((c) => out.push(c.file, c.sha256, c.size, ''));
  if (content.releasePage) out.push(content.releasePage.text, `<${content.releasePage.url}>`, '');
  out.push(content.reply, '', content.signOff, '');
  return out.join('\n');
}

/** Quoted-printable (RFC 2045): UTF-8 bytes, CRLF line ends, lines of 76 at most. */
function quotedPrintable(text) {
  const hex = (b) => '=' + b.toString(16).toUpperCase().padStart(2, '0');
  return text
    .split('\n')
    .map((line) => {
      const bytes = Buffer.from(line, 'utf8');
      let enc = '';
      bytes.forEach((b, i) => {
        const last = i === bytes.length - 1;
        const plain = (b >= 33 && b <= 126 && b !== 61) || ((b === 32 || b === 9) && !last);
        enc += plain ? String.fromCharCode(b) : hex(b);
      });
      const out = [];
      while (enc.length > 76) {
        let cut = 75;
        // Never split an =XX escape.
        const eq = enc.lastIndexOf('=', cut);
        if (eq > cut - 3) cut = eq;
        out.push(enc.slice(0, cut) + '=');
        enc = enc.slice(cut);
      }
      out.push(enc);
      return out.join('\r\n');
    })
    .join('\r\n');
}

function base64Lines(buf) {
  return buf.toString('base64').replace(/.{1,76}/g, '$&\r\n').trimEnd();
}

/**
 * The release email as a complete message: To, Subject and the MIME body.
 * The sender adds From, Date and Message-ID. Part tree (as in the emails we
 * send): multipart/related [ multipart/alternative [ text/plain, text/html ],
 * image/png logo with Content-ID <lanaailogo> ].
 *
 * @param {object} opts
 * @param {string} opts.to
 * @param {string} opts.subject
 * @param {string} opts.text
 * @param {string} opts.html
 * @param {Buffer} opts.logo
 * @param {string} opts.tag  makes the boundaries unique to this email
 * @returns {string}
 */
function buildReleaseEml({ to, subject, text, html, logo, tag }) {
  const id = tag.replace(/[^A-Za-z0-9]/g, '');
  const related = `lana-related-${id}`;
  const alternative = `lana-alternative-${id}`;
  return [
    `To: ${to}`,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/related; boundary="${related}"`,
    '',
    `--${related}`,
    `Content-Type: multipart/alternative; boundary="${alternative}"`,
    '',
    `--${alternative}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    quotedPrintable(text),
    `--${alternative}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    quotedPrintable(html),
    `--${alternative}--`,
    '',
    `--${related}`,
    'Content-Type: image/png; name="lana-ai.png"',
    'Content-Disposition: attachment; filename="lana-ai.png"',
    'Content-Transfer-Encoding: base64',
    `X-Attachment-Id: ${LOGO_CID}`,
    `Content-ID: <${LOGO_CID}>`,
    '',
    base64Lines(logo),
    `--${related}--`,
    '',
  ].join('\r\n');
}

/**
 * Write the release email to dist/release-email-<tag>.eml, ready for
 * scripts/send-release-email.js.
 *
 * @param {object} opts
 * @param {string} opts.repoRoot
 * @param {string} opts.tag        full git tag, e.g. "v4.0.0" or "v4.0.0-pre.abc1234"
 * @param {Array}  opts.artifacts  { platform, file, sha256, sizeBytes, sizeMB }
 * @param {boolean} [opts.preRelease=false]
 * @returns {Promise<string>}      absolute path of the written email
 */
async function writeReleaseEmail({ repoRoot, tag, artifacts, preRelease = false }) {
  const distDir = path.join(repoRoot, 'dist');
  if (!fs.existsSync(distDir)) fs.mkdirSync(distDir, { recursive: true });
  const outPath = path.join(distDir, `release-email-${tag}.eml`);

  const { values } = credsUtil.load();
  const to = values.RELEASE_EMAIL_TO || '';

  const prev = previousTag(tag, repoRoot);
  const changes = changelogSince(prev, tag, repoRoot);

  const version = tag.replace(/^v/, '');
  const opts = {
    tag,
    version,
    preRelease,
    artifacts: artifacts.map((a) => Object.assign({}, a, {
      url: preRelease ? assetUrl(tag, a.file) : releaseFileUrl(tag, a.file),
    })),
    releaseUrl: preRelease ? releaseUrl(tag) : null,
    changes,
    signOff: 'Michael, Cofounder & CEO',
  };

  const subject = preRelease
    ? `LANA AI Client ${tag}: pre-release for testing`
    : `LANA AI ${tag} is available`;
  const html = renderReleaseEmailHtml(Object.assign({ logoCid: LOGO_CID }, opts));
  const text = renderReleaseEmailText(releaseEmailContent(opts));

  fs.writeFileSync(outPath, buildReleaseEml({ to, subject, text, html, logo: fs.readFileSync(LOGO_PATH), tag }));
  return outPath;
}

module.exports = { writeReleaseEmail, renderReleaseEmailText, buildReleaseEml, releaseUrl, assetUrl };
