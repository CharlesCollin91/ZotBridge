# <img src="local/zotbridge.svg" alt="" width="44" height="44" align="absmiddle"> ZotBridge


**The tool** : A free alternative to Zotero Storage, the paid feature of Zotero.
<br>
A free file sync for [Zotero](https://www.zotero.org). Keep your PDFs on your own computer or in a free cloud, and open them in Zotero on every computer, tablet and phone, exactly like the paid [Zotero Storage](https://www.zotero.org/storage) feature does.
<br>
<p align="center"><a href="https://github.com/CharlesCollin91/ZotBridge/releases/latest/download/ZotBridge-Setup.exe"><img alt="Download ZotBridge for Windows" src="https://img.shields.io/badge/Download-ZotBridge_for_Windows-1E46C7?style=for-the-badge&logo=windows&logoColor=white" height="44"></a> <a href="https://buymeacoffee.com/charlescollin91"><img alt="Buy me a coffee" src="https://img.shields.io/badge/Buy_me_a_coffee-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black" height="44"></a><br><sub>Version 1.0.2 · Windows 10 and 11 · free · <a href="../../releases/latest">all downloads</a></sub></p>

<br>
<p><img src="docs/screenshots/header-setup.png" alt="ZotBridge setup: choose where your Zotero files go" width="49.3%"> <img src="docs/screenshots/header-status.png" alt="ZotBridge Status page" width="49.3%"></p>

## What?

**What it does** :
- Allows you to access your Zotero library wherever you are, by giving Zotero the WebDAV address (free and legitimate) it needs to sync attachment files, the same way Zotero Storage does.
- Keeps your files where you choose: a folder on your computer, Koofr (10 GB free), InfiniCLOUD (20 GB free) or your own WebDAV server.
- Guides you through 6 easy steps to set up your sync method, with a safety check, so no PDF is left behind.
- Works with Zotero on Windows, macOS and Linux, and with the Zotero apps for iPad, iPhone and Android.

**Requirements** : Windows 10 or 11, Zotero 7 or later, a free zotero.org account. <br>
**Current Version** : 1.0.2 <br>
**License** : [GPL-3.0-or-later](LICENSE). You can use, study, modify and share it; modified versions stay under the same license.

## Which option?

Zotero syncs your references, notes and annotations for free through zotero.org. For attachment files (PDFs), it accepts only its paid Zotero Storage or a **WebDAV** server. ZotBridge gives you that WebDAV server, or guides you to a free one. No option is perfect yet: each gives up something.

| Option | Free space | Computer must be on | Works away from home | Setup time |
|---|---|---|---|---|
| Koofr | 10 GB | No | Yes | 5–10 min |
| InfiniCLOUD (waiting list) | 20 GB | No | Yes | 5–10 min |
| This computer, home only | Your disk | Yes | No | 10 min |
| This computer, everywhere (Tailscale) | Your disk | Yes | Yes | 10–15 min |
| OneDrive, Google Drive, Dropbox | 5 / 15 / 2 GB | Coming soon | Coming soon | Coming soon |

With Koofr, InfiniCLOUD or your own WebDAV server, Zotero connects to it directly: ZotBridge guides you, then is no longer needed. With *This computer*, ZotBridge is the server and keeps running in the background.

## Install

**Easy (Windows)**
1. Download [ZotBridge-Setup.exe](https://github.com/CharlesCollin91/ZotBridge/releases/latest/download/ZotBridge-Setup.exe) (or from [Releases](../../releases)).
2. Double-click it. It installs for you only, without administrator rights. If Windows shows "Windows protected your PC", click **More info**, then **Run anyway** (the installer is not code-signed yet).
3. ZotBridge opens its setup page in your browser and puts its icon next to the clock.

The installer is built by GitHub from this code ([Release workflow](.github/workflows/release.yml)); its SHA-256 fingerprint is published next to it.

**From the source code (advanced, any system)**
1. Install [Node.js](https://nodejs.org) (LTS).
2. Download this repository (**Code** › **Download ZIP**) and unzip it.
3. Windows: double-click `local\Start ZotBridge.cmd`. macOS or Linux: run `node local/zotbridge-local.mjs`. The setup page opens in your browser.

## How it works
Everything in the app is made so its easy for you to install your method of syncing
To see the preview of what the app is about, here is Step-by-step screenshots of the setup [wiki](../../wiki).

## Contributing
Improvements are welcome. Start with [ARCHITECTURE.md](ARCHITECTURE.md), which explains how the code is organized and where each part lives. Version history: [CHANGELOG.md](CHANGELOG.md).

ZotBridge is an independent project, not affiliated with Zotero or the Corporation for Digital Scholarship.

## What ZotBridge does (DETAILED)
- Runs a WebDAV server on your computer that Zotero uses for attachment files, like Zotero Storage.
- Keeps each attachment as a .zip in a folder you choose, on any disk, like Zotero Storage.
- Lets your devices (tablet, phone, other computers) sync on your home Wi-Fi, or anywhere through Tailscale.
- Guides you step by step to use Koofr, InfiniCLOUD or your own WebDAV server directly from Zotero.
- Makes you tick a safety check before anything changes, so no PDF can be lost.
- Tests the chosen folder by writing, reading and deleting a test file, and says so.
- Shows the Zotero settings for each device, with Copy buttons.
- Opens its setup page only on the computer that runs it: no setup password to remember.
- Shows a Status page: sync method used, state, folder, free disk space, space used, last activity.
- Lists recent uploads and downloads with the PDF names read from each .zip.
- Runs in the background on Windows, with an icon next to the clock, and can start with Windows.
- Restarts its server by itself if it stops, and writes its messages to a log file.
- Never deletes a folder, and discards an upload cut short.

## Bugs and fixes
- Found a bug or have an idea? Open an [issue](../../issues): say what you did, what you expected and what happened. A screenshot of the Status page helps.
- On Windows, ZotBridge writes its messages to `zotbridge-data\log.txt`, in the folder where it is installed.
- Fixes and new versions are listed in [CHANGELOG.md](CHANGELOG.md).
