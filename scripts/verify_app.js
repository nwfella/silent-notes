#!/usr/bin/env node
/* Tier-1 gate: static checks over index.html + behavioural tests of the extracted CORE.
   Run: node scripts/verify_app.js */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto').webcrypto;

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

let pass = 0, fail = 0;
const failures = [];
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label + (detail ? '  [' + detail + ']' : '')); }
  else { fail++; failures.push(label); console.log('  FAIL ' + label + (detail ? '  [' + detail + ']' : '')); }
}
function eq(label, actual, expected) {
  const a = typeof actual === 'string' ? actual : JSON.stringify(actual);
  const e = typeof expected === 'string' ? expected : JSON.stringify(expected);
  ok(label, a === e, a === e ? '' : 'got ' + a + ' want ' + e);
}

/* ============ 1. static checks ============ */
console.log('\n[1] static');

const CORE_START = '/* CORE-START */', CORE_END = '/* CORE-END */';
const cs = html.indexOf(CORE_START), ce = html.indexOf(CORE_END);
ok('CORE markers exist', cs >= 0 && ce > cs, 'start=' + cs + ' end=' + ce);
const coreSrc = html.slice(cs + CORE_START.length, ce);
const CORE = new Function(coreSrc + '\nreturn CORE;')();
ok('CORE extracted', !!CORE && typeof CORE.encryptPayload === 'function', Object.keys(CORE).length + ' exports');

const coreStripped = coreSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const banned = [
  ['document access', /\bdocument\s*\./],
  ['window access', /\bwindow\s*\./],
  ['localStorage', /\blocalStorage\b/],
  ['fetch(', /\bfetch\s*\(/],
  ['XMLHttpRequest', /\bXMLHttpRequest\b/],
  ['browser-only globals', /\b(HTMLElement|requestAnimationFrame|navigator)\b/]
];
for (const [name, re] of banned) ok('core has no ' + name, !re.test(coreStripped));

ok('no <script src>', !/<script\s[^>]*src=/i.test(html));
const links = html.match(/<link\b[^>]*>/gi) || [];
ok('single <link> in the markup (data: favicon only — the manifest is attached at runtime on http(s))', links.length === 1 && /rel="icon"/.test(links[0]) && /href="data:/.test(links[0]), links.length + ' link tags');
ok('head script attaches <link rel=manifest> only when served over http(s)', /location\.protocol !== 'https:' && location\.protocol !== 'http:'[\s\S]*createElement\('link'\)[\s\S]*rel = 'manifest'[\s\S]*manifest\.webmanifest/.test(html.slice(0, html.indexOf('<style>'))));
ok('no external stylesheets', !/rel="stylesheet"/i.test(html));
const urls = (html.match(/https?:\/\/[^\s"'<>\\]+/g) || []).filter(u => !/^http:\/\/www\.w3\.org\/2000\/svg$/.test(u));
eq('no offsite URLs (only SVG xmlns)', JSON.stringify(urls), '[]');
ok('no fetch( anywhere', !/\bfetch\s*\(/.test(html));
ok('no XMLHttpRequest anywhere', !/\bXMLHttpRequest\b/.test(html));
ok('CSP meta with default-src none', /<meta http-equiv="Content-Security-Policy" content="[^"]*default-src 'none'[^"]*script-src 'unsafe-inline'/.test(html));
ok('CSP allows manifest-src self + worker-src self (needed for install/SW)', /<meta http-equiv="Content-Security-Policy" content="[^"]*manifest-src 'self'[^"]*worker-src 'self'/.test(html));
ok('CSP still blocks connections (no connect-src / fetch-src relaxation)', !/connect-src/.test(html) && /default-src 'none'/.test(html));
ok('no <iframe>, <object>, <embed>', !/<(iframe|object|embed)\b/i.test(html));
ok('[hidden] display none !important', /\[hidden\]\{display:none!important\}/.test(html));
ok('test hook exposed on window', /window\.__notes\s*=/.test(html));
ok('boot() called at end', /boot\(\);\s*\}\)\(\);/.test(html));

/* passphrase eyeball toggles */
const pwFields = html.match(/<input\b[^>]*type="password"[^>]*>/g) || [];
ok('10 passphrase fields, each with an id', pwFields.length === 10 && pwFields.every(t => /\bid="[^"]+"/.test(t)), pwFields.length + ' fields');
ok('eyeball CSS present, token-only colours, input padded for the button', /\.pw-wrap\{position:relative\}/.test(html) && /\.pw-wrap \.text-input\{padding-right:44px\}/.test(html) && /\.pw-eye\{position:absolute[^}]*var\(--muted\)/.test(html) && /\.pw-eye:hover\{background:var\(--hover\);color:var\(--ink\)\}/.test(html));
ok('eyeball JS wraps every password input and adds a labelled type=button toggle', /function initPwEyes\(\)/.test(html) && /querySelectorAll\('input\[type="password"\]'\)/.test(html) && /btn\.type = 'button'/.test(html) && /btn\.setAttribute\('data-for', input\.id\)/.test(html) && /aria-pressed/.test(html));
ok('toggle swaps password<->text with eye<->eye-off icons and matching aria labels', /input\.type = show \? 'text' : 'password'/.test(html) && /'Hide passphrase' : 'Show passphrase'/.test(html) && /const EYE_ON = '<svg/.test(html) && /const EYE_OFF = '<svg/.test(html) && /btn\.innerHTML = show \? EYE_OFF : EYE_ON/.test(html));
ok('eyeballs re-mask on lock/welcome screens, welcome Back and all dialog closes', /if \(name !== 'app'\) resetPwEyes\(\);/.test(html) && (html.match(/resetPwEyes\(\);/g) || []).length === 6 && /btnWelcomeBack'\)\.addEventListener\('click', function \(\) \{[\s\S]{0,220}resetPwEyes\(\); \}\);/.test(html));
ok('initPwEyes runs at startup and a click returns focus to the field', /initPwEyes\(\);/.test(html) && /setPwEye\(btn, input, input\.type === 'password'\);\s*input\.focus\(\);/.test(html));

/* every literal $("id") resolves to markup */
const usedIds = new Set();
const idRe = /\$\('([a-zA-Z0-9_-]+)'\)/g;
let m;
while ((m = idRe.exec(html))) usedIds.add(m[1]);
const missing = [...usedIds].filter(id => html.indexOf('id="' + id + '"') < 0);
ok('all ' + usedIds.size + ' $("id") lookups exist in markup', missing.length === 0, missing.join(',') || 'all resolve');

const scriptTags = html.match(/<script\b[^>]*>/gi) || [];
ok('exactly two inline <script> blocks (theme boot + app)', scriptTags.length === 2 && scriptTags.every(t => !/\bsrc=/i.test(t)) && (html.match(/<\/script>/gi) || []).length === 2, scriptTags.length + ' tags');
const headPart = html.slice(0, html.indexOf('<style>'));
ok('head theme bootstrap applies saved theme before paint', /<script>[\s\S]*localStorage\.getItem\('quiet-notes\.theme'\)[\s\S]*'paper'[\s\S]*'night'[\s\S]*'amber'[\s\S]*'blue'[\s\S]*setAttribute\('data-theme'[\s\S]*<\/script>/.test(headPart));

/* ============ 1b. theming (palettes, tokens, contrast) ============ */
console.log('\n[1b] theming');
const styleStart = html.indexOf('<style>'), styleEnd = html.indexOf('</style>');
const cssText = html.slice(styleStart, styleEnd);

ok('<html> ships data-theme="paper" default', /<html lang="en" data-theme="paper">/.test(html));
ok('<meta name="theme-color"> present', /<meta name="theme-color" content="#f5f4f0">/.test(html));
ok('theme choice is never auto-picked from prefers-color-scheme', !/prefers-color-scheme/.test(html));

function tokenBlock(selRe) {
  const m = cssText.match(selRe);
  if (!m) return null;
  const body = m[1];
  const out = {};
  const re = /--([a-z0-9-]+)\s*:\s*([^;}]+)/g;
  let t;
  while ((t = re.exec(body))) out[t[1]] = t[2].trim();
  return out;
}
const rootBlock = tokenBlock(/:root\s*\{([\s\S]*?)\n\}/);
const nightBlock = tokenBlock(/html\[data-theme="night"\]\s*\{([\s\S]*?)\n\}/);
const amberBlock = tokenBlock(/html\[data-theme="amber"\]\s*\{([\s\S]*?)\n\}/);
const blueBlock = tokenBlock(/html\[data-theme="blue"\]\s*\{([\s\S]*?)\n\}/);
ok(':root palette block found', !!rootBlock && Object.keys(rootBlock).length > 25, rootBlock && Object.keys(rootBlock).length + ' tokens');
ok('night palette block found', !!nightBlock && Object.keys(nightBlock).length > 25, nightBlock && Object.keys(nightBlock).length + ' tokens');
ok('amber palette block found', !!amberBlock && Object.keys(amberBlock).length > 25, amberBlock && Object.keys(amberBlock).length + ' tokens');
ok('blue palette block found', !!blueBlock && Object.keys(blueBlock).length > 25, blueBlock && Object.keys(blueBlock).length + ' tokens');

const FONTS = ['sans', 'serif'];
const colorTokens = (b) => Object.keys(b).filter(k => !FONTS.includes(k)).sort();
const rootTokens = colorTokens(rootBlock);
eq('night overrides the COMPLETE token set (parity)', colorTokens(nightBlock), rootTokens);
eq('amber overrides the COMPLETE token set (parity)', colorTokens(amberBlock), rootTokens);
eq('blue overrides the COMPLETE token set (parity)', colorTokens(blueBlock), rootTokens);
ok('fonts live only on :root', FONTS.every(f => rootBlock[f] && !nightBlock[f] && !amberBlock[f] && !blueBlock[f]));
const schemeOf = (sel) => (cssText.match(new RegExp(sel + '\\s*\\{([\\s\\S]*?)\\n\\}')) || [])[1] || '';
ok(':root declares color-scheme:light', /color-scheme\s*:\s*light/.test(schemeOf(':root')));
ok('night declares color-scheme:dark', /color-scheme\s*:\s*dark/.test(schemeOf('html\\[data-theme="night"\\]')));
ok('amber declares color-scheme:dark', /color-scheme\s*:\s*dark/.test(schemeOf('html\\[data-theme="amber"\\]')));
ok('blue declares color-scheme:dark', /color-scheme\s*:\s*dark/.test(schemeOf('html\\[data-theme="blue"\\]')));

/* every colour below the palette blocks must be a token reference */
const lastPaletteIdx = cssText.indexOf('html[data-theme="blue"]');
const componentCss = cssText.slice(cssText.indexOf('\n}', lastPaletteIdx) + 2);
const strayHex = componentCss.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
const strayRgb = componentCss.match(/\brgba?\(/g) || [];
ok('no hex literals in component CSS (all via tokens)', strayHex.length === 0, strayHex.slice(0, 5).join(',') || 'none');
ok('no rgb()/rgba() literals in component CSS', strayRgb.length === 0, strayRgb.slice(0, 5).join(',') || 'none');

/* DOM layer: theme machinery present, stored under its own key */
const domLayer = html.slice(html.indexOf('/* CORE-END */'));
ok('THEME_KEY defined apart from the vault key', /const THEME_KEY = 'quiet-notes\.theme'/.test(domLayer) && CORE.STORAGE_KEY !== 'quiet-notes.theme');
ok('THEMES map lists paper/night/amber/blue', /THEMES = \{[\s\S]*paper:[\s\S]*night:[\s\S]*amber:[\s\S]*blue:/.test(domLayer));
ok('display names: Schlibskhuns Honey + Blue Tao', /amber: \{ name: 'Schlibskhuns Honey'[\s\S]*blue: \{ name: 'Blue Tao'/.test(domLayer));
ok('applyTheme sets data-theme + theme-color meta + persists', /function applyTheme[\s\S]*setAttribute\('data-theme'[\s\S]*setAttribute\('content'[\s\S]*localStorage\.setItem\(THEME_KEY/.test(domLayer));
ok('theme changes are wired to the selects', /THEME_SELECTS\.forEach\(function \(sid\) \{[\s\S]*addEventListener\('change'[\s\S]*applyTheme\(el\.value, true\)/.test(domLayer));
ok('applyTheme is NOT part of the save pipeline (no markDirty in applyTheme)', !/function applyTheme[\s\S]{0,600}markDirty/.test(domLayer));

for (const [sid, labelRe] of [
  ['themeSelect', /<label class="set-label" for="themeSelect">Theme<\/label>/],
  ['themeSelectWelcome', /<label for="themeSelectWelcome">Theme<\/label>/],
  ['themeSelectLock', /<label for="themeSelectLock">Theme<\/label>/]
]) {
  const sel = html.match(new RegExp('<select[^>]*id="' + sid + '"[^>]*>([\\s\\S]*?)</select>'));
  ok('select #' + sid + ' exists with a label', !!sel && labelRe.test(html));
  const vals = sel ? (sel[1].match(/value="([a-z]+)"/g) || []).map(v => v.split('"')[1]) : [];
  eq('#' + sid + ' offers exactly paper/night/amber/blue', vals, ['paper', 'night', 'amber', 'blue']);
  ok('#' + sid + ' labels the renamed amber option "Schlibskhuns Honey"', /<option value="amber">Schlibskhuns Honey<\/option>/.test(sel ? sel[1] : ''));
  ok('#' + sid + ' labels the blue option "Blue Tao"', /<option value="blue">Blue Tao<\/option>/.test(sel ? sel[1] : ''));
}
ok('settings select sits inside the settings dialog', /<dialog id="dlgSettings"[\s\S]*id="themeSelect"[\s\S]*<\/dialog>/.test(html));

/* contrast math over the authored palettes */
function parseCol(v) {
  const m = String(v).match(/rgba?\(([^)]+)\)/);
  if (m) return m[1].split(',').slice(0, 3).map(x => parseFloat(x));
  const h = String(v).trim().replace('#', '');
  if (/^[0-9a-fA-F]{6}$/.test(h)) return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  if (/^[0-9a-fA-F]{3}$/.test(h)) return h.split('').map(c => parseInt(c + c, 16));
  return null;
}
function lumOf(css) {
  const c = parseCol(css); if (!c) return null;
  const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}
function crOf(a, b) {
  const la = lumOf(a), lb = lumOf(b);
  if (la === null || lb === null) return 0;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
const palettes = { paper: rootBlock, night: nightBlock, amber: amberBlock, blue: blueBlock };
const contrastPairs = [
  ['ink', 'bg', 7], ['ink', 'panel', 7], ['ink', 'bg2', 7],
  ['muted', 'panel', 4.5], ['muted', 'bg2', 4.5], ['muted', 'bg', 4.5],
  ['faint', 'panel', 3],
  ['accent', 'panel', 4.5], ['accent', 'bg2', 4.5], ['accent', 'accent-soft', 4.5],
  ['on-accent', 'accent', 4.5], ['on-accent', 'accent-hover', 4.5],
  ['danger', 'panel', 4.5], ['on-danger', 'danger', 4.5], ['on-danger', 'danger-hover', 4.5],
  ['warn-ink', 'warn-bg', 4.5], ['ink', 'accent-soft', 7],
  ['toast-ink', 'toast-bg', 7], ['toast-ink', 'toast-warn', 4.5], ['toast-ink', 'toast-err', 4.5]
];
for (const [name, pal] of Object.entries(palettes)) {
  let worst = { pair: '', v: 99 };
  const fails = [];
  for (const [fg, bg, floor] of contrastPairs) {
    const v = crOf(pal[fg], pal[bg]);
    if (v < floor) fails.push(fg + '/' + bg + '=' + v.toFixed(2) + '<' + floor);
    if (v < worst.v) worst = { pair: fg + '/' + bg, v };
  }
  ok(name + ' clears all 20 contrast floors', fails.length === 0, fails.length ? fails.join(' ') : 'tightest ' + worst.pair + ' ' + worst.v.toFixed(2) + ':1');
}
ok('paper background is light (luminance > 0.5)', lumOf(palettes.paper.bg) > 0.5, lumOf(palettes.paper.bg).toFixed(3));
ok('night background is dark (luminance < 0.1)', lumOf(palettes.night.bg) < 0.1, lumOf(palettes.night.bg).toFixed(3));
ok('amber background is dark (luminance < 0.1)', lumOf(palettes.amber.bg) < 0.1, lumOf(palettes.amber.bg).toFixed(3));
ok('blue background is dark (luminance < 0.1)', lumOf(palettes.blue.bg) < 0.1, lumOf(palettes.blue.bg).toFixed(3));
eq('four distinct page backgrounds', new Set([palettes.paper.bg, palettes.night.bg, palettes.amber.bg, palettes.blue.bg]).size, 4);

/* blue-light rule: every amber surface and ink has blue strictly below red */
const WARM_KEYS = ['bg', 'bg2', 'panel', 'line', 'line-strong', 'ink', 'muted', 'faint', 'placeholder', 'accent', 'accent-hover', 'accent-soft', 'on-accent', 'danger', 'danger-hover', 'danger-soft', 'warn-bg', 'warn-ink', 'hover', 'hover-soft', 'toast-bg', 'toast-ink', 'backdrop'];
const notWarm = WARM_KEYS.filter(k => {
  const c = parseCol(palettes.amber[k]);
  return !c || !(c[2] < c[0]);
});
ok('amber: blue < red on all ' + WARM_KEYS.length + ' surface/ink tokens', notWarm.length === 0, notWarm.length ? notWarm.join(',') : 'all warm');

/* blue tao rule: the blue surfaces and inks are blue-dominant (blue > red) */
const COOL_KEYS = ['bg', 'bg2', 'panel', 'line', 'ink', 'muted', 'faint', 'accent', 'accent-soft', 'toast-bg'];
const notCool = COOL_KEYS.filter(k => {
  const c = parseCol(palettes.blue[k]);
  return !c || !(c[2] > c[0]);
});
ok('blue: blue > red on all ' + COOL_KEYS.length + ' key surface/ink tokens', notCool.length === 0, notCool.length ? notCool.join(',') : 'all cool');


/* ============ 1c. installable app: manifest + icons + service worker ============ */
console.log('\n[1c] installable app');
const rdFile = (f) => { try { return fs.readFileSync(path.join(ROOT, f)); } catch (e) { return null; } };
const manifestBuf = rdFile('manifest.webmanifest');
ok('manifest.webmanifest exists', !!manifestBuf);
let manifest = null;
try { manifest = JSON.parse(manifestBuf.toString('utf8')); } catch (e) { manifest = null; }
ok('manifest parses as a JSON object', !!manifest && typeof manifest === 'object' && !Array.isArray(manifest));
eq('manifest name / short_name', [manifest && manifest.name, manifest && manifest.short_name], ['Silent Notes', 'Silent Notes']);
ok('manifest description present', !!(manifest && manifest.description && manifest.description.length > 30));
eq('manifest display standalone, start_url, scope and id at ./', [manifest && manifest.display, manifest && manifest.start_url, manifest && manifest.scope, manifest && manifest.id], ['standalone', './', './', './']);
ok('manifest theme_color + background_color are hex', !!(manifest && /^#[0-9a-f]{6}$/i.test(manifest.theme_color) && /^#[0-9a-f]{6}$/i.test(manifest.background_color)));
const mIcons = (manifest && Array.isArray(manifest.icons)) ? manifest.icons : [];
ok('icons: 192 any + 512 any + 512 maskable', ['192x192|any', '512x512|any', '512x512|maskable'].every(w => mIcons.some(i => i.sizes === w.split('|')[0] && i.purpose === w.split('|')[1])));
for (const ic of mIcons) {
  const buf = rdFile(String(ic.src));
  const isPng = !!buf && buf.length > 24 && buf.slice(0, 8).toString('hex') === '89504e470d0a1a0a';
  const w = isPng ? buf.readUInt32BE(16) : 0, h = isPng ? buf.readUInt32BE(20) : 0;
  ok('icon ' + ic.src + ' is a real PNG of ' + ic.sizes, isPng && (w + 'x' + h) === ic.sizes && ic.type === 'image/png' && buf.length > 500, w + 'x' + h + ', ' + (buf ? buf.length : 0) + ' B');
}
ok('all manifest icon srcs are local relative paths', mIcons.length > 0 && mIcons.every(i => /^[a-z0-9.-]+\.png$/i.test(i.src)));

const swSrc = (rdFile('sw.js') || '').toString('utf8');
ok('sw.js exists', swSrc.length > 200);
ok('sw.js precaches ./ and ./index.html via addAll(ASSETS)', /'\.\/'/.test(swSrc) && /'\.\/index\.html'/.test(swSrc) && /c\.addAll\(ASSETS\)/.test(swSrc));
ok('sw.js handles install / activate / fetch', /addEventListener\('install'/.test(swSrc) && /addEventListener\('activate'/.test(swSrc) && /addEventListener\('fetch'/.test(swSrc));
ok('sw.js is network-first for navigations, falling back to cached index.html', /req\.mode === 'navigate'/.test(swSrc) && /fetch\(req\)[\s\S]*?\.catch\(\(\) => caches\.match\(req\)\.then\(\(r\) => r \|\| caches\.match\('\.\/index\.html'\)\)\)/.test(swSrc));
ok('sw.js only handles same-origin GETs', /req\.method !== 'GET'/.test(swSrc) && /url\.origin !== self\.location\.origin/.test(swSrc));
ok('sw.js contains no hard-coded offsite origin', !/https?:\/\//.test(swSrc));

ok('index registers sw.js only over http(s) when serviceWorker exists', /'serviceWorker' in navigator && \(location\.protocol === 'https:' \|\| location\.protocol === 'http:'\)/.test(html) && /navigator\.serviceWorker\.register\('sw\.js'\)/.test(html));
ok('sw registers immediately at boot (no load listener) and swallows failure', /try \{ navigator\.serviceWorker\.register\('sw\.js'\)\.catch\(function \(\) \{[\s\S]*?\}\); \} catch \(e\) \{\}/.test(html) && !/addEventListener\('load', function \(\) \{\s*navigator\.serviceWorker/.test(html));
ok('sw registration lives in the DOM layer (after CORE-END)', html.indexOf("serviceWorker.register('sw.js')") > ce);
ok('index references no icon/sw paths besides the manifest link', !/icon-192|icon-512|icon-maskable/.test(html) && !/sw\.js/.test(html.replace(/register\('sw\.js'\)/g, '')));

/* app rename: display name is Silent Notes everywhere; on-disk compat ids keep their old spelling */
ok('no old display name "Quiet Notes" left in the app or manifest', !/Quiet Notes/.test(html) && !/Quiet Notes/.test((rdFile('manifest.webmanifest') || '').toString('utf8')));
ok('app name shown as "Silent Notes" (title, brand x4, dialog footer)', (html.match(/<title>Silent Notes<\/title>/) || []).length === 1 && (html.match(/<span>Silent Notes<\/span>/g) || []).length === 4 && /dlg-foot">Silent Notes · works offline/.test(html));
ok('rename kept the on-disk compat ids (vault key, format, theme key, payload app)', html.indexOf("'quiet-notes/vault/v1'") > 0 && html.indexOf("'quietnotes.vault/1'") > 0 && html.indexOf("'quiet-notes.theme'") > 0 && html.indexOf("app: 'quiet-notes'") > 0);
ok('export filename uses the new name', /const filename = 'silent-notes-backup-' \+ dateStamp\(\) \+ '\.json'/.test(html));
ok('sw cache uses the new prefix', /const CACHE = 'silent-notes-v1'/.test(swSrc));

/* ============ 2. CORE pure helpers ============ */
console.log('\n[2] CORE helpers');
const enc = new TextEncoder();

/* base64 against Node's own encoder */
for (const n of [0, 1, 2, 3, 15, 16, 31, 255, 256, 1000, 100000]) {
  const b = CORE.randomBytes(Math.max(n, 1)).subarray(0, n);
  const s = CORE.b64encode(b);
  const ref = Buffer.from(b).toString('base64');
  if (s !== ref) { ok('b64 matches Node at len ' + n, false, s.slice(0, 20) + ' vs ' + ref.slice(0, 20)); break; }
  const back = CORE.b64decode(s);
  if (Buffer.compare(Buffer.from(back), Buffer.from(b)) !== 0) { ok('b64 roundtrip at len ' + n, false); break; }
  if (n === 100000) ok('b64 matches Node + roundtrips through 100000 bytes', true);
}
ok('randomBytes(32) differ across calls', Buffer.compare(Buffer.from(CORE.randomBytes(32)), Buffer.from(CORE.randomBytes(32))) !== 0);
ok('randomBytes length honored', CORE.randomBytes(16).length === 16 && CORE.randomBytes(1).length === 1);

eq('KDF presets', CORE.KDF, { fast: 210000, standard: 600000, paranoid: 1200000 });
ok('KDF ordered fast < standard < paranoid', CORE.KDF.fast < CORE.KDF.standard && CORE.KDF.standard < CORE.KDF.paranoid);
eq('KDF names', CORE.KDF_NAMES, ['fast', 'standard', 'paranoid']);
eq('auto-lock ids', CORE.AUTO_LOCK_IDS, ['5', '15', 'never']);
ok('auto-lock ms: 5->300000, 15->900000, never->0', CORE.AUTO_LOCK_MS['5'] === 300000 && CORE.AUTO_LOCK_MS['15'] === 900000 && CORE.AUTO_LOCK_MS.never === 0);
eq('DEFAULT_SETTINGS', CORE.DEFAULT_SETTINGS, { kdfCost: 'standard', autoLock: '15' });
eq('STORAGE_KEY', CORE.STORAGE_KEY, 'quiet-notes/vault/v1');
eq('FORMAT', CORE.FORMAT, 'quietnotes.vault/1');

/* settings / payload normalization */
eq('normalizeSettings(null) -> defaults', CORE.normalizeSettings(null), { kdfCost: 'standard', autoLock: '15' });
eq('normalizeSettings keeps valid', CORE.normalizeSettings({ kdfCost: 'paranoid', autoLock: 'never' }), { kdfCost: 'paranoid', autoLock: 'never' });
eq('normalizeSettings scrubs junk', CORE.normalizeSettings({ kdfCost: 'aes-1', autoLock: '1' }), { kdfCost: 'standard', autoLock: '15' });
const ep = CORE.emptyPayload();
ok('emptyPayload shape', ep.app === 'quiet-notes' && ep.version === 1 && Array.isArray(ep.notes) && ep.notes.length === 0);
const np = CORE.normalizePayload({ notes: [null, 42, { id: 'a', title: 'T', body: 'B', updated: 5 }, { title: 'no id' }] });
ok('normalizePayload tolerates junk entries', np.notes.length === 4 && np.notes[0].id.length === 18 && np.notes[1].id.length === 18, 'ids ' + np.notes.map(n => n.id.length).join(','));
ok('normalizePayload keeps given timestamps', np.notes[2].updated === 5 && np.notes[2].created === 5);
ok('normalizePayload fills missing text', np.notes[3].title === 'no id' && np.notes[3].body === '');
ok('normalizePayload never returns shared array', CORE.normalizePayload({ notes: [] }).notes !== np.notes);

const srcPayload = { app: 'quiet-notes', version: 1, settings: { kdfCost: 'fast', autoLock: '5' }, notes: [{ id: 'x', title: 't', body: 'b', created: 1, updated: 2 }] };
const snap = CORE.snapshotPayload(srcPayload);
snap.notes[0].title = 'MUTATED'; snap.settings.autoLock = 'never';
ok('snapshotPayload is a deep copy', srcPayload.notes[0].title === 't' && srcPayload.settings.autoLock === '5');
eq('snapshotPayload keeps fields', CORE.snapshotPayload(srcPayload), srcPayload);

/* validation negatives */
const bad = [
  ['null', null], ['array', []], ['empty object', {}],
  ['wrong format', { format: 'other/1', mode: 'plain', payload: ep }],
  ['unknown mode', { format: CORE.FORMAT, mode: 'zip', payload: ep }],
  ['plain no payload', { format: CORE.FORMAT, mode: 'plain' }],
  ['plain notes not array', { format: CORE.FORMAT, mode: 'plain', payload: { app: 'quiet-notes', version: 1, notes: {} } }],
  ['plain note missing body', { format: CORE.FORMAT, mode: 'plain', payload: { app: 'quiet-notes', version: 1, notes: [{ id: 'a', title: 't' }] } }],
  ['payload wrong app', { app: 'other', version: 1, notes: [] }],
  ['payload wrong version', { app: 'quiet-notes', version: 2, notes: [] }]
];
for (const [label, sample] of bad) {
  ok('validateEnvelope rejects ' + label, CORE.validateEnvelope(sample).ok === false);
}
ok('validatePayload rejects note without body', CORE.validatePayload({ app: 'quiet-notes', version: 1, notes: [{ id: 'a', title: 't' }] }).ok === false);
ok('validatePayload accepts empty notes', CORE.validatePayload(ep).ok === true);

/* notes helpers */
const n1 = CORE.newNote(1000);
ok('newNote fields', typeof n1.id === 'string' && /^[0-9a-f]{18}$/.test(n1.id) && n1.title === '' && n1.body === '' && n1.created === 1000 && n1.updated === 1000, n1.id);
const ids = new Set(); for (let i = 0; i < 300; i++) ids.add(CORE.newId());
eq('300 generated ids unique', ids.size, 300);
eq('titleOf uses title', CORE.titleOf({ title: '  Hello  ', body: 'x' }), 'Hello');
eq('titleOf falls back to body line 1', CORE.titleOf({ title: ' ', body: '\n  first line  \nsecond' }), 'first line');
eq('titleOf truncates at 60 + ellipsis', CORE.titleOf({ title: '', body: 'A'.repeat(80) }), 'A'.repeat(60) + '…');
eq('titleOf empty note', CORE.titleOf({ title: '', body: '' }), 'Untitled note');
eq('previewOf with title uses whole body', CORE.previewOf({ title: 'T', body: 'alpha\nbeta' }), 'alpha beta');
eq('previewOf without title skips first line', CORE.previewOf({ title: '', body: 'alpha\nbeta\ngamma' }), 'beta gamma');
eq('previewOf empty', CORE.previewOf({ title: 'T', body: '' }), 'No additional text');
eq('previewOf truncates at 90 + ellipsis', CORE.previewOf({ title: 'T', body: 'B'.repeat(120) }), 'B'.repeat(90) + '…');
const unsorted = [{ id: 'a', title: '', body: '', updated: 1 }, { id: 'b', title: '', body: '', updated: 3 }, { id: 'c', title: '', body: '', updated: 2 }];
eq('sortNotes newest first', CORE.sortNotes(unsorted).map(n => n.id).join(''), 'bca');
eq('sortNotes does not mutate input', unsorted.map(n => n.id).join(''), 'abc');
const fnotes = [
  { id: 'a', title: 'Groceries', body: 'milk and eggs' },
  { id: 'b', title: 'Ideas', body: 'build a MILL machine' },
  { id: 'c', title: 'Diary', body: 'today was calm' }
];
eq('filterNotes matches title case-insens', CORE.filterNotes(fnotes, 'GROC').map(n => n.id).join(''), 'a');
eq('filterNotes matches body', CORE.filterNotes(fnotes, 'mill').map(n => n.id).join(''), 'b');
eq('filterNotes no match -> empty', CORE.filterNotes(fnotes, 'zzz').length, 0);
const allCopy = CORE.filterNotes(fnotes, '   ');
ok('filterNotes empty query copies array', allCopy.length === 3 && allCopy !== fnotes);
eq('relTime boundaries', [
  CORE.relTime(1000000, 1000000),
  CORE.relTime(1000000, 1059999),
  CORE.relTime(1000000, 1060000),
  CORE.relTime(1000000, 1000000 + 3600000),
  CORE.relTime(1000000, 1000000 + 86400000)
].join('|'), 'just now|just now|1m ago|1h ago|1d ago');
ok('relTime old date is YYYY-MM-DD', /^\d{4}-\d{2}-\d{2}$/.test(CORE.relTime(1000000, 1000000 + 10 * 86400000)));

/* ============ 3. CORE crypto ============ */
console.log('\n[3] CORE crypto (real WebCrypto, fast preset)');
const PAYLOAD = {
  app: 'quiet-notes', version: 1,
  settings: { kdfCost: 'fast', autoLock: '5' },
  notes: [
    { id: 'abc123', title: 'SECRET_TITLE_XYZ', body: 'SECRET_NOTE_PAYLOAD_XYZ ✓ emoji 🎉\nsecond line', created: 1, updated: 2 },
    { id: 'def456', title: '', body: 'plain second note', created: 3, updated: 4 }
  ]
};

async function independentDecrypt(env, pass, useAad) {
  const salt = Buffer.from(env.salt, 'base64');
  const iv = Buffer.from(env.iv, 'base64');
  const ct = Buffer.from(env.ct, 'base64');
  const base = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: env.kdf.iterations, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const alg = { name: 'AES-GCM', iv };
  if (useAad) alg.additionalData = enc.encode('quietnotes.vault/1|encrypted');
  const pt = await crypto.subtle.decrypt(alg, key, ct);
  return JSON.parse(new TextDecoder().decode(pt));
}

(async () => {
  const t0 = Date.now();
  const { envelope, key } = await CORE.encryptPayload(PAYLOAD, 'correct horse battery', 'fast');
  const msEnc = Date.now() - t0;
  ok('encryptPayload returns envelope + CryptoKey', envelope && key && key.type === 'secret', key && key.algorithm.name + ' ' + key.algorithm.length);
  ok('key is non-extractable', key.extractable === false);
  eq('envelope format/mode', { format: envelope.format, mode: envelope.mode }, { format: 'quietnotes.vault/1', mode: 'encrypted' });
  eq('envelope kdf header', envelope.kdf, { name: 'PBKDF2', hash: 'SHA-256', iterations: 210000 });
  ok('salt is 16 bytes', Buffer.from(envelope.salt, 'base64').length === 16, Buffer.from(envelope.salt, 'base64').length + 'B');
  ok('iv is 12 bytes', Buffer.from(envelope.iv, 'base64').length === 12, Buffer.from(envelope.iv, 'base64').length + 'B');
  const ctBuf = Buffer.from(envelope.ct, 'base64');
  const ptBytes = Buffer.byteLength(JSON.stringify(PAYLOAD));
  ok('ciphertext = plaintext + 16-byte GCM tag', ctBuf.length === ptBytes + 16, ctBuf.length + ' vs ' + (ptBytes + 16));
  ok('ciphertext carries no plaintext', ctBuf.indexOf(Buffer.from('SECRET_TITLE_XYZ')) < 0 && ctBuf.indexOf(Buffer.from('SECRET_NOTE_PAYLOAD_XYZ')) < 0);
  ok('envelope validates', CORE.validateEnvelope(envelope).ok === true);
  ok('encrypt fast preset took ' + msEnc + ' ms', msEnc < 4000);

  /* independent implementation (Node webcrypto, AAD built in the gate) can decrypt it */
  const ind = await independentDecrypt(envelope, 'correct horse battery', true);
  eq('independent Node decrypt matches payload', ind, PAYLOAD);
  let noAadFailed = false;
  try { await independentDecrypt(envelope, 'correct horse battery', false); } catch (e) { noAadFailed = true; }
  ok('decrypt without AAD fails (header is authenticated)', noAadFailed);

  const dec = await CORE.decryptEnvelope(envelope, 'correct horse battery');
  eq('CORE decryptEnvelope round-trips', dec.payload, PAYLOAD);
  ok('decryptEnvelope returns a working key', !!dec.key && dec.key.type === 'secret');

  let wrong = null;
  try { await CORE.decryptEnvelope(envelope, 'correct horse batteru'); } catch (e) { wrong = e; }
  ok('wrong passphrase -> WRONG_PASSPHRASE', wrong && wrong.code === 'WRONG_PASSPHRASE', wrong && (wrong.code || wrong.message));

  /* tamper tests: flip bytes in ct / iv / salt, change iterations */
  const tamperCt = JSON.parse(JSON.stringify(envelope));
  const tb = Buffer.from(tamperCt.ct, 'base64'); tb[tb.length - 3] ^= 0x01; tamperCt.ct = tb.toString('base64');
  let t1 = null; try { await CORE.decryptEnvelope(tamperCt, 'correct horse battery'); } catch (e) { t1 = e; }
  ok('tampered ciphertext rejected', t1 && t1.code === 'WRONG_PASSPHRASE');

  const tamperIv = JSON.parse(JSON.stringify(envelope));
  const ib = Buffer.from(tamperIv.iv, 'base64'); ib[0] ^= 0x01; tamperIv.iv = ib.toString('base64');
  let t2 = null; try { await CORE.decryptEnvelope(tamperIv, 'correct horse battery'); } catch (e) { t2 = e; }
  ok('tampered IV rejected', t2 && t2.code === 'WRONG_PASSPHRASE');

  const tamperIter = JSON.parse(JSON.stringify(envelope));
  tamperIter.kdf.iterations = 220000;
  let t3 = null; try { await CORE.decryptEnvelope(tamperIter, 'correct horse battery'); } catch (e) { t3 = e; }
  ok('changed iteration count rejected', t3 && t3.code === 'WRONG_PASSPHRASE');

  /* fresh salt + iv on every encryption */
  const second = await CORE.encryptPayload(PAYLOAD, 'correct horse battery', 'fast');
  ok('second encryption uses fresh salt', second.envelope.salt !== envelope.salt);
  ok('second encryption uses fresh IV', second.envelope.iv !== envelope.iv);
  ok('second ciphertext differs', second.envelope.ct !== envelope.ct);
  const dec2 = await CORE.decryptEnvelope(second.envelope, 'correct horse battery');
  eq('second envelope decrypts to same payload', dec2.payload, PAYLOAD);

  /* encryptWithKey: same salt+key, fresh iv, decrypts under the passphrase */
  const re = await CORE.encryptWithKey(PAYLOAD, dec.key, envelope.kdf.iterations, envelope.salt);
  ok('encryptWithKey keeps salt, fresh iv', re.salt === envelope.salt && re.iv !== envelope.iv && re.iv !== second.envelope.iv);
  eq('encryptWithKey output header', re.kdf, envelope.kdf);
  const redec = await CORE.decryptEnvelope(re, 'correct horse battery');
  eq('encryptWithKey + decryptEnvelope OK', redec.payload, PAYLOAD);

  /* plain envelope */
  const plain = CORE.plainEnvelope(PAYLOAD);
  eq('plainEnvelope shape', { format: plain.format, mode: plain.mode }, { format: 'quietnotes.vault/1', mode: 'plain' });
  ok('plainEnvelope validates', CORE.validateEnvelope(plain).ok === true);
  ok('plainEnvelope has no crypto fields', !('ct' in plain) && !('kdf' in plain) && !('salt' in plain));
  ok('plainEnvelope JSON contains the note text (by design)', JSON.stringify(plain).indexOf('SECRET_TITLE_XYZ') > 0);

  /* validation of mutated encrypted envelopes */
  const muts = [
    ['unsupported kdf name', e => { e.kdf.name = 'scrypt'; }],
    ['unsupported kdf hash', e => { e.kdf.hash = 'SHA-1'; }],
    ['zero iterations', e => { e.kdf.iterations = 0; }],
    ['low iterations', e => { e.kdf.iterations = 5000; }],
    ['huge iterations', e => { e.kdf.iterations = 1e9; }],
    ['fractional iterations', e => { e.kdf.iterations = 210000.5; }],
    ['string iterations', e => { e.kdf.iterations = '210000'; }],
    ['short salt', e => { e.salt = Buffer.alloc(8).toString('base64'); }],
    ['short iv', e => { e.iv = Buffer.alloc(8).toString('base64'); }],
    ['empty ct', e => { e.ct = ''; }],
    ['bad base64 salt', e => { e.salt = '!!!!'; }],
    ['missing ct', e => { delete e.ct; }]
  ];
  for (const [label, fn] of muts) {
    const c = JSON.parse(JSON.stringify(envelope));
    fn(c);
    ok('validateEnvelope rejects encrypted: ' + label, CORE.validateEnvelope(c).ok === false);
  }

  const nonEnc = JSON.parse(JSON.stringify(envelope));
  let ne = null; try { await CORE.decryptEnvelope(CORE.plainEnvelope(PAYLOAD), 'x'); } catch (e) { ne = e; }
  ok('decryptEnvelope refuses a plain envelope', !!ne && /not encrypted/i.test(ne.message));

  /* passphrase with unicode works */
  const uni = await CORE.encryptPayload({ ...PAYLOAD, notes: [] }, 'pässwörd-🔑-long', 'fast');
  const unidec = await CORE.decryptEnvelope(uni.envelope, 'pässwörd-🔑-long');
  ok('unicode passphrase round-trips', unidec.payload.notes.length === 0);

  console.log('\n==================================================');
  console.log(`verify_app: ${pass} passed, ${fail} failed`);
  if (fail) { console.log('FAILED: ' + failures.join(' | ')); process.exit(1); }
})();
