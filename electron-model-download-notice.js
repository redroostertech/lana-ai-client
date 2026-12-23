/**
 * A system notification when the local AI's download finishes or stops, so the person does not
 * have to keep Settings open to know (Settings > Capabilities shows the progress itself).
 * Fed every first-launch setup status (electron-first-launch.js onStatus). Only a real download
 * is announced: a launch that finds every file in place, or a pause (the person turned the AI
 * off), says nothing.
 */

/**
 * @param {Object} deps
 * @param {Function} deps.notify - ({ kind: 'ready'|'failed', title, body }) => void
 */
function createDownloadNotice({ notify }) {
  let downloading = false;
  let kinds = new Set();

  function observe(status) {
    const phase = status && status.phase;
    if (phase === 'downloading' && Number(status.totalBytes) > 0) {
      downloading = true;
      if (status.current && status.current.kind) {kinds.add(status.current.kind);}
      return;
    }
    if (!downloading) {return;}
    if (phase === 'downloading') {return;}
    if (phase === 'ready') {
      const aiDownloaded = [...kinds].some((kind) => kind !== 'docling');
      notify(aiDownloaded
        ? { kind: 'ready', title: "LANA's AI is ready on this computer", body: 'The download finished. LANA can now answer here, even offline.' }
        : { kind: 'ready', title: 'Document reading is ready on this computer', body: 'The download finished.' });
    } else if (phase === 'failed') {
      notify({ kind: 'failed', title: "LANA's AI download stopped", body: 'Open Settings to try again.' });
    } else if (phase !== 'paused' && phase !== 'idle') {
      return;
    }
    downloading = false;
    kinds = new Set();
  }

  return { observe };
}

module.exports = { createDownloadNotice };
