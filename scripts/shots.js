#!/usr/bin/env node
/* Screenshot helper (dev only): drives the app into each key state and captures PNGs. */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { withPage, sleep } = require('./cdp');

const OUT = path.join(os.tmpdir(), 'silent-notes-shots');
fs.mkdirSync(OUT, { recursive: true });
const url = 'file:///' + path.resolve(__dirname, '..', 'index.html').replace(/\\/g, '/');

(async () => {
  await withPage({ url, width: 1280, height: 860, dpr: 1, mobile: false, waitMs: 900 }, async (api) => {
    const ev = (body) => api.evaluate('(() => {' + body + '})()');
    const type = (sel, val) => ev(
      'const el=document.querySelector(' + JSON.stringify(sel) + '); const P = el.tagName==="TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName==="SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;' +
      'Object.getOwnPropertyDescriptor(P,"value").set.call(el, ' + JSON.stringify(val) + '); el.dispatchEvent(new Event(el.tagName==="SELECT" ? "change" : "input", {bubbles:true})); return el.value;');
    const shot = async (name) => { await sleep(350); const f = path.join(OUT, name + '.png'); await api.screenshot(f, { fullPage: false }); console.log(f); };
    await ev('localStorage.clear(); return true;');
    await api.reload(900);
    await shot('01-welcome');
    /* welcome in the two dark themes (via the real picker) */
    await type('#themeSelectWelcome', 'night');
    await shot('01b-welcome-night');
    await type('#themeSelectWelcome', 'amber');
    await shot('01c-welcome-amber');
    await type('#themeSelectWelcome', 'blue');
    await shot('01d-welcome-blue');
    await type('#themeSelectWelcome', 'paper');
    await ev('document.getElementById("choiceEnc").click(); return true;');
    await shot('02-welcome-enc');
    /* eyeball reveal on the welcome passphrase form */
    await type('#wePass', 'correct horse battery');
    await ev('document.querySelector(\'.pw-eye[data-for="wePass"]\').click(); return true;');
    await shot('02b-welcome-enc-revealed');
    await ev('document.querySelector(\'.pw-eye[data-for="wePass"]\').click(); return true;');
    await ev('document.getElementById("btnWelcomeBack").click(); document.getElementById("choicePlain").click(); return true;');
    await api.poll('window.__notes.state().screen === "app"');
    await ev('document.getElementById("btnNewNote").click(); return true;');
    await type('#noteTitle', 'Weekend in Florence');
    await type('#noteBody', 'Saturday\n- tide tables for the jetty\n- pick up coffee beans at the market\n- call Mom about Sunday dinner\n\nSunday\n- long walk on the beach if the rain holds off\n- finish the library book');
    await sleep(600);
    await ev('document.getElementById("btnNewNote").click(); return true;');
    await type('#noteTitle', 'Books to read');
    await type('#noteBody', 'The Overstory\nA Pattern Language\nProject Hail Mary');
    await sleep(600);
    /* select the first (longer) note for the main shot */
    await ev('const items=[...document.querySelectorAll("#noteList .note-item")]; const t=items.find(b=>b.querySelector(".ni-title").textContent==="Weekend in Florence"); if(t) t.click(); return true;');
    await sleep(400);
    await shot('03-workspace');
    /* workspace + settings in the dark themes, driven through the real selects */
    await ev('document.getElementById("btnSettings").click(); return true;');
    await type('#themeSelect', 'night');
    await ev('document.getElementById("btnCloseSettings").click(); return true;');
    await shot('03b-workspace-night');
    await ev('document.getElementById("btnSettings").click(); return true;');
    await type('#themeSelect', 'amber');
    await ev('document.getElementById("btnCloseSettings").click(); return true;');
    await shot('03c-workspace-amber');
    await ev('document.getElementById("btnSettings").click(); return true;');
    await shot('03d-settings-amber');
    await type('#themeSelect', 'blue');
    await ev('document.getElementById("btnCloseSettings").click(); return true;');
    await shot('03e-workspace-blue');
    await ev('document.getElementById("btnSettings").click(); return true;');
    await type('#themeSelect', 'paper');
    await ev('document.getElementById("btnCloseSettings").click(); document.getElementById("btnSettings").click(); return true;');
    await shot('04-settings-plain');
    await ev('document.getElementById("btnCloseSettings").click(); document.getElementById("btnSettings").click(); document.getElementById("btnEnableEnc").click(); return true;');
    await type('#enPass', 'demo-pass-1234');
    await type('#enPass2', 'demo-pass-1234');
    await type('#enStrength', 'fast');
    await shot('05-enable-dialog');
    await ev('document.getElementById("enSubmit").click(); return true;');
    await api.poll('window.__notes.state().mode === "encrypted" && window.__notes.unlocked()', 12000);
    await sleep(500);
    await shot('06-workspace-encrypted');
    /* lock screen in the dark theme */
    await ev('document.getElementById("btnSettings").click(); return true;');
    await type('#themeSelect', 'night');
    await ev('document.getElementById("btnCloseSettings").click(); return true;');
    await ev('window.__notes.lockNow(); return true;');
    await api.poll('window.__notes.state().screen === "lock"', 6000);
    await shot('07-lock-night');
    await type('#lockPass', 'demo-pass-1234');
    await ev('document.getElementById("lockBtn").click(); return true;');
    await api.poll('window.__notes.state().screen === "app"', 12000);
    await ev('document.getElementById("btnSettings").click(); return true;');
    await type('#themeSelect', 'paper');
    await ev('document.getElementById("btnCloseSettings").click(); return true;');
    await api.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await sleep(500);
    await ev('document.getElementById("btnBack").click(); return true;');
    await shot('08-mobile-list');
    await ev('document.querySelector("#noteList .note-item").click(); return true;');
    await shot('09-mobile-editor');
    await ev('document.getElementById("btnBack").click(); document.getElementById("btnSettings").click(); return true;');
    await type('#themeSelect', 'amber');
    await shot('10-mobile-settings-amber');
    await type('#themeSelect', 'paper');
    await ev('document.getElementById("btnCloseSettings").click(); return true;');
  });
})().catch(e => { console.error(e); process.exit(1); });
