/*!
 * RootToken core — shared by the web demo, the bookmarklet and the MV3 extension.
 * Pure functions only: no DOM access, no network, no tracking. Runs in browsers and Node.
 *
 * What it does:
 *   1. parseCss(css)            -> keeps original `--custom-property` names, values and scopes
 *   2. analyze(css | sources)   -> classifies tokens, infers text/background/border/accent roles,
 *                                  groups colors and flags role collisions
 *   3. toCssVariables(result)   -> CSS Custom Properties export (scopes preserved)
 *   4. toTailwindTheme(result)  -> Tailwind CSS v4 `@theme { ... }` export
 *   5. toDesignTokens(result)   -> W3C Design Tokens (DTCG) JSON with role/scope extensions
 *   6. diffCss(a, b)            -> added / removed / changed tokens between two snapshots
 */
(function (root, factory) {
  if (typeof module === 'object' && module && typeof module.exports === 'object') {
    module.exports = factory();
  } else {
    root.RootTokenCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = '1.0.0';

  /* ------------------------------------------------------------------ *
   *  Color normalisation
   * ------------------------------------------------------------------ */

  var NAMED_COLORS = {
    transparent: '#00000000', black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000',
    blue: '#0000ff', yellow: '#ffff00', orange: '#ffa500', purple: '#800080', pink: '#ffc0cb',
    gray: '#808080', grey: '#808080', silver: '#c0c0c0', navy: '#000080', teal: '#008080',
    olive: '#808000', maroon: '#800000', lime: '#00ff00', aqua: '#00ffff', cyan: '#00ffff',
    fuchsia: '#ff00ff', magenta: '#ff00ff', rebeccapurple: '#663399', indigo: '#4b0082',
    gold: '#ffd700', coral: '#ff7f50', crimson: '#dc143c', tomato: '#ff6347', steelblue: '#4682b4',
    slategray: '#708090', slategrey: '#708090', darkslategray: '#2f4f4f', whitesmoke: '#f5f5f5',
    gainsboro: '#dcdcdc', lightgray: '#d3d3d3', lightgrey: '#d3d3d3', darkgray: '#a9a9a9',
    darkgrey: '#a9a9a9', dimgray: '#696969', dimgrey: '#696969', ivory: '#fffff0', beige: '#f5f5dc',
    khaki: '#f0e68c', salmon: '#fa8072', orchid: '#da70d6', violet: '#ee82ee', plum: '#dda0dd',
    tan: '#d2b48c', brown: '#a52a2a', chocolate: '#d2691e', firebrick: '#b22222', darkred: '#8b0000',
    darkgreen: '#006400', darkblue: '#00008b', lightblue: '#add8e6', lightgreen: '#90ee90',
    dodgerblue: '#1e90ff', royalblue: '#4169e1', skyblue: '#87ceeb', seagreen: '#2e8b57',
    forestgreen: '#228b22', ghostwhite: '#f8f8ff', lavender: '#e6e6fa', linen: '#faf0e6'
  };

  function clampByte(n) {
    n = Math.round(Number(n));
    if (!isFinite(n)) n = 0;
    return Math.max(0, Math.min(255, n));
  }

  function hex2(n) {
    var s = clampByte(n).toString(16);
    return s.length < 2 ? '0' + s : s;
  }

  function packRGBA(r, g, b, a) {
    var hex = '#' + hex2(r) + hex2(g) + hex2(b);
    if (a === undefined || a === null || a >= 0.999) return hex;
    return hex + hex2(a * 255);
  }

  function parseAlpha(part) {
    if (part === undefined || part === null || part === '') return 1;
    part = String(part).trim();
    if (part.charAt(part.length - 1) === '%') return Math.max(0, Math.min(1, parseFloat(part) / 100));
    var n = parseFloat(part);
    return isNaN(n) ? 1 : Math.max(0, Math.min(1, n));
  }

  function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360;
    s = Math.max(0, Math.min(1, s));
    l = Math.max(0, Math.min(1, l));
    var r, g, b;
    if (s === 0) {
      r = g = b = l;
    } else {
      var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      var p = 2 * l - q;
      var hue = function (t) {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
      };
      r = hue(h + 1 / 3);
      g = hue(h);
      b = hue(h - 1 / 3);
    }
    return [r * 255, g * 255, b * 255];
  }

  /**
   * Normalise a CSS color value to lowercase #rrggbb (or #rrggbbaa when translucent).
   * Returns null when the value is not a plain color (var(), color-mix(), gradients, ...).
   */
  function normalizeColor(raw) {
    if (raw === null || raw === undefined) return null;
    var v = String(raw).trim().toLowerCase();
    if (!v) return null;

    if (Object.prototype.hasOwnProperty.call(NAMED_COLORS, v)) return NAMED_COLORS[v];

    if (v.charAt(0) === '#') {
      var h = v.slice(1);
      if (!/^[0-9a-f]+$/.test(h)) return null;
      if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
      else if (h.length === 4) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2) + h.charAt(3) + h.charAt(3);
      if (h.length === 6) return '#' + h;
      if (h.length === 8) return h.slice(6) === 'ff' ? '#' + h.slice(0, 6) : '#' + h;
      return null;
    }

    var m = /^rgba?\(([^)]+)\)$/.exec(v);
    if (m) {
      var body = m[1].trim();
      var alphaPart = null;
      var slash = body.split('/');
      if (slash.length === 2) {
        body = slash[0].trim();
        alphaPart = slash[1].trim();
      }
      var comps = body.split(/[\s,]+/).filter(function (s) { return s !== ''; });
      if (comps.length < 3) return null;
      if (comps.length >= 4 && alphaPart === null) alphaPart = comps[3];
      var ch = comps.slice(0, 3).map(function (c) {
        if (c.charAt(c.length - 1) === '%') return parseFloat(c) * 2.55;
        return parseFloat(c);
      });
      if (ch.some(isNaN)) return null;
      return packRGBA(ch[0], ch[1], ch[2], parseAlpha(alphaPart));
    }

    m = /^hsla?\(([^)]+)\)$/.exec(v);
    if (m) {
      var hbody = m[1].trim();
      var hAlpha = null;
      var hsl = hbody.split('/');
      if (hsl.length === 2) {
        hbody = hsl[0].trim();
        hAlpha = hsl[1].trim();
      }
      var hc = hbody.split(/[\s,]+/).filter(function (s) { return s !== ''; });
      if (hc.length < 3) return null;
      if (hc.length >= 4 && hAlpha === null) hAlpha = hc[3];
      var hueVal = parseFloat(hc[0]);
      if (/turn$/.test(hc[0])) hueVal *= 360;
      else if (/rad$/.test(hc[0])) hueVal = hueVal * 180 / Math.PI;
      else if (/grad$/.test(hc[0])) hueVal = hueVal * 0.9;
      var sat = parseFloat(hc[1]) / (hc[1].charAt(hc[1].length - 1) === '%' ? 100 : 1);
      var lig = parseFloat(hc[2]) / (hc[2].charAt(hc[2].length - 1) === '%' ? 100 : 1);
      if (isNaN(hueVal) || isNaN(sat) || isNaN(lig)) return null;
      var rgb = hslToRgb(hueVal, sat, lig);
      return packRGBA(rgb[0], rgb[1], rgb[2], parseAlpha(hAlpha));
    }

    return null;
  }

  /* ------------------------------------------------------------------ *
   *  CSS scanner / custom-property parser
   * ------------------------------------------------------------------ */

  function stripComments(css) {
    var out = [], i = 0, n = css.length, quote = null;
    while (i < n) {
      var c = css.charAt(i);
      if (quote) {
        out.push(c);
        if (c === '\\' && i + 1 < n) { out.push(css.charAt(i + 1)); i += 2; continue; }
        if (c === quote) quote = null;
        i++;
        continue;
      }
      if (c === '"' || c === "'") { quote = c; out.push(c); i++; continue; }
      if (c === '/' && css.charAt(i + 1) === '*') {
        var end = css.indexOf('*/', i + 2);
        i = end === -1 ? n : end + 2;
        out.push(' ');
        continue;
      }
      out.push(c);
      i++;
    }
    return out.join('');
  }

  function normalizeSelector(sel) {
    return sel.replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').trim();
  }

  function isThemeSelector(selector) {
    var parts = String(selector).split(',');
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (/^(:root|html|body)(\b|\[|\.|:)/.test(p)) return true;
      if (/^\[data-theme/.test(p)) return true;
      if (/^\.(dark|light|theme-dark|theme-light)\b/.test(p)) return true;
    }
    return false;
  }

  function isDefaultThemeScope(token) {
    if (!token || token.fromComputed) return false;
    if (token.atRules && token.atRules.length) return false;
    var parts = String(token.selector || '').split(',');
    var hasRoot = false;
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (/data-theme|\.(dark|light|theme-dark|theme-light)\b/i.test(p)) return false;
      if (/^(:root|html|body)(\b|\s*$)/.test(p)) hasRoot = true;
    }
    return hasRoot;
  }

  /**
   * Parse a stylesheet and extract every custom property declaration plus `var(--x)` usages.
   * Keeps selector + at-rule nesting so `:root`, `[data-theme="dark"]` and
   * `@media (prefers-color-scheme: dark)` tokens stay distinct.
   */
  function parseCss(cssText) {
    var warnings = [];
    var tokens = [];
    var usages = [];
    var rules = 0;

    if (cssText === null || cssText === undefined) cssText = '';
    if (typeof cssText !== 'string') cssText = String(cssText);
    if (!cssText.trim()) {
      return { tokens: tokens, usages: usages, rules: rules, warnings: ['Empty input — nothing to parse.'] };
    }

    var css = stripComments(cssText.replace(/\r\n?/g, '\n'));
    var stack = [];
    var buf = '';
    var i = 0, n = css.length, quote = null, paren = 0;
    var order = 0;

    function currentAtRules() {
      var a = [];
      for (var k = 0; k < stack.length; k++) if (stack[k].kind === 'at') a.push(stack[k].atRule);
      return a;
    }

    function currentRule() {
      for (var k = stack.length - 1; k >= 0; k--) if (stack[k].kind === 'rule') return stack[k];
      return null;
    }

    function addDeclaration(chunk) {
      var rule = currentRule();
      if (!rule) return;
      var t = chunk.trim();
      if (!t) return;
      var idx = t.indexOf(':');
      if (idx <= 0) return;
      var prop = t.slice(0, idx).trim();
      var val = t.slice(idx + 1).trim();
      if (prop.slice(0, 2) === '--') {
        if (!/^--[^\s:;{}]+$/.test(prop)) return;
        var important = false;
        var im = /!\s*important\s*$/i.exec(val);
        if (im) { important = true; val = val.slice(0, val.length - im[0].length).trim(); }
        if (val === '') {
          warnings.push('Empty value for ' + prop + ' in ' + rule.selector);
          return;
        }
        var at = currentAtRules();
        var scopeKey = at.length ? at.join(' ') + ' | ' + rule.selector : rule.selector;
        tokens.push({
          name: prop,
          value: val,
          important: important,
          selector: rule.selector,
          atRules: at,
          scopeKey: scopeKey,
          scopeLabel: at.length ? at.join(' ') + ' ' + rule.selector : rule.selector,
          isThemeScope: isThemeSelector(rule.selector),
          order: order++
        });
      } else if (val.indexOf('var(') !== -1) {
        var re = /var\(\s*(--[A-Za-z0-9_-]+)/g;
        var m;
        while ((m = re.exec(val))) {
          usages.push({ name: m[1], prop: prop.toLowerCase(), selector: rule.selector });
        }
      }
    }

    while (i < n) {
      var c = css.charAt(i);
      if (quote) {
        buf += c;
        if (c === '\\' && i + 1 < n) { buf += css.charAt(i + 1); i += 2; continue; }
        if (c === quote) quote = null;
        i++;
        continue;
      }
      if (c === '"' || c === "'") { quote = c; buf += c; i++; continue; }
      if (c === '(') { paren++; buf += c; i++; continue; }
      if (c === ')') { if (paren > 0) paren--; buf += c; i++; continue; }
      if (c === '{' && paren === 0) {
        var prelude = buf.trim();
        buf = '';
        if (prelude.charAt(0) === '@') {
          stack.push({ kind: 'at', prelude: prelude, atRule: prelude.replace(/\s+/g, ' ').replace(/\s*\(\s*/g, ' (').replace(/\s*\)/g, ')') });
        } else {
          rules++;
          stack.push({ kind: 'rule', prelude: prelude, selector: normalizeSelector(prelude) });
        }
        i++;
        continue;
      }
      if (c === '}' && paren === 0) {
        var pending = buf;
        buf = '';
        if (pending.trim() && stack.length && stack[stack.length - 1].kind === 'rule') addDeclaration(pending);
        if (stack.length) stack.pop();
        else warnings.push('Unexpected closing brace ignored.');
        i++;
        continue;
      }
      if (c === ';' && paren === 0) {
        var ch = buf;
        buf = '';
        if (ch.trim() && stack.length && stack[stack.length - 1].kind === 'rule') addDeclaration(ch);
        i++;
        continue;
      }
      buf += c;
      i++;
    }

    if (quote) warnings.push('Unterminated string in CSS.');
    if (paren > 0) warnings.push('Unclosed parenthesis in CSS.');
    if (buf.trim() && stack.length && stack[stack.length - 1].kind === 'rule') addDeclaration(buf);
    if (stack.length) {
      for (var s = 0; s < stack.length; s++) {
        warnings.push('Unclosed block: ' + (stack[s].selector || stack[s].atRule || stack[s].prelude));
      }
    }

    return { tokens: tokens, usages: usages, rules: rules, warnings: warnings };
  }

  /* ------------------------------------------------------------------ *
   *  Classification + role inference
   * ------------------------------------------------------------------ */

  var LENGTH_RE = /^-?(?:\d+|\d*\.\d+)(px|rem|em|%|vw|vh|vmin|vmax|ch|ex|pt|cm|mm|in|fr)$/i;
  var COLOR_FUNC_RE = /^(color-mix|oklch|oklab|lab|lch|hwb|light-dark|color)\(/i;

  function classifyToken(name, value) {
    var n = String(name || '').toLowerCase();
    var v = String(value === undefined || value === null ? '' : value).trim();
    var vl = v.toLowerCase();
    if (!v) return 'other';

    if (/shadow/.test(n)) return 'shadow';
    if (/radius|roundness|corner/.test(n) || /^--r[-_]/.test(n)) return 'radius';
    if (/font-family|font-stack/.test(n) || /^--font[-_](sans|serif|mono|display|body|heading|ui|brand|code)$/.test(n)) return 'fontFamily';
    if (/font-weight/.test(n) || /^--fw[-_]/.test(n)) return 'fontWeight';
    if (/font-size|text-size/.test(n) || /^--fs[-_]/.test(n) || /^--text[-_](xs|sm|base|md|lg|xl|2xl|3xl|4xl|\d)/.test(n)) return 'fontSize';
    if (/line-height|leading/.test(n)) return 'lineHeight';
    if (/letter-spacing|tracking/.test(n)) return 'letterSpacing';
    if (/duration|transition|ease|timing|animation|delay/.test(n)) return 'motion';
    if (/z-index|zindex/.test(n) || /^--z[-_]/.test(n)) return 'zIndex';
    if (/opacity/.test(n)) return 'opacity';

    var colorishName = /color|brand|accent|bg|background|surface|text|ink|border|link|success|warning|danger|error|info|sale|price|fill|stroke|paper|canvas/.test(n);
    if (colorishName) {
      if (normalizeColor(v) !== null) return 'color';
      if (/^var\(/.test(vl) || COLOR_FUNC_RE.test(vl) || vl === 'currentcolor' || vl === 'transparent' || vl === 'inherit') return 'color';
    }

    if (normalizeColor(v) !== null) return 'color';
    if (COLOR_FUNC_RE.test(vl) || /gradient\(/.test(vl)) return 'color';
    if (/space|spacing|gap|padding|margin|gutter|inset/.test(n) && LENGTH_RE.test(v)) return 'spacing';
    if (LENGTH_RE.test(v)) {
      if (/size|width|height|measure|max/.test(n)) return 'length';
      return 'spacing';
    }
    if (/cubic-bezier|^steps\(|^\d+(?:\.\d+)?m?s$/.test(vl)) return 'motion';
    if (/font/.test(n)) return 'fontFamily';
    if (v.indexOf(',') !== -1 && /(serif|sans-serif|monospace|system-ui|georgia|inter|roboto|helvetica|arial)/.test(vl)) return 'fontFamily';
    if (/^\d{3}$/.test(v) && /weight|bold/.test(n)) return 'fontWeight';
    if (/clamp\(|calc\(|min\(|max\(/.test(vl)) return 'length';
    if (/^-?\d+(\.\d+)?$/.test(v)) return 'other';
    return 'other';
  }

  var ROLE_WORDS = {
    text: ['text', 'fg', 'foreground', 'ink', 'link', 'heading', 'headline', 'copy', 'muted', 'body'],
    background: ['bg', 'background', 'surface', 'canvas', 'paper', 'backdrop', 'page'],
    border: ['border', 'divider', 'stroke', 'outline', 'ring', 'rule', 'hairline', 'focus'],
    accent: ['accent', 'brand', 'cta', 'highlight', 'interactive', 'primary', 'secondary'],
    icon: ['icon', 'glyph'],
    status: ['success', 'warning', 'danger', 'error', 'info', 'sale', 'alert', 'critical', 'caution']
  };

  var ROLE_WORD_LOOKUP = (function () {
    var map = {};
    Object.keys(ROLE_WORDS).forEach(function (role) {
      ROLE_WORDS[role].forEach(function (w) { map[w] = role; });
    });
    return map;
  })();

  function rolesFromName(name) {
    var parts = String(name || '').toLowerCase().replace(/^--/, '').split(/[-_]+/).filter(Boolean);
    var roles = [];
    // `primary` / `secondary` only count as accent when the name is not clearly a text/border/bg token
    var hasStrongRole = false;
    var i;
    for (i = 0; i < parts.length; i++) {
      var r = ROLE_WORD_LOOKUP[parts[i]];
      if (r && r !== 'accent') hasStrongRole = true;
    }
    for (i = 0; i < parts.length; i++) {
      var p = parts[i];
      var role = ROLE_WORD_LOOKUP[p];
      if (!role) continue;
      if (role === 'accent' && (p === 'primary' || p === 'secondary') && hasStrongRole) continue;
      if (roles.indexOf(role) === -1) roles.push(role);
    }
    return roles;
  }

  function roleFromProp(prop) {
    prop = String(prop || '').toLowerCase();
    if (prop === 'color' || prop === 'caret-color' || prop === '-webkit-text-fill-color' || prop === 'text-decoration-color') return 'text';
    if (prop.indexOf('background') === 0) return 'background';
    if (prop.indexOf('border') === 0) return 'border';
    if (prop === 'outline' || prop === 'outline-color') return 'border';
    if (prop === 'box-shadow' || prop === 'text-shadow') return 'shadow';
    if (prop === 'fill' || prop === 'stroke') return 'icon';
    if (prop === 'accent-color') return 'accent';
    return null;
  }

  /* ------------------------------------------------------------------ *
   *  Token enrichment + analysis
   * ------------------------------------------------------------------ */

  function unique(arr) {
    var out = [];
    for (var i = 0; i < arr.length; i++) if (out.indexOf(arr[i]) === -1) out.push(arr[i]);
    return out;
  }

  function analyze(input, options) {
    options = options || {};
    var css = '';
    var computed = {};
    var blockedSheets = 0;
    var blockedList = [];

    if (typeof input === 'string') {
      css = input;
    } else if (input && typeof input === 'object') {
      css = input.css || '';
      computed = input.computed || {};
      blockedSheets = input.blockedSheets || input.blocked || 0;
      blockedList = input.blockedList || [];
    }

    var parsed = parseCss(css);
    var warnings = parsed.warnings.slice();

    if (blockedSheets > 0) {
      warnings.push(blockedSheets + ' stylesheet(s) could not be read because of cross-origin (CORS) restrictions — they were skipped' +
        (blockedList.length ? ' (' + blockedList.slice(0, 3).join(', ') + ')' : '') + '.');
    }

    // Dedupe tokens inside the same scope: the last declaration wins, like the CSS cascade.
    var tokenMap = {};
    var keyOrder = [];
    var overridden = 0;
    parsed.tokens.forEach(function (t) {
      var id = t.scopeKey + '::' + t.name;
      t.id = id;
      if (tokenMap[id]) {
        overridden++;
      } else {
        keyOrder.push(id);
      }
      tokenMap[id] = t;
    });

    var tokens = keyOrder.map(function (id) { return tokenMap[id]; });

    // Add computed-style-only custom properties (e.g. set by JS) that weren't in readable CSS.
    Object.keys(computed).forEach(function (name) {
      if (!/^--[^\s:;{}]+$/.test(name)) return;
      var exists = tokens.some(function (t) { return t.name === name; });
      if (exists) return;
      var val = String(computed[name] === undefined || computed[name] === null ? '' : computed[name]).trim();
      if (!val) return;
      var t = {
        name: name, value: val, important: false, selector: ':root', atRules: [],
        scopeKey: ':root', scopeLabel: ':root', isThemeScope: true, order: keyOrder.length + tokens.length,
        fromComputed: true
      };
      t.id = t.scopeKey + '::' + t.name;
      tokens.push(t);
    });

    var tokensByName = {};
    tokens.forEach(function (t) {
      if (!tokensByName[t.name]) tokensByName[t.name] = t;
      if (isDefaultThemeScope(t)) tokensByName[t.name] = t;
    });

    function resolveValue(t) {
      if (computed && Object.prototype.hasOwnProperty.call(computed, t.name)) {
        var cv = String(computed[t.name] || '').trim();
        if (cv) return cv;
      }
      var v = t.value;
      var depth = 0;
      while (depth < 12) {
        var m = /^var\(\s*(--[A-Za-z0-9_-]+)\s*(?:,\s*([\s\S]+))?\)$/.exec(String(v).trim());
        if (!m) break;
        var refName = m[1];
        var ref = tokenMap[t.scopeKey + '::' + refName] || tokensByName[refName];
        if (!ref) {
          if (m[2]) { v = m[2].trim(); depth++; continue; }
          break;
        }
        if (computed && Object.prototype.hasOwnProperty.call(computed, refName)) {
          var rcv = String(computed[refName] || '').trim();
          if (rcv) { v = rcv; break; }
        }
        if (ref === t) break;
        v = ref.value;
        depth++;
      }
      return v;
    }

    // usage-based roles: var(--x) found inside real declarations
    var usageRoles = {};
    parsed.usages.forEach(function (u) {
      var r = roleFromProp(u.prop);
      if (!r) return;
      if (!usageRoles[u.name]) usageRoles[u.name] = {};
      if (!usageRoles[u.name][r]) usageRoles[u.name][r] = [];
      if (usageRoles[u.name][r].indexOf(u.prop) === -1) usageRoles[u.name][r].push(u.prop);
    });

    tokens.forEach(function (t) {
      t.resolved = resolveValue(t);
      t.resolvedDifferent = t.resolved !== t.value;
      t.category = classifyToken(t.name, t.value);
      // An alias like `--alias: var(--base)` that could not be classified by name takes
      // the category of the value it resolves to (e.g. `--alias` -> color).
      if (t.category === 'other' && /^var\(/.test(t.value.trim()) && t.resolved && t.resolved !== t.value) {
        var resolvedCat = classifyToken(t.name, t.resolved);
        if (resolvedCat !== 'other') t.category = resolvedCat;
      }
      t.colorKey = t.category === 'color' ? (normalizeColor(t.value) || normalizeColor(t.resolved)) : null;
      if (t.category === 'color') {
        var evidence = {};
        var nameRoles = rolesFromName(t.name);
        nameRoles.forEach(function (r) { evidence[r] = ['name']; });
        var ur = usageRoles[t.name] || {};
        Object.keys(ur).forEach(function (r) {
          if (r === 'shadow') return;
          if (!evidence[r]) evidence[r] = [];
          if (evidence[r].indexOf('usage') === -1) evidence[r].push('usage');
          (ur[r] || []).forEach(function (p) {
            var tag = 'usage:' + p;
            if (evidence[r].indexOf(tag) === -1) evidence[r].push(tag);
          });
        });
        // only keep 'usage' summary tag + prop tags
        Object.keys(evidence).forEach(function (r) {
          evidence[r] = evidence[r].filter(function (x) { return x !== 'usage'; });
        });
        t.roleEvidence = evidence;
        t.roles = Object.keys(evidence);
      } else {
        t.roleEvidence = {};
        t.roles = [];
      }
    });

    // Color groups + role collisions
    var groupMap = {};
    var groupOrder = [];
    tokens.forEach(function (t) {
      if (t.category !== 'color' || !t.colorKey) return;
      if (!groupMap[t.colorKey]) {
        groupMap[t.colorKey] = { color: t.colorKey, tokens: [], roles: [] };
        groupOrder.push(t.colorKey);
      }
      var g = groupMap[t.colorKey];
      g.tokens.push(t);
      t.roles.forEach(function (r) { if (g.roles.indexOf(r) === -1) g.roles.push(r); });
    });

    var colorGroups = groupOrder.map(function (key) {
      var g = groupMap[key];
      g.roles = g.roles.filter(function (r) { return r !== 'shadow'; }).sort();
      g.count = g.tokens.length;
      g.isCollision = g.roles.length >= 2;
      return g;
    });

    var collisions = colorGroups.filter(function (g) { return g.isCollision; })
      .sort(function (a, b) { return (b.roles.length - a.roles.length) || (b.tokens.length - a.tokens.length); });
    var sharedGroups = colorGroups.filter(function (g) { return !g.isCollision && g.tokens.length > 1; });

    // annotate tokens with collision membership
    colorGroups.forEach(function (g) {
      g.tokens.forEach(function (t) {
        t.sharedColorWith = g.tokens.filter(function (o) { return o !== t; }).map(function (o) { return o.name; });
        t.roleCollision = g.isCollision;
      });
    });

    // scopes summary
    var scopeMap = {}, scopeOrder = [];
    tokens.forEach(function (t) {
      if (!scopeMap[t.scopeKey]) {
        scopeMap[t.scopeKey] = {
          key: t.scopeKey, label: t.scopeLabel, selector: t.selector, atRules: t.atRules.slice(),
          isThemeScope: t.isThemeScope, count: 0
        };
        scopeOrder.push(t.scopeKey);
      }
      scopeMap[t.scopeKey].count++;
    });
    var scopes = scopeOrder.map(function (k) { return scopeMap[k]; });

    var categories = {};
    tokens.forEach(function (t) { categories[t.category] = (categories[t.category] || 0) + 1; });

    if (tokens.length === 0 && warnings.filter(function (w) { return /No custom|Empty input/.test(w); }).length === 0) {
      warnings.push('No custom properties (--*) found in the input.');
    }

    var result = {
      version: VERSION,
      tokens: tokens,
      scopes: scopes,
      colorGroups: colorGroups,
      collisions: collisions,
      sharedGroups: sharedGroups,
      stats: {
        tokens: tokens.length,
        colors: colorGroups.length,
        collisions: collisions.length,
        sharedGroups: sharedGroups.length,
        scopes: scopes.length,
        rules: parsed.rules,
        overridden: overridden,
        fromComputed: tokens.filter(function (t) { return t.fromComputed; }).length,
        blockedSheets: blockedSheets,
        categories: categories
      },
      warnings: warnings
    };
    return result;
  }

  /* ------------------------------------------------------------------ *
   *  Export: CSS Custom Properties
   * ------------------------------------------------------------------ */

  function indentBlock(text, spaces) {
    var pad = new Array(spaces + 1).join(' ');
    return text.split('\n').map(function (l) { return l ? pad + l : l; }).join('\n');
  }

  function scopeBlocks(tokens, nameFn, includeComputed) {
    var groups = [], map = {};
    tokens.forEach(function (t) {
      if (t.fromComputed && includeComputed === false) return;
      if (!map[t.scopeKey]) {
        map[t.scopeKey] = { template: t, items: [] };
        groups.push(map[t.scopeKey]);
      }
      map[t.scopeKey].items.push(t);
    });
    return groups.map(function (g) {
      var lines = g.items.map(function (t) {
        var nm = nameFn ? nameFn(t) : t.name;
        return '  ' + nm + ': ' + t.value + (t.important ? ' !important' : '') + ';';
      });
      var block = g.template.selector + ' {\n' + lines.join('\n') + '\n}';
      var at = g.template.atRules || [];
      for (var k = at.length - 1; k >= 0; k--) {
        block = at[k] + ' {\n' + indentBlock(block, 2) + '\n}';
      }
      return block;
    });
  }

  function toCssVariables(result, options) {
    options = options || {};
    if (!result || !result.tokens || !result.tokens.length) {
      return '/* RootToken: no CSS custom properties to export */\n';
    }
    var out = ['/* RootToken export — CSS Custom Properties (names, values and scopes preserved) */'];
    scopeBlocks(result.tokens, null, options.includeComputed !== false).forEach(function (b) { out.push(b); });
    if (result.stats && result.stats.blockedSheets > 0) {
      out.push('/* Note: ' + result.stats.blockedSheets + ' cross-origin stylesheet(s) could not be read and were skipped. */');
    }
    return out.join('\n\n') + '\n';
  }

  /* ------------------------------------------------------------------ *
   *  Export: Tailwind CSS v4 @theme
   * ------------------------------------------------------------------ */

  function stripGeneric(name) {
    var s = name.replace(/^--(color|space|spacing|radius|shadow|font-size|font-family|font-weight|font|fs|text-size|size|tracking|leading|ease|animate)[-_]/, '');
    if (s === name) return name.replace(/^--/, '');
    return s || name.replace(/^--/, '');
  }

  function twName(t) {
    var n = t.name;
    switch (t.category) {
      case 'color':
        return /^--color-/.test(n) ? n : '--color-' + n.replace(/^--/, '');
      case 'spacing':
        if (/^--spacing-/.test(n)) return n;
        if (/^--space-/.test(n)) return '--spacing-' + n.slice(8);
        return '--spacing-' + stripGeneric(n);
      case 'radius':
        return /^--radius-/.test(n) ? n : '--radius-' + stripGeneric(n);
      case 'shadow':
        return /^--shadow-/.test(n) ? n : '--shadow-' + stripGeneric(n);
      case 'fontFamily':
        return /^--font-/.test(n) ? n : '--font-' + stripGeneric(n);
      case 'fontSize':
        return /^--text-/.test(n) ? n : '--text-' + stripGeneric(n);
      case 'fontWeight':
        return /^--font-weight-/.test(n) ? n : '--font-weight-' + stripGeneric(n);
      case 'letterSpacing':
        return /^--tracking-/.test(n) ? n : '--tracking-' + stripGeneric(n);
      case 'lineHeight':
        return /^--leading-/.test(n) ? n : '--leading-' + stripGeneric(n);
      case 'motion':
        if (/^--(ease|animate|default-transition)/.test(n)) return n;
        if (/ease|timing/.test(n)) return '--ease-' + stripGeneric(n);
        if (/animate/.test(n)) return '--animate-' + stripGeneric(n);
        return n;
      case 'fontFamily2':
        return n;
      default:
        return n;
    }
  }

  var TW_CAT_ORDER = ['color', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'spacing', 'radius', 'shadow', 'motion', 'zIndex', 'opacity', 'length', 'other'];
  var TW_CAT_TITLES = {
    color: 'Colors', fontFamily: 'Font families', fontSize: 'Font sizes', fontWeight: 'Font weights',
    lineHeight: 'Line heights', letterSpacing: 'Letter spacing', spacing: 'Spacing', radius: 'Border radius',
    shadow: 'Shadows', motion: 'Motion', zIndex: 'Z-index', opacity: 'Opacity', length: 'Sizes', other: 'Other tokens'
  };

  function toTailwindTheme(result, options) {
    options = options || {};
    if (!result || !result.tokens || !result.tokens.length) {
      return '/* RootToken: no tokens to export */\n';
    }
    var defaults = [], scoped = [];
    result.tokens.forEach(function (t) {
      if (t.fromComputed) return;
      if (isDefaultThemeScope(t)) defaults.push(t);
      else scoped.push(t);
    });

    var out = ['/* RootToken — Tailwind CSS v4 theme (generated from default-scope tokens) */'];
    var seen = {}, skipped = [], grouped = {};

    defaults.forEach(function (t) {
      var name = twName(t);
      if (seen[name]) {
        skipped.push(t.name + ' → ' + name + ' (duplicate of ' + seen[name] + ')');
        return;
      }
      seen[name] = t.name;
      if (!grouped[t.category]) grouped[t.category] = [];
      grouped[t.category].push({ tw: name, t: t });
    });

    if (!defaults.length) {
      out.push('/* No default-scope (:root) tokens found — see scoped overrides below. */');
    } else {
      out.push('@theme {');
      var firstGroup = true;
      TW_CAT_ORDER.forEach(function (cat) {
        if (!grouped[cat]) return;
        if (!firstGroup) out.push('');
        firstGroup = false;
        out.push('  /* ' + (TW_CAT_TITLES[cat] || cat) + ' */');
        grouped[cat].forEach(function (e) {
          out.push('  ' + e.tw + ': ' + e.t.value + (e.t.important ? ' !important' : '') + ';');
        });
      });
      out.push('}');
    }

    if (skipped.length) {
      out.push('', '/* skipped duplicate theme names: ' + skipped.join('; ') + ' */');
    }

    if (scoped.length) {
      out.push('', '/* Scoped overrides — keep these outside @theme so theme selectors and media queries still apply */');
      var usedByScope = {};
      scopeBlocks(scoped, function (t) {
        if (!usedByScope[t.scopeKey]) usedByScope[t.scopeKey] = {};
        var base = twName(t);
        var name = base;
        var n = 2;
        while (usedByScope[t.scopeKey][name]) { name = base + '-' + n; n++; }
        usedByScope[t.scopeKey][name] = true;
        return name;
      }, true).forEach(function (b) { out.push('', b); });
    }

    return out.join('\n') + '\n';
  }

  /* ------------------------------------------------------------------ *
   *  Export: W3C Design Tokens (DTCG) JSON
   * ------------------------------------------------------------------ */

  var DTCG_GROUPS = {
    color: 'color', spacing: 'spacing', radius: 'radius', fontFamily: 'typography', fontSize: 'typography',
    fontWeight: 'typography', lineHeight: 'typography', letterSpacing: 'typography', shadow: 'shadow',
    motion: 'motion', zIndex: 'z-index', opacity: 'opacity', length: 'size', other: 'other'
  };

  function dtcgValue(t) {
    var cat = t.category;
    var v = String(t.value === undefined || t.value === null ? '' : t.value).trim();

    if (cat === 'color') {
      var c = t.colorKey || normalizeColor(v);
      if (c) return { $type: 'color', $value: c };
      return { $type: 'string', $value: v };
    }
    var dim = /^(-?(?:\d+|\d*\.\d+))(px|rem|em|%|vw|vh)$/i.exec(v);
    if (dim && (cat === 'spacing' || cat === 'radius' || cat === 'fontSize' || cat === 'length')) {
      return { $type: 'dimension', $value: { value: parseFloat(dim[1]), unit: dim[2].toLowerCase() } };
    }
    if (cat === 'fontWeight') {
      var fw = /^(\d{3})(?:\.0+)?$/.exec(v);
      if (fw) return { $type: 'fontWeight', $value: parseInt(fw[1], 10) };
      return { $type: 'fontWeight', $value: v };
    }
    if (cat === 'fontFamily') return { $type: 'fontFamily', $value: v };
    if (cat === 'motion') {
      if (/^\d+(?:\.\d+)?m?s$/i.test(v)) return { $type: 'duration', $value: v };
      var cb = /^cubic-bezier\(([^)]+)\)$/i.exec(v);
      if (cb) {
        var nums = cb[1].split(',').map(function (s) { return parseFloat(s); });
        if (nums.length === 4 && nums.every(function (n) { return !isNaN(n); })) {
          return { $type: 'cubicBezier', $value: nums };
        }
      }
    }
    if (/^-?\d+(?:\.\d+)?$/.test(v) && (cat === 'zIndex' || cat === 'opacity' || cat === 'lineHeight' || cat === 'other')) {
      return { $type: 'number', $value: parseFloat(v) };
    }
    return { $type: 'string', $value: v };
  }

  function tokenKey(t) {
    return t.name.replace(/^--/, '') || t.name;
  }

  function dtcgToken(t) {
    var val = dtcgValue(t);
    var ext = {
      cssVariable: t.name,
      selector: t.selector,
      scope: t.scopeLabel,
      media: (t.atRules || []).slice(),
      category: t.category,
      resolved: t.resolved,
      roles: t.roles ? t.roles.slice() : [],
      roleCollision: !!t.roleCollision
    };
    if (t.roleEvidence && Object.keys(t.roleEvidence).length) ext.roleEvidence = t.roleEvidence;
    if (t.colorKey) ext.colorKey = t.colorKey;
    if (t.sharedColorWith && t.sharedColorWith.length) ext.sharedColorWith = t.sharedColorWith.slice();
    if (t.fromComputed) ext.fromComputed = true;
    if (t.important) ext.important = true;

    var entry = {};
    entry.$type = val.$type;
    entry.$value = val.$value;
    entry.$description = 'CSS var ' + t.name + ' · roles: ' + (t.roles && t.roles.length ? t.roles.join(', ') : 'none') + ' · scope: ' + t.scopeLabel;
    entry.$extensions = { 'com.roottoken': ext };
    return entry;
  }

  function dtcgGroupTokens(tokens) {
    var groups = {};
    tokens.forEach(function (t) {
      var g = DTCG_GROUPS[t.category] || 'other';
      if (!groups[g]) groups[g] = {};
      var key = tokenKey(t);
      // same name twice in one group (different scope) — suffix to stay lossless
      if (groups[g][key]) {
        var n = 2;
        while (groups[g][key + '-' + n]) n++;
        key = key + '-' + n;
      }
      groups[g][key] = dtcgToken(t);
    });
    return groups;
  }

  function toDesignTokens(result) {
    var out = {};
    out.$description = 'W3C Design Tokens (DTCG) export by RootToken. Original CSS variable names, scopes, media queries and inferred text/background/border/accent roles are preserved in $extensions.com.roottoken.';
    if (!result || !result.tokens || !result.tokens.length) {
      out.$extensions = { 'com.roottoken': { version: VERSION, generator: 'RootToken', stats: { tokens: 0 } } };
      return out;
    }

    var defaults = result.tokens.filter(isDefaultThemeScope);
    var scoped = result.tokens.filter(function (t) { return !isDefaultThemeScope(t); });

    var rootGroups = dtcgGroupTokens(defaults);
    Object.keys(rootGroups).forEach(function (g) { out[g] = rootGroups[g]; });

    var scopedTokens = {};
    var scopeOrder = [];
    scoped.forEach(function (t) {
      if (!scopedTokens[t.scopeKey]) {
        scopedTokens[t.scopeKey] = { label: t.scopeLabel, tokens: [] };
        scopeOrder.push(t.scopeKey);
      }
      scopedTokens[t.scopeKey].tokens.push(t);
    });
    var scopedOut = {};
    scopeOrder.forEach(function (k) {
      var entry = { $description: 'Scope: ' + scopedTokens[k].label };
      var groups = dtcgGroupTokens(scopedTokens[k].tokens);
      Object.keys(groups).forEach(function (g) { entry[g] = groups[g]; });
      scopedOut[scopedTokens[k].label] = entry;
    });

    out.$extensions = {
      'com.roottoken': {
        version: VERSION,
        generator: 'RootToken',
        stats: result.stats,
        warnings: result.warnings.slice(),
        roleCollisions: result.collisions.map(function (g) {
          return {
            color: g.color,
            roles: g.roles.slice(),
            tokens: g.tokens.map(function (t) { return { cssVariable: t.name, scope: t.scopeLabel, roles: t.roles.slice() }; })
          };
        }),
        scopedTokens: scopedOut
      }
    };
    return out;
  }

  /* ------------------------------------------------------------------ *
   *  Diff
   * ------------------------------------------------------------------ */

  function indexTokens(result) {
    var map = {};
    (result.tokens || []).forEach(function (t) { map[t.scopeKey + '::' + t.name] = t; });
    return map;
  }

  function diffResults(before, after) {
    var b = indexTokens(before);
    var a = indexTokens(after);
    var added = [], removed = [], changed = [], unchanged = 0;

    Object.keys(a).forEach(function (key) {
      var at = a[key];
      if (!b[key]) {
        added.push({ name: at.name, scope: at.scopeLabel, scopeKey: at.scopeKey, category: at.category, after: { value: at.value, resolved: at.resolved } });
        return;
      }
      var bt = b[key];
      var rawDiff = bt.value !== at.value || !!bt.important !== !!at.important;
      var resolvedDiff = !rawDiff && bt.resolved !== at.resolved;
      if (rawDiff || resolvedDiff) {
        changed.push({
          name: at.name, scope: at.scopeLabel, scopeKey: at.scopeKey, category: at.category,
          before: { value: bt.value, resolved: bt.resolved },
          after: { value: at.value, resolved: at.resolved }
        });
      } else {
        unchanged++;
      }
    });
    Object.keys(b).forEach(function (key) {
      var bt = b[key];
      if (!a[key]) {
        removed.push({ name: bt.name, scope: bt.scopeLabel, scopeKey: bt.scopeKey, category: bt.category, before: { value: bt.value, resolved: bt.resolved } });
      }
    });

    return {
      version: VERSION,
      added: added,
      removed: removed,
      changed: changed,
      summary: {
        added: added.length,
        removed: removed.length,
        changed: changed.length,
        unchanged: unchanged,
        beforeTokens: (before.tokens || []).length,
        afterTokens: (after.tokens || []).length
      },
      warnings: (before.warnings || []).concat(after.warnings || [])
    };
  }

  function diffCss(beforeCss, afterCss) {
    return diffResults(analyze(beforeCss), analyze(afterCss));
  }

  return {
    VERSION: VERSION,
    normalizeColor: normalizeColor,
    parseCss: parseCss,
    classifyToken: classifyToken,
    rolesFromName: rolesFromName,
    roleFromProp: roleFromProp,
    isThemeSelector: isThemeSelector,
    isDefaultThemeScope: isDefaultThemeScope,
    twName: twName,
    analyze: analyze,
    toCssVariables: toCssVariables,
    toTailwindTheme: toTailwindTheme,
    toDesignTokens: toDesignTokens,
    diffResults: diffResults,
    diffCss: diffCss
  };
});
