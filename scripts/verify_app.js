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
ok('single <link> (favicon) only', links.length === 1 && /rel="icon"/.test(links[0]) && /href="data:/.test(links[0]), links.length + ' link tags');
ok('no external stylesheets', !/rel="stylesheet"/i.test(html));
const urls = (html.match(/https?:\/\/[^\s"'<>\\]+/g) || []).filter(u => !/^http:\/\/www\.w3\.org\/2000\/svg$/.test(u));
eq('no offsite URLs (only SVG xmlns)', JSON.stringify(urls), '[]');
ok('no fetch( anywhere', !/\bfetch\s*\(/.test(html));
ok('no XMLHttpRequest anywhere', !/\bXMLHttpRequest\b/.test(html));
ok('CSP meta with default-src none', /<meta http-equiv="Content-Security-Policy" content="[^"]*default-src 'none'[^"]*script-src 'unsafe-inline'/.test(html));
ok('[hidden] display none !important', /\[hidden\]\{display:none!important\}/.test(html));
ok('test hook exposed on window', /window\.__notes\s*=/.test(html));
ok('boot() called at end', /boot\(\);\s*\}\)\(\);/.test(html));

/* every literal $("id") resolves to markup */
const usedIds = new Set();
const idRe = /\$\('([a-zA-Z0-9_-]+)'\)/g;
let m;
while ((m = idRe.exec(html))) usedIds.add(m[1]);
const missing = [...usedIds].filter(id => html.indexOf('id="' + id + '"') < 0);
ok('all ' + usedIds.size + ' $("id") lookups exist in markup', missing.length === 0, missing.join(',') || 'all resolve');

ok('single inline <script> block', (html.match(/<script\b/gi) || []).length === 1 && (html.match(/<\/script>/gi) || []).length === 1);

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
