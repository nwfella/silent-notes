#!/usr/bin/env node
/* Tier-2 browser gate for Silent Notes (single-file HTML, file:// origin).
   Drives real Chrome over CDP: first-run welcome, plain mode, note CRUD, search,
   enable encryption migration, lock / wrong passphrase, independent Node-side
   decrypt of what the page stored, change passphrase, idle auto-lock, export
   (real download file), import (plain + independently-built encrypted fixture),
   disable encryption, erase, and mobile 390px layout.

   Run: node scripts/browser_check.js [--url=file:///.../index.html] */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const nodeCrypto = require('crypto').webcrypto;
const { withPage } = require('./cdp');

const RAW_URL = (process.argv.find(a => a.startsWith('--url=')) || '').replace(/^--url=/, '');
const ROOT = path.join(__dirname, '..');
const URL_ = RAW_URL || ('file:///' + path.resolve(ROOT, 'index.html').replace(/\\/g, '/'));
const GATING_LIVE = !!RAW_URL;
console.log('GATING ' + (GATING_LIVE ? 'LIVE' : 'LOCAL') + ': ' + URL_);
const LIVE = GATING_LIVE && /^https?:/.test(URL_);

const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'silent-notes-gate-'));
const DL_DIR = path.join(SCRATCH, 'downloads');
fs.mkdirSync(DL_DIR);

const FORMAT = 'quietnotes.vault/1';
const STORAGE_KEY = 'quiet-notes/vault/v1';
const enc = new TextEncoder(), dec = new TextDecoder();

/* ---------- independent crypto (NOT the app's code) ---------- */
async function nodeDerive(pass, saltBytes, iterations) {
  const base = await nodeCrypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveKey']);
  return nodeCrypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function nodeDecrypt(env, pass) {
  const salt = Buffer.from(env.salt, 'base64');
  const iv = Buffer.from(env.iv, 'base64');
  const ct = Buffer.from(env.ct, 'base64');
  const key = await nodeDerive(pass, salt, env.kdf.iterations);
  const pt = await nodeCrypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(FORMAT + '|encrypted') }, key, ct);
  return JSON.parse(dec.decode(pt));
}
async function nodeEncrypt(payload, pass, iterations) {
  const salt = nodeCrypto.getRandomValues(new Uint8Array(16));
  const iv = nodeCrypto.getRandomValues(new Uint8Array(12));
  const key = await nodeDerive(pass, salt, iterations);
  const ct = await nodeCrypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(FORMAT + '|encrypted') }, key,
    enc.encode(JSON.stringify(payload)));
  return {
    format: FORMAT, mode: 'encrypted',
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations },
    salt: Buffer.from(salt).toString('base64'),
    iv: Buffer.from(iv).toString('base64'),
    ct: Buffer.from(new Uint8Array(ct)).toString('base64')
  };
}

/* ---------- assertion counters ---------- */
let pass = 0, fail = 0;
const failures = [];
function ok(label, cond, detail) {
  if (cond) { pass++; console.log('  ok   ' + label + (detail !== undefined && detail !== '' ? '  [' + detail + ']' : '')); }
  else { fail++; failures.push(label); console.log('  FAIL ' + label + (detail !== undefined ? '  [' + detail + ']' : '')); }
}
function eq(label, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  ok(label, a === e, a === e ? (typeof actual === 'string' && actual.length > 60 ? actual.length + ' chars' : a) : 'got ' + a + ' want ' + e);
}

const PASS1 = 'correct-horse-9';
const PASS2 = 'new-pass-12345';
const FIX_PASS = 'backup-fixture-pass';

(async () => {
  const plainFixture = path.join(SCRATCH, 'fixture-plain.json');
  const encFixture = path.join(SCRATCH, 'fixture-encrypted.json');
  const plainPayload = {
    app: 'quiet-notes', version: 1, settings: { kdfCost: 'standard', autoLock: '15' },
    notes: [{ id: 'imp1', title: 'Imported note', body: 'from a plain file', created: 1, updated: 2 }]
  };
  fs.writeFileSync(plainFixture, JSON.stringify({ format: FORMAT, mode: 'plain', payload: plainPayload }));
  const encPayload = {
    app: 'quiet-notes', version: 1, settings: { kdfCost: 'fast', autoLock: '15' },
    notes: [
      { id: 'sec1', title: 'Imported secret one', body: 'first imported body', created: 10, updated: 30 },
      { id: 'sec2', title: 'Imported secret two', body: 'second imported body', created: 20, updated: 20 }
    ]
  };
  const encEnv = await nodeEncrypt(encPayload, FIX_PASS, 210000);
  fs.writeFileSync(encFixture, JSON.stringify(encEnv));

  await withPage({ url: URL_, width: 1280, height: 860, dpr: 1, mobile: false, waitMs: 900 }, async (api) => {
    const ev = (body) => api.evaluate('(() => {' + body + '})()');
    const click = (sel) => ev('const el=document.querySelector(' + JSON.stringify(sel) + '); if(!el) return "missing"; el.click(); return "ok";');
    const type = (sel, val) => ev(
      'const el=document.querySelector(' + JSON.stringify(sel) + '); if(!el) return "missing";' +
      'const P = el.tagName==="TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName==="SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;' +
      'Object.getOwnPropertyDescriptor(P,"value").set.call(el, ' + JSON.stringify(val) + ');' +
      'el.dispatchEvent(new Event(el.tagName==="SELECT" ? "change" : "input", {bubbles:true}));' +
      'return el.value;'
    );
    const state = () => ev('return window.__notes.state();');
    const dom = () => ev('return window.__notes.dom();');
    const raw = () => ev('return window.__notes.storageRaw();');
    const screenNow = () => ev('return window.__notes.state().screen;');
    const waitScreen = (name, timeout) => api.poll('window.__notes && window.__notes.state().screen === ' + JSON.stringify(name), timeout || 6000);
    const waitSaved = () => api.poll('window.__notes.state().dirty === false && document.getElementById("saveStatus").textContent === "Saved"', 6000);
    const openSettings = async () => { await click('#btnSettings'); await api.poll('document.getElementById("dlgSettings").open === true', 2000); };
    const closeSettings = async () => { await click('#btnCloseSettings'); };
    const rect = (sel) => ev('const el=document.querySelector(' + JSON.stringify(sel) + '); if(!el) return null; const r=el.getBoundingClientRect(); return {w:r.width,h:r.height};');

    /* colour helpers + one-shot theme probe for the theming assertions */
    const parseColor = (css) => {
      if (!css) return null;
      const m = String(css).match(/rgba?\(([^)]+)\)/);
      if (m) return m[1].split(',').slice(0, 3).map(x => parseFloat(x));
      const h = String(css).trim().replace('#', '');
      if (/^[0-9a-fA-F]{6}$/.test(h)) return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
      return null;
    };
    const relLum = (css) => {
      const c = parseColor(css); if (!c) return null;
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const contrastOf = (a, b) => {
      const la = relLum(a), lb = relLum(b);
      if (la === null || lb === null) return 0;
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    };
    const sameRgb = (a, b) => {
      const x = parseColor(a), y = parseColor(b);
      return !!x && !!y && x[0] === y[0] && x[1] === y[1] && x[2] === y[2];
    };
    const themeProbe = () => ev(
      'const rs = getComputedStyle(document.documentElement);' +
      'const cs = getComputedStyle(document.body);' +
      'const g = (n) => rs.getPropertyValue(n).trim();' +
      'const side = document.querySelector(".sidebar");' +
      'const btn = document.getElementById("btnNewNote");' +
      'const chip = document.getElementById("modeChip");' +
      'const sel = document.querySelector("#noteList .note-item.selected");' +
      'const toks = {};' +
      '["bg","bg2","panel","line","line-strong","ink","muted","faint","placeholder","accent","accent-hover","on-accent","accent-soft","danger","danger-hover","on-danger","danger-soft","warn-bg","warn-ink","hover","hover-soft","toast-bg","toast-ink","toast-warn","toast-err"].forEach(n => { toks[n] = g("--" + n); });' +
      'return { attr: document.documentElement.getAttribute("data-theme"), scheme: rs.colorScheme, bodyBg: cs.backgroundColor, bodyInk: cs.color,' +
      ' sideBg: getComputedStyle(side).backgroundColor, btnBg: getComputedStyle(btn).backgroundColor, btnInk: getComputedStyle(btn).color,' +
      ' chipBg: getComputedStyle(chip).backgroundColor, chipInk: getComputedStyle(chip).color,' +
      ' selBg: sel ? getComputedStyle(sel).backgroundColor : null, selInk: sel ? getComputedStyle(sel).color : null,' +
      ' meta: document.querySelector("meta[name=\\"theme-color\\"]").content,' +
      ' stored: (function(){ try { return localStorage.getItem("quiet-notes.theme"); } catch (e) { return null; } })(),' +
      ' selects: { settings: document.getElementById("themeSelect").value, lock: document.getElementById("themeSelectLock").value, welcome: document.getElementById("themeSelectWelcome").value }, toks: toks };'
    );

    /* ================= A. boot / welcome ================= */
    console.log('\n[A] boot + welcome');
    ok('single launch attempt (no hidden driver retry)', api.attempt === 1, 'attempt=' + api.attempt);
    eq('document.title', await ev('return document.title;'), 'Silent Notes');
    ok('brand shows Silent Notes in the sidebar', await ev('const s=document.querySelector("#screenApp .brand span"); return !!s && s.textContent === "Silent Notes";'));
    ok('test hook present', await ev('return typeof window.__notes === "object" && typeof window.__notes.state === "function";'));
    eq('screen is welcome', await screenNow(), 'welcome');
    ok('welcome visible, lock + app hidden', await ev('const w=document.getElementById("screenWelcome"),l=document.getElementById("screenLock"),a=document.getElementById("screenApp"); return !w.hidden && l.hidden && a.hidden;'));
    ok('two first-run choices rendered', await ev('const p=document.getElementById("choicePlain").getBoundingClientRect(), e=document.getElementById("choiceEnc").getBoundingClientRect(); return p.height>40 && e.height>40;'));
    ok('recommended badge on encrypted choice', await ev('return document.querySelector("#choiceEnc .badge").textContent === "Recommended";'));
    ok('encrypted form hidden on welcome', await ev('return document.getElementById("welcomeEnc").hidden === true && document.getElementById("formWelcomeEnc").getBoundingClientRect().height === 0;'));
    ok('every passphrase field got an eyeball toggle (10 buttons wrapped, labelled, type=button)', await ev('const eyes=[...document.querySelectorAll(".pw-eye")]; return eyes.length === 10 && eyes.every(b => b.type === "button" && b.getAttribute("aria-label") === "Show passphrase" && b.getAttribute("aria-pressed") === "false" && b.innerHTML.indexOf("<svg") >= 0 && (() => { const i=document.getElementById(b.getAttribute("data-for")); return !!i && i.closest(".pw-wrap") === b.parentNode && i.type === "password"; })());'), 'eyes=' + await ev('return document.querySelectorAll(".pw-eye").length;'));
    /* eyeball toggle on the welcome passphrase form (reveal / hide / independent confirm field) */
    await click('#choiceEnc');
    ok('encrypted welcome form opens from the choice', await api.poll('document.getElementById("welcomeEnc").hidden === false', 2000) > 0);
    ok('eyeball button sits inside the passphrase input box (32px, input padded 44px)', await ev('const w=document.querySelector("#welcomeEnc .pw-wrap"), inp=w.querySelector("input"), b=w.querySelector(".pw-eye"); const ir=inp.getBoundingClientRect(), br=b.getBoundingClientRect(); return ir.height > 30 && br.width >= 28 && br.height >= 28 && br.left >= ir.left && br.right <= ir.right + 0.5 && br.top >= ir.top - 0.5 && br.bottom <= ir.bottom + 0.5 && parseFloat(getComputedStyle(inp).paddingRight) >= 44;'));
    await type('#wePass', 'my-secret-pass-1');
    ok('passphrase starts masked', await ev('return document.getElementById("wePass").type === "password";'));
    ok('clicking the eyeball reveals the typed passphrase + flips aria state/label', await ev('const b=document.querySelector(\'.pw-eye[data-for="wePass"]\'); b.click(); const i=document.getElementById("wePass"); return i.type === "text" && i.value === "my-secret-pass-1" && b.getAttribute("aria-pressed") === "true" && b.getAttribute("aria-label") === "Hide passphrase" && b.title === "Hide passphrase";'));
    ok('eyeball icon swaps to the crossed-out eye while revealed', await ev('const b=document.querySelector(\'.pw-eye[data-for="wePass"]\'); return b.innerHTML.indexOf("M2 2l20 20") > 0;'));
    ok('confirm field stays masked while the first field is revealed', await ev('return document.getElementById("wePass2").type === "password";'));
    ok('a click keeps focus in the passphrase field', await ev('return document.activeElement && document.activeElement.id === "wePass";'));
    ok('typing while revealed keeps the text visible', (await type('#wePass', 'my-secret-pass-12')) === 'my-secret-pass-12' && await ev('return document.getElementById("wePass").type === "text" && document.getElementById("wePass").value === "my-secret-pass-12";'));
    ok('clicking again re-masks and restores the eye icon', await ev('const b=document.querySelector(\'.pw-eye[data-for="wePass"]\'); b.click(); const i=document.getElementById("wePass"); return i.type === "password" && b.getAttribute("aria-pressed") === "false" && b.getAttribute("aria-label") === "Show passphrase" && b.innerHTML.indexOf("M2 2l20 20") < 0;'));
    ok('revealed state does not survive Back to the choices', (await ev('document.querySelector(\'.pw-eye[data-for="wePass"]\').click(); return document.getElementById("wePass").type === "text";')) === true && (await ev('document.getElementById("btnWelcomeBack").click(); return true;')) === true && (await api.poll('document.getElementById("welcomeHome").hidden === false', 2000)) > 0 && await ev('return document.getElementById("wePass").type === "password" && document.getElementById("wePass").value === "" && document.querySelector(\'.pw-eye[data-for="wePass"]\').getAttribute("aria-pressed") === "false";'));
    ok('default theme is paper with no stored override', await ev('return window.__notes.theme().attr === "paper" && window.__notes.theme().stored === null;'));
    ok('welcome theme picker is present, labelled and visible', await ev('const s=document.getElementById("themeSelectWelcome"); const l=document.querySelector(\'label[for="themeSelectWelcome"]\'); return !!s && !!l && s.value === "paper" && s.getBoundingClientRect().height > 15;'));
    ok('display names shown: Schlibskhuns Honey (amber) + Blue Tao (blue) in all three pickers', await ev('return ["themeSelect","themeSelectWelcome","themeSelectLock"].every(id => { const s = document.getElementById(id); const a = s.querySelector(\'option[value="amber"]\'), b = s.querySelector(\'option[value="blue"]\'); return a && b && a.textContent === "Schlibskhuns Honey" && b.textContent === "Blue Tao"; });'));

    /* ================= B. plain mode ================= */
    console.log('\n[B] plain mode');
    eq('click "Just notes"', await click('#choicePlain'), 'ok');
    ok('switched to app', await waitScreen('app'));
    let st = await state();
    ok('mode plain, not locked', st.mode === 'plain' && st.locked === false, JSON.stringify({ mode: st.mode, locked: st.locked }));
    let d = await dom();
    eq('mode chip', d.chip, 'Unencrypted');
    ok('lock button hidden in plain mode', await ev('const b=document.getElementById("btnLock"); return b.hidden && b.getBoundingClientRect().height === 0;'));
    ok('empty state shown, editor hidden', d.editorVisible === false && d.emptyVisible === true);
    ok('empty list text', /No notes yet/.test(d.listEmpty), d.listEmpty);
    let env = JSON.parse(await raw());
    ok('plain vault written at boot', env.format === FORMAT && env.mode === 'plain' && Array.isArray(env.payload.notes) && env.payload.notes.length === 0);

    await click('#btnNewNote');
    await api.poll('window.__notes.state().noteCount === 1', 2000);
    d = await dom();
    ok('new note created + editor open', d.editorVisible === true && d.emptyVisible === false && /Untitled note/.test(d.noteTitles.join('|')), d.noteTitles.join('|'));

    await type('#noteTitle', 'Grocery list');
    await type('#noteBody', 'milk and eggs\nbread');
    ok('saved after edit', !!(await waitSaved()));
    env = JSON.parse(await raw());
    eq('plain vault stores the note', [env.mode, env.payload.notes.length, env.payload.notes[0].title, env.payload.notes[0].body], ['plain', 1, 'Grocery list', 'milk and eggs\nbread']);
    ok('plain file contains plaintext (by design)', (await raw()).indexOf('Grocery list') > 0);
    d = await dom();
    ok('list reflects title + preview', d.noteTitles[0] === 'Grocery list', JSON.stringify(d.noteTitles));
    ok('preview shows body', await ev('return document.querySelector("#noteList .ni-preview").textContent === "milk and eggs bread";'));

    /* search */
    await type('#searchInput', 'zzz');
    ok('search with no match explains itself', await api.poll('document.getElementById("noteList").textContent.indexOf("No notes match") >= 0', 2000) > 0);
    await type('#searchInput', 'GROC');
    ok('search matches title case-insensitively', await api.poll('document.querySelectorAll("#noteList .note-item").length === 1', 2000) > 0);
    await type('#searchInput', 'bread');
    ok('search matches body', await api.poll('document.querySelectorAll("#noteList .note-item").length === 1', 2000) > 0);
    await type('#searchInput', '');
    ok('clearing search restores list', await api.poll('document.querySelectorAll("#noteList .note-item").length === 1', 2000) > 0);

    /* reload: plain mode opens straight into the app (no passphrase exists) */
    await api.reload(1100);
    ok('plain vault reloads straight into app', await waitScreen('app'));
    d = await dom();
    ok('note restored after reload', d.title === 'Grocery list' && d.body === 'milk and eggs\nbread', JSON.stringify({ t: d.title }));
    ok('no lock button in plain mode after reload', await ev('return document.getElementById("btnLock").hidden === true;'));

    /* second note + selection + delete-with-confirm */
    await click('#btnNewNote');
    await api.poll('window.__notes.state().noteCount === 2', 2000);
    await type('#noteTitle', 'Second note');
    await type('#noteBody', 'to be deleted');
    await waitSaved();
    ok('two notes in list', (await dom()).noteTitles.length === 2, JSON.stringify((await dom()).noteTitles));
    /* select first note via real click on the list item */
    await ev('const items=[...document.querySelectorAll("#noteList .note-item")]; const t=items.find(b=>b.querySelector(".ni-title").textContent==="Grocery list"); t.click(); return true;');
    d = await dom();
    ok('clicking a note opens it', d.title === 'Grocery list', d.title);
    await ev('const items=[...document.querySelectorAll("#noteList .note-item")]; const t=items.find(b=>b.querySelector(".ni-title").textContent==="Second note"); t.click(); return true;');
    await click('#btnDelete');
    ok('delete asks for confirmation', await api.poll('document.getElementById("dlgConfirm").open === true', 2000));
    eq('confirm copy names the note', await ev('return document.getElementById("confMsg").textContent.includes("Second note");'), true);
    await click('#btnConfCancel');
    ok('cancel keeps the note', (await state()).noteCount === 2);
    await click('#btnDelete');
    await api.poll('document.getElementById("dlgConfirm").open === true', 2000);
    await click('#btnConfOk');
    ok('confirm deletes the note', await api.poll('window.__notes.state().noteCount === 1', 3000) > 0);
    ok('remaining note is shown', (await dom()).title === 'Grocery list');
    env = JSON.parse(await raw());
    ok('deletion persisted', env.payload.notes.length === 1 && env.payload.notes[0].title === 'Grocery list');

    /* desktop layout sanity */
    ok('no horizontal overflow at 1280', await ev('return document.documentElement.scrollWidth <= window.innerWidth;'), 'innerWidth=' + await ev('return window.innerWidth;'));
    const sw = await rect('.sidebar');
    ok('sidebar ~300px on desktop', sw && Math.abs(sw.w - 300) < 2, sw && sw.w);

    /* ================= C. enable encryption ================= */
    console.log('\n[C] enable encryption');
    await openSettings();
    d = await dom();
    ok('settings dialog open', await ev('return document.getElementById("dlgSettings").open === true;'));
    eq('plain privacy text', await ev('return document.getElementById("setModeText").textContent.includes("Not encrypted");'), true);
    ok('encrypted-only rows hidden in plain mode', await ev('return document.getElementById("rowSecEncrypted").getBoundingClientRect().height === 0 && document.getElementById("rowSecOff").getBoundingClientRect().height === 0 && document.getElementById("rowAutoLock").getBoundingClientRect().height === 0;'));
    ok('"Turn on" row visible in plain mode', await ev('return document.getElementById("rowSecPlain").getBoundingClientRect().height > 30;'));
    await click('#btnEnableEnc');
    ok('enable dialog opens', await api.poll('document.getElementById("dlgEnable").open === true', 2000));
    await type('#enPass', 'first-try-123');
    ok('enable dialog: eyeball reveals the passphrase while confirm stays masked', await ev('const b=document.querySelector(\'.pw-eye[data-for="enPass"]\'); b.click(); const i=document.getElementById("enPass"); return i.type === "text" && i.value === "first-try-123" && b.getAttribute("aria-pressed") === "true" && document.getElementById("enPass2").type === "password";'));
    await ev('document.querySelector(\'.pw-eye[data-for="enPass"]\').click(); return true;');
    ok('enable dialog: second click re-masks', await ev('return document.getElementById("enPass").type === "password";'));

    /* validation: too short */
    await type('#enPass', 'short');
    await type('#enPass2', 'short');
    await click('#enSubmit');
    ok('short passphrase rejected', await api.poll('!document.getElementById("enErr").hidden && document.getElementById("enErr").textContent.includes("at least 8")', 3000) > 0, await ev('return document.getElementById("enErr").textContent;'));
    ok('still plain in storage after rejected passphrase', JSON.parse(await raw()).mode === 'plain' && (await state()).mode === 'plain');
    /* validation: mismatch */
    await type('#enPass', 'long-enough-1');
    await type('#enPass2', 'long-enough-2');
    await click('#enSubmit');
    ok('mismatched passphrases rejected', await api.poll('document.getElementById("enErr").textContent.includes("do not match")', 3000) > 0, await ev('return document.getElementById("enErr").textContent;'));
    ok('storage still plain', JSON.parse(await raw()).mode === 'plain');

    /* real enable */
    await type('#enPass', PASS1);
    await type('#enPass2', PASS1);
    await type('#enStrength', 'fast');
    await click('#enSubmit');
    ok('migration completes', await api.poll('window.__notes.state().mode === "encrypted" && window.__notes.unlocked() === true', 8000) > 0);
    ok('enable dialog closed', await ev('return document.getElementById("dlgEnable").open === false;'));
    ok('closing the enable dialog re-masks and clears its passphrase fields', await ev('return ["enPass","enPass2"].every(id => document.getElementById(id).type === "password" && document.getElementById(id).value === "") && document.querySelector(\'.pw-eye[data-for="enPass"]\').getAttribute("aria-pressed") === "false";'));
    st = await state();
    eq('iterations follow chosen strength', st.iterations, 210000);
    const rawEnc = await raw();
    env = JSON.parse(rawEnc);
    ok('storage envelope is encrypted', env.mode === 'encrypted' && env.kdf.iterations === 210000 && env.format === FORMAT);
    ok('no plaintext left in browser storage', rawEnc.indexOf('Grocery') < 0 && rawEnc.indexOf('milk and eggs') < 0 && rawEnc.indexOf('second') < 0, rawEnc.length + ' bytes');
    ok('envelope valid shape', Buffer.from(env.salt, 'base64').length === 16 && Buffer.from(env.iv, 'base64').length === 12 && Buffer.from(env.ct, 'base64').length > 20);
    /* independent Node-side decrypt */
    const nodeDec = await nodeDecrypt(env, PASS1);
    ok('Node webcrypto decrypts the stored ciphertext (independent impl)', nodeDec.notes.length === 1 && nodeDec.notes[0].title === 'Grocery list' && nodeDec.notes[0].body === 'milk and eggs\nbread', JSON.stringify(nodeDec.notes.map(n => n.title)));
    eq('payload settings saved with the chosen cost', [nodeDec.settings.kdfCost, nodeDec.settings.autoLock], ['fast', '15']);
    d = await dom();
    eq('chip flips to Encrypted', d.chip, 'Encrypted');
    ok('lock button visible after enabling', await ev('const b=document.getElementById("btnLock"); return !b.hidden && b.getBoundingClientRect().height > 20;'));
    await openSettings();
    ok('encrypted rows visible now', await ev('return document.getElementById("rowSecPlain").getBoundingClientRect().height === 0 && document.getElementById("rowSecEncrypted").getBoundingClientRect().height > 20 && document.getElementById("rowAutoLock").getBoundingClientRect().height > 20 && document.getElementById("rowSecOff").getBoundingClientRect().height > 20;'));
    eq('auto-lock select shows default', await ev('return document.getElementById("autoLockSelect").value;'), '15');
    await closeSettings();

    /* ================= D. lock / unlock ================= */
    console.log('\n[D] lock + unlock');
    await ev('window.__notes.lockNow(); return true;');
    ok('lockNow switches to lock screen', await waitScreen('lock'));
    ok('lock passphrase field focused', await api.poll('document.activeElement && document.activeElement.id === "lockPass"', 3000) > 0);
    ok('no note text left in the DOM while locked', await ev('return document.body.innerText.indexOf("Grocery") < 0 && document.getElementById("noteTitle").value === "" && document.getElementById("noteBody").value === "";'));
    ok('key dropped from memory', await ev('return window.__notes.unlocked() === false;'));
    await type('#lockPass', 'not-the-passphrase');
    ok('lock screen: eyeball reveals what was typed (text + aria + focus kept)', await ev('const b=document.querySelector(\'.pw-eye[data-for="lockPass"]\'); b.click(); const i=document.getElementById("lockPass"); return i.type === "text" && i.value === "not-the-passphrase" && b.getAttribute("aria-pressed") === "true" && b.getAttribute("aria-label") === "Hide passphrase" && document.activeElement === i;'));
    await click('#lockBtn');
    ok('wrong passphrase shows error', await api.poll('!document.getElementById("lockError").hidden && document.getElementById("lockError").textContent.includes("Wrong passphrase")', 6000) > 0, await ev('return document.getElementById("lockError").textContent;'));
    ok('still locked after wrong passphrase', (await screenNow()) === 'lock' && (await ev('return window.__notes.unlocked();')) === false);
    await type('#lockPass', PASS1);
    await click('#lockBtn');
    ok('right passphrase unlocks', await waitScreen('app', 8000));
    d = await dom();
    ok('note intact after unlock', d.title === 'Grocery list' && d.body === 'milk and eggs\nbread', d.title);
    ok('unlock cleared the passphrase field', await ev('return document.getElementById("lockPass").value === "";'));

    /* edit → fresh IV per save, persisted */
    const ivBefore = JSON.parse(await raw()).iv;
    await type('#noteBody', 'milk and eggs\nbread\n+ butter');
    ok('edit saved while encrypted', !!(await waitSaved()));
    const envAfterEdit = JSON.parse(await raw());
    ok('every save uses a fresh IV', envAfterEdit.iv !== ivBefore, ivBefore.slice(0, 8) + ' -> ' + envAfterEdit.iv.slice(0, 8));
    ok('ciphertext changed too', envAfterEdit.ct !== env.ct);
    const decAfterEdit = await nodeDecrypt(envAfterEdit, PASS1);
    ok('edit visible to independent decrypt', decAfterEdit.notes[0].body.indexOf('+ butter') >= 0);
    ok('ciphertext no longer contains old plaintext', (await raw()).indexOf('butter') < 0);

    /* reload → lock screen → unlock → edit persisted */
    await api.reload(1100);
    ok('encrypted vault reloads locked', await waitScreen('lock'));
    ok('after reload the lock field is masked again with a fresh eyeball state', await ev('const i=document.getElementById("lockPass"), b=document.querySelector(\'.pw-eye[data-for="lockPass"]\'); return i.type === "password" && i.value === "" && b.getAttribute("aria-pressed") === "false" && b.getAttribute("aria-label") === "Show passphrase";'));
    ok('reload leaves no plaintext in DOM', await ev('return document.body.innerText.indexOf("Grocery") < 0 && document.body.innerText.indexOf("butter") < 0;'));
    await type('#lockPass', PASS1);
    await click('#lockBtn');
    ok('unlock after reload', await waitScreen('app', 8000));
    ok('edited body survived reload + unlock', (await dom()).body.indexOf('+ butter') >= 0);

    /* ================= E. change passphrase ================= */
    console.log('\n[E] change passphrase');
    await openSettings();
    await click('#btnChangePass');
    ok('change dialog opens', await api.poll('document.getElementById("dlgChange").open === true', 2000));
    eq('strength prefilled from vault settings', await ev('return document.getElementById("chStrength").value;'), 'fast');
    await type('#chCur', 'wrong-current-pass');
    ok('change dialog: eyeball reveals the current passphrase field only', await ev('const b=document.querySelector(\'.pw-eye[data-for="chCur"]\'); b.click(); const i=document.getElementById("chCur"); return i.type === "text" && i.value === "wrong-current-pass" && b.getAttribute("aria-pressed") === "true" && document.getElementById("chNew").type === "password" && document.getElementById("chNew2").type === "password";'));
    ok('change dialog: each of the three fields toggles independently', await ev('const b=document.querySelector(\'.pw-eye[data-for="chNew2"]\'); b.click(); return document.getElementById("chNew2").type === "text" && document.getElementById("chCur").type === "text" && document.getElementById("chNew").type === "password";'));
    await type('#chNew', PASS2);
    await type('#chNew2', PASS2);
    await click('#chSubmit');
    ok('wrong current passphrase rejected', await api.poll('!document.getElementById("chErr").hidden && document.getElementById("chErr").textContent.includes("Current passphrase is wrong")', 8000) > 0, await ev('return document.getElementById("chErr").textContent;'));
    const stillOld = await nodeDecrypt(JSON.parse(await raw()), PASS1);
    ok('nothing changed after failed attempt', stillOld.notes[0].title === 'Grocery list' && (await state()).mode === 'encrypted');
    await type('#chCur', PASS1);
    await type('#chNew', PASS2);
    await type('#chNew2', PASS2);
    await type('#chStrength', 'fast');
    await click('#chSubmit');
    ok('passphrase change completes', await api.poll('document.getElementById("dlgChange").open === false && window.__notes.unlocked() === true', 8000) > 0);
    ok('closing the change dialog re-masks all three fields', await ev('return ["chCur","chNew","chNew2"].every(id => document.getElementById(id).type === "password" && document.getElementById(id).value === "") && document.querySelectorAll(\'#dlgChange .pw-eye[aria-pressed="true"]\').length === 0;'));
    const newEnv = JSON.parse(await raw());
    ok('fresh salt on passphrase change', newEnv.salt !== env.salt);
    const decNew = await nodeDecrypt(newEnv, PASS2);
    ok('new passphrase decrypts stored vault', decNew.notes[0].body.indexOf('+ butter') >= 0);
    let oldFails = false; try { await nodeDecrypt(newEnv, PASS1); } catch (e) { oldFails = true; }
    ok('old passphrase no longer decrypts', oldFails);
    /* reload: old fails, new works */
    await api.reload(1100);
    await waitScreen('lock');
    await type('#lockPass', PASS1);
    await click('#lockBtn');
    ok('old passphrase rejected by UI', await api.poll('!document.getElementById("lockError").hidden && document.getElementById("lockError").textContent.includes("Wrong passphrase")', 8000) > 0);
    await type('#lockPass', PASS2);
    await click('#lockBtn');
    ok('new passphrase unlocks after reload', await waitScreen('app', 8000));
    ok('note still intact', (await dom()).title === 'Grocery list');

    /* ================= E2. colour themes ================= */
    console.log('\n[E2] themes');
    const EXPECT_THEME = {
      paper: { scheme: 'light', meta: '#f5f4f0', dark: false },
      night: { scheme: 'dark', meta: '#0e1116', dark: true },
      amber: { scheme: 'dark', meta: '#120d06', dark: true },
      blue: { scheme: 'dark', meta: '#07172b', dark: true }
    };
    const THEME_PAIRS = [
      ['ink', 'bg', 7], ['ink', 'panel', 7], ['muted', 'panel', 4.5], ['muted', 'bg2', 4.5], ['faint', 'panel', 3],
      ['accent', 'panel', 4.5], ['accent', 'accent-soft', 4.5], ['on-accent', 'accent', 4.5],
      ['danger', 'panel', 4.5], ['on-danger', 'danger', 4.5], ['warn-ink', 'warn-bg', 4.5],
      ['toast-ink', 'toast-bg', 7], ['ink', 'accent-soft', 7]
    ];
    const themeBefore = { raw: await raw(), dom: await dom(), count: (await state()).noteCount };
    await openSettings();
    const seenBgs = [];
    for (const t of ['paper', 'night', 'amber', 'blue']) {
      await type('#themeSelect', t);
      await new Promise(r => setTimeout(r, 260)); /* let the 150ms button colour transitions settle */
      const p = await themeProbe();
      const ex = EXPECT_THEME[t];
      eq(t + ': data-theme attribute', p.attr, t);
      eq(t + ': stored under its own key', p.stored, t);
      eq(t + ': meta theme-color mirrors palette bg', p.meta, ex.meta);
      ok(t + ': computed color-scheme is ' + ex.scheme, p.scheme.indexOf(ex.scheme) >= 0, p.scheme);
      ok(t + ': all three selects synced', p.selects.settings === t && p.selects.lock === t && p.selects.welcome === t, JSON.stringify(p.selects));
      ok(t + ': body paints the palette bg + ink', sameRgb(p.bodyBg, p.toks.bg) && sameRgb(p.bodyInk, p.toks.ink), p.bodyBg + ' / ' + p.bodyInk);
      ok(t + ': sidebar paints --bg2', sameRgb(p.sideBg, p.toks.bg2), p.sideBg);
      ok(t + ': primary button paints --accent with --on-accent label', sameRgb(p.btnBg, p.toks.accent) && sameRgb(p.btnInk, p.toks['on-accent']), p.btnBg + ' / ' + p.btnInk);
      ok(t + ': encrypted-mode chip paints --accent-soft with --accent text', sameRgb(p.chipBg, p.toks['accent-soft']) && sameRgb(p.chipInk, p.toks.accent), p.chipBg + ' / ' + p.chipInk);
      ok(t + ': selected note paints --accent-soft', sameRgb(p.selBg, p.toks['accent-soft']), String(p.selBg));
      const fails = [];
      for (const [fg, bg, floor] of THEME_PAIRS) {
        const v = contrastOf(p.toks[fg], p.toks[bg]);
        if (!(v >= floor)) fails.push(fg + '/' + bg + '=' + v.toFixed(2) + '(' + floor + ')');
      }
      ok(t + ': all ' + THEME_PAIRS.length + ' token contrast floors met', fails.length === 0, fails.join(' ') || 'ok');
      ok(t + ': rendered body text on page bg >= 7:1', contrastOf(p.bodyInk, p.bodyBg) >= 7, contrastOf(p.bodyInk, p.bodyBg).toFixed(2));
      ok(t + ': rendered primary button label >= 4.5:1', contrastOf(p.btnInk, p.btnBg) >= 4.5, contrastOf(p.btnInk, p.btnBg).toFixed(2));
      ok(t + ': rendered chip label >= 4.5:1', contrastOf(p.chipInk, p.chipBg) >= 4.5, contrastOf(p.chipInk, p.chipBg).toFixed(2));
      if (ex.dark) ok(t + ': page background is dark (luminance < 0.1)', relLum(p.bodyBg) < 0.1, relLum(p.bodyBg).toFixed(3));
      else ok(t + ': page background is light (luminance > 0.5)', relLum(p.bodyBg) > 0.5, relLum(p.bodyBg).toFixed(3));
      if (t === 'amber') {
        const warmKeys = ['bg', 'bg2', 'panel', 'ink', 'muted', 'faint', 'accent', 'accent-hover', 'accent-soft', 'danger', 'warn-bg', 'warn-ink', 'line', 'toast-bg'];
        const cold = warmKeys.filter(k => { const c = parseColor(p.toks[k]); return !c || !(c[2] < c[0]); });
        ok('amber: blue < red on every rendered surface/ink token', cold.length === 0, cold.join(',') || 'all warm');
        const a = parseColor(p.bodyBg), b = parseColor(p.sideBg), c2 = parseColor(p.bodyInk);
        ok('amber: rendered page, sidebar and text are warm', !!(a && b && c2) && a[2] < a[0] && b[2] < b[0] && c2[2] < c2[0], p.bodyBg + ' / ' + p.sideBg + ' / ' + p.bodyInk);
      }
      if (t === 'blue') {
        const coolKeys = ['bg', 'bg2', 'panel', 'line', 'ink', 'muted', 'faint', 'accent', 'accent-soft', 'toast-bg'];
        const warmish = coolKeys.filter(k => { const c = parseColor(p.toks[k]); return !c || !(c[2] > c[0]); });
        ok('blue: blue > red on all ' + coolKeys.length + ' key rendered tokens', warmish.length === 0, warmish.join(',') || 'all blue-dominant');
        const a = parseColor(p.bodyBg), b = parseColor(p.sideBg), c2 = parseColor(p.toks.accent);
        ok('blue: rendered page, sidebar and accent are blue-dominant', !!(a && b && c2) && a[2] > a[0] && b[2] > b[0] && c2[2] > c2[0], p.bodyBg + ' / ' + p.sideBg + ' / ' + p.toks.accent);
      }
      seenBgs.push(String(p.bodyBg));
    }
    eq('four themes paint four distinct page backgrounds', new Set(seenBgs).size, 4);
    ok('theme switching never rewrote the vault', (await raw()) === themeBefore.raw);
    eq('theme switching did not re-encrypt (same IV)', JSON.parse(await raw()).iv, JSON.parse(themeBefore.raw).iv);
    d = await dom();
    ok('theme switching leaves the open note untouched', d.title === themeBefore.dom.title && d.body === themeBefore.dom.body && (await state()).noteCount === themeBefore.count);
    eq('browser storage holds exactly the vault + theme keys', await ev('return Object.keys(localStorage).sort().join(",");'), 'quiet-notes.theme,quiet-notes/vault/v1');
    await type('#themeSelect', 'night');
    await closeSettings();

    /* theme persists across reload into the lock screen; lock picker works while locked */
    await api.reload(1100);
    ok('reload lands on the lock screen', await waitScreen('lock'));
    let tp = await themeProbe();
    eq('night persisted across reload (html attribute)', tp.attr, 'night');
    ok('lock screen paints the persisted dark theme', relLum(tp.bodyBg) < 0.1 && sameRgb(tp.bodyBg, tp.toks.bg), tp.bodyBg);
    eq('lock-screen picker shows the persisted theme', tp.selects.lock, 'night');
    await type('#themeSelectLock', 'amber');
    tp = await themeProbe();
    ok('lock-screen picker switches theme while locked', tp.attr === 'amber' && tp.stored === 'amber' && tp.selects.lock === 'amber' && tp.meta === '#120d06', tp.attr + '/' + tp.stored);
    ok('locked theme switch does not touch the vault', (await raw()) === themeBefore.raw);
    ok('lock card paints --panel in amber', sameRgb(await ev('return getComputedStyle(document.querySelector("#screenLock .card")).backgroundColor;'), tp.toks.panel));

    /* bogus stored value falls back to default silently */
    await ev('localStorage.setItem("quiet-notes.theme", "neon"); return true;');
    await api.reload(1100);
    await waitScreen('lock');
    tp = await themeProbe();
    ok('unknown stored theme falls back to paper', tp.attr === 'paper' && tp.meta === '#f5f4f0' && tp.selects.lock === 'paper', tp.attr + ' stored=' + tp.stored);
    ok('fallback paints the light palette', relLum(tp.bodyBg) > 0.5, relLum(tp.bodyBg).toFixed(2));
    await type('#lockPass', PASS2);
    await click('#lockBtn');
    ok('unlock still works after theme reloads', await waitScreen('app', 8000));
    ok('note intact after theme reloads', (await dom()).title === 'Grocery list');
    await openSettings();
    await type('#themeSelect', 'paper');
    await closeSettings();
    eq('choosing a valid theme repairs the stored value', await ev('return localStorage.getItem("quiet-notes.theme");'), 'paper');
    ok('vault bytes untouched by the whole theme round-trip', (await raw()) === themeBefore.raw);

    /* ================= F. auto-lock idle ================= */
    console.log('\n[F] auto-lock');
    await openSettings();
    await type('#autoLockSelect', '5');
    await waitSaved();
    await closeSettings();
    ok('auto-lock timer saved', (await state()).settings.autoLock === '5');
    const lockedByNever = await ev('window.__notes.setLastActivity(Date.now() - 60000); return window.__notes.checkIdle();');
    ok('not locked when idle less than timer', lockedByNever === false && (await screenNow()) === 'app');
    await ev('window.__notes.setLastActivity(Date.now() - 6 * 60000); return true;');
    ok('idle past timer locks the vault', await api.poll('window.__notes.state().screen === "lock"', 6000) > 0);
    ok('auto-lock dropped the key', (await ev('return window.__notes.unlocked();')) === false);
    await type('#lockPass', PASS2);
    await click('#lockBtn');
    await waitScreen('app', 8000);
    ok('unlocked after auto-lock', (await dom()).title === 'Grocery list');
    /* 'never' disables idle lock */
    await openSettings();
    await type('#autoLockSelect', 'never');
    await waitSaved();
    await closeSettings();
    const neverRes = await ev('window.__notes.setLastActivity(Date.now() - 24 * 3600000); return window.__notes.checkIdle();');
    await new Promise(r => setTimeout(r, 300));
    ok('"never" prevents idle lock', neverRes === false && (await screenNow()) === 'app');
    await openSettings();
    await type('#autoLockSelect', '15');
    await waitSaved();
    await closeSettings();

    /* ================= G. export (real download) ================= */
    console.log('\n[G] export');
    try {
      await api.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DL_DIR });
    } catch (e) { console.log('  (Page.setDownloadBehavior unavailable: ' + e.message + ')'); }
    await openSettings();
    await click('#btnExport');
    ok('export shows an encrypted-backup toast', await api.poll('[...document.querySelectorAll(".toast")].some(t => t.textContent.indexOf("encrypted backup") >= 0)', 4000) > 0);
    const exportInfo = await ev('return window.__notes.exportBackup();');
    ok('export builder returns dated filename + envelope text', /^silent-notes-backup-\d{4}-\d{2}-\d{2}\.json$/.test(exportInfo.filename) && exportInfo.text === await raw(), exportInfo.filename);
    ok('exported text is the encrypted envelope', JSON.parse(exportInfo.text).mode === 'encrypted' && exportInfo.text.indexOf('Grocery') < 0);
    if (!LIVE) {
      let dlFile = null;
      for (let i = 0; i < 40 && !dlFile; i++) {
        const f = fs.readdirSync(DL_DIR).filter(x => /\.json$/.test(x) && !x.endsWith('.crdownload'));
        if (f.length) dlFile = path.join(DL_DIR, f[0]);
        else await new Promise(r => setTimeout(r, 150));
      }
      ok('export produced a real downloaded file', !!dlFile, dlFile ? path.basename(dlFile) : 'no file in ' + DL_DIR);
      if (dlFile) {
        const dlText = fs.readFileSync(dlFile, 'utf8');
        ok('downloaded file matches stored vault byte-for-byte', dlText === await raw());
        const dlDec = await nodeDecrypt(JSON.parse(dlText), PASS2);
        ok('downloaded backup decrypts independently', dlDec.notes[0].title === 'Grocery list');
      }
    } else {
      console.log('  (live run: download file check skipped)');
    }
    await closeSettings();

    /* ================= H. import ================= */
    console.log('\n[H] import');
    const setFile = async (filePath) => {
      const doc = await api.send('DOM.getDocument', { depth: 1 });
      const inp = await api.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#importFile' });
      await api.send('DOM.setFileInputFiles', { files: [filePath], nodeId: inp.nodeId });
    };
    /* plain backup → confirm replace → app in plain mode */
    await openSettings();
    await click('#btnImport');
    await setFile(plainFixture);
    ok('plain import asks before replacing current notes', await api.poll('document.getElementById("dlgConfirm").open === true', 4000) > 0);
    ok('confirm copy mentions current note count', await ev('return document.getElementById("confMsg").textContent.includes("1 note");'), await ev('return document.getElementById("confMsg").textContent;'));
    await click('#btnConfOk');
    ok('plain import applied', await api.poll('window.__notes.state().mode === "plain" && window.__notes.state().noteCount === 1', 4000) > 0);
    d = await dom();
    ok('imported note rendered', d.noteTitles[0] === 'Imported note' && d.title === 'Imported note', JSON.stringify(d.noteTitles));
    eq('chip back to Unencrypted', d.chip, 'Unencrypted');
    ok('lock button hidden again', await ev('return document.getElementById("btnLock").hidden === true && document.getElementById("btnLock").getBoundingClientRect().height === 0;'));
    ok('imported plain vault persisted', JSON.parse(await raw()).payload.notes[0].title === 'Imported note');

    /* independently-built encrypted backup → wrong pass, then right pass */
    await openSettings();
    await click('#btnImport');
    await setFile(encFixture);
    ok('encrypted import opens passphrase dialog', await api.poll('document.getElementById("dlgImport").open === true', 4000) > 0);
    await type('#impPass', 'definitely-wrong');
    await click('#impSubmit');
    ok('wrong backup passphrase rejected', await api.poll('!document.getElementById("impErr").hidden && document.getElementById("impErr").textContent.includes("Wrong passphrase")', 8000) > 0, await ev('return document.getElementById("impErr").textContent;'));
    ok('vault untouched after failed import passphrase', JSON.parse(await raw()).mode === 'plain' && (await state()).noteCount === 1);
    await type('#impPass', FIX_PASS);
    await click('#impSubmit');
    ok('correct backup passphrase asks to replace', await api.poll('document.getElementById("dlgConfirm").open === true', 8000) > 0);
    await click('#btnConfOk');
    ok('encrypted import applied', await api.poll('window.__notes.state().mode === "encrypted" && window.__notes.state().noteCount === 2 && window.__notes.unlocked() === true', 4000) > 0);
    d = await dom();
    ok('imported encrypted notes rendered', d.noteTitles.join('|') === 'Imported secret one|Imported secret two', d.noteTitles.join('|'));
    eq('chip Encrypted after import', d.chip, 'Encrypted');
    ok('storage now equals the imported encrypted fixture bytes', (await raw()) === JSON.stringify(encEnv));
    ok('app can read notes built by the gate\'s independent encryptor', (await dom()).title === 'Imported secret one' && (await dom()).body === 'first imported body', (await dom()).title);
    ok('lock button visible after encrypted import', await ev('return document.getElementById("btnLock").hidden === false;'));

    /* ================= I. disable encryption ================= */
    console.log('\n[I] disable encryption');
    await openSettings();
    await click('#btnDisableEnc');
    ok('disable dialog opens', await api.poll('document.getElementById("dlgDisable").open === true', 2000));
    await type('#disPass', 'wrong-wrong-wrong');
    await click('#disSubmit');
    ok('wrong passphrase blocks disabling', await api.poll('!document.getElementById("disErr").hidden && document.getElementById("disErr").textContent.includes("Wrong passphrase")', 8000) > 0, await ev('return document.getElementById("disErr").textContent;'));
    ok('vault stayed encrypted', JSON.parse(await raw()).mode === 'encrypted' && (await state()).mode === 'encrypted');
    await type('#disPass', FIX_PASS);
    await click('#disSubmit');
    ok('disable completes with right passphrase', await api.poll('document.getElementById("dlgDisable").open === false && window.__notes.state().mode === "plain"', 8000) > 0);
    const plainRaw = await raw();
    const plainEnvNow = JSON.parse(plainRaw);
    ok('storage now plain and readable', plainEnvNow.mode === 'plain' && plainRaw.indexOf('Imported secret one') > 0 && plainEnvNow.payload.notes.length === 2);
    ok('no crypto fields remain in plain vault', !('ct' in plainEnvNow) && !('iv' in plainEnvNow) && !('kdf' in plainEnvNow) && !('salt' in plainEnvNow));
    eq('chip Unencrypted again', (await dom()).chip, 'Unencrypted');
    ok('key dropped after disabling', (await ev('return window.__notes.unlocked();')) === false);
    await api.reload(1100);
    ok('plain vault opens directly after reload', await waitScreen('app'));
    ok('notes still there', (await state()).noteCount === 2 && (await dom()).title === 'Imported secret one');

    /* ================= J. erase all ================= */
    console.log('\n[J] delete all');
    await openSettings();
    await click('#btnEraseAll');
    ok('erase asks for confirmation', await api.poll('document.getElementById("dlgConfirm").open === true', 2000));
    await click('#btnConfOk');
    ok('erase empties the vault', await api.poll('window.__notes.state().noteCount === 0', 4000) > 0);
    d = await dom();
    ok('empty state returns, editor cleared', d.emptyVisible === true && d.editorVisible === false && d.title === '' && d.body === '');
    ok('erase persisted', JSON.parse(await raw()).payload.notes.length === 0);

    /* ================= K. mobile layout (390px, mobile:false) ================= */
    console.log('\n[K] mobile 390px');
    await click('#btnNewNote');
    await api.poll('window.__notes.state().noteCount === 1', 2000);
    await type('#noteTitle', 'Phone note');
    await type('#noteBody', 'written at 390px');
    await waitSaved();
    await api.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await api.send('Page.reload', {});
    await new Promise(r => setTimeout(r, 1000));
    ok('emulated width is really 390', (await ev('return window.innerWidth;')) === 390, await ev('return window.innerWidth;'));
    ok('plain vault opens at 390', await waitScreen('app'));
    ok('landing view is the note list (editor hidden)', await ev('const s=document.getElementById("screenApp"); const sb=getComputedStyle(document.querySelector(".sidebar")).display; const ed=getComputedStyle(document.getElementById("editorPane")).display; return !s.classList.contains("editing") && sb !== "none" && ed === "none";'));
    ok('no horizontal overflow on list at 390', await ev('return document.documentElement.scrollWidth <= window.innerWidth && document.querySelector(".sidebar").getBoundingClientRect().right <= 390.5;'), 'scrollW=' + await ev('return document.documentElement.scrollWidth;'));
    await openSettings();
    ok('settings dialog fits 390', await ev('const d=document.getElementById("dlgSettings").getBoundingClientRect(); return d.left >= 0 && d.right <= 390.5 && d.width <= 390 && document.documentElement.scrollWidth <= 390;'), 'scrollW=' + await ev('return document.documentElement.scrollWidth;'));
    ok('theme row + select fit inside the dialog at 390', await ev('const d=document.getElementById("dlgSettings").getBoundingClientRect(); const s=document.getElementById("themeSelect").getBoundingClientRect(); const l=document.querySelector(\'label[for="themeSelect"]\').getBoundingClientRect(); return s.right <= d.right + 0.5 && s.left >= d.left - 0.5 && l.right <= d.right + 0.5 && s.height > 20;'), 'selectW=' + await ev('return Math.round(document.getElementById("themeSelect").getBoundingClientRect().width);'));
    await closeSettings();
    await ev('document.querySelector("#noteList .note-item").click(); return true;');
    ok('tapping a note shows the editor full-screen', await api.poll('getComputedStyle(document.getElementById("editorPane")).display !== "none" && getComputedStyle(document.querySelector(".sidebar")).display === "none"', 3000) > 0);
    ok('back button visible in editor on mobile', await ev('const b=document.getElementById("btnBack"); return getComputedStyle(b).display !== "none" && b.getBoundingClientRect().width > 10;'));
    ok('no overflow in editor at 390', await ev('const r=document.getElementById("noteTitle").getBoundingClientRect(), b=document.getElementById("noteBody").getBoundingClientRect(); return document.documentElement.scrollWidth <= 390 && r.right <= 390.5 && b.right <= 390.5 && r.width > 250;'), 'scrollW=' + await ev('return document.documentElement.scrollWidth;'));
    await click('#btnBack');
    ok('back returns to the list', await api.poll('getComputedStyle(document.querySelector(".sidebar")).display !== "none" && getComputedStyle(document.getElementById("editorPane")).display === "none"', 2000) > 0);

    /* welcome screen at 390 (fresh storage) */
    await ev('localStorage.clear(); return true;');
    await api.send('Page.reload', {});
    await new Promise(r => setTimeout(r, 900));
    ok('welcome shows with fresh storage at 390', await waitScreen('welcome'));
    ok('welcome card fits 390', await ev('const c=document.querySelector("#screenWelcome .card").getBoundingClientRect(); return document.documentElement.scrollWidth <= 390 && c.left >= 0 && c.right <= 390.5 && c.height > 300;'), 'scrollW=' + await ev('return document.documentElement.scrollWidth;'));
    ok('both welcome choices fit inside the card', await ev('const c=document.querySelector("#screenWelcome .card").getBoundingClientRect(); return ["#choicePlain","#choiceEnc"].every(s=>{const r=document.querySelector(s).getBoundingClientRect(); return r.left >= c.left - 0.5 && r.right <= c.right + 0.5 && r.height > 40;});'));
    ok('welcome theme picker visible inside the card at 390', await ev('const c=document.querySelector("#screenWelcome .card").getBoundingClientRect(); const s=document.getElementById("themeSelectWelcome"); const r=s.getBoundingClientRect(); return r.height > 15 && r.width > 40 && r.right <= c.right + 0.5 && r.left >= c.left - 0.5 && s.value === "paper";'));
    await type('#themeSelectWelcome', 'amber');
    tp = await themeProbe();
    ok('welcome picker switches to low blue light', tp.attr === 'amber' && tp.stored === 'amber' && tp.meta === '#120d06' && sameRgb(tp.bodyBg, tp.toks.bg) && relLum(tp.bodyBg) < 0.1, tp.attr);
    ok('welcome card paints --panel in amber', sameRgb(await ev('return getComputedStyle(document.querySelector("#screenWelcome .card")).backgroundColor;'), tp.toks.panel));
    ok('amber welcome stays within 390 (no overflow)', await ev('return document.documentElement.scrollWidth <= 390 && document.querySelector("#screenWelcome .card").getBoundingClientRect().right <= 390.5;'), 'scrollW=' + await ev('return document.documentElement.scrollWidth;'));
    await type('#themeSelectWelcome', 'paper');
    ok('welcome picker returns to paper', await ev('return window.__notes.theme().attr === "paper" && window.__notes.theme().stored === "paper";'));
    await click('#choiceEnc');
    ok('mobile: eyeball fits inside the passphrase input at 390 with no overflow', (await api.poll('document.getElementById("welcomeEnc").hidden === false', 2000)) > 0 && await ev('const w=document.querySelector("#welcomeEnc .pw-wrap"), inp=w.querySelector("input"), b=w.querySelector(".pw-eye"); const ir=inp.getBoundingClientRect(), br=b.getBoundingClientRect(); return document.documentElement.scrollWidth <= 390 && br.right <= ir.right + 0.5 && br.left >= ir.left && br.width >= 28 && parseFloat(getComputedStyle(inp).paddingRight) >= 44;'), 'scrollW=' + await ev('return document.documentElement.scrollWidth;'));
    await ev('document.getElementById("btnWelcomeBack").click(); return true;');

    /* ================= K2. installable app (manifest + SW + offline) ================= */
    console.log('\n[K2] installable app' + (LIVE ? '' : '  (https deploy only — skipped on the local file)'));
    const ERR_MARK = api.errors.length;
    if (LIVE) {
      await api.send('Emulation.clearDeviceMetricsOverride', {});
      await ev('localStorage.clear(); return true;');
      await api.send('Page.reload', {});
      await new Promise(r => setTimeout(r, 1200));
      ok('link[rel=manifest] resolves to manifest.webmanifest', await ev('const l=document.querySelector(\'link[rel="manifest"]\'); return !!l && /\\/manifest\\.webmanifest$/.test(l.href);'), await ev('return (document.querySelector(\'link[rel="manifest"]\')||{href:"none"}).href;'));
      await ev('navigator.serviceWorker.ready.then(function (r) { window.__swr = r; return true; }); return true;');
      ok('service worker registers and reaches activated', await api.poll('!!window.__swr && !!window.__swr.active && window.__swr.active.state === "activated"', 10000) > 0, await ev('return window.__swr && window.__swr.active ? window.__swr.active.state : "none";'));
      ok('service worker scope is the app root (/silent-notes/)', await ev('return !!window.__swr && /\\/silent-notes\\/$/.test(window.__swr.scope) && window.__swr.scope === location.origin + "/silent-notes/";'), await ev('return window.__swr ? window.__swr.scope : "no swr";'));
      await ev('caches.open("silent-notes-v1").then(function (c) { return c.match("./index.html"); }).then(function (r) { window.__cachedIndex = !!r; }); return true;');
      ok('service worker precached ./index.html', await api.poll('window.__cachedIndex === true', 5000) > 0);
      await api.send('Page.reload', {});
      await new Promise(r => setTimeout(r, 1200));
      ok('reloaded page is controlled by the service worker', await api.poll('!!navigator.serviceWorker.controller', 6000) > 0);
      ok('welcome shows after the reload', await waitScreen('welcome'));
      /* go offline and reload: the installed icon must still open the app */
      await api.send('Network.enable');
      await api.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await api.send('Page.reload', {});
      await new Promise(r => setTimeout(r, 1800));
      const offlineOk = await waitScreen('welcome');
      ok('OFFLINE reload still boots the app from the cache', offlineOk);
      if (offlineOk) {
        ok('offline copy is the full app (hook + welcome card + theme)', await ev('return !!window.__notes && !!document.querySelector("#screenWelcome .card") && document.documentElement.getAttribute("data-theme") === "paper";'));
      } else {
        console.log('  (offline reload failed — restoring online state)');
      }
      await api.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      if (!offlineOk) { await api.send('Page.reload', {}); await new Promise(r => setTimeout(r, 1300)); }
    }

    /* ================= console ================= */
    console.log('\n[L] console');
    ok('zero uncaught exceptions / console errors during the whole session', api.errors.slice(0, ERR_MARK).length === 0, api.errors.slice(0, 3).join(' || '));
  });

  console.log('\n==================================================');
  console.log('browser_check: ' + pass + ' passed, ' + fail + ' failed');
  try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch (e) {}
  if (fail) { console.log('FAILED: ' + failures.join(' | ')); process.exit(1); }
})().catch(e => { console.error('GATE ERROR: ' + (e && e.stack || e)); try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch (_) {} process.exit(1); });
