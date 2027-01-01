/* RootToken core unit tests — run with: node --test tests/core.test.js */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RT = require('../assets/core.js');
const PRESETS = require('../assets/presets.js');
const ROOT = path.join(__dirname, '..');

test('parseCss keeps original custom property names and values', () => {
  const p = RT.parseCss(':root { --color-brand: #3b82f6; --space-4: 1rem; --font-sans: "Inter", sans-serif; }');
  assert.equal(p.tokens.length, 3);
  assert.deepEqual(p.tokens.map(t => t.name), ['--color-brand', '--space-4', '--font-sans']);
  assert.equal(p.tokens[0].value, '#3b82f6');
  assert.equal(p.tokens[2].value, '"Inter", sans-serif');
  assert.equal(p.tokens[0].selector, ':root');
  assert.equal(p.tokens[0].scopeKey, ':root');
  assert.equal(p.tokens[0].isThemeScope, true);
  assert.deepEqual(p.warnings, []);
});

test('parseCss keeps !important flags', () => {
  const p = RT.parseCss(':root { --color-brand: #3b82f6 !important; --a: 1px; }');
  assert.equal(p.tokens[0].important, true);
  assert.equal(p.tokens[0].value, '#3b82f6');
  assert.equal(p.tokens[1].important, false);
});

test('parseCss strips comments without eating tokens inside strings', () => {
  const css = '/* --fake: 1px; */ :root { /* comment */ --real: 1px; --font: "A; B", serif; --next: 2px; }';
  const p = RT.parseCss(css);
  assert.deepEqual(p.tokens.map(t => t.name), ['--real', '--font', '--next']);
  assert.equal(p.tokens[1].value, '"A; B", serif');
});

test('parseCss survives url() data URIs containing semicolons and braces', () => {
  const css = '.hero { background: url("data:image/svg+xml;utf8,<svg>{}</svg>"); --after: 4px; } :root { --kept: 1px; }';
  const p = RT.parseCss(css);
  assert.deepEqual(p.tokens.map(t => t.name), ['--after', '--kept']);
  assert.equal(p.tokens[0].selector, '.hero');
});

test('parseCss preserves theme attribute scopes', () => {
  const p = RT.parseCss(':root { --color-bg: #fff; } [data-theme="dark"] { --color-bg: #000; }');
  assert.equal(p.tokens.length, 2);
  assert.equal(p.tokens[1].selector, '[data-theme="dark"]');
  assert.equal(p.tokens[1].isThemeScope, true);
  assert.notEqual(p.tokens[0].scopeKey, p.tokens[1].scopeKey);
});

test('parseCss preserves @media scopes and scope label', () => {
  const p = RT.parseCss('@media (prefers-color-scheme: dark) { :root { --color-bg: #0b1120; } }');
  assert.equal(p.tokens.length, 1);
  const t = p.tokens[0];
  assert.deepEqual(t.atRules, ['@media (prefers-color-scheme: dark)']);
  assert.equal(t.selector, ':root');
  assert.equal(t.scopeLabel, '@media (prefers-color-scheme: dark) :root');
  assert.ok(t.scopeKey.includes('@media (prefers-color-scheme: dark)'));
});

test('parseCss preserves nested @layer and @supports', () => {
  const p = RT.parseCss('@layer base { @supports (display: grid) { :root { --gap: 8px; } } }');
  assert.equal(p.tokens.length, 1);
  assert.deepEqual(p.tokens[0].atRules, ['@layer base', '@supports (display: grid)']);
});

test('parseCss records var() usages for role inference', () => {
  const p = RT.parseCss(':root { --brand: #3b82f6; } a { color: var(--brand); } .btn { background-color: var(--brand); }');
  const props = p.usages.filter(u => u.name === '--brand').map(u => u.prop).sort();
  assert.deepEqual(props, ['background-color', 'color']);
});

test('normalizeColor handles hex, rgb, hsl, named and rejects non-colors', () => {
  assert.equal(RT.normalizeColor('#FFF'), '#ffffff');
  assert.equal(RT.normalizeColor('#3B82F6'), '#3b82f6');
  assert.equal(RT.normalizeColor('#3b82f6ff'), '#3b82f6');
  assert.equal(RT.normalizeColor('#3b82f680'), '#3b82f680');
  assert.equal(RT.normalizeColor('rgb(59, 130, 246)'), '#3b82f6');
  assert.equal(RT.normalizeColor('rgba(59 130 246 / 50%)'), '#3b82f680');
  assert.equal(RT.normalizeColor('rgb(0 0 0 / 1)'), '#000000');
  assert.equal(RT.normalizeColor('hsl(0 100% 50%)'), '#ff0000');
  assert.equal(RT.normalizeColor('red'), '#ff0000');
  assert.equal(RT.normalizeColor('var(--x)'), null);
  assert.equal(RT.normalizeColor('color-mix(in srgb, red 50%, blue)'), null);
  assert.equal(RT.normalizeColor('linear-gradient(#fff, #000)'), null);
});

test('same hex across accent / border / text becomes a role collision', () => {
  const css = ':root { --color-brand: #3b82f6; --border-focus: #3b82f6; --text-link: #3B82F6; }';
  const r = RT.analyze(css);
  assert.equal(r.collisions.length, 1);
  const g = r.collisions[0];
  assert.equal(g.color, '#3b82f6');
  assert.equal(g.tokens.length, 3);
  assert.deepEqual(g.roles, ['accent', 'border', 'text']);
  assert.equal(g.isCollision, true);
  assert.equal(r.tokens.find(t => t.name === '--border-focus').roles[0], 'border');
  assert.equal(r.stats.collisions, 1);
  assert.equal(r.stats.colors, 1);
});

test('same hex inside a single role is shared but not a collision', () => {
  const r = RT.analyze(':root { --color-brand: #3b82f6; --color-brand-alt: #3b82f6; }');
  assert.equal(r.collisions.length, 0);
  assert.equal(r.sharedGroups.length, 1);
  assert.deepEqual(r.sharedGroups[0].roles, ['accent']);
});

test('role inference from usage picks up text vs background conflict', () => {
  const css = ':root { --foo: #10b981; --bar: #10b981; } .a { color: var(--foo); } .b { background: var(--bar); }';
  const r = RT.analyze(css);
  const foo = r.tokens.find(t => t.name === '--foo');
  assert.deepEqual(foo.roles, ['text']);
  assert.ok(foo.roleEvidence.text.some(x => x.startsWith('usage:')));
  assert.equal(r.collisions.length, 1);
  assert.deepEqual(r.collisions[0].roles, ['background', 'text']);
});

test('classifyToken categorises spacing, radius, shadow, typography, motion, layers', () => {
  assert.equal(RT.classifyToken('--space-4', '1rem'), 'spacing');
  assert.equal(RT.classifyToken('--radius-md', '0.625rem'), 'radius');
  assert.equal(RT.classifyToken('--shadow-sm', '0 1px 2px rgba(15, 23, 42, 0.06)'), 'shadow');
  assert.equal(RT.classifyToken('--font-size-base', '1rem'), 'fontSize');
  assert.equal(RT.classifyToken('--font-size-display', 'clamp(2rem, 1.5rem + 2vw, 3rem)'), 'fontSize');
  assert.equal(RT.classifyToken('--font-sans', '"Inter", sans-serif'), 'fontFamily');
  assert.equal(RT.classifyToken('--font-weight-semibold', '600'), 'fontWeight');
  assert.equal(RT.classifyToken('--color-brand', '#3b82f6'), 'color');
  assert.equal(RT.classifyToken('--duration-fast', '150ms'), 'motion');
  assert.equal(RT.classifyToken('--ease-out', 'cubic-bezier(0.22, 1, 0.36, 1)'), 'motion');
  assert.equal(RT.classifyToken('--z-modal', '50'), 'zIndex');
  assert.equal(RT.classifyToken('--line-height-base', '1.6'), 'lineHeight');
  assert.equal(RT.classifyToken('--letter-spacing-wide', '0.04em'), 'letterSpacing');
  assert.equal(RT.classifyToken('--measure', '68ch'), 'length');
  assert.equal(RT.classifyToken('--color-link', 'var(--color-brand)'), 'color');
});

test('duplicate declaration in the same scope: last wins', () => {
  const r = RT.analyze(':root { --a: #fff; --a: #000; }');
  assert.equal(r.tokens.length, 1);
  assert.equal(r.tokens[0].value, '#000');
  assert.equal(r.stats.overridden, 1);
});

test('same name in different scopes stays separate', () => {
  const r = RT.analyze(':root { --bg: #fff; } [data-theme="dark"] { --bg: #000; }');
  assert.equal(r.tokens.length, 2);
  assert.equal(r.stats.scopes, 2);
  assert.equal(r.tokens[1].scopeLabel, '[data-theme="dark"]');
});

test('var() aliases resolve through the chain and computed values override', () => {
  const r = RT.analyze({
    css: ':root { --base: #3b82f6; --alias: var(--base); } a { color: var(--alias); }',
    computed: { '--base': '#2563eb' }
  });
  const base = r.tokens.find(t => t.name === '--base');
  const alias = r.tokens.find(t => t.name === '--alias');
  assert.equal(base.resolved, '#2563eb');
  assert.equal(alias.resolved, '#2563eb');
  assert.equal(alias.colorKey, '#2563eb');
  assert.equal(alias.roles.includes('text'), true);
});

test('computed-only custom properties become synthetic tokens', () => {
  const r = RT.analyze({ css: '', computed: { '--js-color': '#123456' } });
  assert.equal(r.tokens.length, 1);
  assert.equal(r.tokens[0].fromComputed, true);
  assert.equal(r.tokens[0].category, 'color');
  assert.equal(r.tokens[0].colorKey, '#123456');
});

test('blocked cross-origin sheets produce a friendly warning and are counted', () => {
  const r = RT.analyze({ css: ':root { --a: #fff; }', blockedSheets: 2, blockedList: ['https://cdn.example.com/app.css'] });
  assert.equal(r.stats.blockedSheets, 2);
  assert.ok(r.warnings.some(w => /CORS/.test(w) && /2 stylesheet/.test(w)));
  assert.equal(r.tokens.length, 1);
  const css = RT.toCssVariables(r);
  assert.ok(css.includes('cross-origin'));
});

test('broken CSS never throws and reports warnings', () => {
  const r = RT.analyze(':root { --a: #fff; --b:');
  assert.equal(r.tokens.length, 1);
  assert.ok(r.warnings.some(w => /Unclosed block/.test(w)));
  assert.ok(r.warnings.some(w => /Empty value/.test(w)));
});

test('stray closing brace and garbage input are handled', () => {
  const r1 = RT.analyze('} :root { --a: 1px; } }');
  assert.equal(r1.tokens.length, 1);
  assert.ok(r1.warnings.some(w => /Unexpected closing brace/.test(w)));
  const r2 = RT.analyze('@@@ {{{ ;;; }}}');
  assert.equal(r2.tokens.length, 0);
  assert.ok(r2.warnings.some(w => /No custom properties/.test(w)));
});

test('null / non-string input is safe', () => {
  const r1 = RT.analyze(null);
  assert.equal(r1.tokens.length, 0);
  const r2 = RT.analyze(undefined);
  assert.equal(r2.tokens.length, 0);
  const r3 = RT.analyze({});
  assert.equal(r3.tokens.length, 0);
  assert.ok(Array.isArray(r3.warnings));
});

test('empty input gives a clear warning', () => {
  const r = RT.analyze('   ');
  assert.equal(r.tokens.length, 0);
  assert.ok(r.warnings.some(w => /Empty input/.test(w)));
});

test('toCssVariables preserves names, order, scopes and @media nesting', () => {
  const css = ':root { --color-brand: #3b82f6; --space-4: 1rem; }\n[data-theme="dark"] { --color-brand: #60a5fa; }\n@media (prefers-color-scheme: dark) { :root { --color-bg: #0b1120; } }';
  const out = RT.toCssVariables(RT.analyze(css));
  assert.ok(out.includes(':root {\n  --color-brand: #3b82f6;\n  --space-4: 1rem;\n}'));
  assert.ok(out.includes('[data-theme="dark"] {\n  --color-brand: #60a5fa;\n}'));
  assert.ok(out.includes('@media (prefers-color-scheme: dark) {\n  :root {\n    --color-bg: #0b1120;\n  }\n}'));
  assert.ok(out.indexOf('--color-brand: #3b82f6') < out.indexOf('[data-theme="dark"]'));
});

test('toCssVariables keeps !important and handles empty results', () => {
  const out = RT.toCssVariables(RT.analyze(':root { --x: 1px !important; }'));
  assert.ok(out.includes('--x: 1px !important;'));
  assert.ok(RT.toCssVariables(RT.analyze('')).includes('no CSS custom properties'));
});

test('toTailwindTheme maps tokens into Tailwind v4 namespaces', () => {
  const css = [
    ':root { --color-brand: #3b82f6; --text-link: #3b82f6; --space-4: 1rem; --radius-md: 0.625rem;',
    '  --shadow-sm: 0 1px 2px rgba(0,0,0,.1); --font-size-base: 1rem; --font-sans: Inter, sans-serif;',
    '  --font-weight-bold: 700; --duration-fast: 150ms; --z-modal: 50; }',
    '[data-theme="dark"] { --color-brand: #60a5fa; }'
  ].join('\n');
  const out = RT.toTailwindTheme(RT.analyze(css));
  const themeBlock = out.slice(out.indexOf('@theme {'), out.indexOf('Scoped overrides'));
  assert.ok(out.includes('@theme {'));
  assert.ok(themeBlock.includes('  --color-brand: #3b82f6;'));
  assert.ok(themeBlock.includes('  --color-text-link: #3b82f6;'));
  assert.ok(themeBlock.includes('  --spacing-4: 1rem;'));
  assert.ok(themeBlock.includes('  --radius-md: 0.625rem;'));
  assert.ok(themeBlock.includes('  --shadow-sm: 0 1px 2px rgba(0,0,0,.1);'));
  assert.ok(themeBlock.includes('  --text-base: 1rem;'));
  assert.ok(themeBlock.includes('  --font-sans: Inter, sans-serif;'));
  assert.ok(themeBlock.includes('  --font-weight-bold: 700;'));
  assert.ok(themeBlock.includes('  --duration-fast: 150ms;'));
  assert.ok(themeBlock.includes('  --z-modal: 50;'));
  assert.ok(!themeBlock.includes('--color-brand: #60a5fa'));
  assert.ok(out.includes('[data-theme="dark"] {\n  --color-brand: #60a5fa;\n}'));
});

test('toTailwindTheme keeps @media overrides outside @theme and dedupes names', () => {
  const css = ':root { --brand: #3b82f6; --color-brand: #3b82f6; }\n@media (prefers-color-scheme: dark) { :root { --brand: #60a5fa; } }';
  const out = RT.toTailwindTheme(RT.analyze(css));
  assert.ok(out.includes('skipped duplicate theme names'));
  assert.ok(out.includes('@media (prefers-color-scheme: dark) {\n  :root {\n    --color-brand: #60a5fa;\n  }\n}'));
  assert.ok(out.indexOf('Scoped overrides') < out.indexOf('@media (prefers-color-scheme: dark)'));
});

test('toTailwindTheme handles empty tokens', () => {
  assert.ok(RT.toTailwindTheme(RT.analyze('')).includes('no tokens'));
});

test('toDesignTokens builds DTCG tokens with role + scope extensions', () => {
  const css = ':root { --color-brand: #3b82f6; --border-focus: #3b82f6; --text-link: #3b82f6; --space-4: 1rem; --font-weight-bold: 700; --ease-out: cubic-bezier(0.22, 1, 0.36, 1); }\n[data-theme="dark"] { --color-brand: #60a5fa; }';
  const r = RT.analyze(css);
  const dt = RT.toDesignTokens(r);
  assert.ok(typeof dt.$description === 'string');
  const brand = dt.color['color-brand'];
  assert.equal(brand.$type, 'color');
  assert.equal(brand.$value, '#3b82f6');
  assert.equal(brand.$extensions['com.roottoken'].cssVariable, '--color-brand');
  assert.deepEqual(brand.$extensions['com.roottoken'].roles, ['accent']);
  assert.equal(brand.$extensions['com.roottoken'].roleCollision, true);
  assert.ok(brand.$extensions['com.roottoken'].sharedColorWith.includes('--border-focus'));
  assert.deepEqual(dt.spacing['space-4'], {
    $type: 'dimension', $value: { value: 1, unit: 'rem' },
    $description: 'CSS var --space-4 · roles: none · scope: :root',
    $extensions: {
      'com.roottoken': {
        cssVariable: '--space-4', selector: ':root', scope: ':root', media: [], category: 'spacing',
        resolved: '1rem', roles: [], roleCollision: false
      }
    }
  });
  assert.equal(dt.typography['font-weight-bold'].$type, 'fontWeight');
  assert.equal(dt.typography['font-weight-bold'].$value, 700);
  assert.deepEqual(dt.motion['ease-out'].$value, [0.22, 1, 0.36, 1]);
  assert.equal(dt.motion['ease-out'].$type, 'cubicBezier');
  const ext = dt.$extensions['com.roottoken'];
  assert.equal(ext.roleCollisions.length, 1);
  assert.equal(ext.roleCollisions[0].color, '#3b82f6');
  assert.ok(ext.scopedTokens['[data-theme="dark"]'].color['color-brand']);
  assert.equal(ext.scopedTokens['[data-theme="dark"]'].color['color-brand'].$value, '#60a5fa');
  // JSON serialisable round-trip
  const round = JSON.parse(JSON.stringify(dt));
  assert.equal(round.color['color-brand'].$value, '#3b82f6');
});

test('toDesignTokens handles empty result', () => {
  const dt = RT.toDesignTokens(RT.analyze(''));
  assert.equal(dt.$extensions['com.roottoken'].stats.tokens, 0);
});

test('diffCss reports added, removed, changed and unchanged tokens', () => {
  const before = ':root { --a: #fff; --b: 1rem; --c: red; } [data-theme="dark"] { --d: #000; }';
  const after = ':root { --a: #000; --b: 1rem; --d: 2rem; } [data-theme="dark"] { --d: #000; }';
  const d = RT.diffCss(before, after);
  assert.deepEqual(d.added.map(x => x.name), ['--d']);
  assert.deepEqual(d.removed.map(x => x.name), ['--c']);
  assert.deepEqual(d.changed.map(x => x.name), ['--a']);
  assert.equal(d.changed[0].before.value, '#fff');
  assert.equal(d.changed[0].after.value, '#000');
  assert.equal(d.summary.added, 1);
  assert.equal(d.summary.removed, 1);
  assert.equal(d.summary.changed, 1);
  assert.equal(d.summary.unchanged, 2);
  assert.equal(d.summary.beforeTokens, 4);
  assert.equal(d.summary.afterTokens, 4);
});

test('same token name in different scopes diffs independently', () => {
  const d = RT.diffCss(':root { --bg: #fff; } [data-theme="dark"] { --bg: #000; }', ':root { --bg: #f8fafc; } [data-theme="dark"] { --bg: #000; }');
  assert.equal(d.changed.length, 1);
  assert.equal(d.changed[0].scope, ':root');
  assert.equal(d.removed.length, 0);
});

test('diffCss handles aliases whose resolved value changes', () => {
  const d = RT.diffCss(':root { --base: #3b82f6; --alias: var(--base); }', ':root { --base: #2563eb; --alias: var(--base); }');
  const aliasChange = d.changed.find(x => x.name === '--alias');
  assert.ok(aliasChange, 'alias should be reported when its resolved value changes');
  assert.equal(aliasChange.after.resolved, '#2563eb');
});

/* ---------- presets ---------- */

test('all three presets parse with substantial token counts', () => {
  assert.deepEqual(PRESETS.order, ['saas', 'editorial', 'ecommerce']);
  for (const id of PRESETS.order) {
    const r = RT.analyze(PRESETS.presets[id].css);
    assert.ok(r.tokens.length >= 40, id + ' tokens: ' + r.tokens.length);
    assert.ok(r.collisions.length >= 1, id + ' should have role collisions');
    assert.equal(r.warnings.length, 0, id + ' warnings: ' + r.warnings.join('; '));
  }
});

test('SaaS preset: #3b82f6 is accent + border + text across scopes', () => {
  const r = RT.analyze(PRESETS.presets.saas.css);
  const light = r.collisions.find(g => g.color === '#3b82f6');
  assert.ok(light, 'light collision group');
  assert.deepEqual(light.roles, ['accent', 'background', 'border', 'text']);
  assert.ok(light.tokens.some(t => t.name === '--color-brand' && t.roles.includes('background')));
  const dark = r.collisions.find(g => g.color === '#60a5fa');
  assert.ok(dark, 'dark collision group');
  const scopes = r.scopes.map(s => s.label);
  assert.ok(scopes.includes(':root'));
  assert.ok(scopes.includes('[data-theme="dark"]'));
  assert.ok(scopes.includes('@media (prefers-color-scheme: dark) :root'));
});

test('Editorial preset: amber collision and serif typography classification', () => {
  const r = RT.analyze(PRESETS.presets.editorial.css);
  const g = r.collisions.find(x => x.color === '#b45309');
  assert.ok(g);
  assert.ok(g.roles.includes('accent') && g.roles.includes('border') && g.roles.includes('text'));
  assert.equal(r.tokens.find(t => t.name === '--font-serif').category, 'fontFamily');
  assert.equal(r.tokens.find(t => t.name === '--measure').category, 'length');
});

test('E-commerce preset: alias chain and sale-red collision', () => {
  const r = RT.analyze(PRESETS.presets.ecommerce.css);
  const link = r.tokens.find(t => t.name === '--color-link');
  assert.equal(link.resolved, '#2563eb');
  assert.equal(link.colorKey, '#2563eb');
  const linkGroup = r.collisions.find(x => x.color === '#2563eb');
  assert.ok(linkGroup, 'brand vs link text is a collision');
  const sale = r.collisions.find(x => x.color === '#e11d48');
  assert.ok(sale);
  assert.ok(sale.roles.includes('border') && sale.roles.includes('text') && sale.roles.includes('accent'));
  const shadowCard = r.tokens.find(t => t.name === '--shadow-card');
  assert.equal(shadowCard.category, 'shadow');
  assert.equal(shadowCard.resolved, '0 8px 24px rgba(15, 23, 42, 0.10)');
  assert.equal(shadowCard.resolvedDifferent, true);
});

test('presets export cleanly to all three formats', () => {
  for (const id of PRESETS.order) {
    const r = RT.analyze(PRESETS.presets[id].css);
    const css = RT.toCssVariables(r);
    const tw = RT.toTailwindTheme(r);
    const dt = RT.toDesignTokens(r);
    assert.ok(css.includes(':root {'));
    assert.ok(tw.includes('@theme {'));
    assert.ok(Object.keys(dt).length >= 4);
    assert.doesNotThrow(() => JSON.stringify(dt));
  }
});

/* ---------- bookmarklet artifact (built by scripts/build.mjs) ---------- */

test('bookmarklet artifact is a valid, decodable javascript: URI', () => {
  const dataFile = path.join(ROOT, 'assets', 'bookmarklet-data.js');
  assert.ok(fs.existsSync(dataFile), 'assets/bookmarklet-data.js missing — run scripts/build.mjs');
  const src = fs.readFileSync(dataFile, 'utf8');
  const m = /window\.ROOTTOKEN_BOOKMARKLET\s*=\s*("(?:[^"\\]|\\.)*")/.exec(src);
  assert.ok(m, 'bookmarklet URI assignment not found');
  const uri = JSON.parse(m[1]);
  assert.ok(uri.startsWith('javascript:'), 'must start with javascript:');
  assert.ok(uri.length > 2000 && uri.length < 120000, 'unexpected length ' + uri.length);
  const code = decodeURIComponent(uri.slice('javascript:'.length));
  assert.ok(code.includes('RootTokenCore'), 'core must be bundled inside the bookmarklet');
  assert.ok(!/\s/.test(uri), 'URI must not contain raw whitespace');
  assert.doesNotThrow(() => new Function(code), 'bookmarklet code must parse as JavaScript');
  const decoded = decodeURIComponent(uri.slice('javascript:'.length));
  assert.equal(decoded, code);
});
