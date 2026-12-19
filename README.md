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
- **Four colour themes**: Light (default), Dark, **Schlibskhuns Honey** (warm amber, blue channel kept below red on every surface and ink), and **Blue Tao** (deep blue surfaces with a sky-blue accent). Pick it in Settings, or on the welcome / lock screen.
- Responsive: sidebar + editor on desktop, list → note → back on phones.

## Colour themes

| Theme (display name) | `data-theme` | Look |
|---|---|---|
| Light | `paper` | Warm paper white, deep green accent (default) |
| Dark | `night` | Near-black slate, mint accent |
| Schlibskhuns Honey | `amber` | Dark amber/brown, low blue light — every surface and ink satisfies blue < red |
| Blue Tao | `blue` | Deep blue surfaces, sky-blue accent — key surfaces satisfy blue > red |

Every colour in the app is a CSS custom property; each theme overrides the complete token set and declares its own `color-scheme`, so native controls (inputs, selects, scrollbars) follow. The choice is stored under its own key (`quiet-notes.theme`), **separate from the vault** — changing theme never rewrites, re-encrypts, or touches your notes, and the theme still applies on the lock screen. A tiny script in `<head>` applies the saved theme before first paint; the `<meta name="theme-color">` follows the palette. An unknown stored value silently falls back to Light.

## Encryption, concretely

| Piece | Choice |
|---|---|
| Cipher | AES-256-GCM (WebCrypto), fresh random 12-byte IV on **every** save |
| Key derivation | PBKDF2-SHA256, random 16-byte salt per vault / per passphrase change |
| Unlock strength | Fast 210,000 · Standard 600,000 · Paranoid 1,200,000 iterations (≈0.3 s / 1 s / 2 s measured) |
| Header binding | The envelope format string is passed as GCM additional authenticated data, so a tampered header fails decryption |
| Keys | Derived keys are non-extractable and live in memory only — never written to storage |
| Format | `quietnotes.vault/1` — plain: `{format, mode:"plain", payload}`; encrypted: `{format, mode:"encrypted", kdf, salt, iv, ct}` |

What's inside the encrypted blob: all notes plus your settings (unlock strength, auto-lock). The only things visible in browser storage are the format string, the KDF parameters and the ciphertext. (The theme is not secret and is stored outside the vault, in plain text.)

## Use it locally — fully offline

**Option A — save the page from the live site (easiest).** Open <https://nwfella.github.io/quiet-notes/>, press **Ctrl+S** (Cmd+S on macOS) and choose "Webpage, HTML only". You get one file, e.g. `quiet-notes.html`.

**Option B — download it from GitHub.** Open [`index.html`](https://github.com/nwfella/quiet-notes/blob/main/index.html), click **Raw**, then save the page as `quiet-notes.html`. Or `git clone https://github.com/nwfella/quiet-notes` and use the `index.html` in the repo.

**Option C — already have the file?** Anything ending in `.html` works — no build step, no `npm install`, no assets beside it.

Then:

1. **Double-click the file.** It opens in Chrome, Edge or Firefox (Safari untested on `file://`). No server, no installation, no internet — turn Wi-Fi off and it keeps working.
2. **Write.** Notes autosave to that browser's local storage as you type.
3. **Keep a backup.** Settings (gear) → **Export** downloads `quiet-notes-backup-YYYY-MM-DD.json` — encrypted if your vault is encrypted.

Good to know:

- **Where your notes live:** in the browser's storage for local pages. In Chrome/Edge all local files share one storage area, so the same browser profile keeps your notes even if you move or rename the HTML file. A different browser, a different computer, or a private window starts empty — use Export on one side and Import on the other.
- **Clearing browsing data wipes notes** (along with everything else in that browser's site data). Exported backups are how you survive that.
- **On a phone:** copy the HTML file over (AirDrop, Drive, USB), open it in the browser, then Settings → Import to bring in your backup.
- **Don't email the HTML as an attachment** — mail gateways often strip `.html` files. Zip it, or share the link.
- **Updating:** replace the HTML file with a newer copy in the same browser and your notes stay (the vault format is versioned: `quietnotes.vault/1`). Export first anyway.
- **No "install as app"/service worker:** the single file *is* the offline app; a PWA would need an http(s) origin and an online first load.

## Honest limits

- **No passphrase recovery.** If you forget it, the notes are gone. There is no reset and no backdoor.
- **Unlocked means readable in the page.** Any extension or script running in the page can read what you see while unlocked. Run it from a private window with extensions off if that matters to you; keep the vault locked when you walk away.
- **No encryption at rest when you choose "Just notes".** That mode is for non-private notes.
- **Storage is per browser profile.** Clearing site data, using another browser, or private windows start empty — keep an exported backup. `localStorage` held ~4.5 MB in testing, plenty for text; if storage fills up the app tells you to export a backup.
- **One tab at a time.** Two open tabs will overwrite each other's saves (last save wins).
- **Unverified elsewhere.** Gates ran on Chrome. Firefox and Safari were not tested; `file://` storage behaviour can differ (Safari may not persist `localStorage` for local files). Export/import still works anywhere the page loads.
- **Theme transitions:** buttons animate their colour over 150 ms when you switch themes; everything else switches instantly.

## Using it

1. Open the page (or keep the `.html` on disk and double-click).
2. Pick **Just notes** or **Passphrase-protected**. If you pick encrypted, choose a passphrase of 8+ characters — it's the only thing that can unlock your notes.
3. Write. It saves itself.
4. Settings (gear icon) → **Export** regularly; **Import** restores a backup (it replaces the current notes, after asking). The **Theme** row is the first item in Settings.

## Repo layout

```
index.html            the whole app (zero dependencies, no build step)
scripts/verify_app.js      tier 1: static checks, theme palettes/contrast + CORE crypto/helpers in Node (162 assertions)
scripts/browser_check.js   tier 2: headless Chrome over CDP — full journeys + computed-style theme gates (236 assertions)
scripts/cdp.js             tiny CDP driver (no npm deps)
scripts/shots.js           dev helper: capture each screen and theme to PNG
```

```bash
node scripts/verify_app.js       # static, palettes (token parity, WCAG floors, warm rule) + crypto/format core
node scripts/browser_check.js    # real browser: welcome, notes, encryption, themes, import/export, mobile
node scripts/browser_check.js --url=https://nwfella.github.io/quiet-notes/   # gate the live deploy
```

The browser gate independently re-implements PBKDF2 + AES-GCM in Node: it decrypts what the page wrote to storage, exports, and imports a backup built by the gate's own encryptor (not the app's). For themes it reads **computed** colours in every theme (page, sidebar, primary button, mode chip, selected note), asserts the contrast floors per theme, checks Schlibskhuns Honey's blue < red and Blue Tao's blue > red on rendered surfaces, verifies the display names in all three pickers, verifies theme state persists across reload, falls back on bogus stored values, and never touches the vault bytes. Theme **display names** (`Schlibskhuns Honey`, `Blue Tao`) live in the option labels and the `THEMES` map; the stable ids (`amber`, `blue`) stay in `data-theme` and storage.

## License

MIT
