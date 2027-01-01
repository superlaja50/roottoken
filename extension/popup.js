/* RootToken MV3 popup — injects core.js + collect.js + collector.js into the active tab via
 * chrome.scripting (activeTab permission only), then renders tokens, collisions and exports locally. */
(function () {
  'use strict';

  var RT = window.RootTokenCore;
  var $ = function (id) { return document.getElementById(id); };

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  var state = { src: null, result: null, fmt: 'css', filter: '' };

  function setStatus(text, isError) {
    var el = $('status');
    el.textContent = text;
    el.className = 'status' + (isError ? ' error' : '');
    el.hidden = false;
    $('main').hidden = true;
    $('warnings').hidden = true;
  }

  function currentExport() {
    if (!state.result) return '';
    if (state.fmt === 'tailwind') return RT.toTailwindTheme(state.result);
    if (state.fmt === 'json') return JSON.stringify(RT.toDesignTokens(state.result), null, 2);
    return RT.toCssVariables(state.result);
  }

  function renderTokens() {
    var r = state.result;
    var q = state.filter.trim().toLowerCase();
    var items = r.tokens.filter(function (t) {
      if (!q) return true;
      return [t.name, t.value, t.resolved || '', t.category, (t.roles || []).join(' '), t.scopeLabel].join(' ').toLowerCase().indexOf(q) !== -1;
    });
    var html = items.slice(0, 400).map(function (t) {
      var sw = t.colorKey
        ? '<span class="sw" style="background:' + esc(t.colorKey) + '"></span>'
        : '<span class="sw" style="background:transparent;border-style:dashed"></span>';
      var rl = t.roleCollision ? '<span class="rl">collision</span>' : '';
      return '<div class="trow' + (t.roleCollision ? ' coll' : '') + '">' + sw +
        '<span class="nm" title="' + esc(t.name) + ' · ' + esc(t.scopeLabel) + '">' + esc(t.name) + '</span>' +
        '<span class="vl">' + esc(t.value) + '</span>' + rl + '</div>';
    }).join('');
    $('tokens').innerHTML = html || '<div class="empty">No custom properties found on this page.</div>';
  }

  function renderCollisions() {
    var r = state.result;
    if (!r.collisions.length) {
      $('collisions').innerHTML = '<div class="empty">No role collisions — every shared color keeps a single role.</div>';
      return;
    }
    $('collisions').innerHTML = r.collisions.map(function (g) {
      var roles = g.roles.map(function (x) { return '<span class="role ' + esc(x) + '">' + esc(x) + '</span>'; }).join('');
      var rows = g.tokens.map(function (t) {
        return '<span><b>' + esc(t.name) + '</b> · ' + esc((t.roles || []).join(', ') || 'unassigned') + ' · ' + esc(t.scopeLabel) + '</span>';
      }).join('');
      return '<div class="col"><div class="col-head"><span class="sw" style="background:' + esc(g.color) + '"></span>' + esc(g.color) + roles + '</div>' +
        '<div class="col-tokens">' + rows + '</div></div>';
    }).join('');
  }

  function renderExport() {
    $('out').textContent = currentExport();
    var btns = document.querySelectorAll('.seg button');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].getAttribute('data-fmt') === state.fmt);
      btns[i].setAttribute('aria-pressed', btns[i].getAttribute('data-fmt') === state.fmt ? 'true' : 'false');
    }
  }

  function render() {
    var r = state.result;
    $('status').hidden = true;
    $('main').hidden = false;

    $('s-tokens').textContent = r.stats.tokens;
    $('s-collisions').textContent = r.stats.collisions;
    $('s-scopes').textContent = r.stats.scopes;
    var badge = $('cbadge');
    badge.textContent = r.collisions.length;
    badge.classList.toggle('hot', r.collisions.length > 0);

    var warn = $('warnings');
    if (r.warnings.length) {
      warn.hidden = false;
      warn.innerHTML = r.warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('');
    } else {
      warn.hidden = true;
    }

    renderTokens();
    renderCollisions();
    renderExport();
    $('page-title').textContent = state.src && state.src.title ? state.src.title : '';
  }

  function setTab(tab) {
    ['tokens', 'collisions', 'export'].forEach(function (t) {
      $('pane-' + t).hidden = t !== tab;
      $('tab-' + t).classList.toggle('active', t === tab);
    });
    if (tab === 'export') renderExport();
  }

  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function copyOut() {
    var text = currentExport();
    var done = function () { $('copied').textContent = 'Copied ✓'; setTimeout(function () { $('copied').textContent = ''; }, 2000); };
    var fail = function () {
      if (legacyCopy(text)) done();
      else $('copied').textContent = 'Copy blocked — select the text manually';
    };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, fail);
        return;
      }
    } catch (e) { /* fall through */ }
    fail();
  }

  function downloadOut() {
    var files = {
      css: ['roottoken-variables.css', 'text/css'],
      tailwind: ['roottoken-tailwind-theme.css', 'text/css'],
      json: ['roottoken-design-tokens.json', 'application/json']
    };
    var f = files[state.fmt];
    var blob = new Blob([currentExport()], { type: f[1] + ';charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = f[0];
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 400);
    $('copied').textContent = 'Downloading ' + f[0] + '…';
  }

  function scan() {
    setStatus('Scanning this page…', false);
    if (!chrome || !chrome.tabs || !chrome.scripting) {
      setStatus('Chrome extension APIs are unavailable.', true);
      return;
    }
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      var tab = tabs && tabs[0];
      if (!tab || tab.id === undefined) {
        setStatus('No active tab found.', true);
        return;
      }
      var url = tab.url || '';
      if (/^(chrome|edge|about|devtools|chrome-extension|view-source):/i.test(url) || /^https:\/\/chromewebstore\.google\.com/i.test(url)) {
        setStatus('Browser internal pages and the Chrome Web Store cannot be scanned. Open a normal website and try again.', true);
        return;
      }
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['core.js', 'collect.js', 'collector.js']
      }, function (results) {
        if (chrome.runtime.lastError) {
          setStatus('Could not scan this page: ' + chrome.runtime.lastError.message, true);
          return;
        }
        var res = results && results.length ? results[results.length - 1].result : null;
        if (!res || res.error) {
          setStatus('Could not read this page: ' + ((res && res.error) || 'no result returned'), true);
          return;
        }
        state.src = res;
        state.result = RT.analyze({
          css: res.css || '',
          computed: res.computed || {},
          blockedSheets: res.blockedSheets || 0,
          blockedList: res.blockedList || []
        });
        render();
      });
    });
  }

  function init() {
    $('rescan').addEventListener('click', scan);
    var tabs = document.querySelectorAll('.tabs button');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].addEventListener('click', function () { setTab(this.getAttribute('data-tab')); });
    }
    var fmts = document.querySelectorAll('.seg button');
    for (var j = 0; j < fmts.length; j++) {
      fmts[j].addEventListener('click', function () {
        state.fmt = this.getAttribute('data-fmt');
        renderExport();
        $('copied').textContent = '';
      });
    }
    $('filter').addEventListener('input', function () {
      state.filter = this.value;
      renderTokens();
    });
    $('copy').addEventListener('click', copyOut);
    $('download').addEventListener('click', downloadOut);
    scan();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
