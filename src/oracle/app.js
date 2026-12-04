/*
 * LANA Oracle page controller. Presentation and wiring only. The app switcher
 * shows this page only when discovery lists lana-oracle in the firm's
 * enabled_apps; Oracle itself refuses a firm without the add-on, and the
 * backend (POST /api/v1/oracle/search) answers that as 403
 * ORACLE_NOT_ENABLED. js/shared/oracle-view.js shapes the answer.
 */
(function () {
  'use strict';

  var View = window.OracleView;
  var els = {
    form: document.getElementById('oracle-form'),
    query: document.getElementById('oracle-query'),
    jurisdictions: document.getElementById('oracle-jurisdictions'),
    submit: document.getElementById('oracle-submit'),
    status: document.getElementById('oracle-status'),
    notes: document.getElementById('oracle-notes'),
    empty: document.getElementById('oracle-empty'),
    results: document.getElementById('oracle-results')
  };
  if (!View || !els.form) return;

  var busy = false;

  els.jurisdictions.options = View.JURISDICTIONS;
  els.jurisdictions.value = ['US'];

  function setStatus(text) {
    els.status.textContent = text || '';
  }

  function showEmpty(message) {
    els.empty.setAttribute('message', message || '');
    els.empty.classList.toggle('oracle-hidden', !message);
  }

  function clearResults() {
    els.results.replaceChildren();
    els.notes.replaceChildren();
    showEmpty('');
  }

  function renderResult(item) {
    var li = document.createElement('li');
    li.className = 'oracle-result';

    var head = document.createElement('div');
    head.className = 'oracle-result-head';
    var heading = item.href ? document.createElement('a') : document.createElement('span');
    heading.className = 'oracle-result-citation';
    heading.textContent = item.heading;
    if (item.href) {
      heading.href = item.href;
      heading.target = '_blank';
      heading.rel = 'noopener noreferrer';
    }
    head.appendChild(heading);
    var badge = document.createElement('lex-badge');
    badge.textContent = item.jurisdiction;
    head.appendChild(badge);
    if (item.status) {
      var status = document.createElement('lex-badge');
      status.setAttribute('variant', 'warning');
      status.textContent = item.status;
      head.appendChild(status);
    }
    li.appendChild(head);

    if (item.title) {
      var title = document.createElement('p');
      title.className = 'oracle-result-title';
      title.textContent = item.title;
      li.appendChild(title);
    }
    item.excerpts.forEach(function (text) {
      var quote = document.createElement('blockquote');
      quote.className = 'oracle-result-excerpt';
      quote.textContent = text;
      li.appendChild(quote);
    });
    return li;
  }

  function render(data) {
    var view = View.toResultsView(data);
    view.notes.forEach(function (text) {
      var li = document.createElement('li');
      li.textContent = text;
      els.notes.appendChild(li);
    });
    view.results.forEach(function (item) { els.results.appendChild(renderResult(item)); });
    showEmpty(view.empty);
  }

  async function search(event) {
    if (event) event.preventDefault();
    if (busy) return;
    var request = View.buildSearchRequest(els.query.value, els.jurisdictions.value);
    if (request.error) {
      setStatus(request.error);
      return;
    }
    busy = true;
    els.submit.setAttribute('loading', '');
    clearResults();
    setStatus('Searching...');
    try {
      var resp = await window.api.post('/api/v1/oracle/search', request.body);
      setStatus('');
      render(resp && resp.data ? resp.data : resp);
    } catch (error) {
      setStatus(View.errorMessage(error));
    } finally {
      busy = false;
      els.submit.removeAttribute('loading');
    }
  }

  els.form.addEventListener('submit', search);
  els.submit.addEventListener('click', search);
})();
