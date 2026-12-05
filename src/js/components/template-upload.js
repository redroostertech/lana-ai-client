/**
 * "Upload templates": add up to 50 Word (.docx) templates to a matter in one
 * step (POST /api/v1/storage/files/upload with is_template=true). Each file
 * gets its own plain-words result:
 *   - added as a template (admins also see "Needs setup" next steps)
 *   - already on this matter (same file bytes; it is now a template too)
 *   - saved as an ordinary file, with the reason (and any unreadable tags)
 * One bad file never stops the others. "Share with the whole firm"
 * (access_scope organization) shows to org admins and system admins only;
 * everyone else uploads with the matter's default sharing.
 *
 *   LanaTemplateUpload.open({ api, matterId, isAdmin, onDone(results), onSetup(documentId, filename) })
 *   LanaTemplateUpload.resultRows(response) / summaryText(rows) / errorText(error)
 */
(function (global) {
  'use strict';

  var MAX_FILES = 50;

  function esc(value) {
    return String(value === null || value === undefined ? '' : value)
      .split('&').join('&amp;').split('<').join('&lt;').split('>').join('&gt;')
      .split('"').join('&quot;').split("'").join('&#39;');
  }

  function isDocx(file) { return /\.docx$/i.test(String(file && file.name || '')); }

  // [{ tag, why }]: the tag as written, and the server's explanation if any.
  function tagText(tags) {
    return (Array.isArray(tags) ? tags : []).map(function (t) {
      if (t && typeof t === 'object') return { tag: String(t.tag || t.raw || t.name || ''), why: String(t.explanation || '') };
      return { tag: String(t || ''), why: '' };
    }).filter(function (t) { return t.tag; });
  }

  var REASONS = {
    TEMPLATE_NOT_DOCX: 'Only Word (.docx) files can be templates.',
    TEMPLATE_TAGS_UNREADABLE: "LANA couldn't read some {{ }} tags. Fix them in Word, then upload it again.",
    VALIDATION_ERROR: "This file can't be a template.",
    TEMPLATE_MARK_FAILED: "Something went wrong setting it up as a template. Try again later.",
  };

  /** One row per file: { filename, documentId, state, title, detail, tags[] }. */
  function resultRows(response) {
    var results = response && Array.isArray(response.results) ? response.results : [];
    return results.map(function (r) {
      var row = { filename: r.filename || 'File', documentId: r.document_id || r.file_id || '', tags: [], detail: '' };
      var duplicate = r.status === 'duplicate' || r.already_in_matter === true;
      if (r.is_template === true) {
        row.state = duplicate ? 'duplicate' : 'added';
        row.title = duplicate ? 'Already on this matter. It is now a template.' : 'Added as a template.';
        var fill = r.contact_fill;
        if (fill && fill.readable === false) {
          row.detail = String(fill.message || 'Contact fill cannot use some of its tags.');
          row.tags = tagText(fill.unreadable_tags);
          // Michael: a note that doesn't affect letters stays quiet. Only
          // level 'warning' is shown as a problem.
          row.quiet = fill.level !== 'warning';
        }
        return row;
      }
      var error = r.error && typeof r.error === 'object' ? r.error : null;
      if (error) {
        row.state = 'ordinary';
        row.title = duplicate ? 'Already on this matter, but not a template.' : 'Saved as an ordinary file, not a template.';
        row.detail = REASONS[error.code] || String(error.message || '');
        if (error.code === 'VALIDATION_ERROR' && error.message) row.detail = String(error.message);
        row.tags = tagText(error.details && error.details.tags);
        return row;
      }
      if (duplicate) {
        row.state = 'duplicate';
        row.title = 'Already on this matter.';
        return row;
      }
      row.state = r.status === 'failed' ? 'failed' : 'ordinary';
      row.title = r.status === 'failed' ? "Couldn't upload this file." : 'Saved as an ordinary file, not a template.';
      return row;
    });
  }

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  /** "4 templates added · 1 already on this matter · 1 saved as an ordinary file". */
  function summaryText(rows) {
    var count = { added: 0, duplicate: 0, ordinary: 0, failed: 0 };
    rows.forEach(function (r) { count[r.state] = (count[r.state] || 0) + 1; });
    var parts = [];
    if (count.added) parts.push(plural(count.added, 'template added', 'templates added'));
    if (count.duplicate) parts.push(count.duplicate + ' already on this matter');
    if (count.ordinary) parts.push(plural(count.ordinary, 'saved as an ordinary file', 'saved as ordinary files'));
    if (count.failed) parts.push(plural(count.failed, "file couldn't be uploaded", "files couldn't be uploaded"));
    return parts.join(' · ') || 'Nothing was uploaded.';
  }

  /** Refusals before anything is stored (nothing was uploaded). */
  function errorText(error) {
    var status = error && error.status;
    var body = error && error.data && typeof error.data === 'object' ? error.data : {};
    var inner = body.error && typeof body.error === 'object' ? body.error : {};
    var code = String((error && error.code) || inner.code || body.code || '');
    var detail = String(inner.message || body.detail || (error && error.message) || '');
    if (code === 'ORGANIZATION_SCOPE_ADMIN_REQUIRED') return 'Only admins can share templates with the whole firm. Nothing was uploaded.';
    if (status === 403) return "You don't have access to add templates to this matter. Nothing was uploaded.";
    if (status === 413) return 'One of the files is too large to upload. Nothing was uploaded.';
    if (code === 'LIMIT_UNEXPECTED_FILE') return "The files couldn't be uploaded. Try again; if it keeps happening, tell support.";
    return detail ? detail : 'Something went wrong. Nothing was uploaded.';
  }

  /** Files to send and files left out (not .docx, or over the limit). */
  function pickFiles(fileList) {
    var all = Array.prototype.slice.call(fileList || []);
    var docx = all.filter(isDocx);
    return { send: docx.slice(0, MAX_FILES), notDocx: all.filter(function (f) { return !isDocx(f); }), overLimit: Math.max(0, docx.length - MAX_FILES) };
  }

  var STATE_LABEL = { added: 'Template', duplicate: 'Already here', ordinary: 'Ordinary file', failed: 'Not uploaded' };

  // canSetup: the page passed onSetup, so the row offers setup right here
  // instead of sending the person to find the file and its menu.
  function rowHtml(row, isAdmin, canSetup) {
    var next = '';
    if (isAdmin && row.state === 'added') {
      next = canSetup && row.documentId
        ? '<div class="tu-row__next"><p>Needs setup before it can draft letters.</p>'
          + '<lex-btn type="button" variant="secondary" size="sm" data-tu-setup="' + esc(row.documentId) + '" data-tu-setup-name="' + esc(row.filename) + '">Set up as engagement letter</lex-btn></div>'
        : '<p class="tu-row__next">Needs setup before it can draft letters: open it and choose Set up as engagement letter.</p>';
    }
    return '<li class="tu-row tu-row--' + esc(row.state) + '">'
      + '<div class="tu-row__head"><span class="tu-badge tu-badge--' + esc(row.state) + '">' + esc(STATE_LABEL[row.state] || '') + '</span>'
      + '<span class="tu-row__name">' + esc(row.filename) + '</span></div>'
      + '<p class="tu-row__title">' + esc(row.title) + '</p>'
      + (row.detail && row.quiet
        // A quiet note does not affect letters; its tag list comes from the contact
        // fill's own {name} reader, which cuts {{ }} tags into fragments, so it is not shown.
        ? '<details class="tu-row__quiet"><summary>Note about contact fill</summary><p class="tu-row__detail">' + esc(row.detail) + '</p></details>'
        : '')
      + (row.detail && !row.quiet ? '<p class="tu-row__detail">' + esc(row.detail) + '</p>' : '')
      + (row.tags.length && !row.quiet ? '<ul class="tu-row__tags">' + row.tags.slice(0, 12).map(function (t) { return '<li><code>' + esc(t.tag) + '</code>' + (t.why ? ' <span>' + esc(t.why) + '</span>' : '') + '</li>'; }).join('') + '</ul>' : '')
      + next + '</li>';
  }

  function chosenHtml(picked) {
    if (!picked.send.length && !picked.notDocx.length) return '<p class="tu-muted">No files chosen yet.</p>';
    var notes = [];
    if (picked.notDocx.length) notes.push(plural(picked.notDocx.length, 'file is', 'files are') + " not Word (.docx) and won't be uploaded: " + picked.notDocx.map(function (f) { return f.name; }).join(', ') + '.');
    if (picked.overLimit) notes.push('Only the first ' + MAX_FILES + ' files will be uploaded. Upload the other ' + picked.overLimit + ' next.');
    return '<p class="tu-count">' + plural(picked.send.length, 'template', 'templates') + ' ready to upload</p>'
      + '<ul class="tu-chosen">' + picked.send.map(function (f) { return '<li>' + esc(f.name) + '</li>'; }).join('') + '</ul>'
      + notes.map(function (n) { return '<p class="tu-note">' + esc(n) + '</p>'; }).join('');
  }

  function open(opts) {
    var o = opts || {};
    var doc = global.document;
    if (!doc || !o.api || typeof o.api.uploadDocuments !== 'function') return null;
    var picked = pickFiles([]);
    var busy = false;
    var done = false;

    var modal = doc.createElement('lex-modal');
    modal.setAttribute('heading', 'Upload templates');
    modal.setAttribute('size', 'md');
    modal.setAttribute('data-testid', 'template-upload-modal');
    modal.setAttribute('footer-content',
      '<lex-btn type="button" variant="secondary" data-tu-cancel>Cancel</lex-btn>'
      + '<lex-btn type="button" variant="primary" data-tu-upload>Upload</lex-btn>');
    modal.innerHTML = '<div class="tu-body">'
      + '<p class="tu-intro">Add Word (.docx) templates to this matter, up to ' + MAX_FILES + ' at a time. Use {{ }} tags for the parts LANA fills in, such as {{client_full_name}}.</p>'
      + '<label class="tu-pick"><input type="file" multiple accept=".docx" data-tu-input hidden><lex-btn variant="secondary" size="sm" data-tu-choose>Choose files</lex-btn></label>'
      + '<div data-tu-chosen>' + chosenHtml(picked) + '</div>'
      + (o.isAdmin
        ? '<label class="tu-share"><input type="checkbox" data-tu-share> <span><strong>Share with the whole firm</strong><br><span class="tu-muted">Everyone at the firm can draft from these templates. Leave unchecked to keep them with this matter\'s team.</span></span></label>'
        : '')
      + '<p class="tu-message" role="status" data-tu-message></p>'
      + '<div data-tu-results></div>'
      + '</div>';
    doc.body.appendChild(modal);

    var input = modal.querySelector('[data-tu-input]');
    var chosen = modal.querySelector('[data-tu-chosen]');
    var message = modal.querySelector('[data-tu-message]');
    var resultsHost = modal.querySelector('[data-tu-results]');

    function uploadBtn() { return modal.querySelector('[data-tu-upload]'); }

    function setMessage(text, isError) {
      message.textContent = text || '';
      message.className = 'tu-message' + (isError ? ' tu-message--error' : '');
      message.setAttribute('role', isError ? 'alert' : 'status');
    }

    function close() {
      modal.open = false;
      if (modal.parentNode) modal.parentNode.removeChild(modal);
    }

    function choose(files) {
      picked = pickFiles(files);
      chosen.innerHTML = chosenHtml(picked);
      setMessage('');
    }

    async function upload() {
      if (busy) return;
      if (done) { close(); return; }
      if (!picked.send.length) { setMessage('Choose at least one Word (.docx) file.', true); return; }
      busy = true;
      var btn = uploadBtn();
      if (btn) { btn.setAttribute('loading', ''); btn.setAttribute('disabled', ''); }
      setMessage('Uploading ' + plural(picked.send.length, 'template', 'templates') + '...');
      var share = modal.querySelector('[data-tu-share]');
      try {
        var response = await o.api.uploadDocuments(picked.send, o.matterId, null, {
          isTemplate: true,
          accessScope: o.isAdmin && share && share.checked ? 'organization' : undefined
        });
        var rows = resultRows(response);
        done = true;
        setMessage(summaryText(rows));
        resultsHost.innerHTML = '<ul class="tu-results">' + rows.map(function (r) { return rowHtml(r, !!o.isAdmin, typeof o.onSetup === 'function'); }).join('') + '</ul>';
        chosen.innerHTML = '';
        var pick = modal.querySelector('.tu-pick');
        if (pick) pick.hidden = true;
        var shareBox = modal.querySelector('.tu-share');
        if (shareBox) shareBox.hidden = true;
        // footer-content only applies to lex-modal's first render.
        var doneFooter = '<lex-btn type="button" variant="primary" data-tu-upload>Done</lex-btn>';
        if (typeof modal.setFooterContent === 'function') modal.setFooterContent(doneFooter);
        else modal.setAttribute('footer-content', doneFooter);
        btn = null;
        if (typeof o.onDone === 'function') o.onDone(rows);
      } catch (error) {
        setMessage(errorText(error), true);
      }
      busy = false;
      if (btn) { btn.removeAttribute('loading'); btn.removeAttribute('disabled'); }
    }

    modal.addEventListener('click', function (event) {
      var t = event.target && event.target.closest ? event.target : null;
      if (!t) return;
      if (t.closest('[data-tu-choose]')) { input.click(); return; }
      if (t.closest('[data-tu-upload]')) { upload(); return; }
      var setup = t.closest('[data-tu-setup]');
      if (setup && typeof o.onSetup === 'function') {
        close();
        o.onSetup(setup.getAttribute('data-tu-setup'), setup.getAttribute('data-tu-setup-name') || '');
        return;
      }
      if (t.closest('[data-tu-cancel]')) close();
    });
    input.addEventListener('change', function () { choose(input.files); });
    modal.addEventListener('dragover', function (e) { e.preventDefault(); });
    modal.addEventListener('drop', function (e) {
      e.preventDefault();
      if (!done && e.dataTransfer && e.dataTransfer.files) choose(e.dataTransfer.files);
    });
    modal.addEventListener('close', function () { if (modal.parentNode) modal.parentNode.removeChild(modal); });
    modal.open = true;
    return { modal: modal, choose: choose, upload: upload, close: close };
  }

  var api = { open: open, resultRows: resultRows, summaryText: summaryText, errorText: errorText, pickFiles: pickFiles, MAX_FILES: MAX_FILES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.LanaTemplateUpload = api;
})(typeof window !== 'undefined' ? window : globalThis);
