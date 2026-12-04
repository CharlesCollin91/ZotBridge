# ZotBridge architecture

ZotBridge is a small WebDAV server written in TypeScript. Zotero talks WebDAV to it; ZotBridge stores the files in a **storage backend**. The same code runs in two places:

| Mode | Entry point | Where settings live | Storages offered |
|---|---|---|---|
| Online | `src/index.ts` as a Cloudflare Worker | Workers KV (`ZB_KV`) | WebDAV relays, demo |
| Local | `src/node.ts` with Node.js (bundled to `local/zotbridge-local.mjs`, or packed in `ZotBridge.exe`) | `zotbridge-data/settings.json` next to the program | This computer (a folder), WebDAV relays, demo |

```
Zotero (desktop, iOS, Android)
        │  WebDAV over HTTP(S), Basic auth
        ▼
  src/index.ts ── /dav/...  → src/dav.ts ──→ Storage backend ──→ folder / Koofr / InfiniCLOUD / any WebDAV
               └─ /setup... → src/ui/setup.ts (setup pages)
```

## Files

| File | Role |
|---|---|
| `src/index.ts` | Routing, authentication, setup actions, choice of storage. Exports the Worker. |
| `src/dav.ts` | The WebDAV protocol subset Zotero uses: OPTIONS, PROPFIND (Depth 0/1), GET, HEAD, PUT, DELETE, MKCOL. |
| `src/storage/types.ts` | The `Storage` interface every backend implements. |
| `src/storage/memory.ts` | In-memory storage (demo and tests). |
| `src/storage/webdav.ts` | Relay to a remote WebDAV server (Koofr, InfiniCLOUD, Nextcloud...). |
| `src/storage/localfolder.ts` | Files in a folder on this computer (local mode only). |
| `src/node.ts` | Local mode host: Node HTTP server, JSON settings file, home-network addresses. |
| `src/providers.ts` | The list of storage places shown on the setup page, with their free space. |
| `src/config.ts` | Settings record (one JSON value) and its cache. |
| `src/auth.ts` | Setup password (PBKDF2), Zotero password, signed session cookie. |
| `src/activity.ts` | Short in-memory log of uploads, downloads and errors. |
| `src/xml.ts` | Builds and reads WebDAV multistatus XML (no DOM parser in Workers). |
| `src/zipname.ts` | Reads the file name inside an attachment .zip (from its last bytes) for the activity list. |
| `src/options.ts` | The options shown in step 1, by category, with status, advantages and limits. |
| `src/ui/setup.ts` | Server-rendered pages: the 6 gated steps (with the safety check) and the Status page. |
| `src/version.ts` | The version shown on the Status page. |
| `src/support.ts` | The "Buy me a coffee" link shown at the end of the setup (empty: hidden). |
| `docs/screenshots/` | Screenshots used by the README and the wiki. |
| `local/zotbridge.ico`, `local/zotbridge.svg` | The ZotBridge icon (tray, installer, README). |
| `local/ZotBridge-tray.ps1` | Windows: runs the server without a window, with an icon next to the clock (Status, Open, Run on start, Quit). |
| `installer/build-exe.mjs` | Builds `ZotBridge.exe` (the server with Node.js inside) and the installer. |
| `installer/ZotBridge.nsi` | The Windows installer (NSIS): per-user install, Start menu shortcut, uninstaller. |
| `.github/workflows/release.yml` | Builds the installer on GitHub when a version tag is pushed, and attaches it to the release. |

## What Zotero does, and what ZotBridge answers

Taken from Zotero's own client code (`chrome/content/zotero/xpcom/storage/webdav.js` and the iOS `WebDav*` requests):

1. **Verify Server:** `OPTIONS` (needs a `DAV` header), `PROPFIND zotero/` Depth 0 (404 → offers to create it with `MKCOL`), `GET nonexistent.prop` (must be 404), then `PUT`, `GET`, `DELETE` of `zotero-test-file.prop`.
2. **Upload an attachment:** `GET <KEY>.prop` to compare, then `PUT <KEY>.zip` and `PUT <KEY>.prop` (modification time and hash).
3. **Download:** `GET <KEY>.prop`, then `GET <KEY>.zip`.
4. **Clean up:** `PROPFIND zotero/` Depth 1, then `DELETE` of orphaned files.

## Design decisions

- **One storage call per Zotero request.** GET reads directly (no existence check first), PUT writes directly (a missing folder comes back as `ParentMissingError` → 409), DELETE of `.zip`/`.prop` goes straight through, PROPFIND asks the folder form first. Zotero checks every `.prop` at each sync, so this halves the time with a remote storage.
- **No folder deletion.** DELETE on a folder is refused (403): a wrong request can never wipe a library.
- **Safe uploads to a folder.** Local files are written to a temporary name and renamed when complete; an upload cut short is discarded.
- **Paths are checked.** `..`, encoded slashes and anything escaping the storage root are refused.
- **Exact upload length.** WebDAV servers often refuse chunked uploads, so the relay keeps the `Content-Length` (Workers `FixedLengthStream`).
- **Online options are direct.** With Koofr, InfiniCLOUD or another WebDAV server, Zotero talks to that server itself; ZotBridge only guides the setup (`isDirect()` in `src/ui/setup.ts`).
- **One owner per deployment.** Each person runs their own ZotBridge (their Cloudflare account or their computer). Nobody else's files or passwords ever pass through a shared server.
- **Setup access.** In local mode the setup page has no password: it only answers requests made directly on the computer running ZotBridge (loopback, no proxy headers), and its forms need a matching `Origin`. Online, it has a password.
- **Passwords.** The online setup password is stored as a PBKDF2 hash. The Zotero password is random (local mode: 5 easy characters, changeable) and shown on the setup page so more devices can be added. After 10 wrong passwords in 15 minutes, a device is refused for 15 minutes. Session cookies are HMAC-signed, `HttpOnly`, `SameSite=Strict`, and `Secure` over HTTPS.

## Limits

- Online mode: Cloudflare refuses request bodies over 100 MB on its free plan, so larger attachments must be uploaded from a computer that uses the storage directly, or through local mode.
- Local mode: other devices reach the computer over plain HTTP on the home network (the iOS app allows HTTP only for local addresses).
- WebDAV covers My Library only; group libraries keep using Zotero Storage.

## Adding a storage provider

1. Write a class implementing `Storage` in `src/storage/` (six methods: `stat`, `list`, `read`, `write`, `remove`, `makeDir`).
2. Add its card to `PROVIDERS` in `src/providers.ts` (free space, help text).
3. Return it from `storageFor()` in `src/index.ts`, add its form fields in `storageForm()` and its choice in `src/options.ts`.

## Development

```
npm install
npm run dev          # online mode, locally (wrangler dev)
npm run build:local  # rebuild local/zotbridge-local.mjs
npm run local        # local mode
npm run build:exe    # dist/ZotBridge.exe and the installer (needs NSIS)
npm run typecheck
```
