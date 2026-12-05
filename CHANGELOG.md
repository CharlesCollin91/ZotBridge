# Changelog

## v1.0.2 — 2026-12-05

### Improvements
- The version is shown at the bottom of every ZotBridge page, and in the icon's tooltip next to the clock.
- Installing a new version over an older one replaces it cleanly: the installer stops every running ZotBridge first, including a copy started from the source code.
- If another ZotBridge is already running when you start one, ZotBridge says which version it is and offers to replace it.
- "Run on start" keeps working after an update: it now starts the newly installed version.

## v1.0.1 — 2026-12-05

### Improvements
- "Buy me a coffee" link on the project page, at the end of the setup and on the Status page, for those who want to support ZotBridge.

### Bug fixes
- The Windows installer is now built and attached to each release automatically (in v1.0, GitHub could not fetch the code to build it).

## v1.0 — 2026-12-04

First public release.

- Windows installer (`ZotBridge-Setup.exe`), built by GitHub from this code, with its SHA-256 fingerprint.
- WebDAV server for Zotero attachment files, tested with Zotero desktop and the iOS app.
- Storage: a folder on this computer (home Wi-Fi, or anywhere with Tailscale); guides for Koofr, InfiniCLOUD and any WebDAV server.
- Setup in 6 steps with a safety check, a progress bar, and Learn more, Advantages, Limits and setup time for each option.
- Status page with the sync method used, folder, free space, recent activity with PDF names, and Zotero settings for each device.
- Runs in the background with an icon next to the clock, and can start with Windows.
- Short Zotero password that you can change; repeated wrong passwords are blocked.
