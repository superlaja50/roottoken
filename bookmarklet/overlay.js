/*!
 * RootToken bookmarklet — overlay panel source.
 * Bundled together with core.js + collect.js into a single `javascript:` URI by scripts/build.mjs.
 * Expects `RT` (RootTokenCore) and `RTC` (RootTokenCollect) in the enclosing scope.
 */
(function () {
  'use strict';
  var W = window;
  var D = document;
  var existing = W.__ROOTTOKEN_OVERLAY__;
  if (existing && existing.toggle) { existing.toggle(); return; }

  function esc(s) {
    return String(s === undefined || s === null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  var PANEL_CSS = [
    ':host{all:initial}',
    '.rt-panel{box-sizing:border-box;width:min(430px,calc(100vw - 20px));max-height:min(82vh,720px);display:flex;flex-direction:column;',
    'background:#0b1220;color:#e2e8f0;border:1px solid #263244;border-radius:14px;box-shadow:0 24px 60px rgba(2,6,23,.55);',
    'font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,Helvetica,Arial,sans-serif;overflow:hidden}',
    '*{box-sizing:border-box}',
    'header{display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-bottom:1px solid #1e293b;background:#0f172a}',
    '.rt-brand{display:flex;align-items:center;gap:8px;font-weight:700;letter-spacing:-.01em;font-size:14px;color:#f8fafc}',
    '.rt-mark{width:16px;height:16px;border-radius:5px;background:conic-gradient(#3b82f6 0 33%,#f59e0b 0 66%,#10b981 0);display:inline-block}',
    '.rt-sub{font-weight:400;color:#94a3b8;font-size:11px;margin-left:4px}',
    'button{font:inherit;cursor:pointer}',
    '.rt-x{background:transparent;border:0;color:#94a3b8;font-size:20px;line-height:1;padding:2px 6px;border-radius:6px}',
    '.rt-x:hover{background:#1e293b;color:#f8fafc}',
    '.rt-body{padding:12px 14px;overflow:auto;display:flex;flex-direction:column;gap:10px}',
    '.rt-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}',
    '.rt-stat{background:#111c30;border:1px solid #1e293b;border-radius:10px;padding:8px 10px}',
    '.rt-stat b{display:block;font-size:18px;color:#f8fafc;line-height:1.1}',
    '.rt-stat.coll b{color:#fbbf24}',
    '.rt-stat span{font-size:10.5px;text-transform:uppercase;letter-spacing:.06em;color:#94a3b8}',
    '.rt-note{font-size:11.5px;color:#94a3b8;background:#111c30;border:1px solid #1e293b;border-radius:8px;padding:7px 9px}',
    '.rt-note.warn{color:#fcd34d;border-color:#78350f;background:#2a1a06}',
    'h4{margin:0 0 4px;font-size:10.5px;text-transform:uppercase;letter-spacing:.08em;color:#94a3b8;font-weight:700}',
    '.rt-col{border:1px solid #1e293b;border-radius:10px;padding:8px 10px;background:#0f172a}',
    '.rt-col-head{display:flex;align-items:center;gap:8px;margin-bottom:5px;flex-wrap:wrap}',
    '.rt-swatch{width:16px;height:16px;border-radius:4px;border:1px solid rgba(255,255,255,.25);flex:none;display:inline-block}',
    '.rt-hex{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:#f8fafc}',
    '.rt-role{font-size:10px;padding:1px 6px;border-radius:999px;background:#1e293b;color:#bfdbfe;text-transform:uppercase;letter-spacing:.04em}',
    '.rt-role.text{color:#93c5fd;background:#172554}',
    '.rt-role.background{color:#86efac;background:#052e16}',
    '.rt-role.border{color:#fcd34d;background:#451a03}',
    '.rt-role.accent{color:#f0abfc;background:#3b0764}',
    '.rt-role.icon{color:#a5f3fc;background:#083344}',
    '.rt-role.status{color:#fda4af;background:#4c0519}',
    '.rt-col-tokens{display:flex;flex-direction:column;gap:2px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;color:#cbd5e1}',
    '.rt-col-tokens span b{color:#f8fafc;font-weight:600}',
    '.rt-tokens{border:1px solid #1e293b;border-radius:10px;overflow:auto;max-height:170px;background:#0f172a}',
    '.rt-row{display:flex;align-items:center;gap:7px;padding:4px 9px;border-bottom:1px solid #16233a;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px}',
    '.rt-row:last-child{border-bottom:0}',
    '.rt-row .nm{color:#93c5fd;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:46%}',
    '.rt-row .vl{color:#cbd5e1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1}',
    '.rt-actions{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}',
    '.rt-btn{background:#1d4ed8;border:1px solid #2563eb;color:#fff;padding:7px 6px;border-radius:8px;font-size:11.5px;font-weight:600;text-align:center}',
    '.rt-btn:hover{background:#2563eb}',
    '.rt-btn.alt{background:#111c30;border-color:#334155;color:#e2e8f0}',
    '.rt-btn.alt:hover{background:#1e293b}',
    'footer{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 14px;border-top:1px solid #1e293b;background:#0f172a;font-size:11px;color:#94a3b8;min-height:34px}',
    '.rt-status{color:#86efac;font-weight:600}',
    '.rt-empty{padding:14px;text-align:center;color:#94a3b8;font-size:12px}'
  ].join('');

  var src = RTC.fromDocument(D);
  var result = RT.analyze(src);

  var host = D.createElement('div');
  host.id = 'roottoken-overlay-host';
  host.setAttribute('data-roottoken', '1');
  host.style.cssText = 'all:initial;position:fixed;top:14px;right:14px;z-index:2147483647;';
  var shadow;
  try {
    shadow = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
  } catch (e) {
    shadow = host;
  }

  function collisionHtml(g) {
    var roles = g.roles.map(function (r) { return '<span class="rt-role ' + esc(r) + '">' + esc(r) + '</span>'; }).join('');
    var rows = g.tokens.map(function (t) {
      return '<span><b>' + esc(t.name) + '</b> · ' + esc(t.roles.join(', ') || 'unassigned') + ' · ' + esc(t.scopeLabel) + '</span>';
    }).join('');
    return '<div class="rt-col"><div class="rt-col-head"><span class="rt-swatch" style="background:' + esc(g.color) + '"></span>' +
      '<span class="rt-hex">' + esc(g.color) + '</span>' + roles + '</div>' +
      '<div class="rt-col-tokens">' + rows + '</div></div>';
  }

  var tokenRows = result.tokens.slice(0, 220).map(function (t) {
    var sw = t.colorKey ? '<span class="rt-swatch" style="background:' + esc(t.colorKey) + '"></span>' : '';
    return '<div class="rt-row">' + sw + '<span class="nm">' + esc(t.name) + '</span><span class="vl">' + esc(t.value) + '</span></div>';
  }).join('');

  var notes = [];
  if (src.blockedSheets > 0) {
    notes.push('<div class="rt-note warn">' + src.blockedSheets + ' stylesheet(s) blocked by CORS were skipped' +
      (src.blockedList.length ? ' (' + esc(src.blockedList.slice(0, 2).join(', ')) + ')' : '') +
      '. Computed styles were used as a fallback.</div>');
  }
  if (result.warnings.length) {
    notes.push('<div class="rt-note">' + esc(result.warnings.slice(0, 2).join(' ')) + '</div>');
  }
  var collHtml = result.collisions.length
    ? '<div><h4>Role collisions · ' + result.collisions.length + '</h4><div style="display:flex;flex-direction:column;gap:6px">' +
      result.collisions.slice(0, 6).map(collisionHtml).join('') + '</div></div>'
    : '<div class="rt-note">No role collisions found — every shared color keeps a single role.</div>';

  shadow.innerHTML =
    '<style>' + PANEL_CSS + '</style>' +
    '<div class="rt-panel" role="dialog" aria-label="RootToken token extractor">' +
      '<header><div class="rt-brand"><span class="rt-mark"></span> RootToken <span class="rt-sub">' + esc(src.title || src.url || '').slice(0, 42) + '</span></div>' +
      '<button class="rt-x" type="button" title="Close (Esc)" aria-label="Close RootToken panel">×</button></header>' +
      '<div class="rt-body">' +
        '<div class="rt-stats">' +
          '<div class="rt-stat"><b>' + result.stats.tokens + '</b><span>tokens</span></div>' +
          '<div class="rt-stat coll"><b>' + result.stats.collisions + '</b><span>role collisions</span></div>' +
          '<div class="rt-stat"><b>' + result.stats.scopes + '</b><span>scopes</span></div>' +
        '</div>' +
        notes.join('') +
        collHtml +
        (result.tokens.length
          ? '<div><h4>Tokens (names preserved)</h4><div class="rt-tokens">' + tokenRows + '</div></div>'
          : '<div class="rt-empty">No custom properties (--*) found on this page.</div>') +
      '</div>' +
      '<div class="rt-body" style="padding-top:0">' +
        '<div class="rt-actions">' +
          '<button class="rt-btn" type="button" data-fmt="css">Copy CSS vars</button>' +
          '<button class="rt-btn alt" type="button" data-fmt="tailwind">Copy @theme</button>' +
          '<button class="rt-btn alt" type="button" data-fmt="json">Copy JSON</button>' +
        '</div>' +
      '</div>' +
      '<footer><span class="rt-status" aria-live="polite"></span><span>100% local · nothing uploaded</span></footer>' +
    '</div>';

  var statusEl = shadow.querySelector('.rt-status');

  function setStatus(msg) {
    statusEl.textContent = msg;
    if (statusEl.__t) clearTimeout(statusEl.__t);
    statusEl.__t = setTimeout(function () { statusEl.textContent = ''; }, 2600);
  }

  function legacyCopy(text) {
    var ta = D.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    D.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = D.execCommand('copy'); } catch (e) { ok = false; }
    D.body.removeChild(ta);
    return ok;
  }

  function copyText(text, label) {
    var done = function () { setStatus(label + ' copied ✓'); };
    var fail = function () {
      if (legacyCopy(text)) done();
      else setStatus('Copy blocked — select the text manually');
    };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, fail);
        return;
      }
    } catch (e) { /* fall through */ }
    fail();
  }

  function exportText(fmt) {
    if (fmt === 'css') return RT.toCssVariables(result);
    if (fmt === 'tailwind') return RT.toTailwindTheme(result);
    return JSON.stringify(RT.toDesignTokens(result), null, 2);
  }

  shadow.addEventListener('click', function (ev) {
    var t = ev.target;
    while (t && t !== shadow && !(t.getAttribute && t.getAttribute('data-fmt'))) t = t.parentNode;
    if (!t || t === shadow) return;
    var fmt = t.getAttribute('data-fmt');
    var label = fmt === 'css' ? 'CSS variables' : fmt === 'tailwind' ? 'Tailwind @theme' : 'Design Tokens JSON';
    copyText(exportText(fmt), label);
  });

  function onKey(ev) {
    if (ev.key === 'Escape') close();
  }

  function close() {
    if (host.parentNode) host.parentNode.removeChild(host);
    D.removeEventListener('keydown', onKey, true);
    W.__ROOTTOKEN_OVERLAY__.open = false;
  }

  function open() {
    if (!host.parentNode) (D.body || D.documentElement).appendChild(host);
    D.addEventListener('keydown', onKey, true);
    W.__ROOTTOKEN_OVERLAY__.open = true;
  }

  var closeBtn = shadow.querySelector('.rt-x');
  if (closeBtn) closeBtn.addEventListener('click', close);

  W.__ROOTTOKEN_OVERLAY__ = {
    open: false,
    host: host,
    result: result,
    toggle: function () { if (host.parentNode) close(); else open(); },
    close: close
  };
  open();
})();
