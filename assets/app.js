/* RootToken web demo app — wires the UI to RootTokenCore / RootTokenCollect / RootTokenPresets. */
(function () {
  'use strict';

  var RT = window.RootTokenCore;
  var RTC = window.RootTokenCollect;
  var PRESETS = window.RootTokenPresets;

  var $ = function (id) { return document.getElementById(id); };

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  var state = {
    result: null,
    rtab: 'tokens',
    wtab: 'extract',
    exportFormat: 'css',
    exportText: '',
    tokenFilter: '',
    diff: null
  };

  var DEFAULT_NOTE = 'Tip: replace the sample with CSS from your own project, or scan this page to see the tokens behind this site.';

  /* ---------------- theme ---------------- */

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('roottoken-theme', theme); } catch (e) { /* storage unavailable */ }
    var btn = $('theme-toggle');
    if (btn) {
      btn.textContent = theme === 'light' ? '☾' : '☀';
      btn.setAttribute('aria-label', theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme');
    }
  }

  function initTheme() {
    var stored = null;
    try { stored = localStorage.getItem('roottoken-theme'); } catch (e) { stored = null; }
    if (stored !== 'light' && stored !== 'dark') stored = 'dark';
    applyTheme(stored);
  }

  /* ---------------- clipboard / download ---------------- */

  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function copyText(text, statusEl, okMsg, failMsg) {
    var done = function () { statusEl.textContent = okMsg || 'Copied ✓'; };
    var fail = function () {
      if (legacyCopy(text)) done();
      else statusEl.textContent = failMsg || 'Copy blocked by the browser — select the text and copy manually.';
    };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, fail);
        return;
      }
    } catch (e) { /* fall through */ }
    fail();
  }

  function downloadText(filename, text, mime) {
    var blob = new Blob([text], { type: mime + ';charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 500);
  }

  /* ---------------- rendering ---------------- */

  function shortScope(label) {
    if (!label) return '';
    return label.length > 34 ? label.slice(0, 32) + '…' : label;
  }

  function renderTokens() {
    var r = state.result;
    var q = state.tokenFilter.trim().toLowerCase();
    var items = r.tokens.filter(function (t) {
      if (!q) return true;
      var hay = [t.name, t.value, t.resolved || '', t.category, (t.roles || []).join(' '), t.scopeLabel].join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });

    var html = items.map(function (t) {
      var roles = (t.roles || []).map(function (role) {
        return '<span class="role-chip ' + esc(role) + '">' + esc(role) + '</span>';
      }).join('');
      var resolved = (t.resolvedDifferent && t.resolved)
        ? '<span class="resolved">→ ' + esc(t.resolved) + '</span>' : '';
      var scope = '<span class="role-chip scope" title="' + esc(t.scopeLabel) + '">' + esc(shortScope(t.scopeLabel)) + '</span>';
      var swatch = t.colorKey
        ? '<span class="swatch" style="background:' + esc(t.colorKey) + '" title="' + esc(t.colorKey) + '"></span>'
        : '<span class="swatch" style="background:transparent;border-style:dashed"></span>';
      return '<div class="token-row' + (t.roleCollision ? ' is-collision' : '') + '" data-token="' + esc(t.name) + '">' +
        swatch +
        '<div class="token-name">' + esc(t.name) + '<span class="cat">' + esc(t.category) + '</span></div>' +
        '<div class="token-value">' + esc(t.value) + resolved + '</div>' +
        '<div class="token-meta">' + roles + scope + '</div>' +
        '</div>';
    }).join('');

    if (!items.length) {
      html = '<div class="empty-state"><strong>No tokens to show</strong>' +
        (r.tokens.length ? 'No token matches “' + esc(state.tokenFilter) + '”.' : 'Paste CSS containing custom properties (<code>--name: value;</code>) and press “Extract tokens”.') +
        '</div>';
    }
    $('token-list').innerHTML = html;
    $('token-count').textContent = items.length + ' of ' + r.tokens.length + ' tokens';
  }

  function renderCollisions() {
    var r = state.result;
    var out = '';
    if (r.collisions.length) {
      out = r.collisions.map(function (g) {
        var roles = g.roles.map(function (role) {
          return '<span class="role-chip ' + esc(role) + '">' + esc(role) + '</span>';
        }).join('');
        var rows = g.tokens.map(function (t) {
          var tr = (t.roles || []).map(function (role) {
            return '<span class="role-chip ' + esc(role) + '">' + esc(role) + '</span>';
          }).join('');
          return '<div class="collision-token"><b>' + esc(t.name) + '</b>' + tr +
            '<span class="scope">' + esc(t.scopeLabel) + '</span></div>';
        }).join('');
        return '<div class="collision-card" data-color="' + esc(g.color) + '">' +
          '<div class="collision-head">' +
            '<span class="swatch" style="background:' + esc(g.color) + '"></span>' +
            '<span class="collision-hex">' + esc(g.color) + '</span>' + roles +
            '<span class="count">' + g.tokens.length + ' token' + (g.tokens.length === 1 ? '' : 's') + ' · ' + g.roles.length + ' roles</span>' +
          '</div>' +
          '<div class="collision-tokens">' + rows + '</div>' +
          '</div>';
      }).join('');
    } else {
      out = '<div class="empty-state"><strong>No role collisions</strong>No single color value is used across more than one role in this CSS.</div>';
    }
    if (r.sharedGroups.length) {
      out += '<p class="collision-note">Also ' + r.sharedGroups.length + ' color value' + (r.sharedGroups.length === 1 ? ' is' : 's are') +
        ' shared by several tokens inside a single role — those are listed under Tokens with a colour swatch, but are not collisions.</p>';
    }
    $('collision-list').innerHTML = out;
  }

  function currentExportText() {
    var r = state.result;
    if (!r) return '';
    if (state.exportFormat === 'tailwind') return RT.toTailwindTheme(r);
    if (state.exportFormat === 'json') return JSON.stringify(RT.toDesignTokens(r), null, 2);
    return RT.toCssVariables(r);
  }

  function renderExport() {
    var text = currentExportText();
    state.exportText = text;
    $('export-output').textContent = text;
    ['css', 'tailwind', 'json'].forEach(function (fmt) {
      var btn = $('export-' + fmt);
      if (!btn) return;
      var active = state.exportFormat === fmt;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function renderResult() {
    var r = state.result;
    if (!r) return;
    $('stat-tokens').textContent = r.stats.tokens;
    $('stat-collisions').textContent = r.stats.collisions;
    $('stat-scopes').textContent = r.stats.scopes;
    var badge = $('collision-badge');
    badge.textContent = r.collisions.length;
    badge.classList.toggle('is-hot', r.collisions.length > 0);

    var warn = $('warnings');
    if (r.warnings && r.warnings.length) {
      warn.hidden = false;
      warn.innerHTML = r.warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('');
    } else {
      warn.hidden = true;
      warn.innerHTML = '';
    }

    renderTokens();
    renderCollisions();
    renderExport();
  }

  /* ---------------- actions ---------------- */

  function setNote(text, cls) {
    var el = $('scan-note');
    el.textContent = text;
    el.className = 'hint' + (cls ? ' ' + cls : '');
  }

  function analyzeText(css) {
    state.result = RT.analyze(css);
    renderResult();
  }

  function applyPreset(id) {
    var preset = PRESETS.presets[id];
    if (!preset) return;
    $('css-input').value = preset.css;
    var chips = document.querySelectorAll('.preset-row .chip');
    for (var i = 0; i < chips.length; i++) {
      chips[i].classList.toggle('is-active', chips[i].getAttribute('data-preset') === id);
    }
    setWtab('extract');
    analyzeText(preset.css);
    setNote('Loaded sample: ' + preset.label + ' — ' + preset.blurb);
  }

  function scanThisPage() {
    var src = RTC.fromDocument(document);
    state.result = RT.analyze(src);
    renderResult();
    var computedCount = Object.keys(src.computed).length;
    var msg = 'Scanned ' + src.readableSheets + ' readable stylesheet(s) and ' + computedCount +
      ' computed custom propert' + (computedCount === 1 ? 'y' : 'ies') + ' on this page → ' +
      state.result.stats.tokens + ' token' + (state.result.stats.tokens === 1 ? '' : 's') + '.';
    var cls = 'ok';
    if (src.blockedSheets > 0) {
      cls = 'warn';
      msg += ' ' + src.blockedSheets + ' stylesheet(s) blocked by CORS were skipped; computed styles were used as a fallback.';
    }
    setNote(msg, cls);
    setWtab('extract');
    setRtab('tokens');
  }

  function runDiff() {
    var before = $('diff-before').value;
    var after = $('diff-after').value;
    var empty = $('diff-empty');
    var list = $('diff-list');

    if (!before.trim() && !after.trim()) {
      $('diff-added-count').textContent = '0';
      $('diff-removed-count').textContent = '0';
      $('diff-changed-count').textContent = '0';
      $('diff-unchanged-count').textContent = '0';
      list.hidden = true;
      list.innerHTML = '';
      empty.hidden = false;
      empty.innerHTML = '<strong>Add some CSS first</strong>Paste a Before snapshot and an After snapshot on the left, then press “Compare snapshots”.';
      return;
    }

    var d = RT.diffCss(before, after);
    state.diff = d;
    $('diff-added-count').textContent = d.summary.added;
    $('diff-removed-count').textContent = d.summary.removed;
    $('diff-changed-count').textContent = d.summary.changed;
    $('diff-unchanged-count').textContent = d.summary.unchanged;

    var rows = [];
    d.changed.forEach(function (t) {
      rows.push('<div class="diff-row changed" data-token="' + esc(t.name) + '"><span class="diff-sign">~</span><div>' +
        '<div class="name">' + esc(t.name) + '<span class="scope">' + esc(t.scope) + '</span></div>' +
        '<div class="vals">' + esc(t.before.value) + ' → ' + esc(t.after.value) + '</div></div></div>');
    });
    d.added.forEach(function (t) {
      rows.push('<div class="diff-row added" data-token="' + esc(t.name) + '"><span class="diff-sign">+</span><div>' +
        '<div class="name">' + esc(t.name) + '<span class="scope">' + esc(t.scope) + '</span></div>' +
        '<div class="vals">' + esc(t.after.value) + '</div></div></div>');
    });
    d.removed.forEach(function (t) {
      rows.push('<div class="diff-row removed" data-token="' + esc(t.name) + '"><span class="diff-sign">−</span><div>' +
        '<div class="name">' + esc(t.name) + '<span class="scope">' + esc(t.scope) + '</span></div>' +
        '<div class="vals">' + esc(t.before.value) + '</div></div></div>');
    });

    if (!rows.length) {
      list.hidden = true;
      list.innerHTML = '';
      empty.hidden = false;
      empty.innerHTML = '<strong>No differences</strong>Both snapshots declare the same tokens with the same values.';
      return;
    }
    empty.hidden = true;
    list.hidden = false;
    list.innerHTML = rows.join('');
  }

  /* ---------------- tabs ---------------- */

  function setWtab(tab) {
    state.wtab = tab;
    var isExtract = tab === 'extract';
    $('wpane-extract').hidden = !isExtract;
    $('wpane-compare').hidden = isExtract;
    $('result-extract').hidden = !isExtract;
    $('result-diff').hidden = isExtract;
    var tabs = document.querySelectorAll('[data-wtab]');
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute('data-wtab') === tab;
      tabs[i].classList.toggle('is-active', on);
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }

  function setRtab(tab) {
    state.rtab = tab;
    ['tokens', 'collisions', 'export'].forEach(function (t) {
      var pane = $('rpane-' + t);
      var btn = $('rtab-' + t);
      var on = t === tab;
      if (pane) pane.hidden = !on;
      if (btn) {
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
      }
    });
    if (tab === 'export') renderExport();
  }

  /* ---------------- bookmarklet wiring ---------------- */

  function initBookmarklet() {
    var uri = window.ROOTTOKEN_BOOKMARKLET || '';
    var link = $('bookmarklet-link');
    var codeArea = $('bookmarklet-code');
    var meta = $('bookmarklet-meta');
    if (!uri) {
      link.setAttribute('href', '#bookmarklet');
      meta.textContent = 'Bookmarklet data not found.';
      return;
    }
    link.setAttribute('href', uri);
    var code = '';
    try { code = decodeURIComponent(uri.slice('javascript:'.length)); } catch (e) { code = uri; }
    codeArea.value = code;
    meta.textContent = 'Built and embedded · ' + code.length.toLocaleString('en-US') + ' characters of JavaScript · ' +
      uri.length.toLocaleString('en-US') + '-character bookmark URL · works offline';

    $('btn-copy-bookmarklet-code').addEventListener('click', function () {
      copyText(codeArea.value, $('bookmarklet-copy-status'), 'Copied — paste it into the DevTools console ✓');
    });
  }

  /* ---------------- init ---------------- */

  function init() {
    initTheme();

    $('theme-toggle').addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      applyTheme(next);
    });

    // workspace tabs
    var wtabs = document.querySelectorAll('[data-wtab]');
    for (var i = 0; i < wtabs.length; i++) {
      wtabs[i].addEventListener('click', function () { setWtab(this.getAttribute('data-wtab')); });
    }
    var rtabs = document.querySelectorAll('[data-rtab]');
    for (var j = 0; j < rtabs.length; j++) {
      rtabs[j].addEventListener('click', function () { setRtab(this.getAttribute('data-rtab')); });
    }

    // presets
    var chips = document.querySelectorAll('.preset-row .chip');
    for (var k = 0; k < chips.length; k++) {
      chips[k].addEventListener('click', function () { applyPreset(this.getAttribute('data-preset')); });
    }

    $('btn-extract').addEventListener('click', function () {
      analyzeText($('css-input').value);
      setNote('Extracted ' + state.result.stats.tokens + ' token' + (state.result.stats.tokens === 1 ? '' : 's') + ' from the pasted CSS.',
        state.result.tokens.length ? 'ok' : 'warn');
    });

    $('btn-scan-page').addEventListener('click', scanThisPage);

    $('btn-clear').addEventListener('click', function () {
      $('css-input').value = '';
      var all = document.querySelectorAll('.preset-row .chip');
      for (var x = 0; x < all.length; x++) all[x].classList.remove('is-active');
      analyzeText('');
      setNote(DEFAULT_NOTE);
      $('css-input').focus();
    });

    $('token-filter').addEventListener('input', function () {
      state.tokenFilter = this.value;
      renderTokens();
    });

    $('btn-copy-export').addEventListener('click', function () {
      copyText(state.exportText, $('copy-status'), 'Copied to clipboard ✓');
    });

    $('btn-download-export').addEventListener('click', function () {
      var files = {
        css: ['roottoken-variables.css', 'text/css'],
        tailwind: ['roottoken-tailwind-theme.css', 'text/css'],
        json: ['roottoken-design-tokens.json', 'application/json']
      };
      var f = files[state.exportFormat];
      downloadText(f[0], state.exportText, f[1]);
      $('copy-status').textContent = 'Downloading ' + f[0] + '…';
    });

    ['css', 'tailwind', 'json'].forEach(function (fmt) {
      $('export-' + fmt).addEventListener('click', function () {
        state.exportFormat = fmt;
        renderExport();
        $('copy-status').textContent = '';
      });
    });

    $('btn-diff').addEventListener('click', runDiff);
    $('btn-diff-clear').addEventListener('click', function () {
      $('diff-before').value = '';
      $('diff-after').value = '';
      runDiff();
    });

    initBookmarklet();
    applyPreset('saas');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // read-only hook for debugging / automated checks
  window.__ROOTTOKEN_APP__ = {
    state: state,
    analyzeText: analyzeText,
    runDiff: runDiff,
    scanThisPage: scanThisPage
  };
})();
