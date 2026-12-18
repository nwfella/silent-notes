# Quiet Notes

A super clean, single-file note-taking webapp. Everything is stored in your browser and — optionally — encrypted with a passphrase you choose. No account, no server, no cloud, no dependencies.

**[Open Quiet Notes](https://nwfella.github.io/quiet-notes/)** — or save `index.html` and double-click it. It works offline from `file://`.

## What it does

- Write, edit, search and delete notes; autosaves as you type.
- **Two storage modes, chosen by you:**
  - **Just notes** — stored in this browser, unencrypted.
  - **Passphrase-protected** — encrypted at rest with AES-256-GCM. You pick the passphrase and the unlock strength.
- Switch between the two at any time in Settings (with your passphrase), including changing the passphrase.
- Lock button + automatic lock after idle (5 min / 15 min / never). Closing the tab always locks.
- Export an encrypted (or plain, if that's your mode) backup file and import it on the same or another device.
- Responsive: sidebar + editor on desktop, list → note → back on phones.

## Encryption, concretely

| Piece | Choice |
|---|---|
| Cipher | AES-256-GCM (WebCrypto), fresh random 12-byte IV on **every** save |
| Key derivation | PBKDF2-SHA256, random 16-byte salt per vault / per passphrase change |
| Unlock strength | Fast 210,000 · Standard 600,000 · Paranoid 1,200,000 iterations (≈0.3 s / 1 s / 2 s measured) |
| Header binding | The envelope format string is passed as GCM additional authenticated data, so a tampered header fails decryption |
| Keys | Derived keys are non-extractable and live in memory only — never written to storage |
| Format | `quietnotes.vault/1` — plain: `{format, mode:"plain", payload}`; encrypted: `{format, mode:"encrypted", kdf, salt, iv, ct}` |

What's inside the encrypted blob: all notes plus your settings (unlock strength, auto-lock). The only things visible in browser storage are the format string, the KDF parameters and the ciphertext.

## Honest limits

- **No passphrase recovery.** If you forget it, the notes are gone. There is no reset and no backdoor.
- **Unlocked means readable in the page.** Any extension or script running in the page can read what you see while unlocked. Run it from a private window with extensions off if that matters to you; keep the vault locked when you walk away.
- **No encryption at rest when you choose "Just notes".** That mode is for non-private notes.
- **Storage is per browser profile.** Clearing site data, using another browser, or private windows start empty — keep an exported backup. `localStorage` held ~4.5 MB in testing, plenty for text; if storage fills up the app tells you to export a backup.
- **One tab at a time.** Two open tabs will overwrite each other's saves (last save wins).
- **Unverified elsewhere.** Gates ran on Chrome. Firefox and Safari were not tested; `file://` storage behaviour can differ (Safari may not persist `localStorage` for local files). Export/import still works anywhere the page loads.
- A PWA / installable app would need an http(s) origin; the single HTML file is the only truly self-contained form.

## Using it

1. Open the page (or keep `index.html` on disk and double-click).
2. Pick **Just notes** or **Passphrase-protected**. If you pick encrypted, choose a passphrase of 8+ characters — it's the only thing that can unlock your notes.
3. Write. It saves itself.
4. Settings (gear icon) → **Export** regularly; **Import** restores a backup (it replaces the current notes, after asking).

## Repo layout

```
index.html            the whole app (zero dependencies, no build step)
scripts/verify_app.js      tier 1: static checks + CORE crypto/helpers in Node (114 assertions)
scripts/browser_check.js   tier 2: headless Chrome over CDP, full user journeys (144 assertions)
scripts/cdp.js             tiny CDP driver (no npm deps)
scripts/shots.js           dev helper: capture each screen to PNG
```

```bash
node scripts/verify_app.js       # static + crypto/format core
node scripts/browser_check.js    # real browser: welcome, notes, encryption, import/export, mobile
node scripts/browser_check.js --url=https://nwfella.github.io/quiet-notes/   # gate the live deploy
```

The browser gate independently re-implements PBKDF2 + AES-GCM in Node: it decrypts what the page wrote to storage, exports, and imports a backup built by the gate's own encryptor (not the app's).

## License

MIT
