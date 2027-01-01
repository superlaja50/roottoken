/*!
 * RootToken page collector — reads the current document's stylesheets and computed `:root`
 * custom properties. Shared by the bookmarklet, the web demo's live scan and the MV3 extension.
 * Never sends anything anywhere: everything stays in the page.
 */
(function (root, factory) {
  if (typeof module === 'object' && module && typeof module.exports === 'object') {
    module.exports = factory();
  } else {
    root.RootTokenCollect = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function rulesToCss(rules) {
    var out = [];
    for (var i = 0; i < rules.length; i++) {
      try { out.push(rules[i].cssText); } catch (e) { /* skip unreadable rule */ }
    }
    return out.join('\n');
  }

  /**
   * Collect CSS text + computed custom properties from a document.
   * Cross-origin stylesheets that throw a SecurityError are counted (blockedSheets) instead of failing.
   */
  function fromDocument(doc) {
    var view = (doc && doc.defaultView) || (typeof window !== 'undefined' ? window : null);
    doc = doc || (typeof document !== 'undefined' ? document : null);
    var parts = [];
    var blockedList = [];
    var blocked = 0;
    var readableSheets = 0;
    var sheets = [];

    if (doc) {
      try { sheets = Array.prototype.slice.call(doc.styleSheets || []); } catch (e) { sheets = []; }
      try {
        if (doc.adoptedStyleSheets && doc.adoptedStyleSheets.length) {
          sheets = sheets.concat(Array.prototype.slice.call(doc.adoptedStyleSheets));
        }
      } catch (e2) { /* ignore adopted sheets */ }
    }

    for (var i = 0; i < sheets.length; i++) {
      var sheet = sheets[i];
      try {
        var rules = sheet.cssRules;
        if (!rules) continue;
        readableSheets++;
        parts.push(rulesToCss(rules));
      } catch (e) {
        blocked++;
        var href = '';
        try { href = sheet.href || 'inline <style>'; } catch (e3) { href = 'stylesheet'; }
        blockedList.push(href);
      }
    }

    var computed = {};
    if (doc && view) {
      try {
        var cs = view.getComputedStyle(doc.documentElement);
        for (var k = 0; k < cs.length; k++) {
          var prop = cs[k];
          if (prop && prop.charAt(0) === '-' && prop.charAt(1) === '-') {
            var v = cs.getPropertyValue(prop);
            if (v && v.trim()) computed[prop] = v.trim();
          }
        }
      } catch (e4) { /* computed style unavailable */ }
    }

    var inlineCount = 0;
    try {
      inlineCount = doc ? doc.querySelectorAll('[style*="--"]').length : 0;
    } catch (e5) { inlineCount = 0; }

    return {
      css: parts.join('\n'),
      computed: computed,
      blockedSheets: blocked,
      blockedList: blockedList,
      readableSheets: readableSheets,
      inlineStyleNodes: inlineCount,
      title: doc && doc.title ? doc.title : '',
      url: view && view.location ? String(view.location.href) : ''
    };
  }

  return { fromDocument: fromDocument, rulesToCss: rulesToCss };
});
