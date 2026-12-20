# Silent Notes

A super clean, single-file note-taking webapp. Everything is stored in your browser and — optionally — encrypted with a passphrase you choose. No account, no server, no cloud, no dependencies.

**[Open Silent Notes](https://nwfella.github.io/silent-notes/)** — or save `index.html` and double-click it. It works offline from `file://`.

## What it does

- Write, edit, search and delete notes; autosaves as you type.
- **Two storage modes, chosen by you:**
  - **Just notes** — stored in this browser, unencrypted.
  - **Passphrase-protected** — encrypted at rest with AES-256-GCM. You pick the passphrase and the unlock strength.
- Switch between the two at any time in Settings (with your passphrase), including changing the passphrase.
- Lock button + automatic lock after idle (5 min / 15 min / never). Closing the tab always locks.
- **Eyeball toggle on every passphrase field** — click the eye at the right of the box to show exactly what you typed (welcome, unlock, enable, change, disable and import dialogs). Each field toggles on its own; everything re-masks on lock and when a dialog closes.
- Export an encrypted (or plain, if that's your mode) backup file and import it on the same or another device.
- **Four colour themes**: Light (default), Dark, **Schlibskhuns Honey** (warm amber, blue channel kept below red on every surface and ink), and **Blue Tao** (deep blue surfaces with a sky-blue accent). Pick it in Settings, or on the welcome / lock screen.
- **Its own icon on an Android phone**: installed from the hosted copy it gets a launcher icon, opens full screen without browser UI, and works offline after the first load. See [Put it on your Android home screen](#put-it-on-your-android-home-screen).
- Responsive: sidebar + editor on desktop, list → note → back on phones.

## Colour themes

| Theme (display name) | `data-theme` | Look |
|---|---|---|
| Light | `paper` | Warm paper white, deep green accent (default) |
| Dark | `night` | Near-black slate, mint accent |
| Schlibskhuns Honey | `amber` | Dark amber/brown, low blue light — every surface and ink satisfies blue < red |
| Blue Tao | `blue` | Deep blue surfaces, sky-blue accent — key surfaces satisfy blue > red |

Every colour in the app is a CSS custom property; each theme overrides the complete token set and declares its own `color-scheme`, so native controls (inputs, selects, scrollbars) follow. The choice is stored under its own key (`quiet-notes.theme`), **separate from the vault** — changing theme never rewrites, re-encrypts, or touches your notes, and the theme still applies on the lock screen. A tiny script in `<head>` applies the saved theme before first paint; the `<meta name="theme-color">` follows the palette. An unknown stored value silently falls back to Light. (Internal keys — `quiet-notes.theme`, `quiet-notes/vault/v1` and the `quietnotes.vault/1` format — keep their original spelling so notes and preferences saved before the rename keep working.)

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

**Option A — save the page from the live site (easiest).** Open <https://nwfella.github.io/silent-notes/>, press **Ctrl+S** (Cmd+S on macOS) and choose "Webpage, HTML only". You get one file, e.g. `silent-notes.html`.

**Option B — download it from GitHub.** Open [`index.html`](https://github.com/nwfella/silent-notes/blob/main/index.html), click **Raw**, then save the page as `silent-notes.html`. Or `git clone https://github.com/nwfella/silent-notes` and use the `index.html` in the repo.

**Option C — already have the file?** Anything ending in `.html` works — no build step, no `npm install`, no assets beside it.

Then:

1. **Double-click the file.** It opens in Chrome, Edge or Firefox (Safari untested on `file://`). No server, no installation, no internet — turn Wi-Fi off and it keeps working.
2. **Write.** Notes autosave to that browser's local storage as you type.
3. **Keep a backup.** Settings (gear) → **Export** downloads `silent-notes-backup-YYYY-MM-DD.json` — encrypted if your vault is encrypted.

Good to know:

- **Where your notes live:** in the browser's storage for local pages. In Chrome/Edge all local files share one storage area, so the same browser profile keeps your notes even if you move or rename the HTML file. A different browser, a different computer, or a private window starts empty — use Export on one side and Import on the other.
- **Clearing browsing data wipes notes** (along with everything else in that browser's site data). Exported backups are how you survive that.
- **On a phone:** copy the HTML file over (AirDrop, Drive, USB), open it in the browser, then Settings → Import to bring in your backup.
- **Don't email the HTML as an attachment** — mail gateways often strip `.html` files. Zip it, or share the link.
- **Updating:** replace the HTML file with a newer copy in the same browser and your notes stay (the vault format is versioned: `quietnotes.vault/1`). Export first anyway.
- **No "install as app"/service worker locally:** a copy opened from `file://` is just a file — the manifest and service worker are ignored there. Only the hosted copy (http/https) installs and caches itself. See the next section.

## Put it on your Android home screen

Two ways — pick by what you want.

### A. Installed app — own icon in the app drawer, full screen, works offline (recommended)

Use the hosted copy — Android only installs apps from an `https://` address, not from a local file:

1. On the phone, open **Chrome** and go to <https://nwfella.github.io/silent-notes/>. Let it finish loading once while online.
2. Tap the **⋮** menu → **Install app** (newer Chrome) or **Add to Home screen** (older Chrome) → confirm **Install** / **Add**.
3. The Silent Notes icon — green square, three white lines — is now in your app drawer and on the home screen.
4. Open it from the icon: it runs full screen, no address bar, and **works with no connection** — the service worker cached the page, manifest and icons on that first load.

Worth knowing:

- **Notes live in Chrome's storage** for that address. The installed app runs inside Chrome and shares storage with Chrome tabs for the same site, so notes written in a Chrome tab are the same notes in the app icon and vice versa. Encrypted mode asks for your passphrase on every launch (closing the app locks it).
- **Updates:** each online launch fetches the newest page first; offline launches use the cached copy. Reinstall/re-check only if you changed the icon.
- **Uninstalling the icon** doesn't delete your notes — they stay in Chrome until you clear that site's data (or use Settings → Erase all inside the app).
- **Other browsers:** Samsung Internet → ⋮ → *Add page to* → *Home screen* (also installs it). Firefox for Android → ⋮ → *Install* (or *Add to home screen*, which makes a plain shortcut).
- **No Android?** On iPhone/iPad, Safari → Share → *Add to Home Screen* — it opens in Safari and shares Safari's storage the same way.

If Chrome shows **"This app cannot be installed"** next to Install:

1. **Reload the page first.** If the tab has been open since before install support was added, Chrome is looking at the old copy. Pull down to refresh (or ⋮ → Reload) and check again. The site passes Chrome's own installability check (`Page.getInstallabilityErrors` is empty; manifest parsed with no errors, worker active).
2. **Be in a real Chrome tab, not an in-app browser.** Links opened from Gmail, WhatsApp, Telegram, the Google app, etc. run in a *Custom Tab*, where installing is disabled with exactly this message. If the address bar doesn't show your usual Chrome UI, tap ⋮ → *Open in Chrome*, or just type the URL into Chrome.
3. **Not in Incognito** — private tabs can't install anything.
4. **Give it a second after loading** — the service worker registers as soon as the page's script runs (no load wait), then Chrome accepts the install.
5. **Still refused?** Delete the "Create shortcut" icon and retry; update Chrome from the Play Store; on a managed/work profile installation can be blocked by device policy. In that case "Create shortcut" is still a fine fallback: it opens in Chrome with the address bar, and once the service worker has cached the page it opens offline too.

### B. Plain shortcut (no install)

Chrome's ⋮ → **Add to Home screen** on a copy that isn't installable (for example your own hosted fork without `manifest.webmanifest`) creates an icon that opens in Chrome with the address bar visible. Fine as a launcher bookmark; option A is the real app-icon experience (and on the hosted app the shortcut still opens offline once the page has been cached). A `file://` copy on the phone can't be pinned from Chrome — host it, or just open the file from your Files app.

### What makes option A work

Three small extras beside `index.html` on the hosted copy, and nothing else:

| File | Role |
|---|---|
| `manifest.webmanifest` | name, colours, `display: standalone`, start URL and the three icons |
| `sw.js` | service worker: network-first for the page (so updates arrive), cache fallback when offline; precaches the page, manifest and icons on install |
| `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` | launcher icons (full-bleed so Android's circular/squircle mask crops cleanly; the maskable one keeps the glyph in the safe zone) |

`index.html` attaches the manifest link only when it is served over `http(s)` and registers `sw.js` only there too — opened as a local file it requests nothing and stays the complete single-file app. The CSP stays `default-src 'none'`; only `manifest-src 'self'` and `worker-src 'self'` were added. The icons are rendered by `scripts/make_icons.js`.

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
manifest.webmanifest  web app manifest: name, colours, icons, standalone (hosted copy only)
sw.js                 service worker: network-first page, offline fallback (hosted copy only)
icon-192.png  icon-512.png  icon-maskable-512.png   launcher icons
scripts/verify_app.js      tier 1: static checks, theme palettes/contrast, manifest/icons/sw, eyeball toggles + CORE crypto/helpers in Node (198 assertions)
scripts/browser_check.js   tier 2: headless Chrome over CDP — full journeys + computed-style theme gates + live install/offline test (257 assertions local)
scripts/cdp.js             tiny CDP driver (no npm deps)
scripts/shots.js           dev helper: capture each screen and theme to PNG
scripts/make_icons.js      dev helper: renders the icon PNGs with headless Chrome canvas
```

```bash
node scripts/verify_app.js       # static, palettes (token parity, WCAG floors, warm rule) + crypto/format core
node scripts/browser_check.js    # real browser: welcome, notes, encryption, themes, import/export, mobile
node scripts/browser_check.js --url=https://nwfella.github.io/silent-notes/   # gate the live deploy
```

The browser gate independently re-implements PBKDF2 + AES-GCM in Node: it decrypts what the page wrote to storage, exports, and imports a backup built by the gate's own encryptor (not the app's). For themes it reads **computed** colours in every theme (page, sidebar, primary button, mode chip, selected note), asserts the contrast floors per theme, checks Schlibskhuns Honey's blue < red and Blue Tao's blue > red on rendered surfaces, verifies the display names in all three pickers, verifies theme state persists across reload, falls back on bogus stored values, and never touches the vault bytes. Theme **display names** (`Schlibskhuns Honey`, `Blue Tao`) live in the option labels and the `THEMES` map; the stable ids (`amber`, `blue`) stay in `data-theme` and storage. On the live URL the gate also checks the manifest link, waits for `sw.js` to activate and precache, reloads under its control, then **emulates going offline and reloads** — asserting the app still boots from the cache.

## License

MIT
